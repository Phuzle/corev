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
  const db = control.db;
  db.transaction(() => {
    for (const p of PEOPLE) {
      db.query("INSERT INTO users (id, email, name, instance_admin, created_at, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, instance_admin = excluded.instance_admin").run(
        p.id,
        p.email,
        p.name,
        p.admin ? 1 : 0,
        now,
        JSON.stringify({ seeded: true }),
      );
      db.query("INSERT INTO identities (provider, subject, user_id, email, created_at) VALUES ('email', ?, ?, ?, ?) ON CONFLICT DO NOTHING").run(p.email, p.id, p.email, now);
      if (!p.role) continue;
      for (const t of [demo, acme]) {
        db.query("INSERT INTO memberships (tenant, user_id, role, created_at, data) VALUES (?, ?, ?, ?, '{}') ON CONFLICT(tenant, user_id) DO UPDATE SET role = excluded.role").run(t, p.id, p.role, now);
      }
    }
    // A team that limits its members' repos, so the PR pages show what "your teams can't read" looks like.
    const team = "t_seed_platform";
    db.query("INSERT INTO teams (id, tenant, name, created_at, data) VALUES (?, ?, 'Platform', ?, ?) ON CONFLICT DO NOTHING").run(team, demo, now, JSON.stringify({ repos: ["github:acme/api", "github:acme/web", "github:acme/orders", "gitlab:acme/*"] }));
    for (const u of ["u_seed_rev", "u_seed_view"]) db.query("INSERT INTO team_members (team_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING").run(team, u);
  })();
  await control.audit({ actor: "cli", action: "dev.seed.enterprise", detail: { orgs: [demo, acme], people: PEOPLE.length } });
  return `seeded orgs "${demo}" and "${acme}" with ${PEOPLE.length} people (one per role, an instance admin, one with no org); sign in as any of them from the sign-in page`;
}
