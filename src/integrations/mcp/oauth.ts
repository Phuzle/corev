import type { Context, Hono, Next } from "hono";
import { holdActive } from "../../auth/active";
import { type Actor, can, type Perm, PERMS } from "../../auth/rbac";
import { tenantActor } from "../../auth/request";
import { HttpError } from "../../exec";
import type { McpGrantRow } from "../../shared/mcp";
import type { IntegrationDeps } from "../main-routes";
import { Flows } from "../../store/flows";
import { jsonText } from "../../store/orm";
import { and, count, desc, eq, gt, inArray, isNull, lt, min, notInArray, asc } from "drizzle-orm";
import { clientAddress, esc, originOf, sameSecret, secret, sha256, sha256url, shortId } from "./util";

// OAuth 2.1 for corev's MCP server (Enterprise), as the MCP authorization spec asks:
//   - protected resource metadata (RFC 9728) and authorization server metadata (RFC 8414);
//   - dynamic client registration (RFC 7591) for public clients (no client secrets);
//   - the authorization code flow with PKCE, S256 only, and the `resource` parameter (RFC 8707);
//   - an approval page where the signed-in member picks the org and the scopes;
//   - codes (10 min, single use) and access (1 h) and refresh (30 days, rotated on every use)
//     tokens stored as SHA-256 only in control.db `oauth_grants`. A code or refresh token used
//     twice revokes everything issued from that approval (its "family").
// Personal has no sign-in, so it has no OAuth: it uses MCP tokens (http.ts).

/** OAuth scopes are corev permissions: what an MCP client can do, at most what the member's role allows. */
export const MCP_SCOPES: Perm[] = ["mcp.use", "review.view", "review.run", "review.post", "review.edit_description", "memory.view"];

const CODE_MS = 10 * 60_000;
const ACCESS_MS = 3600_000;
const REFRESH_MS = 30 * 86_400_000;
const PENDING_MS = 10 * 60_000;
export const ACCESS_PREFIX = "corevmcp_at_";
const REFRESH_PREFIX = "corevmcp_rt_";

interface ClientData {
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  created_ip: string | null;
}

interface GrantRow {
  hash: string;
  kind: "code" | "access" | "refresh";
  client_id: string;
  tenant: string;
  user_id: string;
  scopes: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
  data: string;
}

interface GrantData {
  family: string;
  challenge?: string;
  redirect_uri?: string;
  last_used?: number;
}

interface Pending {
  client_id: string;
  client_name: string;
  redirect_uri: string;
  state: string | null;
  challenge: string;
  scopes: Perm[];
  created: number;
  csrf: string;
  user?: string;
}

const registrations: number[] = [];

const parse = <T>(s: string, d: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return d;
  }
};

/** The resource an access token is for: this server's /mcp. */
export const resourceOf = (c: Context) => `${originOf(c)}/mcp`;

const sameResource = (a: string, b: string) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.protocol === y.protocol && x.host.toLowerCase() === y.host.toLowerCase() && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, "");
  } catch {
    return false;
  }
};

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const BAD_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "about:", "blob:", "ftp:", "ws:", "wss:"]);

/** https anywhere, http only to this computer, or an app's own scheme (cursor://, vscode://). */
function redirectOk(u: string): boolean {
  if (u.length > 500) return false;
  let x: URL;
  try {
    x = new URL(u);
  } catch {
    return false;
  }
  if (x.hash || u.includes("#")) return false;
  if (x.protocol === "https:") return true;
  if (x.protocol === "http:") return LOOPBACK_HOSTS.has(x.hostname) || x.hostname === "[::1]";
  return /^[a-z][a-z0-9+.-]*:$/.test(x.protocol) && !BAD_SCHEMES.has(x.protocol);
}

/** Exact match, except a loopback http redirect may use any port (RFC 8252 §7.3). */
function redirectMatches(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  try {
    const r = new URL(registered);
    const a = new URL(asked);
    return r.protocol === "http:" && a.protocol === "http:" && LOOPBACK_HOSTS.has(r.hostname) && r.hostname === a.hostname && r.pathname === a.pathname && r.search === a.search;
  } catch {
    return false;
  }
}

