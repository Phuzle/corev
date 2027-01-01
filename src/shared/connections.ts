// Payload types for the Connections, Settings and System pages (models, git hosts,
// repos, workspace settings, instance). Self-contained like api.ts: no imports,
// no runtime code, so the web build can include it.

// ---- connectors (models)

export interface ConnectorCapabilities {
  tools: boolean;
  json_schema: boolean;
  vision?: boolean;
  local: boolean;
}

export interface PresetField {
  key: "api_version" | "deployment" | "aws_region" | "aws_access_key_id" | "gcp_project" | "gcp_region";
  label: string;
  required: boolean;
  placeholder?: string;
}

export interface ConnectorPreset {
  id: string;
  label: string;
  group: "hosted" | "local" | "claude-cloud";
  adapter: "anthropic" | "openai" | "mock";
  base_url?: string;
  needs_base_url: boolean;
  key: "required" | "optional" | "none";
  key_label?: string;
  local: boolean;
  docs: string;
  capabilities: ConnectorCapabilities;
  models: string;
  default_model?: string;
  static_models?: string[];
  fields?: PresetField[];
  dev_only?: boolean;
}

/** A saved connector as the UI sees it: the key is never sent, only whether one is saved. */
export interface SavedConnector {
  id: string;
  type: string;
  name: string;
  base_url?: string;
  has_key: boolean;
  extra?: Record<string, unknown> & { machine_login?: boolean; test_model?: string; deployment?: string; local?: boolean };
}

