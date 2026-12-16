import type { Hono } from "hono";
import { requestActor, tenantActor } from "../auth/request";
import { HttpError } from "../exec";
import type { OrgSettings, OrgSummary } from "../shared/orgs";
import type { ControlStore } from "../store/control";
import { and, asc, count, eq } from "drizzle-orm";
import { createTenant, deleteTenant } from "../store/tenants";
import { clientIp, ipAllowed, validCidr } from "../auth/client-ip";
import { sessionMethod } from "./signin/session";
import { body, EMAIL_RE, ensureUser, isRole, mustGrant, parseJson, userById } from "./org-util";
import type { EnterpriseDeps } from "./routes";

// Organizations (tenants) in Enterprise: the instance admin's list (create with a first
// owner, rename, delete) and each org's access settings (who can join, how they sign in,
// from where, and whether teams scope repos). Sign-in applies the settings (see
// orgSettings / emailAllowed, and src/enterprise/signin/policy.ts); teamScope reads
// team_scoped_repos. The stored shape is agreed with sign-in in the M6 notes.

export const DEFAULT_ORG_SETTINGS: OrgSettings = {
  allowed_domains: [],
  auto_join_role: null,
  required_provider: null,
  ip_allowlist: [],
  team_scoped_repos: false,
};

/** An org's access settings, with defaults for anything unset. */
export async function orgSettings(control: ControlStore, tenant: string): Promise<OrgSettings> {
  const s = control.orm.t.org_settings;
  const [r] = await control.orm.db.select({ data: s.data }).from(s).where(eq(s.tenant, tenant));
  const d = parseJson<Partial<OrgSettings>>(r?.data, {});
  return {
    allowed_domains: Array.isArray(d.allowed_domains) ? d.allowed_domains.map(String) : [],
    auto_join_role: isRole(d.auto_join_role) && (d.auto_join_role as string) !== "owner" ? d.auto_join_role : null,
    required_provider: typeof d.required_provider === "string" && d.required_provider ? d.required_provider : null,
    ip_allowlist: Array.isArray(d.ip_allowlist) ? d.ip_allowlist.map(String) : [],
    team_scoped_repos: !!d.team_scoped_repos,
  };
}

