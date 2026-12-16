import { EDITION } from "../edition";
import { enterpriseAuth } from "../enterprise/auth";
import type { ControlStore } from "../store/control";
import type { Actor } from "./rbac";

// Main-process side of mapping people on a git host (or Slack) to org members: their
// sign-in identities (provider + login) in control.db. A tenant worker asks for its
// org's list ("members.hosts") before deciding on comment commands.

export interface HostMember {
  /** The identity's provider, without any instance suffix ("github", "gitlab", "slack"). */
  provider: string;
  login: string;
  who: Actor;
}

export async function hostMembers(control: ControlStore, tenant: string): Promise<HostMember[]> {
  if (EDITION !== "enterprise") return [];
  const auth = enterpriseAuth(control);
  const rows = control.db
    .query(
      `SELECT i.provider, i.login, u.id, u.email, u.name FROM identities i
         JOIN users u ON u.id = i.user_id AND u.disabled = 0
         JOIN memberships m ON m.user_id = u.id AND m.tenant = ?
       WHERE i.login IS NOT NULL AND i.login != ''`,
    )
    .all(tenant) as { provider: string; login: string; id: string; email: string; name: string }[];
  const out: HostMember[] = [];
  for (const r of rows) {
    const who = await auth.inTenant({ kind: "user", id: r.id, name: r.name || r.email, email: r.email, perms: [] }, tenant);
    if (who) out.push({ provider: r.provider.split(":")[0]!.toLowerCase(), login: r.login.replace(/^@/, "").toLowerCase(), who });
  }
  return out;
}
