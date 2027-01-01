import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { HttpError } from "./exec";
import type { OrmDb } from "./store/orm";
import type { TenantStore } from "./store/tenant";
import { assertTenant, tenant } from "./worker/context";

// A workspace's settings as the review code sees them. They live in the tenant's
// own tenant.db: plain settings under kv "workspace", secrets sealed in `secrets`.
// Only a tenant worker can read them (see worker/context.ts).

export { COPYRIGHT, VERSION } from "./edition";
export const DEFAULT_PORT = 4985;
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export const ANTHROPIC_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];

export interface GitHubApp {
  /** The GitHub it lives on: its keys go nowhere else. Absent in apps made before people could sign in. */
  host?: string;
  id: number;
  slug: string;
  name: string;
  owner: string;
  client_id: string;
  pem: string;
  webhook_secret: string;
  /** For people signing in with their own account (src/accounts/); absent in apps made before that. */
  client_secret?: string;
  /** The one address GitHub may send those people back to. */
  user_callback?: string;
  html_url: string;
}

/** A workspace keeps one org's (or one person's) keys, actor and reviews apart from the others. */
export interface Workspace {
  id: string;
  name: string;
  /** Owners (GitHub orgs/users, GitLab groups) this workspace may touch. Empty: any. */
  orgs: string[];
  llm: {
    provider: "anthropic" | "openai";
    anthropic_model: string;
    effort: (typeof EFFORTS)[number];
    openai_model: string;
    openai_base_url: string;
    anthropic_key?: string;
    openai_key?: string;
    /** Fall back to ANTHROPIC_API_KEY / OPENAI_API_KEY / `ant auth login` when no key is saved here. */
    use_env: boolean;
    instructions: string;
    max_context_chars: number;
  };
  github: {
    /** gh: a `gh` login. token: a pasted token. app: your own GitHub App. off: no GitHub. */
    actor: "gh" | "token" | "app" | "off";
    host: string;
    gh_user: string;
    token?: string;
    app?: GitHubApp;
  };
  gitlab: {
    /** glab: a `glab` login. token: a pasted token. off: no GitLab. */
    actor: "glab" | "token" | "off";
    host: string;
    token?: string;
  };
  local_repos: string[];
}

export function newWorkspace(name: string, id: string): Workspace {
  return {
    id,
    name,
    orgs: [],
    llm: {
      provider: "anthropic",
      anthropic_model: "claude-opus-5-5",
      effort: "high",
      openai_model: "",
      openai_base_url: "https://api.openai.com/v1",
      use_env: true,
      instructions: "",
      max_context_chars: 400_000,
    },
    github: { actor: "gh", host: "github.com", gh_user: "" },
    gitlab: { actor: "glab", host: "gitlab.com" },
    local_repos: [],
  };
}

// Where each secret field lives in the `secrets` table.
const SECRETS = {
  "llm.anthropic_key": [(w: Workspace) => w.llm.anthropic_key, (w: Workspace, v?: string) => (w.llm.anthropic_key = v)],
  "llm.openai_key": [(w: Workspace) => w.llm.openai_key, (w: Workspace, v?: string) => (w.llm.openai_key = v)],
  "github.token": [(w: Workspace) => w.github.token, (w: Workspace, v?: string) => (w.github.token = v)],
  "github.app.pem": [(w: Workspace) => w.github.app?.pem, (w: Workspace, v?: string) => w.github.app && (w.github.app.pem = v ?? "")],
  "github.app.webhook_secret": [(w: Workspace) => w.github.app?.webhook_secret, (w: Workspace, v?: string) => w.github.app && (w.github.app.webhook_secret = v ?? "")],
  "github.app.client_secret": [(w: Workspace) => w.github.app?.client_secret, (w: Workspace, v?: string) => w.github.app && (w.github.app.client_secret = v)],
  "gitlab.token": [(w: Workspace) => w.gitlab.token, (w: Workspace, v?: string) => (w.gitlab.token = v)],
} as const satisfies Record<string, readonly [(w: Workspace) => string | undefined, (w: Workspace, v?: string) => unknown]>;

/** Reads a workspace from a tenant store (used by the worker and by the one-time import). */
export async function readWorkspace(store: TenantStore, fallbackName = store.id, db?: OrmDb): Promise<Workspace> {
  const saved = await store.get<Workspace>("workspace", db);
  const d = newWorkspace(saved?.name ?? fallbackName, store.id);
  const w: Workspace = saved
    ? { ...d, ...saved, id: store.id, llm: { ...d.llm, ...saved.llm }, github: { ...d.github, ...saved.github }, gitlab: { ...d.gitlab, ...saved.gitlab } }
    : d;
  for (const [name, [, set]] of Object.entries(SECRETS)) {
    const v = await store.secret(name, db);
    if (v !== undefined) set(w, v);
  }
  return w;
}

export async function writeWorkspace(store: TenantStore, w: Workspace, db?: OrmDb): Promise<void> {
  const plain: Workspace = structuredClone(w);
  for (const [name, [get, set]] of Object.entries(SECRETS)) {
    await store.setSecret(name, get(w) || null, db);
    set(plain, undefined);
  }
  if (plain.github.app) {
    delete (plain.github.app as Partial<GitHubApp>).pem;
    delete (plain.github.app as Partial<GitHubApp>).webhook_secret;
    delete plain.github.app.client_secret;
  }
  await store.set("workspace", { ...plain, id: store.id }, db);
}

export function getWorkspace(id: string): Promise<Workspace> {
  assertTenant(id);
  return readWorkspace(tenant().store);
}

