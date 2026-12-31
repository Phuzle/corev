import { randomBytes } from "node:crypto";
import type { Context, Hono } from "hono";
import { holdActive } from "../auth/active";
import { type Actor, type Perm, ROLE_PERMS, type Role } from "../auth/rbac";
import { tenantActor } from "../auth/request";
import { HttpError } from "../exec";
import type { ApiTokenCreated, ApiTokenRow } from "../shared/orgs";
import type { ControlStore } from "../store/control";
import { and, desc, eq, inArray } from "drizzle-orm";
import { isSuspended } from "./members";
import { body, DAY, isPerm, isRole, parseJson, sha256 } from "./org-util";
import { clientIp } from "../auth/client-ip";
import type { EnterpriseDeps } from "./routes";
import { teamScope } from "./teams";
import { memberGrants } from "./grants";

// Org-scoped API tokens for CI, the CLI and the MCP server: `Authorization: Bearer corev_<id>_<secret>`.
// control.db `api_tokens` keeps only the SHA-256 of the whole token, looked up by that hash
// (an indexed equality on a hash of the secret, so lookup time says nothing about it).
// A token acts as its creator in one org with only its scopes: at most what its creator's
// role allows today, within their teams' repos. Removing or suspending the creator
// revokes their tokens; demoting them narrows what their tokens can do.

interface TokenRow {
  id: string;
  hash: string;
  tenant: string;
  user_id: string | null;
  name: string;
  scopes: string;
  created_at: number;
  last_used: number | null;
  expires_at: number | null;
  revoked_at: number | null;
}

const PREFIX = "corev_";
const TOKEN_RE = /^corev_([a-f0-9]{8,32})_([A-Za-z0-9_-]{20,})$/;

export const tokenPrefix = (id: string) => `${PREFIX}${id}`;

function tokenStatus(r: TokenRow, now = Date.now()): ApiTokenRow["status"] {
  if (r.revoked_at) return "revoked";
  if (r.expires_at && r.expires_at <= now) return "expired";
  return "active";
}

// One audit row per token and reason a minute, so a broken CI loop can't flood the log.
const recentFailures = new Map<string, number>();

async function reject(c: Context, control: ControlStore, r: TokenRow, reason: string): Promise<null> {
  const key = `${r.id}:${reason}`;
  const now = Date.now();
  if ((recentFailures.get(key) ?? 0) < now - 60_000) {
    recentFailures.set(key, now);
    if (recentFailures.size > 5000) recentFailures.clear();
    await control.audit({ tenant: r.tenant, actor: `token "${r.name}"`, action: "token.rejected", target: tokenPrefix(r.id), detail: { reason, path: new URL(c.req.url).pathname }, ip: clientIp(c) });
  }
  return null;
}

/** The API token behind a request (`Authorization: Bearer corev_…`), as an actor scoped to its org; null when none or not valid. */
export async function tokenActor(c: Context, control: ControlStore): Promise<Actor | null> {
  const h = c.req.header("authorization") ?? "";
  const m = h.match(/^Bearer\s+(\S+)$/i);
  if (!m || !m[1]!.startsWith(PREFIX)) return null;
  const token = m[1]!;
  if (!TOKEN_RE.test(token)) return null;
  const { db, t } = control.orm;
  const [r] = (await db.select().from(t.api_tokens).where(eq(t.api_tokens.hash, sha256(token)))) as TokenRow[];
  if (!r) return null;
  const now = Date.now();
  if (r.revoked_at) return reject(c, control, r, "revoked");
  if (r.expires_at && r.expires_at <= now) return reject(c, control, r, "expired");
  const [who] = r.user_id
    ? await db
        .select({ email: t.users.email, disabled: t.users.disabled, role: t.memberships.role, data: t.memberships.data })
        .from(t.users)
        .innerJoin(t.memberships, and(eq(t.memberships.user_id, t.users.id), eq(t.memberships.tenant, r.tenant)))
        .where(eq(t.users.id, r.user_id))
    : [];
  if (!who || who.disabled || !isRole(who.role)) return reject(c, control, r, "its creator left the organization");
  if (isSuspended(who.data)) return reject(c, control, r, "its creator is suspended");
  const role = who.role as Role;
  const scopes = parseJson<string[]>(r.scopes, []).filter(isPerm);
  const perms = scopes.filter((p) => ROLE_PERMS[role].includes(p));
  const scope = await teamScope(control, r.tenant, r.user_id!, role);
  const extra = await memberGrants(control, r.tenant, r.user_id!, role);
  if (!r.last_used || r.last_used < now - 60_000) await db.update(t.api_tokens).set({ last_used: now }).where(eq(t.api_tokens.id, r.id));
  return {
    kind: "token",
    id: r.id,
    name: `token "${r.name}" (${who.email})`,
    email: who.email,
    perms,
    ...(scope.repos ? { repos: scope.repos } : {}),
    // Grants and budgets as for its creator (src/enterprise/grants.ts). `teams` marks the token's org, then
    // lists the creator's teams so their policy layers apply as they do to the creator.
    ...(extra.grants ? { grants: extra.grants } : {}),
    ...(extra.budgets ? { budgets: extra.budgets } : {}),
    teams: [`tenant:${r.tenant}`, ...(extra.teams ?? [])],
  };
}

