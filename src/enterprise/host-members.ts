import type { HostMember } from "../auth/members";
import type { ControlStore } from "../store/control";
import { and, asc, eq, isNotNull, ne } from "drizzle-orm";
import { enterpriseAuth } from "./auth";

// People on a git host (or Slack) mapped to org members through their sign-in identities
// (provider + login) in control.db. src/auth/members.ts hostMembers() calls this.

export async function hostMembers(control: ControlStore, tenant: string): Promise<HostMember[]> {
  const auth = enterpriseAuth(control);
  const { db, t } = control.orm;
  const i = t.identities;
  const rows = (await db
    .select({ provider: i.provider, login: i.login, id: t.users.id, email: t.users.email, name: t.users.name })
    .from(i)
    .innerJoin(t.users, and(eq(t.users.id, i.user_id), eq(t.users.disabled, 0)))
    .innerJoin(t.memberships, and(eq(t.memberships.user_id, t.users.id), eq(t.memberships.tenant, tenant)))
    .where(and(isNotNull(i.login), ne(i.login, "")))
    .orderBy(asc(i.provider), asc(i.subject))) as { provider: string; login: string; id: string; email: string; name: string }[];
  const out: HostMember[] = [];
  for (const r of rows) {
    const who = await auth.inTenant({ kind: "user", id: r.id, name: r.name || r.email, email: r.email, perms: [] }, tenant);
    if (who) out.push({ provider: r.provider.split(":")[0]!.toLowerCase(), login: r.login.replace(/^@/, "").toLowerCase(), who });
  }
  return out;
}
