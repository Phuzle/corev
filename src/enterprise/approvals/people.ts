import { and, asc, eq } from "drizzle-orm";
import { connectedAccounts } from "../../accounts/github";
import { ROLE_PERMS } from "../../auth/rbac";
import type { Workspace } from "../../config";
import type { RuleWho } from "../../shared/approvals";
import type { ControlStore } from "../../store/control";
import { tenant } from "../../worker/context";
import { signInSettings } from "../instance/settings";
import { isSuspended } from "../members";
import { isRole } from "../org-util";
import { listTeams } from "../teams";

// The members an approval rule can ask for, and which GitHub accounts are theirs. A GitHub login can be
// given up and taken by someone else, so accounts are matched by GitHub's number for them, never by login.

export interface People {
  /** Active members who may approve. */
  people: { id: string; name: string; github: number[] }[];
  teams: { id: string; name: string; repos: string[]; members: string[] }[];
}

/** Main process: who is in the org now. `host`: the workspace's GitHub; sign-ins from another GitHub say nothing about it. */
export async function approvalPeople(control: ControlStore, org: string, host: string): Promise<People> {
  const { db, t } = control.orm;
  const providers = (await signInSettings(control)).providers.filter((p) => p.kind === "github" && hostOf(p.base_url) === host.toLowerCase()).map((p) => p.id);
  const rows = await db
    .select({ id: t.users.id, name: t.users.name, email: t.users.email, role: t.memberships.role, data: t.memberships.data })
    .from(t.memberships)
    .innerJoin(t.users, and(eq(t.users.id, t.memberships.user_id), eq(t.users.disabled, 0)))
    .where(eq(t.memberships.tenant, org))
    .orderBy(asc(t.users.name), asc(t.users.email));
  const ids = await db
    .select({ provider: t.identities.provider, subject: t.identities.subject, user: t.identities.user_id })
    .from(t.identities)
    .innerJoin(t.memberships, and(eq(t.memberships.user_id, t.identities.user_id), eq(t.memberships.tenant, org)));
  const people = rows
    .filter((r) => !isSuspended(r.data) && isRole(r.role) && ROLE_PERMS[r.role].includes("review.act"))
    .map((r) => ({
      id: r.id,
      name: r.name || r.email,
      github: ids.filter((i) => i.user === r.id && providers.includes(i.provider) && /^\d+$/.test(i.subject)).map((i) => Number(i.subject)),
    }));
  return { people, teams: (await listTeams(control, org)).map((x) => ({ id: x.id, name: x.name, repos: x.repos, members: x.members.map((m) => m.id) })) };
}

const hostOf = (base: string) => {
  try {
    return base ? new URL(base).host.toLowerCase() : "github.com";
  } catch {
    return "";
  }
};

let cache: { at: number; host: string; read: Promise<People> } | null = null;
const TTL_MS = 20_000;

/** Worker: the same, with the accounts people connected themselves. */
export async function people(w: Workspace, fresh = false): Promise<People> {
  if (fresh || !cache || cache.host !== w.github.host || Date.now() - cache.at > TTL_MS) {
    const mine = { at: Date.now(), host: w.github.host, read: read(w) };
    mine.read.catch(() => {
      if (cache === mine) cache = null;
    });
    cache = mine;
  }
  return cache.read;
}

async function read(w: Workspace): Promise<People> {
  const [p, connected] = await Promise.all([tenant().main.call<People>("approvals.people", { host: w.github.host }), connectedAccounts(w)]);
  return { ...p, people: p.people.map((x) => ({ ...x, github: [...new Set([...x.github, ...connected.filter((c) => c.person === x.id).map((c) => c.id)])] })) };
}

export const forgetPeople = () => {
  cache = null;
};

/** "Payments or Ana Silva", "3 people" */
export function namesOf(who: Extract<RuleWho, { kind: "set" }>, p: People): string {
  const teams = who.teams.flatMap((t) => p.teams.find((x) => x.id === t)?.name ?? []);
  const named = who.people.flatMap((id) => p.people.find((x) => x.id === id)?.name ?? []);
  const rest = named.length === 1 ? [named[0]!] : named.length ? [`${named.length} people`] : [];
  return [...teams, ...rest].join(" or ") || "people who left";
}
