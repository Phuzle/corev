import type { Hono } from "hono";
import { and, asc, count, eq, gt, isNull, or, sql } from "drizzle-orm";
import { clientIp } from "../../auth/client-ip";
import type { Actor } from "../../auth/rbac";
import { requestActor } from "../../auth/request";
import { HttpError } from "../../exec";
import type { InstanceUser, InstanceUserIdentity, InstanceUserWrite } from "../../shared/orgs";
import type { ControlStore } from "../../store/control";
import { rawRows } from "../../store/info";
import type { OrmDb } from "../../store/orm";
import { body, parseJson } from "../org-util";
import type { EnterpriseDeps } from "../routes";
import { voidCodes } from "../signin/email";
import { userById } from "../signin/users";
import { tokenPrefix } from "../tokens";
import { brandOf, signInSettings } from "./settings";

// Instance → Users: everyone with an account, for instance admins (/api/instance/*, which the
// /api guard limits to them). The rules:
// - the instance always keeps at least one admin whose account is on;
// - nobody turns off their own account;
// - turning an account off ends its sessions and cancels its API tokens and connected MCP apps in
//   every organization, for good. Memberships, teams and roles stay for when it is turned on again.
// Every sign-in, token and grant is made in a transaction that checks the account is still on
// (src/auth/active.ts), so none slips in behind a change.

const BUILT_IN: Record<string, string> = { github: "GitHub", gitlab: "GitLab", slack: "Slack", email: "Email link" };

/** Everyone, by name. */
export async function listUsers(control: ControlStore): Promise<InstanceUser[]> {
  const { db, t } = control.orm;
  const now = Date.now();
  const u = t.users;
  const [people, identities, orgs, tokens, apps, settings] = await Promise.all([
    db.select().from(u).orderBy(asc(sql`lower(${u.name})`), asc(u.email)),
    db
      .select({ user_id: t.identities.user_id, provider: t.identities.provider, login: t.identities.login, last_used: t.identities.last_used, data: t.identities.data })
      .from(t.identities)
      .orderBy(asc(t.identities.created_at), asc(t.identities.provider)),
    db
      .select({ user_id: t.memberships.user_id, id: t.tenants.id, name: t.tenants.name })
      .from(t.memberships)
      .innerJoin(t.tenants, eq(t.tenants.id, t.memberships.tenant))
      .orderBy(asc(t.tenants.position), asc(t.tenants.id)),
    db
      .select({ user_id: t.api_tokens.user_id, n: count() })
      .from(t.api_tokens)
      .where(and(isNull(t.api_tokens.revoked_at), or(isNull(t.api_tokens.expires_at), gt(t.api_tokens.expires_at, now))))
      .groupBy(t.api_tokens.user_id),
    // A connected app has one refresh token that still works; older ones are marked used.
    db
      .select({ user_id: t.oauth_grants.user_id, n: count() })
      .from(t.oauth_grants)
      .where(and(eq(t.oauth_grants.kind, "refresh"), isNull(t.oauth_grants.used_at), gt(t.oauth_grants.expires_at, now)))
      .groupBy(t.oauth_grants.user_id),
    signInSettings(control),
  ]);
  const providers = new Map(settings.providers.map((p) => [p.id, p]));
  const group = <R extends { user_id: string }>(rows: R[]) => {
    const m = new Map<string, R[]>();
    for (const r of rows) m.has(r.user_id) ? m.get(r.user_id)!.push(r) : m.set(r.user_id, [r]);
    return m;
  };
  // A chat account linked from chat says who someone is there; it isn't a way to sign in.
  const ids = group(identities.filter((i) => parseJson<{ via?: unknown }>(i.data, {}).via !== "chat-link"));
  const members = group(orgs);
  const tokensOf = new Map(tokens.map((r) => [r.user_id, Number(r.n)]));
  const appsOf = new Map(apps.map((r) => [r.user_id, Number(r.n)]));
  return people.map((p): InstanceUser => {
    const mine = ids.get(p.id) ?? [];
    const at = parseJson<{ signed_in_at?: unknown }>(p.data, {}).signed_in_at;
    // Accounts that haven't signed in since corev started keeping the time: when a sign-in method was last used.
    const before = Math.max(0, ...mine.map((i) => i.last_used ?? 0)) || null;
    return {
      id: p.id,
      email: p.email,
      name: p.name,
      avatar: p.avatar,
      instance_admin: !!p.instance_admin,
      disabled: !!p.disabled,
      created_at: p.created_at,
      signed_in_at: typeof at === "number" ? at : before,
      identities: mine.map((i): InstanceUserIdentity => {
        const cfg = providers.get(i.provider);
        return { provider: i.provider, name: BUILT_IN[i.provider] ?? cfg?.name ?? i.provider, brand: cfg ? brandOf(cfg) : i.provider in BUILT_IN && i.provider !== "email" ? i.provider : "", login: i.login };
      }),
      orgs: (members.get(p.id) ?? []).map((o) => ({ id: o.id, name: o.name })),
      tokens: tokensOf.get(p.id) ?? 0,
      apps: appsOf.get(p.id) ?? 0,
    };
  });
}

interface Held {
  id: string;
  instance_admin: number;
  disabled: number;
}

/**
 * The admins, the person asking and the person changed, as they are now, held until the
 * transaction ends: a second change waits here and then sees what the first one did. In id
 * order, so two changes can't wait for each other. SQLite runs one write transaction at a time.
 */
