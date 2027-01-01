// Payload types for a person's own git accounts ("Your git accounts"). Self-contained: no imports.

/**
 * none: not connected. connected. expired: GitHub ended the sign-in, connect again.
 * no_app: the workspace doesn't use a GitHub App of its own. old_app: it does, made before people
 * could connect through it.
 */
export type AccountState = "none" | "connected" | "expired" | "no_app" | "old_app";

export interface GitAccount {
  host: "github";
  host_name: string;
  state: AccountState;
  /** Their login there, once connected (kept when expired). */
  login: string | null;
}

/** One thing corev did with the person's account, when they clicked. */
export interface DoneAsYou {
  what: "approved" | "changes" | "commented" | "replied" | "resolved" | "reopened" | "posted";
  /** corev's ref of the pull request. */
  ref: string;
  /** ms since epoch. */
  at: number;
}

/** GET /api/w/:ws/me/git-accounts */
export interface GitAccountsResponse {
  accounts: GitAccount[];
  recent: DoneAsYou[];
}

/** POST /api/w/:ws/me/git-accounts/github/connect */
export interface ConnectResponse {
  /** GitHub's page that asks the person for their consent. */
  url: string;
  /** ms the link works for. */
  expires_in: number;
}