async function clientOf(deps: IntegrationDeps, id: string): Promise<(ClientData & { id: string }) | null> {
  if (!id || id.length > 100) return null;
  const k = deps.control.orm.t.oauth_clients;
  const [r] = await deps.control.orm.db.select({ id: k.id, data: k.data }).from(k).where(eq(k.id, id));
  return r ? { id: r.id, ...parse<ClientData>(r.data, { client_name: "MCP client", redirect_uris: [], grant_types: [], created_ip: null }) } : null;
}

/** A user as an actor (no org yet), when they still exist and aren't disabled. */
async function userActor(deps: IntegrationDeps, id: string): Promise<Actor | null> {
  const t = deps.control.orm.t.users;
  const [u] = await deps.control.orm.db.select({ id: t.id, email: t.email, name: t.name, instance_admin: t.instance_admin, disabled: t.disabled }).from(t).where(eq(t.id, id));
  if (!u || u.disabled) return null;
  return { kind: "user", id: u.id, name: u.name || u.email, email: u.email, instance_admin: !!u.instance_admin, perms: [] };
}

/** The member in one org, narrowed to the granted scopes; null when they left or may not use MCP. */
async function memberWith(deps: IntegrationDeps, base: Actor, tenant: string, scopes: string[], ip: string | null): Promise<Actor | null> {
  const m = await deps.auth?.inTenant(base, tenant, { ip });
  if (!m || !can(m, "mcp.use")) return null;
  return { ...m, perms: m.perms.filter((p) => scopes.includes(p)) };
}

const grants = (deps: IntegrationDeps) => deps.control.orm.t.oauth_grants;
const familyOf = (deps: IntegrationDeps) => jsonText(deps.control.orm, grants(deps).data, "family");

async function grantRow(deps: IntegrationDeps, hash: string, kinds: string[]): Promise<GrantRow | null> {
  const g = grants(deps);
  return ((await deps.control.orm.db.select().from(g).where(and(eq(g.hash, hash), inArray(g.kind, kinds))))[0] as GrantRow | undefined) ?? null;
}

/** Marks a code or refresh token used; false when another request used it first. */
async function claim(deps: IntegrationDeps, hash: string): Promise<boolean> {
  const g = grants(deps);
  return (await deps.control.orm.db.update(g).set({ used_at: Date.now() }).where(and(eq(g.hash, hash), isNull(g.used_at))).returning({ hash: g.hash })).length > 0;
}

async function revokeFamily(deps: IntegrationDeps, family: string) {
  await deps.control.orm.db.delete(grants(deps)).where(eq(familyOf(deps), family));
}

/** Stores grants of `userId`; false, storing none, when their account was turned off meanwhile. */
async function store(deps: IntegrationDeps, userId: string, rows: Omit<GrantRow, "used_at">[]): Promise<boolean> {
  return deps.control.orm.tx(async (db) => {
    if (!(await holdActive(deps.control, db, userId))) return false;
    await db.insert(grants(deps)).values(rows);
    return true;
  });
}

/** A fresh access and refresh token; null when the member's account was turned off meanwhile. */
async function issue(deps: IntegrationDeps, g: { client_id: string; tenant: string; user_id: string; scopes: string[]; family: string }) {
  const access = `${ACCESS_PREFIX}${secret()}`;
  const refresh = `${REFRESH_PREFIX}${secret()}`;
  const now = Date.now();
  const data = JSON.stringify({ family: g.family });
  const row = { client_id: g.client_id, tenant: g.tenant, user_id: g.user_id, scopes: JSON.stringify(g.scopes), created_at: now, data };
  const stored = await store(deps, g.user_id, [
    { ...row, hash: sha256(access), kind: "access", expires_at: now + ACCESS_MS },
    { ...row, hash: sha256(refresh), kind: "refresh", expires_at: now + REFRESH_MS },
  ]);
  if (!stored) return null;
  // Expired rows go now and then.
  if (Math.random() < 0.05) await deps.control.orm.db.delete(grants(deps)).where(lt(grants(deps).expires_at, now - 86_400_000));
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: g.scopes.join(" ") };
}

