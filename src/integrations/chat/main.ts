import { createHash, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { clientIp } from "../../auth/client-ip";
import type { Actor } from "../../auth/rbac";
import { HttpError } from "../../exec";
import type { ControlStore } from "../../store/control";
import { and, asc, eq, gte, isNull, like, lt, or, type SQL } from "drizzle-orm";
import type { IntegrationDeps, IntegrationRoutes } from "../main-routes";

// Main-process side of the chat bots: linking a chat account to a member (the bot sends a
// one-time link, control.db `chat_links`), finding the member behind a chat user for the
// worker (by a linked identity, or a verified email when the integration allows it), and
// inbound webhooks for apps that push to corev (Teams, Google Chat) under /hooks/chat/.
//
// A chat account is an identity in control.db `identities`: provider = the app
// ("slack"), subject = "<team>:<user>" (or "<user>" for apps without teams). Sign in
// with Slack stores the same shape, so a member who signed in with Slack is known to the
// bot without linking. Links made here carry data.via = "chat-link", and only those can
// be removed from chat: a sign-in identity stays.

/** The largest inbound chat webhook body (Teams activities and Google Chat events are a few KB). */
export const CHAT_HOOK_MAX = 256 * 1024;

/** How long a link the bot sends stays valid. */
export const CHAT_LINK_TTL_MS = 15 * 60_000;

const CHAT_PROVIDERS = ["slack", "teams", "discord", "googlechat", "mattermost"] as const;
type ChatProvider = (typeof CHAT_PROVIDERS)[number];

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function chatUserOf(p: any): { provider: ChatProvider; subject: string } {
  const provider = str(p?.provider) as ChatProvider;
  if (!CHAT_PROVIDERS.includes(provider)) throw new HttpError(400, "unknown chat app");
  const id = str(p?.id, 128);
  const team = str(p?.team, 128);
  if (!/^[\w.:@-]{1,128}$/.test(id) || (team && !/^[\w.:@-]{1,128}$/.test(team))) throw new HttpError(400, "bad chat user id");
  return { provider, subject: team ? `${team}:${id}` : id };
}

/** Enterprise sign-in, kept from registerChatMain (main handlers are made before routes run; both live in main). */
let auth: IntegrationDeps["auth"] = null;

interface UserRow {
  id: string;
  email: string;
  name: string;
}

/** How an identity was made: "chat-link" for one linked from chat (identities.data.via). */
function viaOf(data: string | null | undefined): string | null {
  try {
    const v = (JSON.parse(data || "{}") as { via?: unknown }).via;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

/** A chat app's identity rows: provider "slack" or an instance-suffixed "slack:…". */
function ofProvider(control: ControlStore, provider: string): SQL {
  const i = control.orm.t.identities;
  return or(eq(i.provider, provider), like(i.provider, `${provider}:%`))!;
}

/** Who a chat account is linked to: null for nobody, "off" when that person's account is turned off. */
async function identityUser(control: ControlStore, provider: ChatProvider, subject: string): Promise<UserRow | "off" | null> {
  const { db, t } = control.orm;
  const i = t.identities;
  const rows = await db
    .select({ id: t.users.id, email: t.users.email, name: t.users.name, disabled: t.users.disabled })
    .from(i)
    .innerJoin(t.users, eq(t.users.id, i.user_id))
    .where(and(ofProvider(control, provider), eq(i.subject, subject)))
    .orderBy(asc(i.created_at), asc(i.provider));
  return rows.find((r) => !r.disabled) ?? (rows.length ? "off" : null);
}

/** Deletes a chat-link identity (never one used to sign in); true when one was removed. */
async function removeChatLink(control: ControlStore, provider: string, subject: string, userId?: string): Promise<boolean> {
  const i = control.orm.t.identities;
  const key = and(eq(i.provider, provider), eq(i.subject, subject), ...(userId === undefined ? [] : [eq(i.user_id, userId)]));
  return control.orm.tx(async (db) => {
    const [r] = await db.select({ data: i.data }).from(i).where(key);
    if (!r || viaOf(r.data) !== "chat-link") return false;
    await db.delete(i).where(key);
    return true;
  });
}

/** The member (with their role, perms, teams and grants in `tenant`) behind a chat user, or null. */
export async function chatMember(control: ControlStore, tenant: string, p: any): Promise<{ who: Actor | null; via?: "identity" | "email" }> {
  if (!auth) return { who: null };
  const { provider, subject } = chatUserOf(p);
  let via: "identity" | "email" = "identity";
  const linked = await identityUser(control, provider, subject);
  // Known, and turned off: their chat account doesn't become somebody else through a matching email.
  if (linked === "off") return { who: null };
  let u = linked;
  if (!u && p?.match_email === true && p?.email_verified === true) {
    const email = str(p?.email, 320);
    if (email.includes("@")) {
      const users = control.orm.t.users;
      // users.email compares without case (NOCASE on SQLite, the nocase collation on PostgreSQL).
      [u = null] = await control.orm.db.select({ id: users.id, email: users.email, name: users.name }).from(users).where(and(eq(users.email, email), eq(users.disabled, 0)));
      via = "email";
    }
  }
  if (!u) return { who: null };
  const who = await auth.inTenant({ kind: "user", id: u.id, name: u.name || u.email, email: u.email, perms: [] }, tenant);
  if (!who) return { who: null };
  if (via === "identity") {
    const i = control.orm.t.identities;
    await control.orm.db.update(i).set({ last_used: Date.now() }).where(and(ofProvider(control, provider), eq(i.subject, subject)));
  }
  return { who, via };
}

/** A one-time link token for a chat account: only its hash is stored; older unused ones for that account stop working. */
export async function createChatLink(control: ControlStore, tenant: string, p: any): Promise<{ token: string; expires_at: number }> {
  if (!auth) throw new HttpError(400, "linking chat accounts is for organizations");
  const { provider, subject } = chatUserOf(p);
  const token = randomBytes(24).toString("base64url");
  const now = Date.now();
  const expires = now + CHAT_LINK_TTL_MS;
  const l = control.orm.t.chat_links;
  await control.orm.tx(async (db) => {
    await db.delete(l).where(or(lt(l.expires_at, now - 86_400_000), and(eq(l.tenant, tenant), eq(l.provider, provider), eq(l.subject, subject), isNull(l.used_at))));
    await db.insert(l).values({ hash: sha256(token), tenant, provider, subject, display: str(p?.display, 120) || null, created_at: now, expires_at: expires });
  });
  return { token, expires_at: expires };
}

/** Removes the links made from chat for this account (never a sign-in identity). */
export async function unlinkChat(control: ControlStore, _tenant: string, p: any): Promise<{ removed: number }> {
  const { provider, subject } = chatUserOf(p);
  return { removed: (await removeChatLink(control, provider, subject)) ? 1 : 0 };
}

/**
 * What a tenant worker may ask main about chat users (merged into the supervisor's main
 * handlers). `tenant()` is the asking worker's tenant, read at call time.
 */
export const chatMainHandlers = (control: ControlStore, tenant: () => string): Record<string, (p: any) => unknown> => ({
  "chat.member": (p) => chatMember(control, tenant(), p),
  "chat.link.create": (p) => createChatLink(control, tenant(), p),
  "chat.unlink": (p) => unlinkChat(control, tenant(), p),
});

// ---------------------------------------------------------------- routes

interface LinkRow {
  hash: string;
  tenant: string;
  provider: string;
  subject: string;
  display: string | null;
  created_at: number;
  expires_at: number;
  used_at: number | null;
  user_id: string | null;
}

const APP: Record<string, string> = { slack: "Slack", teams: "Microsoft Teams", discord: "Discord", googlechat: "Google Chat", mattermost: "Mattermost" };

export const registerChatMain: IntegrationRoutes = (app, deps) => {
  auth = deps.auth;
  const { control } = deps;

  /** The signed-in member of `:ws` (Enterprise only). */
  const me = async (c: Context): Promise<Actor> => {
    if (!deps.auth) throw new HttpError(404, "linking chat accounts is for organizations: Personal uses an allowlist");
    await deps.need(c, "review.view");
    const a = await deps.auth.actorOf(c);
    if (!a || a.kind !== "user") throw new HttpError(403, "sign in as a person to link a chat account");
    return a;
  };
  const ws = (c: Context) => c.req.param("ws") ?? "";
  const { t: tb } = control.orm;
  const linkOf = async (c: Context) => {
    const token = c.req.param("token") ?? "";
    if (!/^[\w-]{20,64}$/.test(token)) throw new HttpError(404, "this link isn't valid");
    const [r] = (await control.orm.db.select().from(tb.chat_links).where(and(eq(tb.chat_links.hash, sha256(token)), eq(tb.chat_links.tenant, ws(c))))) as LinkRow[];
    if (!r) throw new HttpError(404, "this link isn't valid: ask the bot for a new one with @corev link");
    return r;
  };
  const stateOf = (r: LinkRow) => (r.used_at ? "used" : r.expires_at < Date.now() ? "expired" : "ready");
  const owner = async (provider: string, subject: string) => {
    const i = tb.identities;
    const [r] = await control.orm.db
      .select({ user_id: i.user_id, data: i.data })
      .from(i)
      .where(and(ofProvider(control, provider), eq(i.subject, subject)))
      .orderBy(asc(i.provider))
      .limit(1);
    return r ? { user_id: r.user_id, via: viaOf(r.data) } : null;
  };

  /** What a link connects, for the page to show before the member confirms. */
  app.get("/api/w/:ws/chat/links/:token", async (c) => {
    const a = await me(c);
    const r = await linkOf(c);
    const o = await owner(r.provider, r.subject);
    return c.json({
      provider: r.provider,
      app: APP[r.provider] ?? r.provider,
      account: r.display ?? r.subject.split(":").pop(),
      user_id: r.subject.split(":").pop(),
      team: r.subject.includes(":") ? r.subject.split(":")[0] : null,
      state: stateOf(r),
      expires_at: r.expires_at,
      linked: o ? (o.user_id === a.id ? "you" : "someone_else") : null,
      you: { name: a.name, email: a.email ?? null },
    });
  });

  /** The member confirms: the chat account becomes one of their identities. One use only. */
  app.post("/api/w/:ws/chat/links/:token", async (c) => {
    const a = await me(c);
    const r = await linkOf(c);
    const st = stateOf(r);
    if (st === "used") throw new HttpError(409, "this link was already used: ask the bot for a new one");
    if (st === "expired") throw new HttpError(410, "this link has expired: ask the bot for a new one with @corev link");
    const o = await owner(r.provider, r.subject);
    if (o && o.user_id !== a.id) throw new HttpError(409, `this ${APP[r.provider] ?? r.provider} account is already linked to another corev account`);
    const now = Date.now();
    const l = tb.chat_links;
    const ok = await control.orm.tx(async (db) => {
      // Claim the link first, so two clicks can't both use it.
      const claimed = await db
        .update(l)
        .set({ used_at: now, user_id: a.id })
        .where(and(eq(l.hash, r.hash), isNull(l.used_at), gte(l.expires_at, now)))
        .returning({ hash: l.hash });
      if (!claimed.length) return false;
      if (!o)
        await db.insert(tb.identities).values({
          provider: r.provider,
          subject: r.subject,
          user_id: a.id,
          email: null,
          login: null,
          created_at: now,
          last_used: null,
          data: JSON.stringify({ via: "chat-link", display: r.display, tenant: r.tenant }),
        });
      return true;
    });
    if (!ok) throw new HttpError(409, "this link was already used: ask the bot for a new one");
    deps.audit(c, "chat.linked", `${r.provider}:${r.subject}`, { display: r.display }, r.tenant);
    return c.json({ ok: true, provider: r.provider, account: r.display ?? r.subject });
  });

  /** The signed-in member's chat accounts (linked from chat, or from signing in with the app). */
  app.get("/api/w/:ws/chat/identities", async (c) => {
    const a = await me(c);
    const i = tb.identities;
    const rows = await control.orm.db
      .select({ provider: i.provider, subject: i.subject, created_at: i.created_at, last_used: i.last_used, data: i.data })
      .from(i)
      .where(and(eq(i.user_id, a.id), or(...CHAT_PROVIDERS.map((p) => ofProvider(control, p)))))
      .orderBy(asc(i.created_at), asc(i.provider), asc(i.subject));
    return c.json(
      rows.map((r) => {
        const d = JSON.parse(r.data || "{}") as { via?: string; display?: string };
        const provider = r.provider.split(":")[0]!;
        return { provider, app: APP[provider] ?? provider, subject: r.subject, account: d.display ?? r.subject.split(":").pop(), via: d.via === "chat-link" ? "chat" : "sign-in", created_at: r.created_at, last_used: r.last_used };
      }),
    );
  });

  // ---------------------------------------------------------------- inbound chat webhooks

  /**
   * Teams activities, Google Chat events and Mattermost button presses, for one
   * integration. Main only caps the size and rate; the tenant worker's running bot checks
   * the signature before anything else and answers within the app's time limit
   * (./hooks.ts). Nothing here trusts the request.
   */
  const hits = new Map<string, { n: number; at: number }>();
  const limited = (k: string, max: number) => {
    const now = Date.now();
    const h = hits.get(k);
    if (!h || h.at < now - 60_000) {
      hits.set(k, { n: 1, at: now });
      if (hits.size > 5000) hits.delete(hits.keys().next().value!);
      return false;
    }
    return ++h.n > max;
  };
  app.post("/hooks/chat/:ws/:integration", async (c) => {
    const w = ws(c);
    const integration = c.req.param("integration") ?? "";
    if (!await control.tenant(w) || !/^(teams|googlechat|mattermost)-[0-9a-f]{8}$/.test(integration)) return c.json({ error: "not found" }, 404);
    if (deps.vault.locked) return c.json({ error: "corev is locked" }, 503);
    const ip = clientIp(c) ?? "direct";
    if (limited(`${w}|${integration}`, 600) || limited(`ip|${ip}`, 300)) return c.json({ error: "slow down" }, 429);
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > CHAT_HOOK_MAX) return c.json({ error: "payload too large" }, 413);
    const body = await c.req.text();
    if (body.length > CHAT_HOOK_MAX) return c.json({ error: "payload too large" }, 413);
    const headers: Record<string, string> = {};
    for (const k of ["authorization", "content-type", "user-agent"]) {
      const v = c.req.header(k);
      if (v) headers[k] = v.slice(0, 8192);
    }
    try {
      const r = await deps.sup.call<{ status: number; body?: unknown }>(w, "chat.hook", { integration, headers, body, actor: "webhook" }, 12_000);
      return c.json(r.body ?? {}, (r.status || 200) as 200);
    } catch (e) {
      console.error(`[chat] hook ${w}/${integration}:`, (e as Error).message);
      return c.json({ error: "corev couldn't take that right now" }, 503);
    }
  });

  /** The instance's public URL (Enterprise sign-in settings), for the chat app pages' endpoint URLs. */
  app.get("/api/w/:ws/integrations/chat/endpoint", async (c) => {
    if (!await control.tenant(ws(c))) throw new HttpError(404, "no such workspace");
    await deps.need(c, "integrations.manage");
    // Read as data: core doesn't import the Enterprise settings module.
    const s = await control.getSetting<{ public_url?: string }>("instance.signin");
    return c.json({ public_url: typeof s?.public_url === "string" && s.public_url ? s.public_url : null });
  });

  /** Removes one of the member's chat links (a sign-in identity can't be removed here). */
  app.delete("/api/w/:ws/chat/identities", async (c) => {
    const a = await me(c);
    const b = await c.req.json<{ provider?: string; subject?: string }>().catch(() => ({}) as { provider?: string; subject?: string });
    if (!(await removeChatLink(control, str(b.provider), str(b.subject, 260), a.id))) throw new HttpError(404, "no such chat link (an account you sign in with stays)");
    deps.audit(c, "chat.unlinked", `${str(b.provider)}:${str(b.subject, 260)}`, undefined, ws(c));
    return c.json({ ok: true });
  });
};
