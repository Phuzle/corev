// Subscriptions: which channels get which events. A subscription belongs to a
// scope (the tenant, a team or a member) and names one channel, the events it
// wants (exact types, "group.*" prefixes or "*") and optional filters.
//
// Locking: an admin can lock a subscription (e.g. "security alerts always go to
// #sec"). A locked subscription can't be removed or narrowed from a lower or a
// sibling scope; only a scope that contains it (its own, or a higher one) can.
// Who may edit at all is RBAC's job (`can(...)`); checkEdit only enforces locks.

import { EVENT_TYPES, isEventType, isSeverity, severityRank, type AlertEvent, type Severity } from "./events";

export interface SubscriptionScope {
  tenant: string;
  team?: string;
  member?: string;
}

export interface SubscriptionFilters {
  /** Repo globs, e.g. "acme/*", "acme/**", "*\/api". Case-insensitive. Events without a repo don't match a repo filter. */
  repos?: string[];
  min_severity?: Severity;
}

export interface Subscription {
  id: string;
  channel_id: string;
  /** Exact event types, "group.*" (any prefix ending in ".*") or "*". */
  events: string[];
  filters: SubscriptionFilters;
  locked?: boolean;
  scope: SubscriptionScope;
}

export interface MatchOptions {
  /**
   * Optional visibility check, e.g. a member's subscription should only get
   * events for repos that member can see. Return false to skip the subscription.
   */
  canSee?: (sub: Subscription, event: AlertEvent) => boolean;
}

// ---- patterns -------------------------------------------------------------

/** Does an event pattern ("*", "group.*", or an exact type) match this type? */
export function patternMatches(pattern: string, type: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith(".*")) return type.startsWith(pattern.slice(0, -1));
  return pattern === type;
}

/** Is `inner` (a pattern) fully covered by one of `outer`? Used to spot narrowing. */
function covered(outer: string[], inner: string): boolean {
  if (!inner.endsWith(".*") && inner !== "*") return outer.some((o) => patternMatches(o, inner));
  if (inner === "*") return outer.includes("*");
  const prefix = inner.slice(0, -1);
  return outer.some((o) => o === "*" || (o.endsWith(".*") && prefix.startsWith(o.slice(0, -1))));
}

/** A pattern is valid if it's "*", a known type, or a prefix that matches at least one known type. */
export function isValidPattern(p: string): boolean {
  if (p === "*") return true;
  if (p.endsWith(".*")) return p.length > 2 && EVENT_TYPES.some((t) => patternMatches(p, t));
  return isEventType(p);
}

// ---- repo globs -----------------------------------------------------------

const globCache = new Map<string, RegExp>();

/** `*` matches within one path segment, `**` across segments, `?` one character. Case-insensitive. */
export function globToRegExp(glob: string): RegExp {
  let re = globCache.get(glob);
  if (re) return re;
  let src = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          src += "(?:.*/)?";
        } else src += ".*";
      } else src += "[^/]*";
    } else if (c === "?") src += "[^/]";
    else src += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  re = new RegExp(`^${src}$`, "i");
  if (globCache.size > 1000) globCache.clear();
  globCache.set(glob, re);
  return re;
}

export const repoMatches = (globs: string[], repo: string) => globs.some((g) => globToRegExp(g).test(repo));
const CATCH_ALL = new Set(["*", "**", "*/*", "**/*"]);

// ---- matching -------------------------------------------------------------

/** Does one subscription want this event? */
export function subscriptionMatches(event: AlertEvent, sub: Subscription): boolean {
  if (sub.scope.tenant !== event.tenant) return false;
  if (!sub.events.some((p) => patternMatches(p, event.type))) return false;
  const f = sub.filters ?? {};
  if (f.min_severity && severityRank(event.severity) < severityRank(f.min_severity)) return false;
  if (f.repos?.length) {
    if (!event.repo) return false;
    if (!repoMatches(f.repos, event.repo)) return false;
  }
  return true;
}

/** The channel ids that should get this event, each once, in subscription order. */
export function match(event: AlertEvent, subs: readonly Subscription[], opts: MatchOptions = {}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const sub of subs) {
    if (seen.has(sub.channel_id)) continue;
    if (!subscriptionMatches(event, sub)) continue;
    if (opts.canSee && !opts.canSee(sub, event)) continue;
    seen.add(sub.channel_id);
    out.push(sub.channel_id);
  }
  return out;
}

// ---- validation -----------------------------------------------------------