/** The member behind an OAuth access token, in its org with its scopes; null when not valid. */
export async function oauthActor(deps: IntegrationDeps, token: string, ip: string | null): Promise<{ ws: string; who: Actor; client: string } | null> {
  if (!deps.auth || !token.startsWith(ACCESS_PREFIX) || token.length > 200) return null;
  const r = await grantRow(deps, sha256(token), ["access"]);
  if (!r || r.expires_at <= Date.now()) return null;
  const base = await userActor(deps, r.user_id);
  const who = base && await memberWith(deps, base, r.tenant, parse<string[]>(r.scopes, []), ip);
  if (!who) return null;
  const d = parse<GrantData>(r.data, { family: "" });
  if (!d.last_used || d.last_used < Date.now() - 60_000) {
    // last_used on this token and its family's live refresh token (the connected-apps list shows it).
    const g = grants(deps);
    const now = Date.now();
    await deps.control.orm.tx(async (db) => {
      const rows = await db
        .select({ hash: g.hash, data: g.data })
        .from(g)
        .where(and(eq(familyOf(deps), d.family), eq(g.kind, "refresh"), isNull(g.used_at)));
      for (const x of [...rows, { hash: r.hash, data: r.data }]) {
        await db.update(g).set({ data: JSON.stringify({ ...parse<GrantData>(x.data, { family: d.family }), last_used: now }) }).where(eq(g.hash, x.hash));
      }
    });
  }
  return { ws: r.tenant, who, client: (await clientOf(deps, r.client_id))?.client_name ?? "OAuth client" };
}

const scopesFrom = (v: unknown): Perm[] => {
  const asked = String(v ?? "").split(/[\s,]+/).filter(Boolean);
  const known = asked.filter((s): s is Perm => (MCP_SCOPES as string[]).includes(s));
  const out = known.length ? known : [...MCP_SCOPES];
  return out.includes("mcp.use") ? out : ["mcp.use", ...out];
};

const tokenError = (c: Context, error: string, description: string, status = 400) => {
  c.header("Cache-Control", "no-store");
  return c.json({ error, error_description: description }, status as 400);
};

