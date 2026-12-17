import type { Database } from "bun:sqlite";
import { anthropicCredential, openaiCredential, type Workspace } from "../config";
import { type Capabilities, type ConnectorConfig, defaultCapabilities, isLocalConnector, isPresetId } from "../connectors";
import { EDITION, IS_DEV } from "../edition";
import { HttpError } from "../exec";
import { guardedFetch } from "../policy/outbound";
import { asc, eq, like } from "drizzle-orm";
import { type Orm, type TenantTables, tenantOrm, upsertKeyed } from "../store/orm";

// Which connector and model an agent runs on. Saved connectors live in the
// tenant's `connectors` table, their API key in the sealed secrets table. A
// workspace with no saved connector uses the key and model `corev key` saved as the
// connector "workspace"; a dev build with no credentials at all uses the mock.

export interface ModelChoice {
  cfg: ConnectorConfig;
  model: string;
  capabilities: Capabilities;
  /** "connector/model", as shown and stored. */
  ref: string;
}

type Awaitable<T> = T | Promise<T>;

export interface SecretStore {
  secret(name: string): Awaitable<string | undefined>;
  setSecret(name: string, value: string | null | undefined): Awaitable<void>;
}

const secretName = (id: string) => `connector:${id}`;
const capsKey = (connector: string, model: string) => `caps:${connector}/${model}`;

/** Connectors as one run sees them, read once: the engine picks models synchronously. */
export interface ConnectorView {
  list(): ConnectorConfig[];
  get(id: string): ConnectorConfig | undefined;
  capabilities(cfg: ConnectorConfig, model: string): Capabilities;
}

export class ConnectorStore {
  private o: Orm<TenantTables>;
  constructor(
    db: Database | Orm<TenantTables>,
    private secrets: SecretStore,
  ) {
    this.o = tenantOrm(db);
  }

  private async rows(): Promise<ConnectorConfig[]> {
    const { db, t } = this.o;
    return (await db.select({ data: t.connectors.data }).from(t.connectors).orderBy(asc(t.connectors.id))).map((r) => JSON.parse(r.data) as ConnectorConfig);
  }

  /** Saved connectors, without their keys. */
  async list(): Promise<(ConnectorConfig & { has_key: boolean })[]> {
    const out: (ConnectorConfig & { has_key: boolean })[] = [];
    for (const cfg of await this.rows()) out.push({ ...cfg, has_key: !!(await this.secrets.secret(secretName(cfg.id))) });
    return out;
  }

  /** A saved connector with its key, for use inside the worker only. */
  async get(id: string): Promise<ConnectorConfig | undefined> {
    const { db, t } = this.o;
    const [r] = await db.select({ data: t.connectors.data }).from(t.connectors).where(eq(t.connectors.id, id));
    if (!r) return undefined;
    const cfg = JSON.parse(r.data) as ConnectorConfig;
    const key = await this.secrets.secret(secretName(id));
    return key ? { ...cfg, api_key: key } : cfg;
  }

  /** Saves a connector. `api_key`: a string replaces it, null removes it, undefined keeps it. */
  async save(cfg: Omit<ConnectorConfig, "api_key"> & { api_key?: string | null }) {
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(cfg.id) || cfg.id === "workspace") throw new HttpError(400, "connector id: lowercase letters, digits and dashes (and not \"workspace\")");
    if (!isPresetId(cfg.type)) throw new HttpError(400, `unknown connector type ${cfg.type}`);
    if (cfg.type === "mock" && !IS_DEV) throw new HttpError(400, "the mock connector is only available in dev builds");
    if (cfg.extra?.machine_login && EDITION !== "personal") throw new HttpError(400, "machine sign-in is only available in the Personal edition");
    const { api_key, ...rest } = cfg;
    await upsertKeyed(this.o, this.o.t.connectors, cfg.id, rest);
    if (api_key !== undefined) await this.secrets.setSecret(secretName(cfg.id), api_key);
  }

  async delete(id: string) {
    const { db, t } = this.o;
    await db.delete(t.connectors).where(eq(t.connectors.id, id));
    await this.secrets.setSecret(secretName(id), null);
  }

  /** Probed capabilities, cached per model; the preset's defaults otherwise. */
  async capabilities(cfg: ConnectorConfig, model: string): Promise<Capabilities> {
    const { db, t } = this.o;
    const [r] = await db.select({ value: t.kv.value }).from(t.kv).where(eq(t.kv.key, capsKey(cfg.id, model)));
    return withCaps(cfg, r ? (JSON.parse(r.value) as Partial<Capabilities>) : undefined);
  }

  async saveCapabilities(connector: string, model: string, caps: Partial<Capabilities>) {
    const { db, t } = this.o;
    const row = { key: capsKey(connector, model), value: JSON.stringify(caps), updated_at: Date.now() };
    await db.insert(t.kv).values(row).onConflictDoUpdate({ target: t.kv.key, set: { value: row.value, updated_at: row.updated_at } });
  }

  /** Every saved connector with its key, and the probed capabilities, for one run. */
  async view(): Promise<ConnectorView> {
    const cfgs: ConnectorConfig[] = [];
    for (const cfg of await this.rows()) {
      const key = await this.secrets.secret(secretName(cfg.id));
      cfgs.push(key ? { ...cfg, api_key: key } : cfg);
    }
    const { db, t } = this.o;
    const caps = new Map<string, Partial<Capabilities>>();
    for (const r of await db.select({ key: t.kv.key, value: t.kv.value }).from(t.kv).where(like(t.kv.key, "caps:%"))) {
      try {
        caps.set(r.key, JSON.parse(r.value) as Partial<Capabilities>);
      } catch {}
    }
    return {
      list: () => cfgs,
      get: (id) => cfgs.find((c) => c.id === id),
      capabilities: (cfg, model) => withCaps(cfg, caps.get(capsKey(cfg.id, model))),
    };
  }
}

/** The preset's defaults with probed values on top; "local" always comes from the preset. */
function withCaps(cfg: ConnectorConfig, probed: Partial<Capabilities> | undefined): Capabilities {
  const base = defaultCapabilities(cfg);
  return probed ? { ...base, ...probed, local: base.local } : base;
}

/** The connector made from what `corev key` saved, used until the workspace saves its own. */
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
export function pickModel(w: Workspace, store: ConnectorView, hostCredentials: boolean, input: PickInput): ModelChoice {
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