async function hold(control: ControlStore, db: OrmDb, ids: [string, string]): Promise<Held[]> {
  const lock = control.orm.dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  return rawRows<Held & Record<string, unknown>>(
    { ...control.orm, db },
    sql`SELECT id, instance_admin, disabled FROM users WHERE instance_admin = 1 OR id IN (${ids[0]}, ${ids[1]}) ORDER BY id${lock}`,
  );
}

/** Ends everything that acts as this person: sessions, sign-in emails, API tokens, MCP apps. */
async function cutOff(control: ControlStore, db: OrmDb, user: { id: string; email: string }) {
  const { t } = control.orm;
  const sessions = await db.delete(t.sessions).where(eq(t.sessions.user_id, user.id)).returning({ hash: t.sessions.hash });
  await voidCodes(control, user.email, db);
  const tokens = await db
    .update(t.api_tokens)
    .set({ revoked_at: Date.now() })
    .where(and(eq(t.api_tokens.user_id, user.id), isNull(t.api_tokens.revoked_at)))
    .returning({ id: t.api_tokens.id, tenant: t.api_tokens.tenant, name: t.api_tokens.name });
  const grants = await db
    .delete(t.oauth_grants)
    .where(eq(t.oauth_grants.user_id, user.id))
    .returning({ kind: t.oauth_grants.kind, used_at: t.oauth_grants.used_at });
  return { sessions: sessions.length, tokens, apps: grants.filter((g) => g.kind === "refresh" && !g.used_at).length };
}

type Outcome = { ok: true; off: boolean } | { ok: false; status: 400 | 403 | 404 | 409; error: string };

/**
 * Makes or removes an instance admin, or turns an account off or on, with its audit rows.
 * A refusal is returned, not thrown: on SQLite a rollback would also undo what other requests
 * wrote meanwhile outside a transaction.
 */
export async function changeUser(control: ControlStore, by: Actor, id: string, want: InstanceUserWrite, ip: string | null): Promise<Outcome> {
  const { t } = control.orm;
  const no = (status: 400 | 403 | 404 | 409, error: string): Outcome => ({ ok: false, status, error });
  return control.orm.tx(async (db): Promise<Outcome> => {
    const held = await hold(control, db, [by.id, id]);
    const active = (h: Held | undefined) => !!h && !!Number(h.instance_admin) && !Number(h.disabled);
    // The admin who asks may have lost that a moment ago.
    if (!active(held.find((h) => h.id === by.id))) return no(403, "only instance admins can change the instance");
    const user = await userById(control, id, db);
    if (!user) return no(404, "no such user");
    const self = id === by.id;
    const was = { admin: !!user.instance_admin, off: !!user.disabled };
    const next = { admin: want.instance_admin ?? was.admin, off: want.disabled ?? was.off };
    if (self && next.off) return no(403, "you can't turn off your own account");
    if (next.admin && !was.admin && next.off) return no(400, "turn the account on first");
    if (was.admin && !was.off && !(next.admin && !next.off) && !held.some((h) => h.id !== id && active(h))) {
      return no(409, self ? "you're the only admin: make somebody else one first" : "the last admin has to stay");
    }

    const log = (action: string, detail: Record<string, unknown> = {}, tenant?: string, target = user.email) =>
      control.audit({ tenant, actor: by.email ?? by.name, action, target, detail: { ...detail, ...(tenant ? {} : { user: id }) }, ip }, db);
    if (next.admin !== was.admin) {
      await db.update(t.users).set({ instance_admin: next.admin ? 1 : 0 }).where(eq(t.users.id, id));
      await log(next.admin ? "instance.admin_added" : "instance.admin_removed");
    }
    if (next.off !== was.off) {
      await db.update(t.users).set({ disabled: next.off ? 1 : 0 }).where(eq(t.users.id, id));
      // Turning it on clears too: whatever an older corev left behind doesn't come back to life.
      const cut = await cutOff(control, db, user);
      await log(next.off ? "user.turned_off" : "user.turned_on", next.off ? { sessions: cut.sessions, tokens: cut.tokens.length, apps: cut.apps } : {});
      // Each organization's own log shows its tokens go.
      for (const k of cut.tokens) await log("token.revoked", { name: k.name, reason: "account turned off", creator: user.email }, k.tenant, tokenPrefix(k.id));
    }
    return { ok: true, off: next.off && !was.off };
  });
}

export function registerInstanceUsers(app: Hono, { control, sup }: EnterpriseDeps) {
  app.get("/api/instance/users", async (c) => c.json(await listUsers(control)));

  app.put("/api/instance/users/:id", async (c) => {
    const a = requestActor(c);
    if (a?.kind !== "user") throw new HttpError(403, "only instance admins can change the instance");
    const b = await body<InstanceUserWrite | null>(c);
    const want: InstanceUserWrite = {};
    for (const k of ["instance_admin", "disabled"] as const) {
      const v = b?.[k];
      if (v === undefined) continue;
      if (typeof v !== "boolean") throw new HttpError(400, `${k} is true or false`);
      want[k] = v;
    }
    if (!Object.keys(want).length) throw new HttpError(400, "nothing to change");
    const id = c.req.param("id");
    const r = await changeUser(control, a, id, want, clientIp(c));
    if (!r.ok) throw new HttpError(r.status, r.error);
    // Open live update streams check their reader now instead of in a few seconds (src/server.ts).
    if (r.off) sup.events.emit("access");
    return c.json((await listUsers(control)).find((u) => u.id === id));
  });
}