/** Problems with a subscription (empty when it's valid). */
export function validateSubscription(x: unknown): string[] {
  const s = x as Partial<Subscription> | null;
  if (!s || typeof s !== "object") return ["subscription must be an object"];
  const errs: string[] = [];
  if (typeof s.id !== "string" || !s.id) errs.push("id is required");
  if (typeof s.channel_id !== "string" || !s.channel_id) errs.push("channel_id is required");
  if (!Array.isArray(s.events) || !s.events.length) errs.push("events must list at least one event or pattern");
  else for (const p of s.events) if (typeof p !== "string" || !isValidPattern(p)) errs.push(`unknown event or pattern "${String(p)}"`);
  const f = s.filters;
  if (f !== undefined && (typeof f !== "object" || f === null)) errs.push("filters must be an object");
  else if (f) {
    if (f.repos !== undefined && (!Array.isArray(f.repos) || f.repos.some((r) => typeof r !== "string" || !r.trim())))
      errs.push("filters.repos must be a list of repo globs");
    if (f.min_severity !== undefined && !isSeverity(f.min_severity)) errs.push(`filters.min_severity must be one of info, warning, critical`);
  }
  if (s.locked !== undefined && typeof s.locked !== "boolean") errs.push("locked must be true or false");
  const sc = s.scope;
  if (!sc || typeof sc !== "object" || typeof sc.tenant !== "string" || !sc.tenant) errs.push("scope.tenant is required");
  return errs;
}

// ---- locks ----------------------------------------------------------------

const level = (s: SubscriptionScope) => (s.member ? 2 : s.team ? 1 : 0);

/** Does `outer` contain `inner` (same tenant, and the same or a higher scope over it)? */
export function scopeContains(outer: SubscriptionScope, inner: SubscriptionScope): boolean {
  if (outer.tenant !== inner.tenant) return false;
  if (outer.member) return inner.member === outer.member && level(inner) === 2 && (!outer.team || inner.team === outer.team);
  if (outer.team) return inner.team === outer.team;
  return true;
}

const sameScope = (a: SubscriptionScope, b: SubscriptionScope) =>
  a.tenant === b.tenant && (a.team ?? "") === (b.team ?? "") && (a.member ?? "") === (b.member ?? "");

export function describeScope(s: SubscriptionScope): string {
  if (s.member) return `member "${s.member}"`;
  if (s.team) return `team "${s.team}"`;
  return "tenant";
}

export type LockReason = "remove" | "unlock" | "channel" | "scope" | "events" | "repos" | "severity";

export class SubscriptionLockedError extends Error {
  readonly code = "subscription_locked";
  constructor(
    readonly subscriptionId: string,
    readonly reason: LockReason,
    message: string,
  ) {
    super(message);
    this.name = "SubscriptionLockedError";
  }
}

/**
 * Throws SubscriptionLockedError if `editor` may not make this change to a
 * locked subscription. `next` is the subscription after the edit, or null to
 * remove it. Widening (more events, fewer filters) is always allowed.
 */
export function checkEdit(current: Subscription, editor: SubscriptionScope, next: Subscription | null): void {
  if (editor.tenant !== current.scope.tenant) throw new Error(`subscription ${current.id} belongs to another tenant`);
  if (next && next.scope.tenant !== current.scope.tenant) throw new Error(`subscription ${current.id} can't move to another tenant`);
  if (!current.locked) return;
  if (scopeContains(editor, current.scope)) return;

  const where = `is locked at the ${describeScope(current.scope)} level`;
  const from = `from the ${describeScope(editor)} level`;
  const fail = (reason: LockReason, what: string): never => {
    throw new SubscriptionLockedError(current.id, reason, `Subscription ${current.id} ${where}, so ${what} ${from}.`);
  };

  if (!next) return fail("remove", "it can't be removed");
  if (!next.locked) fail("unlock", "it can't be unlocked");
  if (next.channel_id !== current.channel_id) fail("channel", "its channel can't be changed");
  if (!sameScope(next.scope, current.scope)) fail("scope", "its scope can't be changed");

  const lost = current.events.filter((p) => !covered(next.events, p));
  if (lost.length) fail("events", `events can't be taken out (${lost.join(", ")})`);

  const oldRepos = current.filters?.repos ?? [];
  const newRepos = next.filters?.repos ?? [];
  const newAll = !newRepos.length || newRepos.some((r) => CATCH_ALL.has(r));
  if (!newAll) {
    if (!oldRepos.length) fail("repos", "a repo filter can't be added");
    const dropped = oldRepos.filter((r) => !newRepos.includes(r));
    if (dropped.length) fail("repos", `repos can't be taken out (${dropped.join(", ")})`);
  }

  const oldMin = severityRank(current.filters?.min_severity ?? "info");
  const newMin = severityRank(next.filters?.min_severity ?? "info");
  if (newMin > oldMin) fail("severity", `the minimum severity can't be raised to ${next.filters.min_severity}`);
}
