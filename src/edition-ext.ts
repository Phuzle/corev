import type { Context, Hono } from "hono";
import type { ApiArea } from "./api/types";
import type { HostMember } from "./auth/members";
import type { Actor, Perm } from "./auth/rbac";
import { EDITION } from "./edition";
import type { PanelApproval, PanelPart } from "./shared/prs";
import type { BlockedOrg } from "./shared/signin";
import type { ControlStore } from "./store/control";
import type { Vault } from "./vault";
import type { Workers } from "./worker/supervisor";

// Core's only way into Enterprise code. src/enterprise/** is under a different licence
// (PolyForm Noncommercial), so core never imports it: loadEdition() imports
// src/enterprise/ext.ts in the Enterprise edition, and core code asks enterprise() for it.
//
// The test in loadEdition() reads process.env itself instead of EDITION: release builds
// inline COREV_BUILD_EDITION (`bun build --env='COREV_BUILD_*'`), and bun drops the import
// only when the condition folds to false inside this module. scripts/check-edition.ts fails
// when Enterprise code reaches the Personal bundle.

export interface EnterpriseAuth {
  /**
   * The signed-in person or API token behind a request; null when nobody. `quiet` asks again
   * about a request that is still open (a live update stream) and doesn't count as activity.
   */
  actorOf(c: Context, o?: { quiet?: boolean }): Promise<Actor | null>;
  /**
   * That actor's role, permissions and repo scope in one org; null when not a member. With `net`
   * (every HTTP request passes it), also null when the org's IP allowlist or required sign-in
   * provider keeps this request out (src/enterprise/signin/users.ts orgBlock).
   */
  inTenant(a: Actor, tenant: string, net?: { ip: string | null }): Promise<Actor | null>;
}

export interface EnterpriseDeps {
  control: ControlStore;
  vault: Vault;
  sup: Workers;
  auth: EnterpriseAuth;
  audit(c: Context, action: string, target?: string, detail?: unknown, tenant?: string): void;
  /** Throws 403 unless the request's member has `perm` in the route's org (`:ws`). */
  need(c: Context, perm: Perm): Promise<void>;
}

/** corev's own approval rules (src/enterprise/approvals/), in the worker. */
export interface Approvals {
  /** Where a PR stands with each rule that applies to it; null when none does. */
  progress(pr: { ref: string; key: string }, refresh: boolean): Promise<{ part: PanelPart<PanelApproval[]>; own_counts: boolean } | null>;
  /** Keeps an author's approval of their own commit, in corev only. Throws when no rule counts it. */
  approveOwn(pr: { ref: string; key: string }, by: { person: string; login: string; github_id: number; sha: string }): Promise<void>;
  /** Someone acted on this PR. */
  changed(pr: { ref: string; key: string }): void;
  /** A verified webhook said something happened in this repo. */
  heard(key: string): void;
  /** Throws while GitHub holds merges back for corev's check, which needs the workspace's app. */
  needsApp(what: string): Promise<void>;
}

export type EnterpriseRoutes = (app: Hono, deps: EnterpriseDeps) => void;

/** What core calls in the Enterprise edition. src/enterprise/ext.ts implements it. */
export interface Enterprise {
  auth(control: ControlStore): EnterpriseAuth;
  /** Org ids this user belongs to. */
  userTenants(control: ControlStore, userId: string): Promise<string[]>;
  /** Main-process routes, registered after the /api guards. */
  routes: readonly EnterpriseRoutes[];
  /** For /api/meta: how this session signed in, and the orgs that keep it out. */
  signInMeta(control: ControlStore, c: Context, me: Actor | undefined): Promise<{ method: string | null; blocked_orgs: BlockedOrg[] }>;
  /** True until the instance has an admin. */
  setupNeeded(control: ControlStore): Promise<boolean>;
  /** `corev-enterprise admin`: how to get back in when no admin can sign in. Returns the exit code. */
  adminCli(argv: string[]): Promise<number>;
  /** For `corev up`: the first-run setup link and how to use it; null when there is none. */
  setupNotice(): string | null;
  /** People on git hosts (and Slack) mapped to the org's members. */
  hostMembers(control: ControlStore, tenant: string): Promise<HostMember[]>;
  /** Worker API areas that exist only in Enterprise. */
  areas: readonly ApiArea[];
  approvals: Approvals;
  /** What a worker may ask main for in Enterprise, on top of core's (src/worker/supervisor.ts). */
  mainHandlers(control: ControlStore, vault: Vault, tenant: () => string): Record<string, (p: any) => unknown>;
  /** `corev dev seed`: demo users, orgs and teams. Returns a line to print. */
  seed(control: ControlStore, vault: Vault, demo: string): Promise<string>;
}

let loaded: Enterprise | null = null;

/** Loads the Enterprise code in the Enterprise edition; does nothing in Personal. Entry points call it first. */
export async function loadEdition(): Promise<void> {
  if (process.env.COREV_BUILD_EDITION === "enterprise") loaded ??= (await import("./enterprise/ext")).ENTERPRISE;
}

/** The Enterprise code in the Enterprise edition, null in Personal. */
export function enterprise(): Enterprise | null {
  if (!loaded && EDITION === "enterprise") throw new Error("Enterprise code isn't loaded: call loadEdition() first");
  return loaded;
}
