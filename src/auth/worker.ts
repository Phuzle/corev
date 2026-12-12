import { AsyncLocalStorage } from "node:async_hooks";
import { EDITION } from "../edition";
import { HttpError } from "../exec";
import type { Handler } from "../worker/rpc";
import { type Actor, actorFromParams, can, type Perm, PERMS } from "./rbac";

// Who a tenant worker is acting for. Each RPC handler runs inside `withWho`, so code deep
// in a run (model picking, policy layers, usage) can ask `currentWho()` without threading
// the actor through every call. Work a worker starts by itself (polling, webhooks,
// auto-post) runs as SYSTEM_ACTOR, or as the member a comment command maps to.
//
// Personal: there is no `who`, or it is the personal actor: everything is allowed.
// Enterprise: an RPC call without `who` is refused for anything repo-scoped.

/** corev itself, for triggered work an admin set up (polling, webhooks, auto-post). */
export const SYSTEM_ACTOR: Actor = { kind: "system", id: "system", name: "corev", perms: [...PERMS] };

interface Frame {
  who: Actor | null;
}
const als = new AsyncLocalStorage<Frame>();

/** Wraps every handler so it runs as the actor its params carry. */
export function withWho(handlers: Record<string, Handler>): Record<string, Handler> {
  return Object.fromEntries(Object.entries(handlers).map(([name, h]) => [name, (p: any) => als.run({ who: actorFromParams(p) }, () => h(p))]));
}

/** Runs `fn` as `who` (triggered work, queued runs that start later). */
export const runAs = <T>(who: Actor | null, fn: () => T): T => als.run({ who }, fn);

/**
 * The actor of the current call: an Actor, null for an RPC call without one, or
 * SYSTEM_ACTOR outside any call (the worker's own timers).
 */
export function currentWho(): Actor | null {
  const f = als.getStore();
  return f ? f.who : SYSTEM_ACTOR;
}

const enterprise = () => EDITION === "enterprise";
/** True when nobody needs checking: Personal, or the personal actor. */
const unchecked = (who: Actor | null) => !enterprise() || who?.kind === "personal";

/** May the current actor do `perm` on `repo` (a repo key like "github:acme/web")? */
export function allowed(perm: Perm, repo?: string, who: Actor | null = currentWho()): boolean {
  if (unchecked(who)) return true;
  return can(who, perm, repo);
}

/** Throws 401/403 unless the current actor may do `perm` on `repo`. */
export function requireOn(perm: Perm, repo?: string, who: Actor | null = currentWho()): void {
  if (allowed(perm, repo, who)) return;
  if (!who) throw new HttpError(401, "sign in first");
  if (!who.perms.includes(perm)) throw new HttpError(403, `you need the ${perm} permission`);
  throw new HttpError(403, `${repo} isn't in your teams' repos`);
}

/** May the current actor see things of `repo` (reviews, findings)? */
export const visible = (repo: string, who: Actor | null = currentWho()) => allowed("review.view", repo, who);

// ---- team grants: agent groups and connectors

/** Grants as they travel on the actor (filled in main from the member's teams). */
export type Grants = NonNullable<Actor["grants"]>;

export const grantsOf = (who: Actor | null = currentWho()): Grants => (unchecked(who) ? {} : (who?.grants ?? {}));

/**
 * The agent group a run may use, given what was asked and the policy default.
 * An asked-for group outside the grants is refused; a default outside them falls
 * back to the first allowed group.
 */
export function grantedGroup(asked: string | undefined, fallback: string, who: Actor | null = currentWho()): string | undefined {
  const g = grantsOf(who).groups;
  if (!g) return asked;
  if (asked) {
    if (!g.includes(asked)) throw new HttpError(403, `your teams can't run the ${asked} agent group (allowed: ${g.join(", ") || "none"})`);
    return asked;
  }
  if (g.includes(fallback)) return undefined;
  if (!g.length) throw new HttpError(403, "your teams don't allow any agent group");
  return g[0];
}

/** Refuses a custom agent set when the member's teams limit agent groups. */
export function checkCustomAgents(agents: string[] | undefined, who: Actor | null = currentWho()) {
  if (agents?.length && grantsOf(who).groups) throw new HttpError(403, "your teams allow only some agent groups: pick one instead of a custom set of agents");
}

/** Refuses a "connector/model" the member's teams don't allow. */
export function checkModel(model: string | undefined, who: Actor | null = currentWho()) {
  const c = grantsOf(who).connectors;
  if (!model || !c) return;
  const id = model.slice(0, model.indexOf("/"));
  if (!c.includes(id)) throw new HttpError(403, `your teams can't use the ${id || model} connector`);
}

/** The connectors a run may pick from: policy's list (empty = any) narrowed by the grants. */
export function grantedConnectors(policyAllowed: string[], who: Actor | null = currentWho()): string[] {
  const c = grantsOf(who).connectors;
  if (!c) return policyAllowed;
  const out = policyAllowed.length ? policyAllowed.filter((x) => c.includes(x)) : [...c];
  // Nothing left: a list nothing matches, so the picker says no connector is allowed.
  return out.length ? out : ["\u0000none"];
}

// ---- budgets per team and per member

export type Budget = NonNullable<Actor["budgets"]>[number];

export const budgetsOf = (who: Actor | null = currentWho()): Budget[] => (unchecked(who) ? [] : (who?.budgets ?? []));

/** Who a run is attributed to, stored on the review. */
export function attribution(who: Actor | null = currentWho()): { id: string; name: string; kind: Actor["kind"] } | undefined {
  if (!who || who.kind === "personal") return undefined;
  return { id: who.id, name: who.name, kind: who.kind };
}
