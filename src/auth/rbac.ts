import { realpathSync } from "node:fs";
import { HttpError } from "../exec";

// Who is acting, and what they may do. One model for both editions: in Personal the
// only actor is the person at this computer, with every permission; in Enterprise
// it is a signed-in member (or an API token) with the permissions of their org role,
// limited to the repos their teams grant.

export const PERMS = [
  "org.manage",
  "members.manage",
  "policy.manage",
  "approvals.manage",
  "connectors.manage",
  "integrations.manage",
  "repos.manage",
  "agents.manage",
  "skills.manage",
  "skills.publish",
  "review.view",
  "review.run",
  "review.post",
  "review.act",
  "review.autopost",
  "review.edit_description",
  "memory.view",
  "memory.manage",
  "memory.approve",
  "mcp.use",
  "audit.view",
] as const;
export type Perm = (typeof PERMS)[number];

export const ROLES = ["owner", "admin", "maintainer", "reviewer", "viewer"] as const;
export type Role = (typeof ROLES)[number];

const VIEWER: Perm[] = ["review.view", "memory.view"];
const REVIEWER: Perm[] = [...VIEWER, "review.run", "review.post", "review.act", "mcp.use"];
const MAINTAINER: Perm[] = [...REVIEWER, "review.autopost", "review.edit_description", "repos.manage", "agents.manage", "skills.manage", "skills.publish", "memory.manage", "memory.approve"];
const ADMIN: Perm[] = [...MAINTAINER, "members.manage", "policy.manage", "approvals.manage", "connectors.manage", "integrations.manage", "audit.view"];

/** The default permissions of each org role. Owners can also delete the org and change owners. */
export const ROLE_PERMS: Record<Role, readonly Perm[]> = {
  owner: PERMS,
  admin: ADMIN,
  maintainer: MAINTAINER,
  reviewer: REVIEWER,
  viewer: VIEWER,
};

export interface Actor {
  kind: "personal" | "user" | "token" | "webhook" | "system";
  /** User id, token id, or "personal". */
  id: string;
  /** What the audit log and UI show: an email, a login, a token name. */
  name: string;
  email?: string;
  /** Instance admins manage the instance (capacity, system, sign-in providers, orgs). */
  instance_admin?: boolean;
  /** The role in the tenant this request is for; set once the tenant is known. */
  role?: Role;
  /** Effective permissions in that tenant. */
  perms: Perm[];
  /** Repo patterns this actor may touch in that tenant ("github:acme/*"); absent = every repo. */
  repos?: string[];
  /** Team ids in that tenant, in the order their policy layers apply. */
  teams?: string[];
  /** What the member's teams allow beyond repos: agent groups and connectors (absent = any). */
  grants?: { groups?: string[]; connectors?: string[] };
  /** Team and member budgets that apply to this member's runs. */
  budgets?: {
    scope: "team" | "member";
    id: string;
    name: string;
    daily_tokens?: number | null;
    monthly_cost_usd?: number | null;
    reviews_per_day?: number | null;
    members: string[];
  }[];
}

/** The person at this computer, in the Personal edition. */
export const PERSONAL_ACTOR: Actor = { kind: "personal", id: "personal", name: "user", perms: [...PERMS], instance_admin: true };

/** "github:acme/*" style glob over a repo key; `*` stays within one path segment, `**` crosses them. */
export function repoMatches(pattern: string, repo: string): boolean {
  const esc = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${esc}$`, "i").test(repo);
}

/**
 * One spelling of a local repo key: a folder can be written several ways (on Windows:
 * backslashes, drive-letter case, 8.3 short names), so team patterns and refs are
 * compared as real paths with forward slashes. Hosted keys are left as they are.
 */
export function canonicalRepo(key: string): string {
  if (!key.startsWith("local:")) return key;
  let p = key.slice(6);
  if (!/[*?]/.test(p)) {
    try {
      p = realpathSync.native(p);
    } catch {
      // Gone from disk, or not a path: compare as written.
    }
  }
  p = p.replace(/\\/g, "/");
  return `local:${process.platform === "win32" ? p.toLowerCase() : p}`;
}

/** May `a` do `perm` (on `repo`, a repo key like "github:acme/web", when given)? */
export function can(a: Actor | null | undefined, perm: Perm, repo?: string): boolean {
  if (!a || !a.perms.includes(perm)) return false;
  if (repo && a.repos) {
    const r = canonicalRepo(repo);
    if (!a.repos.some((p) => repoMatches(p, repo) || repoMatches(canonicalRepo(p), r))) return false;
  }
  return true;
}

/**
 * Does a `limit.warning` event reach `a`? Org-wide warnings reach everyone; a team budget's
 * reach that team's members, and a member's own budget reaches only that member.
 */
export function budgetReaches(a: Actor, data: unknown): boolean {
  const d = (data ?? {}) as { scope?: unknown; id?: unknown };
  if (d.scope === "team") return !!a.teams?.includes(String(d.id));
  if (d.scope === "member") return a.id === d.id;
  return true;
}

export function requirePerm(a: Actor | null | undefined, perm: Perm, repo?: string): void {
  if (can(a, perm, repo)) return;
  if (!a) throw new HttpError(401, "sign in first");
  throw new HttpError(403, repo && a.perms.includes(perm) ? `${repo} isn't in your teams' repos` : `you need the ${perm} permission`);
}

/** An actor as it travels to a tenant worker (plain JSON). */
export function actorFromParams(p: any): Actor | null {
  const w = p?.who;
  if (!w || typeof w !== "object" || typeof w.id !== "string" || !Array.isArray(w.perms)) return null;
  return { ...w, perms: w.perms.filter((x: unknown): x is Perm => (PERMS as readonly string[]).includes(String(x))) };
}
