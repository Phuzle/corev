import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Actor } from "../../auth/rbac";
import { requestActor } from "../../auth/request";
import { randomToken } from "../../crypto";
import { IS_DEV } from "../../edition";
import { HttpError } from "../../exec";
import type { BlockedOrg, EmailProvider, ProviderKind, SignInOptions } from "../../shared/signin";
import type { ControlStore } from "../../store/control";
import { asc, desc, eq } from "drizzle-orm";
import { instanceMailReady } from "../instance/email";
import { callbackUrl, clientSecretName, enabledProvider, instanceBaseUrl, instanceSecret, provider as providerById, signInSettings } from "../instance/settings";
import { sendInstanceMail } from "../mail";
import { userTenants } from "../auth";
import type { EnterpriseDeps } from "../routes";
import { type FlowExtras, issueCodes, pruneCodes, REASONS, redeemCode, redeemLink, signInEmail } from "./email";
import { ProviderError } from "./http";
import { clientIp } from "../../auth/client-ip";
import { TokenError } from "./jwt";
import { orgSignInPolicy } from "./policy";
import { authorizeUrl, finish, isRedirect, newPending, type Pending } from "./providers";
import { limits } from "./ratelimit";
import { deviceName, endSession, listSessions, pruneSessions, revokeOtherSessions, revokeSession, secureCookies, sessionHashOf, sessionMethod, sha256, startSession } from "./session";
import { checkSetupToken, consumeSetupToken, issueSetupToken, saveSetupLink, setupNeeded } from "./setup";
import { applyAutoJoin, maySignUp, normalEmail, orgBlock, type Profile, upsertUser, userById, validEmail } from "./users";

// /api/auth/*: sign-in with a provider or an email link or code, sign-out, my sessions, the
// first-run setup and (source checkouts only) "Sign in as…". These routes are open: the
// /api guard lets them through without an actor, so each checks what it needs itself.

const FLOW_COOKIE = "corev_flow";
const FLOW_MS = 10 * 60_000;
/** Why the last provider sign-in failed, for the sign-in screen to show once. A cookie, not
 * a query parameter, so a link from elsewhere can't put its own words on the sign-in page. */
export const ERROR_COOKIE = "corev_signin_error";
const DEVICE_COOKIE = "corev_device";

interface Flow {
  pending: Pending;
  extras: FlowExtras;
  /** SHA-256 of the corev_flow cookie: the callback must come back to the browser that started. */
  binding: string;
  created: number;
}

const flows = new Map<string, Flow>();

const BRANDS: Record<string, string> = { google: "google", okta: "okta", entra: "microsoft", keycloak: "keycloak", authentik: "authentik", custom: "" };

/** A relative path inside corev, or undefined. Never another origin. */
export function safeReturn(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 300) return undefined;
  if (!v.startsWith("/") || v.startsWith("//") || v.includes("\\") || /[\r\n\t]/.test(v) || v.startsWith("/api/")) return undefined;
  return v;
}

function extrasOf(b: Record<string, unknown>): FlowExtras {
  const out: FlowExtras = {};
  if (typeof b.setup === "string" && b.setup.length <= 100) out.setup = b.setup;
  if (typeof b.invite === "string" && b.invite.length <= 200) out.invite = b.invite;
  const r = safeReturn(b.return_to);
  if (r) out.return_to = r;
  return out;
}