export function updateWorkspace(id: string, fn: (w: Workspace) => void): Promise<Workspace> {
  assertTenant(id);
  const store = tenant().store;
  return store.orm.tx(async (db) => {
    const w = await readWorkspace(store, store.id, db);
    fn(w);
    await writeWorkspace(store, w, db);
    return w;
  });
}

/** Throws unless `owner` is allowed in this workspace. */
export function checkScope(w: Workspace, owner: string) {
  if (!w.orgs.length) return;
  const o = owner.toLowerCase();
  if (!w.orgs.some((x) => o === x.toLowerCase() || o.startsWith(x.toLowerCase() + "/"))) {
    throw new HttpError(403, `${owner} is outside workspace "${w.name}" (allowed: ${w.orgs.join(", ")})`);
  }
}

/** `ant auth login` keeps profiles under <config dir>/configs; an empty folder doesn't count. */
function hasAnthropicProfile(): boolean {
  const dir = process.env.ANTHROPIC_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(process.env.HOME ?? "", ".config"), "anthropic");
  try {
    return existsSync(join(dir, "active_config")) || readdirSync(join(dir, "configs")).some((f) => f.endsWith(".json"));
  } catch {
    return false;
  }
}

export function anthropicCredential(w: Workspace): "workspace" | "env" | "profile" | null {
  if (w.llm.anthropic_key) return "workspace";
  if (!w.llm.use_env) return null;
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return "env";
  if (hasAnthropicProfile()) return "profile";
  return null;
}

export function openaiCredential(w: Workspace): "workspace" | "env" | null {
  if (w.llm.openai_key) return "workspace";
  if (w.llm.use_env && process.env.OPENAI_API_KEY) return "env";
  return null;
}

/** What the UI may see: never keys, tokens or private keys. */
export function publicWorkspace(w: Workspace) {
  const { anthropic_key, openai_key, ...llm } = w.llm;
  const { token: ghToken, app, ...github } = w.github;
  const { token: glToken, ...gitlab } = w.gitlab;
  return {
    ...w,
    llm: { ...llm, has_anthropic_key: !!anthropic_key, has_openai_key: !!openai_key, anthropic_credential: anthropicCredential(w), openai_credential: openaiCredential(w) },
    github: { ...github, has_token: !!ghToken, app: app ? { id: app.id, slug: app.slug, name: app.name, owner: app.owner, html_url: app.html_url, people: !!app.client_secret && !!app.user_callback && app.host === w.github.host } : null },
    gitlab: { ...gitlab, has_token: !!glToken },
  };
}

/** Applies a settings change from the UI. Secrets can be replaced or cleared, never read. */
export function applyPatch(w: Workspace, b: any) {
  if (typeof b.name === "string" && b.name.trim()) w.name = b.name.trim().slice(0, 40);
  if (Array.isArray(b.orgs)) w.orgs = b.orgs.map((s: unknown) => String(s).trim()).filter(Boolean);
  if (Array.isArray(b.local_repos)) w.local_repos = b.local_repos.map(String);
  const l = b.llm ?? {};
  if (l.provider === "anthropic" || l.provider === "openai") w.llm.provider = l.provider;
  if (typeof l.anthropic_model === "string" && l.anthropic_model.trim()) w.llm.anthropic_model = l.anthropic_model.trim();
  if (EFFORTS.includes(l.effort)) w.llm.effort = l.effort;
  if (typeof l.openai_model === "string") w.llm.openai_model = l.openai_model.trim();
  if (typeof l.openai_base_url === "string") w.llm.openai_base_url = l.openai_base_url.trim();
  if (typeof l.instructions === "string") w.llm.instructions = l.instructions;
  if (typeof l.use_env === "boolean") w.llm.use_env = l.use_env;
  if (l.max_context_chars !== undefined) {
    const n = Number(l.max_context_chars);
    if (!Number.isFinite(n) || n < 20_000) throw new HttpError(400, "the context budget must be at least 20,000 characters");
    w.llm.max_context_chars = Math.round(n);
  }
  if (typeof l.anthropic_key === "string" && l.anthropic_key.trim()) w.llm.anthropic_key = l.anthropic_key.trim();
  if (typeof l.openai_key === "string" && l.openai_key.trim()) w.llm.openai_key = l.openai_key.trim();
  if (l.clear_anthropic_key) delete w.llm.anthropic_key;
  if (l.clear_openai_key) delete w.llm.openai_key;
  const g = b.github ?? {};
  if (["gh", "token", "app", "off"].includes(g.actor)) {
    if (g.actor === "app" && !w.github.app) throw new HttpError(400, "create the GitHub App first");
    w.github.actor = g.actor;
  }
  // An app made before corev noted its host stays tied to the one it was made on.
  if (w.github.app && !w.github.app.host) w.github.app.host = w.github.host;
  if (typeof g.host === "string" && /^[a-z0-9.-]+$/i.test(g.host.trim())) w.github.host = g.host.trim().toLowerCase();
  if (typeof g.gh_user === "string") w.github.gh_user = g.gh_user.trim();
  if (typeof g.token === "string" && g.token.trim()) w.github.token = g.token.trim();
  if (g.clear_token) delete w.github.token;
  const gl = b.gitlab ?? {};
  if (["glab", "token", "off"].includes(gl.actor)) w.gitlab.actor = gl.actor;
  if (typeof gl.host === "string" && /^[a-z0-9.-]+$/i.test(gl.host.trim())) w.gitlab.host = gl.host.trim().toLowerCase();
  if (typeof gl.token === "string" && gl.token.trim()) w.gitlab.token = gl.token.trim();
  if (gl.clear_token) delete w.gitlab.token;
}
