import { EDITION } from "../edition";
import { type HostUser, setCanRunHook } from "../triggers/command";
import { tenant } from "../worker/context";
import type { HostMember } from "./members";
import { type Actor, actorFromParams, can } from "./rbac";

// Worker side of comment commands in Enterprise: a host login (`@corev review` by
// octocat on GitHub) is a member only through a sign-in identity with that provider
// and login. Unknown logins, and members who may not review that repo, are refused
// and the refusal goes in the org's audit log.

let members = new Map<string, Actor>();
let loadedAt = 0;
const keyOf = (u: HostUser) => `${u.provider}:${u.login.replace(/^@/, "").toLowerCase()}`;

/** Reloads the org's host identities from main (at most every few seconds). */
export async function refreshHostMembers(force = false): Promise<void> {
  if (EDITION !== "enterprise" || (!force && Date.now() - loadedAt < 5_000)) return;
  const list = await tenant().main.call<HostMember[]>("members.hosts", {}, 10_000);
  const next = new Map<string, Actor>();
  for (const m of list) {
    const who = actorFromParams({ who: m.who });
    if (who) next.set(`${m.provider}:${m.login}`, who);
  }
  members = next;
  loadedAt = Date.now();
}

/** The member behind a host login, or null. */
export const hostMember = (u: HostUser): Actor | null => members.get(keyOf(u)) ?? null;

/** T-02: the host logins ("github:octocat") of one member, for "my PRs". */
export function hostLoginsOf(actorId: string): string[] {
  return [...members].filter(([, who]) => who.id === actorId).map(([k]) => k);
}

const logged = new Map<string, number>();
/** Audits a refused command. The hook that calls it is synchronous: the write is logged, not awaited. */
function refuse(u: HostUser, repo: string | undefined, reason: string) {
  // The poller asks twice per event (would it start, then start): log once.
  const k = `${keyOf(u)}|${repo}|${reason}`;
  if ((logged.get(k) ?? 0) > Date.now() - 60_000) return;
  logged.set(k, Date.now());
  if (logged.size > 1000) logged.delete(logged.keys().next().value!);
  tenant()
    .store.audit({ actor: `${u.provider}:${u.login}`, action: "trigger.command_refused", target: repo, detail: { reason } })
    .catch((e) => console.error("[audit]", (e as Error).message));
}

/** Enterprise: comment commands are decided by membership, not the allowlist. */
export function installHostHook() {
  if (EDITION !== "enterprise") return;
  setCanRunHook((u, repo, perm = "review.run") => {
    const m = hostMember(u);
    if (!m) {
      refuse(u, repo, `no member has the ${u.provider} login ${u.login}`);
      return false;
    }
    if (!can(m, perm, repo)) {
      refuse(u, repo, perm === "review.run" ? `${m.name} may not run reviews on this repo` : `${m.name} may not change descriptions on this repo`);
      return false;
    }
    return true;
  });
}
