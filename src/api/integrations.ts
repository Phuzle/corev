import { resolveTxt } from "node:dns/promises";
import type { Context } from "hono";
import { DRIVERS } from "../alerts/channels/index";
import { verifySmtp } from "../alerts/channels/smtp";
import { alerts, logTest, setBaseUrl, SMTP_KEY, SMTP_PASS, smtpConfig, type SmtpSettings } from "../alerts/worker";
import { HttpError } from "../exec";
import { EMAIL_PRESETS, type EmailSettings, type SenderCheck } from "../shared/governance";
import { tenant } from "../worker/context";
import { type ApiArea, str } from "./types";

// Integrations → Email: the workspace's SMTP sender (used by email alert channels),
// a connection check, a test email, a DNS check of the From domain, and the log.
// Outgoing webhooks are alert channels (src/api/governance.ts).

/** The pseudo channel id test emails are logged under. */
const TEST_CHANNEL = "email";
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const ADDRESS = /^[^\s@<>]+@([a-z0-9.-]+\.[a-z]{2,})$/i;

/** "corev <alerts@example.com>" or "alerts@example.com" → the address. */
export function addressOf(from: string): string | null {
  const m = from.trim().match(/<([^<>]+)>\s*$/);
  const a = (m ? m[1]! : from).trim();
  return ADDRESS.test(a) ? a : null;
}

async function settings(): Promise<EmailSettings> {
  const t = tenant();
  const s = await t.store.get<SmtpSettings>(SMTP_KEY);
  return {
    configured: !!s?.host,
    preset: s?.preset ?? "",
    host: s?.host ?? "",
    port: s?.port ?? 587,
    security: s?.security ?? "starttls",
    user: s?.user ?? "",
    from: s?.from ?? "",
    has_pass: await t.store.hasSecret(SMTP_PASS),
    updated_at: s?.updated_at ?? null,
  };
}

async function save(b: Record<string, unknown>): Promise<EmailSettings> {
  const host = str(b.host).trim().toLowerCase();
  if (!HOST.test(host)) throw new HttpError(400, "host must be a host name, e.g. smtp.example.com");
  const port = Number(b.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(400, "port must be a number from 1 to 65535");
  const security = str(b.security);
  if (security !== "tls" && security !== "starttls" && security !== "none") throw new HttpError(400, "security must be tls, starttls or none");
  const from = str(b.from).trim().replace(/[\r\n]/g, "");
  if (!addressOf(from)) throw new HttpError(400, 'from must be an email address, e.g. "corev <alerts@example.com>"');
  const user = str(b.user).trim();
  if (user.length > 320 || /[\r\n]/.test(user)) throw new HttpError(400, "username is too long");
  const preset = str(b.preset);
  if (preset && !EMAIL_PRESETS.some((p) => p.id === preset)) throw new HttpError(400, `unknown preset "${preset}"`);
  const t = tenant();
  await t.store.set(SMTP_KEY, { preset: preset || "custom", host, port, security, user, from, updated_at: Date.now() } satisfies SmtpSettings);
  if (typeof b.pass === "string" && b.pass) await t.store.setSecret(SMTP_PASS, b.pass);
  else if (b.pass === null) await t.store.setSecret(SMTP_PASS, null);
  await t.store.audit({ actor: "user", action: "email.settings", target: host, detail: { preset: preset || "custom", port, security, pass: typeof b.pass === "string" ? "replaced" : b.pass === null ? "cleared" : "kept" } });
  return await settings();
}

async function smtpOrThrow() {
  const smtp = await smtpConfig();
  if (!smtp) throw new HttpError(409, "set up email first: pick a provider and save");
  return smtp;
}

// ---- sender check

async function txt(name: string): Promise<string[]> {
  try {
    const r = await Promise.race([resolveTxt(name), new Promise<never>((_, no) => setTimeout(() => no(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), 5000))]);
    return r.map((parts) => parts.join(""));
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "ENOTFOUND" || code === "ENODATA" || code === "NXDOMAIN") return [];
    throw new HttpError(502, `couldn't look up ${name}: ${code ?? (e as Error).message}`);
  }
}