export function tokenRoutes(app: Hono, d: EnterpriseDeps) {
  const { control, audit } = d;

  const { db, t } = control.orm;
  const k = t.api_tokens;
  type Person = { id: string; email: string; name: string };
  /** The creators of these tokens, by id. */
  const people = async (rows: TokenRow[]): Promise<Map<string, Person>> => {
    const ids = [...new Set(rows.flatMap((r) => (r.user_id ? [r.user_id] : [])))];
    if (!ids.length) return new Map();
    return new Map((await db.select({ id: t.users.id, email: t.users.email, name: t.users.name }).from(t.users).where(inArray(t.users.id, ids))).map((u) => [u.id, u]));
  };
  const view = (r: TokenRow, users: Map<string, Person>): ApiTokenRow => ({
    id: r.id,
    prefix: tokenPrefix(r.id),
    name: r.name,
    scopes: parseJson<string[]>(r.scopes, []),
    created_by: r.user_id ? (users.get(r.user_id) ?? null) : null,
    created_at: r.created_at,
    last_used: r.last_used,
    expires_at: r.expires_at,
    revoked_at: r.revoked_at,
    status: tokenStatus(r),
  });
  /** People own the tokens they made. A token owns only itself, so a leaked one can't reach its creator's others. */
  const owns = (a: Actor, r: TokenRow) => (a.kind === "user" ? r.user_id === a.id : a.kind === "token" && r.id === a.id);

  /** Everyone sees their own tokens, a token only itself; members.manage sees the whole org's. */
  app.get("/api/w/:ws/tokens", async (c) => {
    const ws = c.req.param("ws");
    const a = tenantActor(c)!;
    const all = a.perms.includes("members.manage");
    const rows = ((await db.select().from(k).where(eq(k.tenant, ws)).orderBy(desc(k.created_at), desc(k.id)).limit(1000)) as TokenRow[]).filter(
      (r) => all || owns(a, r),
    );
    const users = await people(rows);
    return c.json(rows.map((r) => view(r, users)));
  });

  app.post("/api/w/:ws/tokens", async (c) => {
    const ws = c.req.param("ws");
    const a = tenantActor(c)!;
    if (a.kind !== "user") throw new HttpError(403, "only people can make API tokens");
    const b = await body<{ name?: string; scopes?: string[]; expires_days?: number | null }>(c);
    const name = String(b.name ?? "").trim().slice(0, 80);
    if (!name) throw new HttpError(400, "name the token after where it's used");
    const scopes = [...new Set(Array.isArray(b.scopes) ? b.scopes.map(String) : [])];
    if (!scopes.length) throw new HttpError(400, "pick at least one scope");
    for (const s of scopes) if (!isPerm(s)) throw new HttpError(400, `unknown scope "${s}"`);
    const over = scopes.filter((s) => !a.perms.includes(s as Perm));
    if (over.length) throw new HttpError(403, `a token can't do more than you: you don't have ${over.join(", ")}`);
    const days = b.expires_days === undefined ? 90 : b.expires_days;
    if (days !== null && (typeof days !== "number" || !Number.isFinite(days) || days <= 0 || days > 3650)) throw new HttpError(400, "expires_days is 1 to 3650, or null for never");
    const id = randomBytes(6).toString("hex");
    const token = `${PREFIX}${id}_${randomBytes(24).toString("base64url")}`;
    const now = Date.now();
    const row = await control.orm.tx(async (tx) => {
      if (!(await holdActive(control, tx, a.id))) return null;
      const [made] = await tx
        .insert(k)
        .values({ id, hash: sha256(token), tenant: ws, user_id: a.id, name, scopes: JSON.stringify(scopes), created_at: now, expires_at: days === null ? null : now + days * DAY })
        .returning();
      return made as TokenRow;
    });
    if (!row) throw new HttpError(401, "sign in first");
    audit(c, "token.created", tokenPrefix(id), { name, scopes, expires_days: days }, ws);
    const out: ApiTokenCreated = { ...view(row, await people([row])), token };
    return c.json(out, 201);
  });

  /** Revoke: your own tokens, or anyone's with members.manage. */
  app.delete("/api/w/:ws/tokens/:id", async (c) => {
    const ws = c.req.param("ws");
    const a = tenantActor(c)!;
    const [r] = (await db.select().from(k).where(and(eq(k.id, c.req.param("id")), eq(k.tenant, ws)))) as TokenRow[];
    if (!r) throw new HttpError(404, "no such token");
    if (!owns(a, r) && !a.perms.includes("members.manage")) throw new HttpError(403, "you need the members.manage permission to revoke someone else's token");
    if (!r.revoked_at) {
      await db.update(k).set({ revoked_at: Date.now() }).where(eq(k.id, r.id));
      audit(c, "token.revoked", tokenPrefix(r.id), { name: r.name }, ws);
    }
    return c.json({ ok: true });
  });
}
