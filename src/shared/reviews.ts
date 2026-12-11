// Payloads the reviews pages read that src/shared/api.ts doesn't cover yet.
// Self-contained like api.ts: no imports, no runtime code.

export type ListProvider = "github" | "gitlab" | "local";

/** GET /api/w/:ws/lists */
export interface ListInfo {
  provider: ListProvider;
  id: string;
  label: string;
}

/** GET /api/w/:ws/list/:provider/:list */
export interface ListItem {
  ref: string;
  provider: ListProvider;
  repo: string;
  number: number | null;
  title: string;
  author: string;
  updated: string;
  draft: boolean;
  url: string | null;
}

/** POST /api/w/:ws/preview */
export interface ChangePreview {
  ref: string;
  provider: ListProvider;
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

/** GET /api/w/:ws/identity */
export interface Identity {
  github: { login: string; via: string } | null;
  gitlab: { login: string; via: string } | null;
  gitea?: { login: string; via: string } | null;
  bitbucket?: { login: string; via: string } | null;
  azure?: { login: string; via: string } | null;
}

/** One resolved setting from GET /api/w/:ws/policy. `locked_by` names the layer that locked it. */
export interface PolicyEntry<T = unknown> {
  value: T;
  source: string;
  locked_by?: { layer: string; scope?: string; by?: string };
}

export type ResolvedPolicy = Record<string, PolicyEntry | undefined>;

/** GET /api/w/:ws/reviews/:id/diff */
export interface ReviewDiff {
  change: number;
  diff: string;
}