const body = async (c: Context) => (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;

/** Instance name for emails and the sign-in screen: the public host, or "corev". */
const instanceName = async (control: ControlStore) => {
  const u = (await signInSettings(control)).public_url;
  return u ? new URL(u).host : "corev";
};

export function registerSignIn(app: Hono, deps: EnterpriseDeps) {
  const { control, vault } = deps;

  /** An instance audit row; a failed write is logged, never thrown into the sign-in. */
  const log = (c: Context, action: string, actor: string, detail?: Record<string, unknown>, target?: string, tenant?: string) =>
    control.audit({ tenant, actor, action, target, detail, ip: clientIp(c) }).catch((e) => console.error("[signin] audit:", (e as Error).message));

  /** Records a refused sign-in and counts it against the IP. */
  const failed = async (c: Context, method: string, reason: string, email?: string) => {
    limits.ipFail.hit(`ip:${clientIp(c) ?? "?"}`);
    await log(c, "auth.signin_failed", email ?? "unknown", { method, reason }, email);
  };

  const ipGate = (c: Context) => {
    const ip = clientIp(c) ?? "?";
    if (limits.ipFail.count(`ip:${ip}`) >= 20) throw new HttpError(429, "too many failed sign-ins from your network: wait a few minutes");
    limits.ip.take(`ip:${ip}`);
  };

  /** Signs the person in once a method has verified them. */
  async function complete(c: Context, profile: Profile, extras: FlowExtras): Promise<{ return_to: string; admin: boolean }> {
    const method = profile.provider;
    const setup = await checkSetupToken(control, extras.setup);
    const { user, created, linked } = await upsertUser(control, profile, { setup, invite: extras.invite });
    const admin = setup && await consumeSetupToken(control, extras.setup, user.id);
    const ip = clientIp(c);
    for (const j of await applyAutoJoin(control, user.id, user.email, method)) await log(c, "member.auto_joined", user.email, { role: j.role, via: "auto_join" }, user.id, j.tenant);

    // A browser this person hasn't signed in from before: tell them.
    let device = getCookie(c, DEVICE_COOKIE);
    if (!device || device.length > 100) device = randomToken(16);
    setCookie(c, DEVICE_COOKIE, device, { httpOnly: true, sameSite: "Lax", path: "/", secure: await secureCookies(c, control), maxAge: 400 * 86_400 });
    const dh = sha256(`device:${device}`).slice(0, 32);
    const data = parseData(user.data);
    const known: string[] = Array.isArray(data.devices) ? data.devices : [];
    const isNew = !known.includes(dh);
    if (isNew) {
      data.devices = [dh, ...known].slice(0, 20);
      await control.orm.db.update(control.orm.t.users).set({ data: JSON.stringify(data) }).where(eq(control.orm.t.users.id, user.id));
    }

    await startSession(c, control, user.id, method, ip);
    await log(c, "auth.signin", user.email, { method, ...(created ? { created: true } : {}), ...(linked ? { linked: true } : {}), ...(admin ? { instance_admin: true } : {}) }, user.id);
    if (admin) await log(c, "instance.admin_claimed", user.email, { via: "setup link" }, user.id);
    if (isNew && !created) {
      const what = deviceName(c.req.header("user-agent") ?? null);
      await log(c, "auth.signin.new_device", user.email, { method, device: what }, user.id);
      // The alert goes to each of their orgs' alert subscriptions (src/enterprise/signin/alerts-area.ts).
      for (const t of await userTenants(control, user.id))
        void deps.sup.call(t, "alerts.raise", { type: "auth.signin.new_device", data: { user: user.email, ...(ip ? { ip } : {}), device: what, method } }).catch((e) => console.error("[signin] new-device alert:", (e as Error).message));
      if (await instanceMailReady(control))
        void sendInstanceMail(control, vault, newDeviceMail(await instanceName(control), await instanceBaseUrl(control, c), what, ip, method, user.email)).catch((e) =>
          console.error("[signin] new-device email:", (e as Error).message),
        );
    }
    limits.emailFail.reset(`email:${user.email}`);
    return { return_to: extras.return_to ?? "/", admin };
  }

  // ---- what the sign-in screen shows

  app.get("/api/auth/providers", async (c) => {
    const s = await signInSettings(control);
    const out: SignInOptions = {
      instance: await instanceName(control),
      buttons: s.providers
        .filter((p) => p.enabled && isRedirect(p))
        .map((p) => ({ id: p.id, kind: p.kind as Exclude<ProviderKind, "email">, name: p.name, brand: p.kind === "oidc" ? (BRANDS[p.preset] ?? "") : p.kind })),
      email: null,
      setup_needed: await setupNeeded(control),
    };
    const email = s.providers.find((p): p is EmailProvider => p.kind === "email" && p.enabled);
    if (email && await instanceMailReady(control)) out.email = { mode: email.mode, expires_min: email.expires_min };
    if (IS_DEV) out.dev_users = await devUsers(control);
    return c.json(out);
  });

  // ---- provider redirects

  app.post("/api/auth/start", async (c) => {
    ipGate(c);
    const b = await body(c);
    const p = await enabledProvider(control, String(b.provider ?? ""));
    if (!p || !isRedirect(p)) throw new HttpError(404, "that sign-in method isn't turned on");
    const extras = extrasOf(b);
    if (extras.setup && !await checkSetupToken(control, extras.setup)) throw new HttpError(403, "this setup link has expired or was already used");
    const base = await instanceBaseUrl(control, c);
    const state = randomToken(24);
    const binding = randomToken(24);
    const pending = newPending(p.id, callbackUrl(base, p.id));
    let url: string;
    try {
      url = await authorizeUrl(p, state, pending);
    } catch (e) {
      if (e instanceof ProviderError) throw new HttpError(502, e.message);
      throw e;
    }
    sweepFlows();
    flows.set(state, { pending, extras, binding: sha256(binding), created: Date.now() });
    setCookie(c, FLOW_COOKIE, binding, { httpOnly: true, sameSite: "Lax", path: "/api/auth", secure: await secureCookies(c, control), maxAge: FLOW_MS / 1000 });
    return c.json({ url });
  });

  // GET because the provider sends the browser here. It changes state only with a one-time
  // `state` that this browser's flow cookie matches.
  app.get("/api/auth/:provider/callback", async (c) => {
    const pid = c.req.param("provider");
    const back = async (msg: string) => {
      setCookie(c, ERROR_COOKIE, msg.slice(0, 300), { sameSite: "Lax", path: "/", secure: await secureCookies(c, control), maxAge: 300 });
      return c.redirect("/signin?failed=1");
    };
    try {
      ipGate(c);
    } catch (e) {
      return back((e as Error).message);
    }
    const state = c.req.query("state") ?? "";
    const flow = state ? flows.get(state) : undefined;
    if (flow) flows.delete(state); // one use, whatever happens next
    const binding = getCookie(c, FLOW_COOKIE);
    deleteCookie(c, FLOW_COOKIE, { path: "/api/auth" });
    if (!flow || Date.now() - flow.created > FLOW_MS || flow.pending.provider !== pid || !binding || sha256(binding) !== flow.binding) {
      await failed(c, pid, "bad state");
      return back("this sign-in expired or started in another browser: try again");
    }
    const err = c.req.query("error");
    if (err) {
      await failed(c, pid, `provider: ${err.slice(0, 60)}`);
      return back(err === "access_denied" ? "you cancelled the sign-in" : `the provider refused the sign-in (${err.slice(0, 60)})`);
    }
    const p = await enabledProvider(control, pid);
    const code = c.req.query("code") ?? "";
    if (!p || !isRedirect(p) || !code) {
      await failed(c, pid, "provider off or no code");
      return back("that sign-in method isn't turned on");
    }
    let profile: Profile;
    try {
      const secret = await instanceSecret(control, vault, clientSecretName(p.id));
      if (!secret) throw new ProviderError(`${p.name} has no client secret: an instance admin needs to add it`);
      profile = await finish(p, secret, code, flow.pending);
    } catch (e) {
      if (!(e instanceof ProviderError || e instanceof TokenError)) throw e;
      await failed(c, pid, e.message);
      return back(e.message);
    }
    try {
      const r = await complete(c, profile, flow.extras);
      return c.redirect(r.return_to);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      await failed(c, pid, e.message, profile.email ? normalEmail(profile.email) : undefined);
      return back(e.message);
    }
  });

  // ---- email link or code

  app.post("/api/auth/email/start", async (c) => {
    ipGate(c);
    const b = await body(c);
    const p = await enabledProvider(control, "email") as EmailProvider | undefined;
    if (!p || !await instanceMailReady(control)) throw new HttpError(404, "email sign-in isn't turned on");
    const email = normalEmail(String(b.email ?? ""));
    if (!validEmail(email)) throw new HttpError(400, "enter your email address");
    limits.emailSend.take(`email:${email}`, "we sent several emails to this address already: wait a few minutes");
    const extras = extrasOf(b);
    if (extras.setup && !await checkSetupToken(control, extras.setup)) throw new HttpError(403, "this setup link has expired or was already used");
    const out = { sent: true, mode: p.mode, expires_min: p.expires_min };
    // Only people who could sign in get an email; the answer is the same either way.
    const [existing] = await control.orm.db.select({ disabled: control.orm.t.users.disabled }).from(control.orm.t.users).where(eq(control.orm.t.users.email, email));
    if (existing?.disabled || (!existing && !await maySignUp(control, email, "email", { setup: !!extras.setup, invite: extras.invite }))) {
      await log(c, "auth.signin_refused", email, { method: "email", reason: existing ? "account off" : "no account" }, email);
      return c.json(out);
    }
    const issued = await issueCodes(control, p, email, await instanceBaseUrl(control, c), extras);
    const mail = signInEmail(await instanceName(control), issued);
    await sendInstanceMail(control, vault, { to: email, subject: mail.subject, text: mail.text, html: mail.html });
    await log(c, "auth.email_sent", email, { mode: p.mode }, email);
    return c.json(out);
  });

  const redeemed = async (c: Context, r: Awaited<ReturnType<typeof redeemCode>>, email: string | undefined) => {
    if (!r.ok) {
      if (email) limits.emailFail.hit(`email:${email}`);
      await failed(c, "email", r.reason, email);
      throw new HttpError(r.reason === "wrong" ? 400 : 410, REASONS[r.reason]);
    }
    const p = await enabledProvider(control, "email");
    if (!p) throw new HttpError(404, "email sign-in isn't turned on");
    try {
      return await complete(c, { provider: "email", subject: r.email, email: r.email, email_verified: true }, r.extras);
    } catch (e) {
      if (e instanceof HttpError) await failed(c, "email", e.message, r.email);
      throw e;
    }
  };

  app.post("/api/auth/email/code", async (c) => {
    ipGate(c);
    const b = await body(c);
    const email = normalEmail(String(b.email ?? ""));
    if (!validEmail(email)) throw new HttpError(400, "enter your email address");
    if (limits.emailFail.count(`email:${email}`) >= 10) throw new HttpError(429, "too many wrong codes for this address: wait a few minutes");
    return c.json(await redeemed(c, await redeemCode(control, email, String(b.code ?? "").trim()), email));
  });

  app.post("/api/auth/email/link", async (c) => {
    ipGate(c);
    const b = await body(c);
    return c.json(await redeemed(c, await redeemLink(control, String(b.token ?? "")), undefined));
  });

  // ---- signed in: sign out, my sessions

  const me = (c: Context): Actor => {
    const a = requestActor(c);
    if (!a || a.kind !== "user") throw new HttpError(401, "sign in first");
    return a;
  };

  app.post("/api/auth/signout", async (c) => {
    const a = requestActor(c);
    const uid = await endSession(c, control);
    if (uid) await log(c, "auth.signout", a?.email ?? uid, undefined, uid);
    return c.json({ ok: true });
  });

  app.get("/api/auth/sessions", async (c) => {
    const a = me(c);
    return c.json(await listSessions(control, a.id, sessionHashOf(c)));
  });

  app.delete("/api/auth/sessions/:id", async (c) => {
    const a = me(c);
    const id = c.req.param("id");
    const cur = sessionHashOf(c);
    if (cur && cur.startsWith(id)) throw new HttpError(400, "to end this session, sign out");
    if (!await revokeSession(control, a.id, id)) throw new HttpError(404, "no such session");
    await log(c, "auth.session_revoked", a.email ?? a.id, { session: id }, a.id);
    return c.json({ ok: true });
  });

  app.post("/api/auth/sessions/revoke-others", async (c) => {
    const a = me(c);
    const n = await revokeOtherSessions(control, a.id, sessionHashOf(c));
    await log(c, "auth.session_revoked", a.email ?? a.id, { others: n }, a.id);
    return c.json({ revoked: n });
  });

  // ---- first run

  app.get("/api/auth/setup", async (c) => c.json({ needed: await setupNeeded(control), valid: await checkSetupToken(control, c.req.query("token")) }));

  // ---- source checkouts: sign in as a seeded person, without a provider

  if (IS_DEV) {
    app.post("/api/auth/dev/signin", async (c) => {
      const b = await body(c);
      const u = await userById(control, String(b.user_id ?? ""));
      if (!u || parseData(u.data).seeded !== true) throw new HttpError(404, "only people from `corev dev seed` can be signed in as");
      if (u.disabled) throw new HttpError(403, "this account is turned off");
      await startSession(c, control, u.id, "dev", clientIp(c));
      await log(c, "auth.signin", u.email, { method: "dev" }, u.id);
      return c.json({ ok: true });
    });
  }

  // ---- housekeeping and the first-run link

  const prune = async () => {
    await pruneSessions(control);
    await pruneCodes(control);
    sweepFlows();
  };
  const pruneLogged = () => void prune().catch((e) => console.error("[signin] prune:", (e as Error).message));
  pruneLogged();
  setInterval(pruneLogged, 3_600_000).unref();

  void (async () => {
    const token = await issueSetupToken(control);
    if (token && process.env.NODE_ENV !== "test") {
      const base = (await signInSettings(control)).public_url || `http://corev.localhost:${process.env.COREV_PORT || portArg() || 4985}`;
      console.log(`\n${saveSetupLink(`${base}/setup/${token}`)}\n`);
    }
  })().catch((e) => console.error("[signin] setup link:", (e as Error).message));
}

const portArg = () => process.argv.find((a) => a.startsWith("--port="))?.split("=")[1];

function sweepFlows() {
  const now = Date.now();
  for (const [k, f] of flows) if (now - f.created > FLOW_MS) flows.delete(k);
  // A flood of starts can't grow memory without bound.
  if (flows.size > 10_000) for (const k of [...flows.keys()].slice(0, flows.size - 10_000)) flows.delete(k);
}

function parseData(s: string): Record<string, any> {
  try {
    const d = JSON.parse(s);
    return d && typeof d === "object" ? d : {};
  } catch {
    return {};
  }
}

async function devUsers(control: ControlStore): Promise<NonNullable<SignInOptions["dev_users"]>> {
  const { db, t } = control.orm;
  const u = t.users;
  const rows = await db
    .select({ id: u.id, email: u.email, name: u.name, instance_admin: u.instance_admin, data: u.data })
    .from(u)
    .where(eq(u.disabled, 0))
    .orderBy(desc(u.instance_admin), asc(u.email));
  const out: NonNullable<SignInOptions["dev_users"]> = [];
  for (const p of rows.filter((r) => parseData(r.data).seeded === true)) {
    const roles = (await orgsOf(control, p.id)).map((m) => `${m.role} in ${m.name}`).join(", ");
    out.push({ id: p.id, name: p.name || p.email, email: p.email, summary: [p.instance_admin ? "instance admin" : "", roles].filter(Boolean).join(" · ") || "no orgs" });
  }
  return out;
}

/** A user's orgs with their role, in the orgs' display order. */
async function orgsOf(control: ControlStore, userId: string) {
  const { db, t } = control.orm;
  return db
    .select({ tenant: t.memberships.tenant, role: t.memberships.role, name: t.tenants.name })
    .from(t.memberships)
    .innerJoin(t.tenants, eq(t.tenants.id, t.memberships.tenant))
    .where(eq(t.memberships.user_id, userId))
    .orderBy(asc(t.tenants.position), asc(t.tenants.id));
}

function newDeviceMail(instance: string, base: string, device: string, ip: string | null, method: string, email: string) {
  const when = new Date().toUTCString();
  const text = [
    `New sign-in to ${instance}`,
    "",
    `${email} signed in from a browser corev hasn't seen before:`,
    `  ${device}${ip ? ` · ${ip}` : ""} · with ${method} · ${when}`,
    "",
    "If this was you, there's nothing to do.",
    `If it wasn't, end that session in corev (${base}, your menu → My sessions) and tell your admin.`,
    "",
  ].join("\n");
  return { to: email, subject: `New sign-in to ${instance}`, text };
}

// ---- for /api/meta

/** The /api/meta fields for a signed-in person: how they signed in, and orgs this session can't open. */
export async function signInMeta(control: ControlStore, c: Context, me: Actor | undefined): Promise<{ method: string | null; blocked_orgs: BlockedOrg[] }> {
  if (!me) return { method: null, blocked_orgs: [] };
  const method = sessionMethod(me) ?? null;
  const ip = clientIp(c);
  const blocked: BlockedOrg[] = [];
  if (me.kind === "user") {
    for (const r of await orgsOf(control, me.id)) {
      const why = await orgBlock(control, r.tenant, method ?? undefined, ip);
      if (!why) continue;
      const req = (await orgSignInPolicy(control, r.tenant)).required_provider;
      const p = why === "provider" && req ? await providerById(control, req) : undefined;
      blocked.push({ id: r.tenant, name: r.name, reason: why, ...(p ? { provider: { id: p.id, name: p.name, kind: p.kind } } : req ? { provider: { id: req, name: req, kind: "oidc" as const } } : {}) });
    }
  }
  return { method, blocked_orgs: blocked };
}