/** May someone with this email join the org (by invite, link or auto-join)? */
export function emailAllowed(s: Pick<OrgSettings, "allowed_domains">, email: string): boolean {
  if (!s.allowed_domains.length) return true;
  const domain = email.trim().toLowerCase().split("@").pop() ?? "";
  return s.allowed_domains.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** Which settings need which permission: who can join is people management; the rest is the org's security. */
const MEMBER_KEYS = new Set<keyof OrgSettings>(["allowed_domains", "auto_join_role"]);

function cleanSettings(cur: OrgSettings, patch: Partial<OrgSettings>): OrgSettings {
  const next = { ...cur };
  if (patch.allowed_domains !== undefined) {
    if (!Array.isArray(patch.allowed_domains)) throw new HttpError(400, "allowed_domains is a list of domains");
    const ds = [...new Set(patch.allowed_domains.map((d) => String(d).trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
    for (const d of ds) if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) throw new HttpError(400, `"${d}" isn't a domain`);
    next.allowed_domains = ds.slice(0, 100);
  }
  if (patch.auto_join_role !== undefined) {
    const role = patch.auto_join_role as unknown;
    if (role !== null && !isRole(role)) throw new HttpError(400, `unknown role "${role}"`);
    if (role === "owner") throw new HttpError(400, "auto-join can't make Owners");
    next.auto_join_role = role;
  }
  if (patch.required_provider !== undefined) {
    const p = patch.required_provider;
    if (p !== null && (typeof p !== "string" || !/^[a-z0-9:_-]{1,60}$/i.test(p))) throw new HttpError(400, "required_provider is a sign-in method id, or null");
    next.required_provider = p || null;
  }
  if (patch.ip_allowlist !== undefined) {
    if (!Array.isArray(patch.ip_allowlist)) throw new HttpError(400, "ip_allowlist is a list of CIDRs");
    const list = [...new Set(patch.ip_allowlist.map((x) => String(x).trim()).filter(Boolean))];
    for (const x of list) if (!validCidr(x)) throw new HttpError(400, `"${x}" isn't an IP address or CIDR`);
    next.ip_allowlist = list.slice(0, 200);
  }
  if (patch.team_scoped_repos !== undefined) next.team_scoped_repos = !!patch.team_scoped_repos;
  return next;
}

async function summary(control: ControlStore, id: string): Promise<OrgSummary> {
  const t = await control.tenant(id);
  if (!t) throw new HttpError(404, `no organization "${id}"`);
  const { db, t: tb } = control.orm;
  const m = tb.memberships;
  const owners = await db
    .select({ id: tb.users.id, email: tb.users.email, name: tb.users.name })
    .from(m)
    .innerJoin(tb.users, eq(tb.users.id, m.user_id))
    .where(and(eq(m.tenant, id), eq(m.role, "owner")))
    .orderBy(asc(m.created_at), asc(m.user_id));
  const [members] = await db.select({ n: count() }).from(m).where(eq(m.tenant, id));
  const [teams] = await db.select({ n: count() }).from(tb.teams).where(eq(tb.teams.tenant, id));
  return { id, name: t.name, created_at: t.created_at, members: Number(members?.n ?? 0), teams: Number(teams?.n ?? 0), owners };
}

export function orgRoutes(app: Hono, d: EnterpriseDeps) {
  const { control, vault, sup, audit, need } = d;

  // ---- the instance admin's Organizations page (/api/instance/* is instance-admin only)

  app.get("/api/instance/orgs", async (c) => c.json(await Promise.all((await control.tenants()).map((t) => summary(control, t.id)))));

  app.post("/api/instance/orgs", async (c) => {
    const b = await body<{ name?: string; owner_email?: string; owner_id?: string }>(c);
    const name = String(b.name ?? "").trim();
    if (!name) throw new HttpError(400, "name the organization");
    // The first owner: a user by id, anyone by email (made a user now, joining when they
    // first sign in with that email), or else the admin creating it.
    let owner: { id: string; email: string } | null = null;
    if (b.owner_id) {
      owner = await userById(control, String(b.owner_id));
      if (!owner) throw new HttpError(404, "no such user");
    } else if (b.owner_email) {
      if (!EMAIL_RE.test(String(b.owner_email).trim())) throw new HttpError(400, `"${b.owner_email}" isn't an email address`);
    } else {
      const me = requestActor(c);
      if (me?.kind !== "user") throw new HttpError(400, "pick the first owner");
      owner = { id: me.id, email: me.email ?? me.name };
    }
    const id = await createTenant(control, vault, name);
    const first = owner ?? await ensureUser(control, String(b.owner_email));
    await control.orm.db.insert(control.orm.t.memberships).values({ tenant: id, user_id: first.id, role: "owner", created_at: Date.now(), invited_by: requestActor(c)?.name ?? null });
    audit(c, "org.created", id, { name, owner: first.email }, id);
    audit(c, "member.added", first.email, { role: "owner" }, id);
    return c.json(await summary(control, id), 201);
  });

  app.patch("/api/instance/orgs/:id", async (c) => {
    const id = c.req.param("id");
    if (!await control.tenant(id)) throw new HttpError(404, "no such organization");
    const { name } = await body<{ name?: string }>(c);
    const clean = String(name ?? "").trim().slice(0, 40);
    if (!clean) throw new HttpError(400, "name the organization");
    const before = (await control.tenant(id))!.name;
    await control.updateTenant(id, { name: clean });
    audit(c, "org.renamed", id, { from: before, to: clean }, id);
    return c.json(await summary(control, id));
  });

  app.delete("/api/instance/orgs/:id", async (c) => {
    const id = c.req.param("id");
    const t = await control.tenant(id);
    if (!t) throw new HttpError(404, "no such organization");
    const { confirm } = await body<{ confirm?: string }>(c);
    if (String(confirm ?? "") !== t.name) throw new HttpError(400, `type the organization's name ("${t.name}") to delete it`);
    await sup.stop(id);
    await deleteTenant(control, id);
    audit(c, "org.deleted", id, { name: t.name });
    return c.json({ ok: true });
  });

  // ---- one org's access settings

  app.get("/api/w/:ws/org/settings", async (c) => {
    const a = tenantActor(c);
    if (!a?.perms.includes("members.manage") && !a?.perms.includes("org.manage")) await need(c, "members.manage");
    return c.json(await orgSettings(control, c.req.param("ws")));
  });

  app.put("/api/w/:ws/org/settings", async (c) => {
    const ws = c.req.param("ws");
    const patch = await body<Partial<OrgSettings>>(c);
    const keys = Object.keys(patch).filter((k) => k in DEFAULT_ORG_SETTINGS) as (keyof OrgSettings)[];
    if (!keys.length) throw new HttpError(400, "nothing to change");
    for (const k of keys) await need(c, MEMBER_KEYS.has(k) ? "members.manage" : "org.manage");
    const a = tenantActor(c)!;
    if (isRole(patch.auto_join_role)) mustGrant(a, patch.auto_join_role);
    const cur = await orgSettings(control, ws);
    const next = cleanSettings(cur, patch);
    // Don't lock out the person saving it (sign-in applies both to every request: signin/users.ts orgBlock).
    const ip = clientIp(c);
    if (patch.ip_allowlist !== undefined && next.ip_allowlist.length && !ipAllowed(ip, next.ip_allowlist)) {
      throw new HttpError(400, ip ? `your address (${ip}) isn't in that list: add it first` : "corev can't tell your address, so that list would lock you out");
    }
    const who = requestActor(c);
    const method = who?.kind === "user" ? sessionMethod(who) : undefined;
    if (patch.required_provider !== undefined && next.required_provider && method !== undefined && method !== next.required_provider) {
      throw new HttpError(400, `you signed in with ${method || "another method"}: sign in with ${next.required_provider} first, or you'd be locked out`);
    }
    const s = control.orm.t.org_settings;
    const row = { tenant: ws, data: JSON.stringify(next), updated_at: Date.now() };
    await control.orm.db.insert(s).values(row).onConflictDoUpdate({ target: s.tenant, set: { data: row.data, updated_at: row.updated_at } });
    const changed = Object.fromEntries(keys.map((k) => [k, next[k]]));
    audit(c, "org.settings", ws, changed, ws);
    return c.json(next);
  });
}