export interface ModelPrice {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export interface ConnectorsResponse {
  connectors: SavedConnector[];
  presets: ConnectorPreset[];
  /** Typed by someone here. Keyed by "connector/model", USD per 1M tokens. */
  prices: Record<string, TypedPrice>;
  /** For the models known without asking the connector; the rest come with its models. */
  list_prices: Record<string, ListPrice>;
  price_list: PriceListInfo;
  /** Models without a price, or whose list entry is gone, per connector. */
  prices_to_check: Record<string, number>;
}

/** Without cache prices, those follow the input price. */
export type TypedPrice = Pick<ModelPrice, "input" | "output"> & Partial<ModelPrice>;

/** A price nobody typed. */
export interface ListPrice {
  price: ModelPrice;
  /** OpenRouter's entry; absent for a price corev knows by itself. */
  match?: { id: string; varies?: true; reseller?: true; gone?: number };
}

/** OpenRouter's price list, as the instance has it. */
export interface PriceListInfo {
  on: boolean;
  /** When it was fetched. */
  at: number | null;
  /** Why the last try failed. */
  error: string | null;
  models: number;
}

/** What the Add / Edit form sends. `api_key`: a string replaces it, null removes it, omitted keeps it. */
export interface ConnectorInput {
  type: string;
  name: string;
  base_url?: string;
  api_key?: string | null;
  extra?: Record<string, unknown>;
}

export interface ConnectorTest {
  ok: boolean;
  latency_ms: number;
  models?: number;
  sample?: string[];
  model?: string;
  error?: { code: string; status: number; message: string };
  hint?: string;
}

export interface ConnectorModel {
  id: string;
  name?: string;
  context_window?: number;
  max_output_tokens?: number;
  capabilities: ConnectorCapabilities;
  list_price?: ListPrice | null;
}

export interface ConnectorProbe {
  model: string;
  capabilities: ConnectorCapabilities;
  context_window?: number;
  max_output_tokens?: number;
  checked: "static" | "live";
  latency_ms: number;
  notes: string[];
}

// ---- workspace settings and git hosts

export interface GitHubAppInfo {
  id: number;
  slug: string;
  name: string;
  owner: string;
  html_url: string;
  /** People can connect their own account through it. False: made before corev could do that. */
  people: boolean;
}

/** One repo an installation of the workspace's GitHub App can see. */
export interface GitHubInstallRepo {
  full_name: string;
  private: boolean;
  url: string | null;
  pushed_at: string | null;
  default_branch: string | null;
}

/** One installation of the workspace's GitHub App (an account or org it was installed on). */
export interface GitHubInstallation {
  id: number;
  account: string;
  account_type: "User" | "Organization";
  avatar_url: string | null;
  /** "all": every repo of the account, now and later; "selected": the ones chosen on GitHub. */
  repository_selection: "all" | "selected";
  /** GitHub's page for changing the repos or uninstalling. */
  manage_url: string;
  suspended: boolean;
  repos: GitHubInstallRepo[];
  /** May be more than `repos` when the listing was cut. */
  total_repos: number;
  /** Set when the repos couldn't be read. */
  error?: string;
}

/** GET /api/w/:ws/github/app/installations */
export interface GitHubAppInstallsResponse {
  installations: GitHubInstallation[];
  /** Repos picked for corev ("owner/repo", lower case). Empty: every repo the app can see. */
  picked: string[];
  install_url: string | null;
}

/** GET/POST /api/w/:ws/github/gh-login: the workspace's own `gh auth login --web`. */
export interface GhLoginState {
  /** unavailable: the workspace uses this computer's gh login instead. */
  state: "idle" | "waiting" | "done" | "failed" | "unavailable";
  host?: string;
  /** The one-time device code to type on GitHub. */
  code?: string;
  /** Where to type it, e.g. https://github.com/login/device. */
  url?: string;
  login?: string;
  error?: string;
  started_at?: number;
  expires_at?: number;
}

/** GET/PATCH /api/w/:ws: a workspace's settings without secrets. */
export interface WorkspaceSettings {
  id: string;
  name: string;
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
  github: { actor: "gh" | "token" | "app" | "off"; host: string; gh_user: string; has_token: boolean; app: GitHubAppInfo | null };
  gitlab: { actor: "glab" | "token" | "off"; host: string; has_token: boolean };
}

export interface HostIdentity {
  login: string;
  via: string;
}

export interface IdentityResponse {
  github: HostIdentity | null;
  gitlab: HostIdentity | null;
  gitea?: HostIdentity | null;
  bitbucket?: HostIdentity | null;
  azure?: HostIdentity | null;
}

/** One resolved setting from GET /api/w/:ws/policy. */
export interface ResolvedSetting<T = unknown> {
  value: T;
  source: string;
  locked_by?: { layer: string; scope?: string; by?: string };
}

// ---- system

/** What updates this corev, by how it was installed. */
export interface UpdateInstall {
  kind: "script" | "homebrew" | "scoop" | "docker" | "kubernetes";
  /** A command to copy; for Kubernetes, the image. */
  command: string;
  hint: string;
}

/** GET /api/instance/update: is there a newer corev? */
export interface UpdateInfo {
  current: string;
  enabled: boolean;
  /** Why it can't be turned on here: COREV_UPDATE_URL=off, or not a released build. */
  locked: "env" | "source" | null;
  /** The last check that got an answer. */
  checked_at: number | null;
  /** Why the newest check failed. */
  error: string | null;
  host: string | null;
  available: { version: string; url: string | null; security: boolean; dismissed: boolean; install: UpdateInstall } | null;
}

/** GET /api/instance/info: facts about this corev process. */
export interface InstanceInfo {
  version: string;
  edition: "personal" | "enterprise";
  started_at: number;
  uptime_s: number;
  pid: number;
  platform: string;
  os_release: string;
  arch: string;
  runtime: string;
  rss_bytes: number;
  total_memory_bytes: number;
  data: {
    path: string;
    total_bytes: number;
    free_bytes: number | null;
    parts: { label: string; path: string; bytes: number; note?: string }[];
  };
  /** Where corev runs, detected at startup. On Kubernetes, the pods are a call of their own (shared/kubernetes.ts). */
  deploy: {
    kind: "binary" | "docker" | "kubernetes";
    /** Linux containers: limits from cgroups (null when unlimited or unreadable). */
    container: { hostname: string; memory_limit_bytes: number | null; memory_used_bytes: number | null; cpus: number | null } | null;
  };
  /** Draining: new reviews are refused; `jobs` are the reviews still queued or running. */
  drain: { since: number; by: string; jobs: number } | null;
  /** /metrics: on with COREV_METRICS=1, guarded by a bearer token and/or an address allowlist. */
  metrics: { enabled: boolean; token: boolean; allow: number; tenant_labels: boolean };
  /** The servers corev runs on, with --role=web|worker; empty on one server. The rest of this is about the one that answered. */
  replicas: { id: string; role: string; url: string; version: string; started_at: number; silent_ms: number; draining: boolean; workers: number; jobs: number }[];
  /** Worker exits, restarts and drains from the instance audit log, newest first. */
  restarts: { at: number; action: string; tenant: string | null; actor: string; detail: unknown }[];
}

/** GET /api/instance/database. PostgreSQL (T-03) adds its own backend shape. */
export interface InstanceDatabase {
  backend: "sqlite" | "postgres";
  version: string;
  journal_mode: string;
  control: { path: string; bytes: number; schema: number; migrated_at: number | null };
  /** login: how the worker signs in to PostgreSQL, with a role of its own or corev's (and why); null on SQLite and before its first start. */
  tenants: { id: string; name: string; path: string; bytes: number; login: { mode: "own" | "shared"; reason?: string } | null }[];
}

/** One workspace database's check (system.check). */
export interface TenantDbCheck {
  ok: boolean;
  messages: string[];
  schema: number;
  bytes: number;
}

/** A maintenance action's outcome, per workspace. */
export interface PerTenant<T> {
  tenant: string;
  name: string;
  result?: T;
  error?: string;
}

/** POST /api/instance/system/vacuum */
export interface MaintenanceResult {
  freed_bytes: number;
  control: { before: number; after: number };
  tenants: PerTenant<{ before: number; after: number }>[];
}

/** GET /api/instance/capacity */
export interface CapacityValue {
  value: number;
  source: "flag" | "env" | "dashboard" | "default";
  locked_by?: string;
}

export interface InstanceCapacity {
  workers: CapacityValue;
  concurrency: CapacityValue;
  sandboxes: CapacityValue;
  usage: { model: { size: number; used: number; waiting: number }; sandbox: { size: number; used: number; waiting: number } };
  workers_alive: { tenant: string; pid: number; jobs: number; inflight: number; held?: { model: number; sandbox: number }; started?: number; last_used?: number; background?: string[]; restart_pending?: boolean }[];
}

/** GET /api/instance/audit: newest first. */
export interface InstanceAuditRow {
  id: number;
  at: number;
  tenant: string | null;
  actor: string;
  action: string;
  target: string | null;
  detail: unknown;
  ip: string | null;
}

// ---- repos

export type RepoEffort = "low" | "medium" | "high" | "xhigh" | "max";

export interface RepoTech {
  id: string;
  label: string;
  kind: string;
  /** BrandIcon id, when the product has a mark. */
  brand?: string;
  tags: string[];
  version?: string;
  evidence: string[];
  packages?: string[];
}

export interface RepoLanguageShare {
  id: string;
  files: number;
  share: number;
  bytes?: number;
  byteShare?: number;
}

export interface RepoProfile {
  version: 1;
  files: number;
  bytes?: number;
  languages: RepoLanguageShare[];
  tech: RepoTech[];
  packages: { path: string; name?: string; manifests: string[]; files: number; languages: RepoLanguageShare[]; tech: RepoTech[] }[];
  monorepo?: { kinds: string[] };
  migrations: string[];
  ruleFiles: { path: string; kind: string }[];
  sensitive: { pattern: string; paths: string[] }[];
  /** Left out of GET /repos (the list); present from /repos/setup. */
  dependencies?: string[];
  read?: { files: string[]; skipped: { path: string; why: string }[] };
}

/** The per-repo settings corev applies to each run. */
export interface RepoSetupSettings {
  group?: string;
  effort?: RepoEffort;
  agents: Record<string, boolean>;
  skills: Record<string, boolean>;
  routes: Record<string, { agents: string[]; skills: string[] }>;
  never_send: string[];
  rule_imports: Record<string, { skill: string; paths: string[] }>;
}

interface RepoProposalBase {
  key: string;
  reason: string;
}

export type RepoProposalItem =
  | (RepoProposalBase & { kind: "group"; group: string })
  | (RepoProposalBase & { kind: "effort"; effort: RepoEffort })
  | (RepoProposalBase & { kind: "agent"; agent: string; enabled: boolean })
  | (RepoProposalBase & { kind: "skill"; skill: string })
  | (RepoProposalBase & { kind: "marketplace"; skill: string })
  | (RepoProposalBase & { kind: "route"; folder: string; agents: string[]; skills: string[] })
  | (RepoProposalBase & { kind: "never-send"; pattern: string })
  | (RepoProposalBase & { kind: "import-rules"; path: string; skill: string; paths: string[] });

/** GET /api/w/:ws/repos/setup (and the accept / edit / detect answers): null when nothing was detected yet. */
export interface RepoSetupState {
  key: string;
  profile: RepoProfile;
  base_sha: string;
  detected_at: number;
  setup: RepoSetupSettings;
  /** Keys a person changed; proposals never overwrite them. */
  edited: string[];
  pending: RepoProposalItem[];
  changes: { key: string; change: "added" | "removed"; what: string; id: string; reason: string }[];
}

/** One row of GET /api/w/:ws/repos. */
export interface RepoListItem {
  /** "local:/abs/path" or "github:owner/repo". */
  key: string;
  provider: string;
  name: string;
  /** Local repos: the folder. */
  path: string | null;
  /** The ref to pass to /repos/setup*; null where setup can't be read yet (hosted repos until M5). */
  ref: string | null;
  /** Listed in the workspace's local repos. */
  listed: boolean;
  state: RepoSetupState | null;
}

export interface ReposResponse {
  repos: RepoListItem[];
}
