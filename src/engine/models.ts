import type { Database } from "bun:sqlite";
import { anthropicCredential, openaiCredential, type Workspace } from "../config";
import { type Capabilities, type ConnectorConfig, defaultCapabilities, isLocalConnector, isPresetId } from "../connectors";
import { EDITION, IS_DEV } from "../edition";
import { HttpError } from "../exec";
import { guardedFetch } from "../policy/outbound";

// Which connector and model an agent runs on. Saved connectors live in the
// tenant's `connectors` table, their API key in the sealed secrets table. A
// workspace with no saved connector uses its Settings → Model choice as the
// connector "workspace"; a dev build with no credentials at all uses the mock.

export interface ModelChoice {
  cfg: ConnectorConfig;
  model: string;
  capabilities: Capabilities;
  /** "connector/model", as shown and stored. */
  ref: string;
}

export interface SecretStore {
  secret(name: string): string | undefined;
  setSecret(name: string, value: string | null | undefined): void;
}

const secretName = (id: string) => `connector:${id}`;

export class ConnectorStore {
  constructor(private db: Database, private secrets: SecretStore) {}

  /** Saved connectors, without their keys. */
  list(): (ConnectorConfig & { has_key: boolean })[] {
    return (this.db.query("SELECT id, data FROM connectors ORDER BY id").all() as { id: string; data: string }[]).map((r) => ({
      ...(JSON.parse(r.data) as ConnectorConfig),
      has_key: !!this.secrets.secret(secretName(r.id)),
    }));
  }

  /** A saved connector with its key, for use inside the worker only. */
  get(id: string): ConnectorConfig | undefined {
    const r = this.db.query("SELECT data FROM connectors WHERE id = ?").get(id) as { data: string } | null;
    if (!r) return undefined;
    const cfg = JSON.parse(r.data) as ConnectorConfig;
    const key = this.secrets.secret(secretName(id));
    return key ? { ...cfg, api_key: key } : cfg;
  }

  /** Saves a connector. `api_key`: a string replaces it, null removes it, undefined keeps it. */
  save(cfg: Omit<ConnectorConfig, "api_key"> & { api_key?: string | null }) {
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(cfg.id) || cfg.id === "workspace") throw new HttpError(400, "connector id: lowercase letters, digits and dashes (and not \"workspace\")");
    if (!isPresetId(cfg.type)) throw new HttpError(400, `unknown connector type ${cfg.type}`);
    if (cfg.type === "mock" && !IS_DEV) throw new HttpError(400, "the mock connector is only available in dev builds");
    if (cfg.extra?.machine_login && EDITION !== "personal") throw new HttpError(400, "machine sign-in is only available in the Personal edition");
    const { api_key, ...rest } = cfg;
    this.db.query("INSERT INTO connectors (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").run(cfg.id, JSON.stringify(rest), Date.now());
    if (api_key !== undefined) this.secrets.setSecret(secretName(cfg.id), api_key);
  }

  delete(id: string) {
    this.db.query("DELETE FROM connectors WHERE id = ?").run(id);
    this.secrets.setSecret(secretName(id), null);
  }

  /** Probed capabilities, cached per model; the preset's defaults otherwise. */
  capabilities(cfg: ConnectorConfig, model: string): Capabilities {
    const r = this.db.query("SELECT value FROM kv WHERE key = ?").get(`caps:${cfg.id}/${model}`) as { value: string } | null;
    const base = defaultCapabilities(cfg);
    return r ? { ...base, ...(JSON.parse(r.value) as Partial<Capabilities>), local: base.local } : base;
  }

  saveCapabilities(connector: string, model: string, caps: Partial<Capabilities>) {
    this.db.query("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(`caps:${connector}/${model}`, JSON.stringify(caps), Date.now());
  }
}

/** The connector made from Settings → Model, used until the workspace saves its own. */
export function workspaceConnector(w: Workspace, hostCredentials: boolean): { cfg: ConnectorConfig; model: string } | null {
  if (w.llm.provider === "openai") {
    if (!openaiCredential(w) || !w.llm.openai_model.trim()) return null;
    return {
      cfg: { id: "workspace", type: "openai-compatible", name: "Workspace model", base_url: w.llm.openai_base_url, api_key: w.llm.openai_key || process.env.OPENAI_API_KEY },
      model: w.llm.openai_model.trim(),
    };
  }
  const cred = anthropicCredential(w);
  if (!cred) return null;
  const machine = cred !== "workspace" && EDITION === "personal" && hostCredentials;
  if (cred !== "workspace" && !machine) return null;
  return {
    cfg: { id: "workspace", type: "anthropic", name: "Workspace model", api_key: cred === "workspace" ? w.llm.anthropic_key : undefined, extra: machine ? { machine_login: true } : undefined },
    model: w.llm.anthropic_model,
  };
}

const MOCK: ConnectorConfig = { id: "mock", type: "mock", name: "Mock (dev)" };

export interface PickInput {
  /** Most specific first: the agent's model, the run's, the policy default. Empty strings are skipped. */
  refs: string[];
  localOnly: boolean;
  allowed: string[];
}

/** Resolves "connector/model" (or a bare model on the default connector) under the model policies. */
export function pickModel(w: Workspace, store: ConnectorStore, hostCredentials: boolean, input: PickInput): ModelChoice {
  const ref = input.refs.find((r) => r && r.trim())?.trim() ?? "";
  let cfg: ConnectorConfig | undefined;
  let model = "";
  if (ref) {
    const slash = ref.indexOf("/");
    const id = slash > 0 ? ref.slice(0, slash) : "";
    model = slash > 0 ? ref.slice(slash + 1) : ref;
    if (id === "mock") cfg = IS_DEV ? MOCK : undefined;
    else if (id === "workspace") cfg = workspaceConnector(w, hostCredentials)?.cfg;
    else if (id) cfg = store.get(id);
    else {
      const first = store.list()[0];
      cfg = first ? store.get(first.id) : workspaceConnector(w, hostCredentials)?.cfg;
    }
    if (!cfg) throw new HttpError(400, `no connector "${id || "default"}" for model ${ref}: add it under Connectors → Models`);
  } else {
    const first = store.list()[0];
    const ws = workspaceConnector(w, hostCredentials);
    if (first) {
      cfg = store.get(first.id)!;
      model = cfg.extra?.test_model ?? cfg.extra?.deployment ?? "";
    } else if (ws) {
      cfg = ws.cfg;
      model = ws.model;
    } else if (IS_DEV) {
      cfg = MOCK;
      model = "mock";
    }
    if (!cfg || !model) throw new HttpError(400, "no model set up: add a connector under Connectors → Models, or set a model in Settings → Model");
  }
  if (input.allowed.length && !input.allowed.includes(cfg.id)) throw new HttpError(403, `connector "${cfg.id}" isn't allowed by policy (models.allowed_connectors)`);
  if (input.localOnly && !isLocalConnector(cfg)) throw new HttpError(403, `connector "${cfg.id}" isn't local, and policy allows local models only`);
  return { cfg, model, capabilities: store.capabilities(cfg, model), ref: `${cfg.id}/${model}` };
}

/** The fetch for model and connector calls under the outbound URL policy (checked on every request, after DNS). */
export function outboundFetch(values: Record<string, unknown>): typeof fetch {
  const ranges = (values["guardrails.outbound_private_ranges"] as string[] | undefined) ?? [];
  const allowPrivate = values["guardrails.outbound_allow_private"] === true ? true : ranges.length ? ranges : false;
  return guardedFetch((input, init) => fetch(input, init), { allowPrivate, allowHttp: values["guardrails.outbound_allow_http"] === true });
}
