// Third-party skill sources (T-18): what the API sends and takes. Shared by the server
// (src/skills/sources, src/api/skill-sources.ts, src/enterprise/instance/skill-sources.ts) and the page.

export type SourceType = "git" | "server";
/** git: none, account (a connected git account), token (https), deploy-key (ssh). server: none, bearer, basic, header. */
export type SourceAuth = "none" | "account" | "token" | "deploy-key" | "bearer" | "basic" | "header";
export type SourcesPolicy = "any" | "approved" | "marketplace";
export type RefKind = "branch" | "tag" | "commit";

/** Where a check stands. Derived from the row, never stored as a flag. */
export type SourceStatus = { state: "unchecked" } | { state: "ok"; at: number } | { state: "error"; at: number; error: string };

export interface SourceView {
  id: string;
  /** workspace: the workspace's own; instance: offered by the instance admin (Enterprise), read-only here. */
  scope: "workspace" | "instance";
  name: string;
  type: SourceType;
  url: string;
  host: string;
  ref: string | null;
  subfolder: string | null;
  auth: SourceAuth;
  /** basic: the user name; header: the header's name; account: the account's id. Never the secret. Null for an instance source. */
  auth_user: string | null;
  has_secret: boolean;
  ca: boolean;
  host_keys: { type: string; fingerprint: string }[];
  approved: boolean;
  /** Allowed by skills.sources right now. */
  allowed: boolean;
  pin: string | null;
  ref_kind: RefKind | null;
  status: SourceStatus;
  /** What its last fetch left out, and why. */
  problems: string[];
  installed: number;
  updates: number;
  created_at: number;
  created_by: string | null;
}

export interface SourceInput {
  name: string;
  type: SourceType;
  url: string;
  ref?: string | null;
  subfolder?: string | null;
  auth?: SourceAuth;
  /** basic: user name; header: header name; token: an optional user name for git; account: the account's id. */
  auth_user?: string | null;
  /** token, password, header value, or a deploy key's private half. Sealed, never returned. */
  secret?: string | null;
  ca?: string | null;
  /** ssh: the known_hosts lines someone compared and trusted (from host-keys). */
  host_key?: string | null;
  /** deploy-key: a key made by deploy-key before the source existed, instead of a pasted one. */
  key_id?: string | null;
}

/** What a Test found before a source is saved. */
export interface SourceTest {
  pin: string;
  ref_kind: RefKind | null;
  skills: string[];
  errors: string[];
}

export interface HostKey {
  type: string;
  fingerprint: string;
  line: string;
}

/** A git account the workspace connected (GitHub, GitLab, or one on Connectors → Git hosts). */
export interface GitAccount {
  /** github, gitlab, or host:<id>. */
  id: string;
  label: string;
  kind: "github" | "gitlab" | "gitea" | "bitbucket" | "azure";
  /** host[:port], where its token may go. */
  host: string;
}

export type FindingLevel = "info" | "warn" | "block";

export interface Finding {
  level: FindingLevel;
  path: string;
  message: string;
}

/** Where the model check stands. Its own states, so "not run" and "ran, found nothing" never look alike. */
export type ModelCheck =
  | { state: "skipped"; why: string }
  /** unchecked: files the model didn't read, all or in part. Missing on reviews stored before it was added. */
  | { state: "done"; model: string; summary: string; findings: Finding[]; truncated: boolean; unchecked?: Unchecked[] }
  | { state: "failed"; model: string; error: string };

/** A file the model check didn't read: a never-send path, or cut to fit the prompt (it and every file after it). */
export interface Unchecked {
  path: string;
  why: "never-send" | "cut";
}

export interface InstallReview {
  /** The static checks. */
  findings: Finding[];
  model: ModelCheck;
}

/** Whether the model check left part of the skill unread. An old review that was cut counts. */
export const partlyChecked = (m: ModelCheck) => m.state === "done" && ((m.unchecked?.length ?? 0) > 0 || m.truncated);

/** Whether a review needs a second look before the skill is turned on: anything flagged, unread or not checked by a model. */
export const reviewFlags = (r: InstallReview | null) => !r || r.model.state !== "done" || partlyChecked(r.model) || [...r.findings, ...r.model.findings].some((f) => f.level !== "info");

/** A skill a source offers. */
export interface Offer {
  name: string;
  ref: string;
  path: string;
  description: string;
  licence: string | null;
  author: string | null;
  /** The publisher the repo's or server's index.json files it under, unverified; null when there's none. */
  publisher: string | null;
  checksum: string;
  /** A server's whole-number version; null for git. */
  version: number | null;
  /** metadata.category in SKILL.md, else the index's; null when neither says. The publisher's word, shown as text. */
  category: string | null;
  /** Language ids (src/engine/languages.ts) from SKILL.md, else the index's. */
  languages: string[];
  /** What the source's index.json says of it. A revoked skill is listed without files and can't be installed. */
  status: "active" | "deprecated" | "revoked";
  /** The index's reason for that status. */
  reason: string | null;
  /** Its files and their sizes, without the text. */
  files: { path: string; bytes: number }[];
}

