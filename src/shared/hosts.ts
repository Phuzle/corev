// Payload types for git host accounts on the v2 hosts (Gitea / Forgejo, Bitbucket,
// Azure DevOps). Self-contained: no imports, so the web build can include it.

export type V2HostKind = "gitea" | "bitbucket" | "azure";

/** A saved account as the UI sees it: the token or password is never sent, only whether one is saved. */
export interface HostAccountView {
  id: string;
  kind: V2HostKind;
  /** e.g. "codeberg.org", "git.example.com:3000", "bitbucket.org", "dev.azure.com". */
  host: string;
  /** API base / server URL / organization URL, when set. */
  api_base: string | null;
  label: string;
  auth: "token" | "basic";
  /** For basic auth. */
  username: string | null;
  has_secret: boolean;
  created_at: number;
  updated_at: number;
  /** The last Test (or the check made when the account was saved). */
  checked: HostCheck | null;
}

export interface HostCheck {
  at: number;
  ok: boolean;
  login: string | null;
  via: string | null;
  error: string | null;
}

/** POST /hosts (add) and PATCH /hosts/:id (edit). `secret` is the token or password; omit it to keep the saved one. */
export interface HostAccountInput {
  kind: V2HostKind;
  host: string;
  api_base?: string | null;
  label?: string;
  auth: "token" | "basic";
  username?: string | null;
  secret?: string;
}

export interface HostKindInfo {
  kind: V2HostKind;
  name: string;
  /** Public hosts corev knows without an account. */
  hosts: { host: string; label: string }[];
  /** What the optional API base field is called for this host. */
  api_base_label: string;
  api_base_placeholder: string;
  api_base_help: string;
  token_label: string;
  token_help: string;
  basic_user_label: string;
  basic_secret_label: string;
  basic_help: string;
  /** Example PR links and short forms. */
  examples: string[];
}

export interface HostAccountsResponse {
  accounts: HostAccountView[];
  kinds: HostKindInfo[];
}

export const HOST_KINDS: HostKindInfo[] = [
  {
    kind: "gitea",
    name: "Gitea / Forgejo",
    hosts: [{ host: "codeberg.org", label: "Codeberg" }],
    api_base_label: "API base",
    api_base_placeholder: "https://git.example.com/api/v1",
    api_base_help: "Only when it isn't https://<host>/api/v1: plain http, another port, or a sub-path install.",
    token_label: "Access token",
    token_help: "Settings → Applications → Generate token, with read:user, read:issue, read:repository and write:repository.",
    basic_user_label: "User name",
    basic_secret_label: "Password or token",
    basic_help: "Basic auth with your user name. A token is better: you can scope and revoke it.",
    examples: ["https://codeberg.org/owner/repo/pulls/12", "codeberg.org/owner/repo#12"],
  },
  {
    kind: "bitbucket",
    name: "Bitbucket",
    hosts: [{ host: "bitbucket.org", label: "Bitbucket Cloud" }],
    api_base_label: "Server URL",
    api_base_placeholder: "https://bitbucket.example.com",
    api_base_help: "Bitbucket Data Center only: the server's base URL. Leave empty for Bitbucket Cloud.",
    token_label: "Access token",
    token_help: "Cloud: a workspace, project or repository access token with Pull requests: Write. Data Center: an HTTP access token.",
    basic_user_label: "Email or user name",
    basic_secret_label: "API token or app password",
    basic_help: "Cloud: your Atlassian email and an API token (or user name and app password). Data Center: user name and password or token.",
    examples: ["https://bitbucket.org/workspace/repo/pull-requests/7", "https://git.example.com/projects/KEY/repos/repo/pull-requests/7"],
  },
  {
    kind: "azure",
    name: "Azure DevOps",
    hosts: [{ host: "dev.azure.com", label: "Azure DevOps Services" }],
    api_base_label: "Organization URL",
    api_base_placeholder: "https://dev.azure.com/your-org",
    api_base_help: "Needed for the review lists and to tell organizations apart. Azure DevOps Server: the collection URL.",
    token_label: "Personal access token",
    token_help: "Code (Read & write). Add User Profile (Read) if you leave the organization URL empty.",
    basic_user_label: "User name",
    basic_secret_label: "Password",
    basic_help: "Azure DevOps Server with basic auth turned on. Services takes a personal access token only.",
    examples: ["https://dev.azure.com/org/project/_git/repo/pullrequest/42", "dev.azure.com/org/project/repo#42"],
  },
];
