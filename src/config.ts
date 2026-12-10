import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { HttpError } from "./exec";

export const VERSION = process.env.COREV_BUILD_VERSION ?? "0.0.0-dev";
export const COPYRIGHT = `© ${process.env.COREV_BUILD_YEAR ?? "2026"} Phuzle Labs`;
export const DEFAULT_PORT = 4985;

/** ~/.config/corev, or $COREV_HOME, $XDG_CONFIG_HOME/corev, %APPDATA%\corev. */
export function configDir(): string {
  if (process.env.COREV_HOME) return process.env.COREV_HOME;
  if (process.platform === "win32" && process.env.APPDATA) return join(process.env.APPDATA, "corev");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "corev");
}

export const paths = {
  get dir() { return configDir(); },
  get config() { return join(configDir(), "config.json"); },
  reviews(ws: string) { return join(configDir(), "reviews", ws); },
  get pid() { return join(configDir(), "corev.pid"); },
  get log() { return join(configDir(), "corev.log"); },
};

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export const ANTHROPIC_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];

export interface GitHubApp {
  id: number;
  slug: string;
  name: string;
  owner: string;
  client_id: string;
  pem: string;
  webhook_secret: string;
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
    /** gh: your `gh` login. token: a pasted token. app: your own GitHub App. off: no GitHub. */
    actor: "gh" | "token" | "app" | "off";
    host: string;
    gh_user: string;
    token?: string;
    app?: GitHubApp;
  };
  gitlab: {
    /** glab: your `glab` login. token: a pasted token. off: no GitLab. */
    actor: "glab" | "token" | "off";
    host: string;
    token?: string;
  };
  local_repos: string[];
}

export interface Config {
  workspaces: Workspace[];
}

export function newWorkspace(name: string, id?: string): Workspace {
  return {
    id: id ?? (slug(name) || "ws") + "-" + Math.random().toString(36).slice(2, 6),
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

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24);
}

let cache: Config | null = null;

export function loadConfig(): Config {
  if (cache) return cache;
  let c: Config;
  try {
    c = JSON.parse(readFileSync(paths.config, "utf8"));
  } catch {
    c = { workspaces: [] };
  }
  if (!c.workspaces?.length) c.workspaces = [newWorkspace("Personal", "personal")];
  // Fill fields added in later versions.
  c.workspaces = c.workspaces.map((w) => {
    const d = newWorkspace(w.name, w.id);
    return { ...d, ...w, llm: { ...d.llm, ...w.llm }, github: { ...d.github, ...w.github }, gitlab: { ...d.gitlab, ...w.gitlab } };
  });
  cache = c;
  return c;
}

/** Written 0600: the file holds API keys and GitHub App private keys. */
export function saveConfig(c: Config) {
  mkdirSync(paths.dir, { recursive: true });
  if (process.platform !== "win32") chmodSync(paths.dir, 0o700);
  const tmp = paths.config + ".tmp";
  writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
  renameSync(tmp, paths.config);
  if (process.platform !== "win32") chmodSync(paths.config, 0o600);
  cache = c;
}

export function getWorkspace(id: string): Workspace {
  const w = loadConfig().workspaces.find((x) => x.id === id);
  if (!w) throw new HttpError(404, `no workspace "${id}"`);
  return w;
}

export function updateWorkspace(id: string, fn: (w: Workspace) => void): Workspace {
  const c = loadConfig();
  const w = c.workspaces.find((x) => x.id === id);
  if (!w) throw new HttpError(404, `no workspace "${id}"`);
  fn(w);
  saveConfig(c);
  return w;
}

/** Throws unless `owner` is allowed in this workspace. */
export function checkScope(w: Workspace, owner: string) {
  if (!w.orgs.length) return;
  const o = owner.toLowerCase();
  if (!w.orgs.some((x) => o === x.toLowerCase() || o.startsWith(x.toLowerCase() + "/"))) {
    throw new HttpError(403, `${owner} is outside workspace "${w.name}" (allowed: ${w.orgs.join(", ")})`);
  }
}

export function anthropicCredential(w: Workspace): "workspace" | "env" | "profile" | null {
  if (w.llm.anthropic_key) return "workspace";
  if (!w.llm.use_env) return null;
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return "env";
  // `ant auth login` keeps a profile that the SDK finds on its own.
  if (existsSync(join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "anthropic"))) return "profile";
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
    github: { ...github, has_token: !!ghToken, app: app ? { id: app.id, slug: app.slug, name: app.name, owner: app.owner, html_url: app.html_url } : null },
    gitlab: { ...gitlab, has_token: !!glToken },
  };
}

export function meta() {
  return { version: VERSION, config_dir: paths.dir, anthropic_models: ANTHROPIC_MODELS, efforts: EFFORTS };
}
