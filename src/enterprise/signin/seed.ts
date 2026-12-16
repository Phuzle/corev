import type { Role } from "../../auth/rbac";
import type { ControlStore } from "../../store/control";
import { createTenant } from "../../store/tenants";
import type { Vault } from "../../vault";

// `corev dev seed` in Enterprise: an instance admin, two orgs (the Demo workspace and Acme)
// and one person per role in each, marked `seeded` so the sign-in screen's dev-only
// "Sign in as…" list can offer them. Fake people on the reserved .test domain. The Demo org's
// Platform team (the reviewer and the viewer) reads only some repos.

const PEOPLE: { id: string; email: string; name: string; role: Role | null; admin?: boolean }[] = [
  { id: "u_seed_admin", email: "ines.admin@corev.test", name: "Ines Alvarez", role: "owner", admin: true },
  { id: "u_seed_owner", email: "omar.owner@corev.test", name: "Omar Haddad", role: "owner" },
  { id: "u_seed_orgadmin", email: "ada.admin@corev.test", name: "Ada Kowalski", role: "admin" },
  { id: "u_seed_maint", email: "mei.maintainer@corev.test", name: "Mei Tanaka", role: "maintainer" },
  { id: "u_seed_rev", email: "raj.reviewer@corev.test", name: "Raj Patel", role: "reviewer" },
  { id: "u_seed_view", email: "vera.viewer@corev.test", name: "Vera Novak", role: "viewer" },
  { id: "u_seed_none", email: "nico.nobody@corev.test", name: "Nico Berg", role: null },
];

export async function seedEnterprise(control: ControlStore, vault: Vault, demo: string): Promise<string> {
  const acme = await control.tenant("acme") ? "acme" : await createTenant(control, vault, "Acme Inc.", { id: "acme" });
  const now = Date.now();
  const { t } = control.orm;
  await control.orm.tx(async (db) => {
    for (const p of PEOPLE) {
      await db
        .insert(t.users)
        .values({ id: p.id, email: p.email, name: p.name, instance_admin: p.admin ? 1 : 0, created_at: now, data: JSON.stringify({ seeded: true }) })
        .onConflictDoUpdate({ target: t.users.id, set: { name: p.name, instance_admin: p.admin ? 1 : 0 } });
      await db.insert(t.identities).values({ provider: "email", subject: p.email, user_id: p.id, email: p.email, created_at: now }).onConflictDoNothing();
      if (!p.role) continue;
      for (const ws of [demo, acme]) {
        await db
          .insert(t.memberships)
          .values({ tenant: ws, user_id: p.id, role: p.role, created_at: now, data: "{}" })
          .onConflictDoUpdate({ target: [t.memberships.tenant, t.memberships.user_id], set: { role: p.role } });
      }
    }
    // A team that limits its members' repos, so the PR pages show what "your teams can't read" looks like.
    const team = "t_seed_platform";
    await db
      .insert(t.teams)
      .values({ id: team, tenant: demo, name: "Platform", created_at: now, data: JSON.stringify({ repos: ["github:acme/api", "github:acme/web", "github:acme/orders", "gitlab:acme/*"] }) })
      .onConflictDoNothing();
    for (const u of ["u_seed_rev", "u_seed_view"]) await db.insert(t.team_members).values({ team_id: team, user_id: u }).onConflictDoNothing();
  });
  await control.audit({ actor: "cli", action: "dev.seed.enterprise", detail: { orgs: [demo, acme], people: PEOPLE.length } });
  return `seeded orgs "${demo}" and "${acme}" with ${PEOPLE.length} people (one per role, an instance admin, one with no org); sign in as any of them from the sign-in page`;
}
