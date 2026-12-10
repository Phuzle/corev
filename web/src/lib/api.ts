export type ProviderId = "github" | "gitlab" | "local";
export type Severity = "critical" | "major" | "minor" | "nit";

export interface Meta {
  version: string;
  edition: "personal" | "enterprise";
  copyright: string;
  tenant_word: string;
  config_dir: string | null;
  vault: { mode: "env" | "passphrase" | "file"; locked: boolean; passphrase: boolean; signed_in: boolean };
  anthropic_models: string[];
  efforts: string[];
  workspaces: { id: string; name: string; host_credentials: boolean }[];
}

export interface CapacityValue {
  value: number;
  source: "flag" | "env" | "dashboard" | "default";
  locked_by?: string;
}

export interface Capacity {
  workers: CapacityValue;
  concurrency: CapacityValue;
  sandboxes: CapacityValue;
  usage: { model: { size: number; used: number; waiting: number }; sandbox: { size: number; used: number; waiting: number } };
  workers_alive: { tenant: string; pid: number; jobs: number; inflight: number }[];
}

export interface Workspace {
  id: string;
  name: string;
  /** Personal edition: this workspace may use this computer's gh/glab/ant logins and API key variables. */
  host_credentials: boolean;
  orgs: string[];
  local_repos: string[];
  llm: {
    provider: "anthropic" | "openai";
    anthropic_model: string;
    effort: string;
    openai_model: string;
    openai_base_url: string;
    use_env: boolean;
    instructions: string;
    max_context_chars: number;
    has_anthropic_key: boolean;
    has_openai_key: boolean;
    anthropic_credential: "workspace" | "env" | "profile" | null;
    openai_credential: "workspace" | "env" | null;
  };
  github: {
    actor: "gh" | "token" | "app" | "off";
    host: string;
    gh_user: string;
    has_token: boolean;
    app: { id: number; slug: string; name: string; owner: string; html_url: string } | null;
  };
  gitlab: { actor: "glab" | "token" | "off"; host: string; has_token: boolean };
}

export interface Identity {
  github: { login: string; via: string } | null;
  gitlab: { login: string; via: string } | null;
}

export interface ListInfo {
  provider: ProviderId;
  id: string;
  label: string;
}

export interface ListItem {
  ref: string;
  provider: ProviderId;
  repo: string;
  number: number | null;
  title: string;
  author: string;
  updated: string;
  draft: boolean;
  url: string | null;
}

export interface Preview {
  ref: string;
  provider: ProviderId;
  repo: string;
  number: number | null;
  title: string;
  url: string | null;
  author: string;
  base_label: string;
  head_label: string;
  can_post: boolean;
  additions: number;
  deletions: number;
  files: number;
}

export interface SnippetLine {
  tag: "+" | "-" | " ";
  old: number | null;
  new: number | null;
  text: string;
  hit: boolean;
}

export interface Finding {
  id: string;
  change: number;
  path: string;
  side: "RIGHT" | "LEFT";
  line: number;
  start_line: number;
  severity: Severity;
  category: string;
  title: string;
  body: string;
  suggestion: string;
  inline: boolean;
  snippet: SnippetLine[];
}

export interface JobChange {
  ref: string;
  provider: ProviderId;
  repo: string;
  number: number | null;
  title: string;
  url: string | null;
  author: string;
  base_label: string;
  head_label: string;
  can_post: boolean;
  files: { path: string; status: string; additions: number; deletions: number }[];
  summary: string;
  posted?: { url: string | null; at: number; inline: number; failed: number; by: string };
}

export interface Job {
  id: string;
  ws: string;
  title: string;
  state: "queued" | "fetching" | "reviewing" | "done" | "error";
  created: number;
  finished?: number;
  progress: number;
  model: string;
  usage?: { input_tokens: number; output_tokens: number };
  prompt_chars?: number;
  notes: string[];
  error: string | null;
  changes: JobChange[];
  summary: string;
  findings: Finding[];
}

export interface JobSummary {
  id: string;
  title: string;
  state: Job["state"];
  created: number;
  model: string;
  findings: number;
  refs: string[];
  posted: number;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = unknown>(path: string, init?: { method?: string; body?: unknown; text?: boolean }): Promise<T> {
  const method = init?.method ?? (init?.body !== undefined ? "POST" : "GET");
  const res = await fetch(path, {
    method,
    headers: method === "GET" ? undefined : { "Content-Type": "application/json", "X-Corev": "1" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {}
    // Locked, or the session ran out: the app shows the unlock screen.
    if (res.status === 401 || res.status === 423) dispatchEvent(new Event("corev:locked"));
    throw new ApiError(res.status, msg);
  }
  return (init?.text ? res.text() : res.json()) as Promise<T>;
}

export const ws = (id: string) => `/api/w/${encodeURIComponent(id)}`;

export function shortRef(ref: string) {
  if (ref.startsWith("local:")) {
    const [p, mode] = ref.slice(6).split("::");
    return `${p.split(/[\\/]/).pop()} · ${mode.startsWith("branch") ? "branch" : "uncommitted"}`;
  }
  return ref.replace(/^github\.com\//, "").replace(/^gitlab\.com\//, "");
}

export function ago(t: string | number) {
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString();
}

export const providerName: Record<ProviderId, string> = { github: "GitHub", gitlab: "GitLab", local: "Local git" };
