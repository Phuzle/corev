import type { Context, Hono } from "hono";
import { verifySmtp } from "../../alerts/channels/smtp";
import { requestActor } from "../../auth/request";
import { HttpError } from "../../exec";
import type { ProviderView, ProviderWrite, SignInSettingsView } from "../../shared/signin";
import type { ControlStore } from "../../store/control";
import { countDistinct } from "drizzle-orm";
import { sendInstanceMail } from "../mail";
import type { EnterpriseDeps } from "../routes";
import { ProviderError } from "../signin/http";
import { clientIp } from "../../auth/client-ip";
import { clearProviderCache, discover } from "../signin/providers";
import { checkSetupToken } from "../signin/setup";
import { ADDRESS, instanceEmail, instanceMailReady, instanceSmtp, removeInstanceEmail, saveInstanceEmail } from "./email";
import {
  applyProviderWrite,
  applySettingsWrite,
  callbackUrl,
  clientSecretName,
  hasInstanceSecret,
  instanceBaseUrl,
  saveSignInSettings,
  setInstanceSecret,
  signInSettings,
} from "./settings";

// Settings → Instance → Sign-in providers and Email, for instance admins (/api/instance/*,
// which the /api guard limits to them). Before the first admin exists, the same handlers
// answer under /api/auth/setup/* to whoever holds the one-time setup link.