/** An offer as a preview shows it, with how it compares to the installed copy. */
export interface Offered extends Omit<Offer, "files" | "category" | "languages" | "status" | "reason"> {
  installed: "no" | "same" | "different";
  /** The static checks. */
  findings: Finding[];
}

/** What each source offered at its last fetch, for Browse. Nothing is fetched to show it. */
export interface SourceOffers {
  source_id: string;
  source: string;
  pin: string | null;
  offers: (Offer & { installed: "no" | "same" | "different" })[];
}

/** The install review of skills picked from a source or an import, before anything is saved. */
export interface ReviewedOffer {
  name: string;
  ref: string;
  path: string;
  version: number | null;
  licence: string | null;
  author: string | null;
  publisher: string | null;
  checksum: string;
  files: { path: string; bytes: number }[];
  review: InstallReview;
}

/** The text of every file of one reviewed skill, for the checksum the review showed. */
export interface ReviewedFiles {
  checksum: string;
  files: { path: string; text: string }[];
}

/** When a skill's SKILL.md says it attaches, for its page in the marketplace. */
export interface SkillFacts {
  description: string;
  kind: "review" | "language";
  default: "auto" | "on" | "off";
  languages: string[];
  paths: string[];
  agents: string[];
}

/** One marketplace skill's whole text, for exactly the checksum asked for. */
export interface MarketSkillText extends ReviewedFiles {
  /** The installed copy, the waiting update's, or a fetch of the source. */
  from: "installed" | "update" | "source";
  /** Null when its SKILL.md doesn't read as a skill any more. */
  facts: SkillFacts | null;
}

export interface InstallReviewResponse {
  pin: string;
  ref_kind: RefKind | null;
  skills: ReviewedOffer[];
}

export type ImportKind = "zip" | "folder" | "url" | "git";

/** A skill in a one-time import, as its preview shows it. */
export interface ImportOffer {
  name: string;
  path: string;
  description: string;
  licence: string | null;
  author: string | null;
  checksum: string;
  /** builtin: refused; tenant: a skill of that name exists (replace to overwrite); same: already imported as is. */
  exists: "no" | "builtin" | "tenant" | "same";
  findings: Finding[];
}

export interface ImportPreview {
  label: string;
  pin: string;
  skills: ImportOffer[];
  errors: string[];
}

/** Where an installed third-party skill came from. */
export interface InstallInfo {
  ref: string;
  source: string | null;
  source_id: string | null;
  kind: string;
  pin: string;
  checksum: string;
  installed_at: number;
  version: number;
  licence: string | null;
  author: string | null;
  approved: boolean;
  review: InstallReview | null;
}

export type FileChange = { path: string; change: "added"; after: string } | { path: string; change: "removed"; before: string } | { path: string; change: "changed"; before: string; after: string };

export interface UpdateView {
  ref: string;
  from: { pin: string; version: number; checksum: string };
  to: { pin: string; version: number; checksum: string };
  moved: { tag: string; was: string; now: string } | null;
  changes: FileChange[];
  review: InstallReview | null;
  found_at: number;
}

/** An instance-wide source as a worker sees it: no secret, no sign-in details. */
export interface InstanceSourceInfo {
  id: string;
  name: string;
  type: SourceType;
  url: string;
  ref: string | null;
  subfolder: string | null;
  signed_in: boolean;
  pin: string | null;
  ref_kind: RefKind | null;
  status: SourceStatus;
  created_at: number;
  /** What it offered at its last fetch, without file text. */
  offers: Offer[];
  /** What that fetch left out, and why. */
  errors: string[];
}

/** An instance source as the instance admin sees it. */
export interface InstanceSourceView extends InstanceSourceInfo {
  host: string;
  auth: SourceAuth;
  /** basic: the user name; header: the header's name. Never the secret. */
  auth_user: string | null;
  ca: boolean;
  host_keys: { type: string; fingerprint: string }[];
  created_by: string | null;
}

/** Host part of an https or ssh URL: git@github.acme.dev:platform/x.git → github.acme.dev */
export function urlHost(url: string) {
  return url
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .split(/[/:]/)[0]!;
}

const kebab = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * A source's name, made from its URL: the repo for git, the host for a server. It becomes the
 * first part of each skill's name (name/skill), so it's kebab-case and short. When another source
 * has the name, a repo gets its owner in front (many are just called "skills"), then a number.
 */
export function sourceName(url: string, type: SourceType, taken: readonly string[] = []): string {
  const short = (s: string) => kebab(s).slice(0, 39).replace(/-+$/, "");
  const u = url.trim();
  if (type === "server") {
    const labels = urlHost(u).split(".");
    return free([short(labels.length > 2 ? labels.slice(0, -1).join("-") : (labels[0] ?? "")) || "source"], taken);
  }
  const path = u
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  const parts = path.split(/[/:]/).filter(Boolean);
  const repo = short(parts.at(-1) ?? "") || "source";
  return free([repo, short(parts.slice(-2).join("-")) || repo], taken);
}

/** The first name that isn't taken, else the last one with a number. */
function free(names: string[], taken: readonly string[]): string {
  const open = names.find((n) => !taken.includes(n));
  if (open) return open;
  const base = names.at(-1)!.slice(0, 36).replace(/-+$/, "");
  let n = 2;
  while (taken.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
