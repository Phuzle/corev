import type { Context, Hono } from "hono";
import { verifySmtp } from "../../alerts/channels/smtp";
import { requestActor } from "../../auth/request";
import { HttpError } from "../../exec";
import type { ProviderView, ProviderWrite, SignInSettingsView } from "../../shared/signin";
import type { ControlStore } from "../../store/control";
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

export function signInView(control: ControlStore, c: Context): SignInSettingsView {
  const s = signInSettings(control);
  const base = instanceBaseUrl(control, c);
  const counts = new Map((control.db.query("SELECT provider, COUNT(DISTINCT user_id) AS n FROM identities GROUP BY provider").all() as { provider: string; n: number }[]).map((r) => [r.provider, r.n]));
  return {
    public_url: s.public_url,
    origin: base,
    session_days: s.session_days,
    idle_hours: s.idle_hours,
    signup: s.signup,
    email_ready: instanceMailReady(control),
    providers: s.providers.map(
      (p): ProviderView => ({
        ...p,
        has_secret: p.kind !== "email" && hasInstanceSecret(control, clientSecretName(p.id)),
        callback_url: p.kind === "email" ? null : callbackUrl(base, p.id),
        users: counts.get(p.id) ?? 0,
      }),
    ),
  };
}

export function registerInstance(app: Hono, deps: EnterpriseDeps) {
  const { control, vault } = deps;
  const who = (c: Context) => requestActor(c)?.email ?? (c.req.header(SETUP_HEADER) ? "setup link" : "unknown");
  const log = (c: Context, action: string, target?: string, detail?: unknown) => control.audit({ actor: who(c), action, target, detail, ip: clientIp(c) });

  /** Routes registered twice: for instance admins, and for the setup link before any admin exists. */
  const both = (method: "get" | "put" | "post" | "delete", path: string, h: (c: Context) => Promise<Response> | Response) => {
    app[method](`/api/instance${path}`, h);
    app[method](`/api/auth/setup${path}`, (c) => {
      if (!checkSetupToken(control, c.req.header(SETUP_HEADER))) throw new HttpError(403, "this setup link has expired or was already used");
      return h(c);
    });
  };

  // ---- sign-in providers

  both("get", "/signin", (c) => c.json(signInView(control, c)));

  both("put", "/signin", async (c) => {
    const b = await body(c);
    const next = applySettingsWrite(signInSettings(control), b);
    saveSignInSettings(control, next);
    log(c, "instance.signin.settings", undefined, { public_url: next.public_url, session_days: next.session_days, idle_hours: next.idle_hours, signup: next.signup });
    return c.json(signInView(control, c));
  });

  both("put", "/signin/providers/:id", async (c) => {
    const id = c.req.param("id") ?? "";
    const b = (await body(c)) as ProviderWrite;
    const s = signInSettings(control);
    const prev = s.providers.find((p) => p.id === id);
    if (!prev && s.providers.length >= 20) throw new HttpError(400, "an instance has at most 20 sign-in providers");
    const next = applyProviderWrite(id, prev, b);
    const secret = b.client_secret;
    if (next.kind !== "email") {
      if (typeof secret === "string" && /[\r\n]/.test(secret)) throw new HttpError(400, "the client secret must be one line");
      const willHave = typeof secret === "string" && secret ? true : secret === null ? false : hasInstanceSecret(control, clientSecretName(id));
      if (next.enabled && !willHave) throw new HttpError(400, "add the client secret before turning this provider on");
      if (typeof secret === "string" && secret) setInstanceSecret(control, vault, clientSecretName(id), secret.trim());
      else if (secret === null) setInstanceSecret(control, vault, clientSecretName(id), null);
    } else if (next.enabled && !instanceMailReady(control)) throw new HttpError(400, "set up the instance's email first (Settings → Instance → Email)");
    s.providers = prev ? s.providers.map((p) => (p.id === id ? next : p)) : [...s.providers, next];
    saveSignInSettings(control, s);
    clearProviderCache();
    const { client_secret: _, ...shown } = b as Record<string, unknown>;
    log(c, prev ? "instance.signin.provider_updated" : "instance.signin.provider_added", id, {
      ...Object.fromEntries(Object.entries(shown).filter(([k]) => ["enabled", "kind", "name", "base_url", "issuer", "mode", "expires_min", "team_id", "allowed_orgs", "trust_email"].includes(k))),
      secret: typeof secret === "string" && secret ? "replaced" : secret === null ? "cleared" : "kept",
    });
    return c.json(signInView(control, c));
  });

  both("delete", "/signin/providers/:id", (c) => {
    const id = c.req.param("id") ?? "";
    const s = signInSettings(control);
    if (!s.providers.some((p) => p.id === id)) throw new HttpError(404, "no such provider");
    s.providers = s.providers.filter((p) => p.id !== id);
    saveSignInSettings(control, s);
    setInstanceSecret(control, vault, clientSecretName(id), null);
    clearProviderCache();
    log(c, "instance.signin.provider_removed", id);
    return c.json(signInView(control, c));
  });

  /** For OIDC and Slack: reads the discovery document, so a wrong issuer shows before anyone signs in. */
  both("post", "/signin/providers/:id/test", async (c) => {
    const p = signInSettings(control).providers.find((x) => x.id === c.req.param("id"));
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

  both("get", "/email", (c) => c.json(instanceEmail(control)));

  both("put", "/email", async (c) => {
    const { view, detail } = saveInstanceEmail(control, vault, await body(c));
    log(c, "instance.email.settings", view.host, detail);
    return c.json(view);
  });

  both("delete", "/email", (c) => {
    const s = signInSettings(control);
    if (s.providers.some((p) => p.kind === "email" && p.enabled)) throw new HttpError(400, "turn off email sign-in first: people use this email to sign in");
    removeInstanceEmail(control, vault);
    log(c, "instance.email.removed");
    return c.json(instanceEmail(control));
  });

  both("post", "/email/verify", async (c) => {
    const smtp = instanceSmtp(control, vault);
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
    if (!instanceMailReady(control)) throw new HttpError(409, "set up email first: pick a provider and save");
    try {
      await sendInstanceMail(control, vault, {
        to,
        subject: "corev test email",
        text: `This is a test from corev at ${instanceBaseUrl(control, c)}.\n\nSign-in links, codes and invites will come from this address.\n`,
      });
      log(c, "instance.email.test", to, { ok: true });
      return c.json({ ok: true });
    } catch (e) {
      log(c, "instance.email.test", to, { ok: false });
      return c.json({ ok: false, error: (e as Error).message });
    }
  });
}