const SETUP_HEADER = "x-corev-setup";
const body = async (c: Context) => (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;

export async function signInView(control: ControlStore, c: Context): Promise<SignInSettingsView> {
  const s = await signInSettings(control);
  const base = await instanceBaseUrl(control, c);
  const i = control.orm.t.identities;
  const counts = new Map((await control.orm.db.select({ provider: i.provider, n: countDistinct(i.user_id) }).from(i).groupBy(i.provider)).map((r) => [r.provider, Number(r.n)]));
  return {
    public_url: s.public_url,
    origin: base,
    session_days: s.session_days,
    idle_hours: s.idle_hours,
    signup: s.signup,
    email_ready: await instanceMailReady(control),
    providers: await Promise.all(
      s.providers.map(
        async (p): Promise<ProviderView> => ({
          ...p,
          has_secret: p.kind !== "email" && (await hasInstanceSecret(control, clientSecretName(p.id))),
          callback_url: p.kind === "email" ? null : callbackUrl(base, p.id),
          users: counts.get(p.id) ?? 0,
        }),
      ),
    ),
  };
}

export function registerInstance(app: Hono, deps: EnterpriseDeps) {
  const { control, vault } = deps;
  const who = (c: Context) => requestActor(c)?.email ?? (c.req.header(SETUP_HEADER) ? "setup link" : "unknown");
  const log = async (c: Context, action: string, target?: string, detail?: unknown) => await control.audit({ actor: who(c), action, target, detail, ip: clientIp(c) });

  /** Routes registered twice: for instance admins, and for the setup link before any admin exists. */
  const both = (method: "get" | "put" | "post" | "delete", path: string, h: (c: Context) => Promise<Response> | Response) => {
    app[method](`/api/instance${path}`, h);
    app[method](`/api/auth/setup${path}`, async (c) => {
      if (!await checkSetupToken(control, c.req.header(SETUP_HEADER))) throw new HttpError(403, "this setup link has expired or was already used");
      return h(c);
    });
  };

  // ---- sign-in providers

  both("get", "/signin", async (c) => c.json(await signInView(control, c)));

  both("put", "/signin", async (c) => {
    const b = await body(c);
    const next = applySettingsWrite(await signInSettings(control), b);
    await saveSignInSettings(control, next);
    await log(c, "instance.signin.settings", undefined, { public_url: next.public_url, session_days: next.session_days, idle_hours: next.idle_hours, signup: next.signup });
    return c.json(await signInView(control, c));
  });

  both("put", "/signin/providers/:id", async (c) => {
    const id = c.req.param("id") ?? "";
    const b = (await body(c)) as ProviderWrite;
    const s = await signInSettings(control);
    const prev = s.providers.find((p) => p.id === id);
    if (!prev && s.providers.length >= 20) throw new HttpError(400, "an instance has at most 20 sign-in providers");
    const next = applyProviderWrite(id, prev, b);
    const secret = b.client_secret;
    if (next.kind !== "email") {
      if (typeof secret === "string" && /[\r\n]/.test(secret)) throw new HttpError(400, "the client secret must be one line");
      const willHave = typeof secret === "string" && secret ? true : secret === null ? false : await hasInstanceSecret(control, clientSecretName(id));
      if (next.enabled && !willHave) throw new HttpError(400, "add the client secret before turning this provider on");
      if (typeof secret === "string" && secret) await setInstanceSecret(control, vault, clientSecretName(id), secret.trim());
      else if (secret === null) await setInstanceSecret(control, vault, clientSecretName(id), null);
    } else if (next.enabled && !await instanceMailReady(control)) throw new HttpError(400, "set up the instance's email first (Settings → Instance → Email)");
    s.providers = prev ? s.providers.map((p) => (p.id === id ? next : p)) : [...s.providers, next];
    await saveSignInSettings(control, s);
    clearProviderCache();
    const { client_secret: _, ...shown } = b as Record<string, unknown>;
    await log(c, prev ? "instance.signin.provider_updated" : "instance.signin.provider_added", id, {
      ...Object.fromEntries(Object.entries(shown).filter(([k]) => ["enabled", "kind", "name", "base_url", "issuer", "mode", "expires_min", "team_id", "allowed_orgs", "trust_email"].includes(k))),
      secret: typeof secret === "string" && secret ? "replaced" : secret === null ? "cleared" : "kept",
    });
    return c.json(await signInView(control, c));
  });

  both("delete", "/signin/providers/:id", async (c) => {
    const id = c.req.param("id") ?? "";
    const s = await signInSettings(control);
    if (!s.providers.some((p) => p.id === id)) throw new HttpError(404, "no such provider");
    s.providers = s.providers.filter((p) => p.id !== id);
    await saveSignInSettings(control, s);
    await setInstanceSecret(control, vault, clientSecretName(id), null);
    clearProviderCache();
    await log(c, "instance.signin.provider_removed", id);
    return c.json(await signInView(control, c));
  });

  /** For OIDC and Slack: reads the discovery document, so a wrong issuer shows before anyone signs in. */
  both("post", "/signin/providers/:id/test", async (c) => {
    const p = (await signInSettings(control)).providers.find((x) => x.id === c.req.param("id"));
    if (!p) throw new HttpError(404, "no such provider");
    if (p.kind !== "oidc" && p.kind !== "slack") return c.json({ ok: true, detail: "nothing to check before a real sign-in" });
    try {
      clearProviderCache();
      const d = await discover(p.issuer, p.name);
      return c.json({ ok: true, detail: `found ${new URL(d.authorization_endpoint).host}: authorization, token and keys endpoints` });
    } catch (e) {
      if (e instanceof ProviderError || e instanceof HttpError) return c.json({ ok: false, error: e.message });
      throw e;
    }
  });

  // ---- instance email

  both("get", "/email", async (c) => c.json(await instanceEmail(control)));

  both("put", "/email", async (c) => {
    const { view, detail } = await saveInstanceEmail(control, vault, await body(c));
    await log(c, "instance.email.settings", view.host, detail);
    return c.json(view);
  });

  both("delete", "/email", async (c) => {
    const s = await signInSettings(control);
    if (s.providers.some((p) => p.kind === "email" && p.enabled)) throw new HttpError(400, "turn off email sign-in first: people use this email to sign in");
    await removeInstanceEmail(control, vault);
    await log(c, "instance.email.removed");
    return c.json(await instanceEmail(control));
  });

  both("post", "/email/verify", async (c) => {
    const smtp = await instanceSmtp(control, vault);
    if (!smtp) throw new HttpError(409, "set up email first: pick a provider and save");
    try {
      const r = await verifySmtp(smtp);
      return c.json({ ok: true, secure: r.secure, auth: r.auth });
    } catch (e) {
      return c.json({ ok: false, error: (e as Error).message });
    }
  });

  both("post", "/email/test", async (c) => {
    const to = String((await body(c)).to ?? requestActor(c)?.email ?? "").trim();
    if (!ADDRESS.test(to)) throw new HttpError(400, "enter an email address to send the test to");
    if (!await instanceMailReady(control)) throw new HttpError(409, "set up email first: pick a provider and save");
    try {
      await sendInstanceMail(control, vault, {
        to,
        subject: "corev test email",
        text: `This is a test from corev at ${await instanceBaseUrl(control, c)}.\n\nSign-in links, codes and invites will come from this address.\n`,
      });
      await log(c, "instance.email.test", to, { ok: true });
      return c.json({ ok: true });
    } catch (e) {
      await log(c, "instance.email.test", to, { ok: false });
      return c.json({ ok: false, error: (e as Error).message });
    }
  });
}