export async function senderCheck(from: string, presetId: string, selector: string | null): Promise<SenderCheck> {
  const address = addressOf(from);
  if (!address) throw new HttpError(400, "enter a From address first");
  const domain = address.split("@")[1]!.toLowerCase();
  const preset = EMAIL_PRESETS.find((p) => p.id === presetId);

  const spfName = preset?.spf?.at ? `${preset.spf.at}.${domain}` : domain;
  const spfRecords = (await txt(spfName)).filter((r) => /^v=spf1\b/i.test(r));
  const includes = spfRecords.flatMap((r) => [...r.matchAll(/\binclude:(\S+)/gi)].map((m) => m[1]!.toLowerCase()));
  let spfProblem = "";
  if (!spfRecords.length) spfProblem = preset?.spf ? `No SPF record at ${spfName}. Add a TXT record: v=spf1 include:${preset.spf.include} ~all` : `No SPF record at ${spfName}.`;
  else if (spfRecords.length > 1) spfProblem = `${spfName} has ${spfRecords.length} SPF records; receivers treat that as an error. Merge them into one.`;
  else if (preset?.spf && !includes.includes(preset.spf.include)) spfProblem = `The SPF record doesn't include ${preset.spf.include}, so ${preset.name} isn't allowed to send for ${domain}.`;
  const spf: SenderCheck["spf"] = { found: spfRecords.length > 0, name: spfName, records: spfRecords, problem: spfProblem, includes };

  const sel = (selector ?? preset?.dkim ?? "").trim();
  let dkim: SenderCheck["dkim"];
  if (!sel) dkim = { found: false, name: `<selector>._domainkey.${domain}`, records: [], problem: "Enter the DKIM selector from your provider's domain settings to check it.", selector: null };
  else if (!/^[a-z0-9._-]{1,63}$/i.test(sel)) throw new HttpError(400, "the DKIM selector may only hold letters, digits, dots, dashes and underscores");
  else {
    const name = `${sel}._domainkey.${domain}`;
    // Some providers (SendGrid's automated security) publish DKIM as a CNAME to their own TXT; resolveTxt follows it.
    const records = (await txt(name)).filter((r) => /\bp=/i.test(r) || /^v=DKIM1/i.test(r));
    dkim = { found: records.length > 0, name, records, problem: records.length ? "" : `No DKIM key at ${name}. Copy the DKIM record from ${preset?.name ?? "your provider"}'s domain settings to your DNS host.`, selector: sel };
  }

  const dmarcName = `_dmarc.${domain}`;
  const dmarcRecords = (await txt(dmarcName)).filter((r) => /^v=DMARC1\b/i.test(r));
  const policy = dmarcRecords[0]?.match(/\bp=(\w+)/i)?.[1]?.toLowerCase();
  const dmarc: SenderCheck["dmarc"] = {
    found: dmarcRecords.length > 0,
    name: dmarcName,
    records: dmarcRecords,
    problem: dmarcRecords.length ? "" : `No DMARC record at ${dmarcName}. Gmail and Yahoo expect one from bulk senders; start with: v=DMARC1; p=none; rua=mailto:dmarc@${domain}`,
    ...(policy ? { policy } : {}),
  };
  return { domain, spf, dkim, dmarc, checked_at: Date.now() };
}

export const integrations: ApiArea = {
  routes(app, call) {
    const body = async (c: Context) => (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;
    app.get("/api/w/:ws/email", async (c) => c.json(await call(c, "integrations.email.get")));
    app.put("/api/w/:ws/email", async (c) => c.json(await call(c, "integrations.email.save", await body(c))));
    app.delete("/api/w/:ws/email", async (c) => c.json(await call(c, "integrations.email.remove")));
    app.post("/api/w/:ws/email/verify", async (c) => c.json(await call(c, "integrations.email.verify", {}, 60_000)));
    app.post("/api/w/:ws/email/test", async (c) => c.json(await call(c, "integrations.email.test", { to: (await body(c)).to, origin: `http://${c.req.header("host")}` }, 90_000)));
    app.post("/api/w/:ws/email/sender-check", async (c) => c.json(await call(c, "integrations.email.sender", await body(c), 30_000)));
    app.get("/api/w/:ws/email/log", async (c) => c.json(await call(c, "integrations.email.log", { limit: c.req.query("limit") })));
  },

  handlers: () => ({
    "integrations.email.get": () => settings(),
    "integrations.email.save": (p) => save(p),

    // Forgets the sender and erases the stored password. Email alert channels stay, and fail until it's set up again.
    "integrations.email.remove": async () => {
      const t = tenant();
      await t.store.set(SMTP_KEY, null);
      await t.store.setSecret(SMTP_PASS, null);
      await t.store.audit({ actor: "user", action: "email.removed" });
      return await settings();
    },

    "integrations.email.verify": async () => {
      try {
        const r = await verifySmtp(await smtpOrThrow());
        return { ok: true, secure: r.secure, auth: r.auth };
      } catch (e) {
        if (e instanceof HttpError) throw e;
        return { ok: false, error: (e as Error).message };
      }
    },

    "integrations.email.test": async (p) => {
      if (typeof p.origin === "string" && /^https?:\/\/[\w.:[\]-]+$/.test(p.origin)) await setBaseUrl(p.origin);
      const to = str(p.to).trim();
      if (!ADDRESS.test(to)) throw new HttpError(400, "enter an email address to send the test to");
      const smtp = await smtpOrThrow();
      try {
        const r = await DRIVERS.email.test({ to: [to], smtp }, { baseUrl: (p.origin as string) || undefined, tenant: tenant().id });
        const out = { ok: true, status: r.status, response: r.response ?? `${r.status ?? 250}` };
        await logTest(TEST_CHANNEL, out);
        return out;
      } catch (e) {
        const out = { ok: false, error: (e as Error).message };
        await logTest(TEST_CHANNEL, out);
        return out;
      }
    },

    "integrations.email.sender": async (p) => senderCheck(str(p.from) || (await settings()).from, str(p.preset) || (await settings()).preset, p.selector ? str(p.selector) : null),

    "integrations.email.log": async (p) => {
      const { store } = alerts();
      const ids = [TEST_CHANNEL, ...(await store.channels()).filter((c) => c.type === "email").map((c) => c.id)];
      return await store.listLog({ channel_ids: ids, limit: Number(p.limit) || 100 });
    },
  }),
};