/** A form or JSON body: one value per key, and every value of a repeated key (`scope` on the approval form). */
async function formOf(c: Context): Promise<{ f: Record<string, string>; all: Record<string, string[]> }> {
  const type = c.req.header("content-type") ?? "";
  if (type.includes("application/json")) {
    const b = await c.req.json<Record<string, unknown>>().catch(() => ({}));
    const one = Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Array.isArray(v) ? String(v[0] ?? "") : String(v ?? "")]));
    const all = Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : [String(v ?? "")]]));
    return { f: one, all };
  }
  const text = await c.req.text();
  if (text.length > 20_000) throw new HttpError(413, "request too large");
  const q = new URLSearchParams(text);
  const all: Record<string, string[]> = {};
  for (const [k, v] of q) (all[k] ??= []).push(v);
  return { f: Object.fromEntries(q), all };
}

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · corev</title>
<style>
:root{color-scheme:light dark;--fg:#1c1520;--muted:#6b6070;--bg:#faf8fb;--card:#fff;--line:#e7e1ea;--accent:#7c3a8c;--accent-fg:#fff}
@media (prefers-color-scheme:dark){:root{--fg:#f1ecf3;--muted:#a99fad;--bg:#141016;--card:#1d1820;--line:#2f2833;--accent:#c084d4;--accent-fg:#1c1520}}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--fg);display:grid;place-items:center;min-height:100vh;padding:24px}
.card{width:100%;max-width:440px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:24px}
h1{font-size:18px;margin:0 0 4px}p{margin:0 0 12px;color:var(--muted)}.brand{display:flex;align-items:center;gap:8px;font-weight:600;margin-bottom:16px}
.dot{width:22px;height:22px;border-radius:6px;background:var(--accent);display:inline-block}
fieldset{border:1px solid var(--line);border-radius:8px;margin:0 0 12px;padding:10px 12px}legend{font-size:12px;color:var(--muted);padding:0 4px}
label{display:flex;gap:8px;align-items:flex-start;padding:4px 0}label small{display:block;color:var(--muted)}code{font-size:12px}
.row{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}button{font:inherit;border-radius:8px;padding:8px 14px;border:1px solid var(--line);background:transparent;color:var(--fg);cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg);font-weight:600}.warn{color:#b45309}
</style></head><body><main class="card"><div class="brand"><span class="dot" aria-hidden="true"></span>corev</div>${body}</main></body></html>`;
}

const SCOPE_TEXT: Record<string, string> = {
  "mcp.use": "Use corev from this app",
  "review.view": "Read reviews and findings",
  "review.run": "Start, cancel and rerun reviews; accept or reject findings",
  "review.post": "Post reviews to pull requests (when an admin allows it)",
  "review.edit_description": "Change pull request descriptions (when an admin allows it)",
  "memory.view": "Search review memory and propose entries",
};

function errorPage(c: Context, message: string, status = 400) {
  return c.html(page("Can't connect", `<h1>Can't connect this app</h1><p>${esc(message)}</p><p>Start again from the app you were connecting.</p>`), status as 400);
}

/** Back to the client with an error (only once its redirect URI is known to be its own). */
function redirectError(c: Context, p: { redirect_uri: string; state: string | null }, error: string, description: string) {
  const u = new URL(p.redirect_uri);
  u.searchParams.set("error", error);
  u.searchParams.set("error_description", description);
  if (p.state) u.searchParams.set("state", p.state);
  u.searchParams.set("iss", originOf(c));
  return c.redirect(u.toString(), 302);
}

export function oauthRoutes(app: Hono, deps: IntegrationDeps) {
  const { control } = deps;
  const pending = new Flows<Pending>(control, "mcp", PENDING_MS, 2000);

  const resourceMeta = (c: Context) =>
    c.json({
      resource: resourceOf(c),
      authorization_servers: [originOf(c)],
      scopes_supported: MCP_SCOPES,
      bearer_methods_supported: ["header"],
      resource_name: "corev",
      resource_documentation: `${originOf(c)}/`,
    });
  app.get("/.well-known/oauth-protected-resource", resourceMeta);
  app.get("/.well-known/oauth-protected-resource/mcp", resourceMeta);

  app.get("/.well-known/oauth-authorization-server", (c) => {
    const o = originOf(c);
    return c.json({
      issuer: o,
      authorization_endpoint: `${o}/oauth/authorize`,
      token_endpoint: `${o}/oauth/token`,
      registration_endpoint: `${o}/oauth/register`,
      revocation_endpoint: `${o}/oauth/revoke`,
      scopes_supported: MCP_SCOPES,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: false,
    });
  });

  // ---- dynamic client registration (public clients only)

  app.post("/oauth/register", async (c) => {
    const now = Date.now();
    while (registrations.length && registrations[0]! < now - 60_000) registrations.shift();
    if (registrations.length >= 30) return tokenError(c, "temporarily_unavailable", "too many registrations: try again in a minute", 429);
    const b = await c.req.json<Record<string, unknown>>().catch(() => null);
    if (!b || typeof b !== "object") return tokenError(c, "invalid_client_metadata", "send the client's metadata as JSON");
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
    if (!uris.length || uris.length > 10) return tokenError(c, "invalid_redirect_uri", "give 1 to 10 redirect_uris");
    const bad = uris.find((u) => !redirectOk(u));
    if (bad) return tokenError(c, "invalid_redirect_uri", `${bad.slice(0, 100)} isn't allowed: use https, http on localhost, or an app's own scheme`);
    const grants = Array.isArray(b.grant_types) ? b.grant_types.map(String) : ["authorization_code", "refresh_token"];
    if (grants.some((g) => g !== "authorization_code" && g !== "refresh_token")) return tokenError(c, "invalid_client_metadata", "grant_types are authorization_code and refresh_token");
    const responses = Array.isArray(b.response_types) ? b.response_types.map(String) : ["code"];
    if (responses.some((r) => r !== "code")) return tokenError(c, "invalid_client_metadata", "response_types is code");
    const k = control.orm.t.oauth_clients;
    const clients = async () => Number((await control.orm.db.select({ n: count() }).from(k))[0]?.n ?? 0);
    if ((await clients()) >= 5000) {
      // Clients registered over a week ago that never got a grant go first.
      const used = control.orm.db.selectDistinct({ id: control.orm.t.oauth_grants.client_id }).from(control.orm.t.oauth_grants);
      await control.orm.db.delete(k).where(and(lt(k.created_at, now - 7 * 86_400_000), notInArray(k.id, used)));
      if ((await clients()) >= 5000) return tokenError(c, "temporarily_unavailable", "too many registered clients", 429);
    }
    registrations.push(now);
    const id = `mcp_${secret(16)}`;
    const name = (typeof b.client_name === "string" && b.client_name.trim() ? b.client_name.trim() : "MCP client").slice(0, 100);
    const data: ClientData = { client_name: name, redirect_uris: uris, grant_types: grants, created_ip: clientAddress(c) };
    await control.orm.db.insert(k).values({ id, data: JSON.stringify(data), created_at: now });
    c.header("Cache-Control", "no-store");
    return c.json({ client_id: id, client_id_issued_at: Math.floor(now / 1000), client_name: name, redirect_uris: uris, grant_types: grants, response_types: ["code"], token_endpoint_auth_method: "none" }, 201);
  });

  // ---- authorization: check the request, then the signed-in member approves it

  app.get("/oauth/authorize", async (c: Context, next: Next) => {
    const q = c.req.query();
    if (q.request) {
      const p = await pending.get(q.request);
      if (!p) return errorPage(c, "This sign-in link expired or was already used.");
      const me = await deps.auth?.actorOf(c);
      // Not signed in: the corev page shows sign-in, then comes back to this short URL.
      if (!me || me.kind !== "user") return next();
      p.user = me.id;
      await pending.change(q.request, p);
      const ip = clientAddress(c);
      const { t: tb } = control.orm;
      const mine = await control.orm.db
        .select({ id: tb.memberships.tenant, name: tb.tenants.name })
        .from(tb.memberships)
        .innerJoin(tb.tenants, eq(tb.tenants.id, tb.memberships.tenant))
        .where(eq(tb.memberships.user_id, me.id))
        .orderBy(asc(tb.tenants.position), asc(tb.tenants.name));
      const orgs: { id: string; name: string; m: Actor | null }[] = [];
      for (const o of mine) {
        const m = await deps.auth!.inTenant(me, o.id, { ip });
        if (m && can(m, "mcp.use")) orgs.push({ ...o, m });
      }
      if (!orgs.length) return errorPage(c, "None of your organizations lets you use corev's MCP server (it needs the mcp.use permission).", 403);
      const redirectHost = (() => {
        try {
          const u = new URL(p.redirect_uri);
          return u.protocol === "http:" || u.protocol === "https:" ? u.host : u.protocol.replace(/:$/, "");
        } catch {
          return p.redirect_uri;
        }
      })();
      const body = `<h1>Connect ${esc(p.client_name)}</h1>
<p>${esc(p.client_name)} wants to use corev as <strong>${esc(me.email ?? me.name)}</strong>. It will act as you, with your role's permissions and your teams' repos.</p>
<form method="post" action="/oauth/authorize">
<input type="hidden" name="request" value="${esc(q.request)}"><input type="hidden" name="csrf" value="${esc(p.csrf)}">
<fieldset><legend>Organization</legend>${orgs.map((o, i) => `<label><input type="radio" name="org" value="${esc(o.id)}"${i === 0 ? " checked" : ""} required> ${esc(o.name)}</label>`).join("")}</fieldset>
<fieldset><legend>It may</legend>${p.scopes
        .map((s) => `<label><input type="checkbox" name="scope" value="${esc(s)}" checked${s === "mcp.use" ? " disabled" : ""}> <span>${esc(SCOPE_TEXT[s] ?? s)}<small><code>${esc(s)}</code></small></span></label>`)
        .join("")}<input type="hidden" name="scope" value="mcp.use"></fieldset>
<p>After you approve, your browser goes back to <code>${esc(redirectHost)}</code>. You can disconnect it any time under Integrations → MCP.</p>
<div class="row"><button type="submit" name="decision" value="deny">Deny</button><button class="primary" type="submit" name="decision" value="approve">Approve</button></div>
</form>`;
      c.header("Cache-Control", "no-store");
      return c.html(page(`Connect ${p.client_name}`, body));
    }

    if (!deps.auth) return c.notFound();
    const client = await clientOf(deps, q.client_id ?? "");
    if (!client) return errorPage(c, "This app isn't registered with corev (unknown client_id).");
    const redirect = q.redirect_uri ?? (client.redirect_uris.length === 1 ? client.redirect_uris[0]! : "");
    if (!redirect || !client.redirect_uris.some((r) => redirectMatches(r, redirect))) return errorPage(c, "The app's redirect address doesn't match the one it registered.");
    const back = { redirect_uri: redirect, state: q.state ?? null };
    if (q.response_type !== "code") return redirectError(c, back, "unsupported_response_type", "response_type must be code");
    if (!q.code_challenge || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge)) return redirectError(c, back, "invalid_request", "PKCE is required: send code_challenge");
    if (q.code_challenge_method !== "S256") return redirectError(c, back, "invalid_request", "code_challenge_method must be S256");
    if (q.resource && !sameResource(q.resource, resourceOf(c))) return redirectError(c, back, "invalid_target", `this server's resource is ${resourceOf(c)}`);
    const id = secret(16);
    const kept = await pending.put(id, { client_id: client.id, client_name: client.client_name, redirect_uri: redirect, state: q.state ?? null, challenge: q.code_challenge, scopes: scopesFrom(q.scope), created: Date.now(), csrf: secret(16) });
    if (!kept) return redirectError(c, back, "temporarily_unavailable", "too many sign-ins in progress");
    return c.redirect(`/oauth/authorize?request=${id}`, 302);
  });

  app.post("/oauth/authorize", async (c) => {
    if (!deps.auth) return c.notFound();
    // A form on corev's own page: a request from another site doesn't get here with a session.
    const origin = c.req.header("origin");
    if (origin && origin !== "null" && origin !== originOf(c)) return errorPage(c, "This approval came from another site.", 403);
    const { f, all } = await formOf(c);
    const p = await pending.get(f.request ?? "");
    if (!p) return errorPage(c, "This sign-in link expired or was already used.");
    const me = await deps.auth.actorOf(c);
    if (!me || me.kind !== "user" || me.id !== p.user || !sameSecret(f.csrf ?? "", p.csrf)) return errorPage(c, "Sign in to corev and approve again.", 403);
    if (!(await pending.take(f.request!))) return errorPage(c, "This sign-in link expired or was already used.");
    if (f.decision !== "approve") return redirectError(c, p, "access_denied", "the member didn't approve");
    const picked = (all.scope ?? []).filter((s): s is Perm => (PERMS as readonly string[]).includes(s));
    const scopes = [...new Set(picked.filter((s) => p.scopes.includes(s)))];
    if (!scopes.includes("mcp.use")) scopes.unshift("mcp.use");
    const org = f.org ?? "";
    if (!await memberWith(deps, me, org, scopes, clientAddress(c))) return errorPage(c, "You can't use corev's MCP server in that organization.", 403);
    const code = secret();
    const now = Date.now();
    const stored = await store(deps, me.id, [
      {
        hash: sha256(code),
        kind: "code",
        client_id: p.client_id,
        tenant: org,
        user_id: me.id,
        scopes: JSON.stringify(scopes),
        created_at: now,
        expires_at: now + CODE_MS,
        data: JSON.stringify({ family: shortId() + shortId(), challenge: p.challenge, redirect_uri: p.redirect_uri }),
      },
    ]);
    if (!stored) return errorPage(c, "Sign in to corev and approve again.", 403);
    await control.audit({ tenant: org, actor: me.name, action: "mcp.oauth.approved", target: p.client_id, detail: { client: p.client_name, scopes } });
    const u = new URL(p.redirect_uri);
    u.searchParams.set("code", code);
    if (p.state) u.searchParams.set("state", p.state);
    u.searchParams.set("iss", originOf(c));
    return c.redirect(u.toString(), 302);
  });

  // ---- tokens

  app.post("/oauth/token", async (c) => {
    if (!deps.auth) return c.notFound();
    const { f } = await formOf(c);
    let clientId = f.client_id ?? "";
    const basic = c.req.header("authorization")?.match(/^Basic\s+(\S+)$/i);
    if (basic) clientId = decodeURIComponent(Buffer.from(basic[1]!, "base64").toString().split(":")[0] ?? "");
    const client = await clientOf(deps, clientId);
    if (!client) return tokenError(c, "invalid_client", "unknown client_id", 401);
    if (f.resource && !sameResource(f.resource, resourceOf(c))) return tokenError(c, "invalid_target", `this server's resource is ${resourceOf(c)}`);
    const ip = clientAddress(c);

    if (f.grant_type === "authorization_code") {
      const r = await grantRow(deps, sha256(f.code ?? ""), ["code"]);
      if (!r) return tokenError(c, "invalid_grant", "unknown or expired code");
      const d = parse<GrantData>(r.data, { family: "" });
      if (r.used_at) {
        // A code used twice: someone else may hold it. Everything issued from it goes.
        await revokeFamily(deps, d.family);
        return tokenError(c, "invalid_grant", "this code was already used");
      }
      if (r.expires_at <= Date.now()) return tokenError(c, "invalid_grant", "the code expired");
      if (r.client_id !== client.id) return tokenError(c, "invalid_grant", "the code belongs to another client");
      if (f.redirect_uri && f.redirect_uri !== d.redirect_uri) return tokenError(c, "invalid_grant", "redirect_uri doesn't match the authorization request");
      const v = f.code_verifier ?? "";
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(v) || !d.challenge || !sameSecret(sha256url(v), d.challenge)) return tokenError(c, "invalid_grant", "code_verifier doesn't match the code_challenge");
      if (!(await claim(deps, r.hash))) {
        await revokeFamily(deps, d.family);
        return tokenError(c, "invalid_grant", "this code was already used");
      }
      const scopes = parse<string[]>(r.scopes, []);
      const base = await userActor(deps, r.user_id);
      const pair = base && (await memberWith(deps, base, r.tenant, scopes, ip)) ? await issue(deps, { client_id: client.id, tenant: r.tenant, user_id: r.user_id, scopes, family: d.family }) : null;
      if (!pair) return tokenError(c, "invalid_grant", "the member can no longer use corev's MCP server in this organization");
      c.header("Cache-Control", "no-store");
      return c.json(pair);
    }

    if (f.grant_type === "refresh_token") {
      const r = await grantRow(deps, sha256(f.refresh_token ?? ""), ["refresh"]);
      if (!r) return tokenError(c, "invalid_grant", "unknown or revoked refresh token");
      const d = parse<GrantData>(r.data, { family: "" });
      if (r.used_at) {
        // Rotation: an old refresh token coming back means it leaked. Revoke the whole family.
        await revokeFamily(deps, d.family);
        await control.audit({ tenant: r.tenant, actor: "corev", action: "mcp.oauth.refresh_reused", target: r.client_id });
        return tokenError(c, "invalid_grant", "this refresh token was already used; the app must sign in again");
      }
      if (r.expires_at <= Date.now()) return tokenError(c, "invalid_grant", "the refresh token expired");
      if (r.client_id !== client.id) return tokenError(c, "invalid_grant", "the refresh token belongs to another client");
      let scopes = parse<string[]>(r.scopes, []);
      if (f.scope) {
        const asked = f.scope.split(/\s+/).filter(Boolean);
        if (asked.some((s) => !scopes.includes(s))) return tokenError(c, "invalid_scope", "a refresh can't add scopes");
        scopes = asked.includes("mcp.use") ? asked : ["mcp.use", ...asked];
      }
      if (!(await claim(deps, r.hash))) {
        await revokeFamily(deps, d.family);
        return tokenError(c, "invalid_grant", "this refresh token was already used; the app must sign in again");
      }
      // The access tokens of the old pair go with it.
      await control.orm.db.delete(grants(deps)).where(and(eq(grants(deps).kind, "access"), eq(familyOf(deps), d.family)));
      const base = await userActor(deps, r.user_id);
      const pair = base && (await memberWith(deps, base, r.tenant, scopes, ip)) ? await issue(deps, { client_id: client.id, tenant: r.tenant, user_id: r.user_id, scopes, family: d.family }) : null;
      if (!pair) return tokenError(c, "invalid_grant", "the member can no longer use corev's MCP server in this organization");
      c.header("Cache-Control", "no-store");
      return c.json(pair);
    }

    return tokenError(c, "unsupported_grant_type", "grant_type is authorization_code or refresh_token");
  });

  /** RFC 7009: always 200; a known token takes its whole family with it. */
  app.post("/oauth/revoke", async (c) => {
    if (!deps.auth) return c.notFound();
    const { f } = await formOf(c);
    const r = await grantRow(deps, sha256(f.token ?? ""), ["access", "refresh"]);
    if (r && (!f.client_id || f.client_id === r.client_id)) await revokeFamily(deps, parse<GrantData>(r.data, { family: "" }).family);
    return c.body(null, 200);
  });

  // ---- the member's connected apps (Integrations → MCP)

  app.get("/api/w/:ws/mcp/grants", async (c) => {
    if (!deps.auth) return c.json([]);
    const me = tenantActor(c);
    if (!me || me.kind !== "user") return c.json([]);
    const g = grants(deps);
    const rows = (await control.orm.db
      .select()
      .from(g)
      .where(and(eq(g.tenant, c.req.param("ws")), eq(g.user_id, me.id), eq(g.kind, "refresh"), isNull(g.used_at), gt(g.expires_at, Date.now())))
      .orderBy(desc(g.created_at), asc(g.hash))) as GrantRow[];
    const out: McpGrantRow[] = [];
    for (const r of rows) {
      const d = parse<GrantData>(r.data, { family: "" });
      const [first] = await control.orm.db.select({ t: min(g.created_at) }).from(g).where(eq(familyOf(deps), d.family));
      out.push({
        id: d.family,
        client_name: (await clientOf(deps, r.client_id))?.client_name ?? "MCP client",
        scopes: parse<string[]>(r.scopes, []),
        created_at: first?.t == null ? r.created_at : Number(first.t),
        last_used: d.last_used ?? null,
        expires_at: r.expires_at,
      });
    }
    return c.json(out);
  });

  app.delete("/api/w/:ws/mcp/grants/:id", async (c) => {
    if (!deps.auth) throw new HttpError(404, "OAuth is an Enterprise feature");
    const me = tenantActor(c);
    if (!me || me.kind !== "user") throw new HttpError(403, "only people can disconnect their apps");
    const id = c.req.param("id");
    const g = grants(deps);
    const mine = await control.orm.db
      .select({ hash: g.hash })
      .from(g)
      .where(and(eq(g.tenant, c.req.param("ws")), eq(g.user_id, me.id), eq(familyOf(deps), id)))
      .limit(1);
    if (!mine.length) throw new HttpError(404, "no such connected app");
    await revokeFamily(deps, id);
    deps.audit(c, "mcp.oauth.revoked", id, undefined, c.req.param("ws"));
    return c.json({ ok: true });
  });
}
