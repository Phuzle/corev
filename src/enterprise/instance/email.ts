import type { SmtpConfig } from "../../alerts/types";
import { HttpError } from "../../exec";
import { EMAIL_PRESETS } from "../../shared/governance";
import type { InstanceEmailView } from "../../shared/signin";
import type { ControlStore } from "../../store/control";
import type { Vault } from "../../vault";
import { hasInstanceSecret, instanceSecret, setInstanceSecret } from "./settings";

// The instance's own SMTP sender (Settings → Instance → Email): sign-in links and codes,
// invites, new-device notices. Same fields and provider presets as workspace email.

const KEY = "instance.email";
const PASS = "email.smtp.pass";
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;
export const ADDRESS = /^[^\s@<>]+@([a-z0-9.-]+\.[a-z]{2,})$/i;

interface Stored {
  preset: string;
  host: string;
  port: number;
  security: "tls" | "starttls" | "none";
  user: string;
  from: string;
  updated_at: number;
}

/** "corev <alerts@example.com>" or "alerts@example.com" → the address. */
export function addressOf(from: string): string | null {
  const m = from.trim().match(/<([^<>]+)>\s*$/);
  const a = (m ? m[1]! : from).trim();
  return ADDRESS.test(a) ? a : null;
}

export async function instanceEmail(control: ControlStore): Promise<InstanceEmailView> {
  const s = await control.getSetting<Stored | null>(KEY);
  return {
    configured: !!s?.host,
    preset: s?.preset ?? "",
    host: s?.host ?? "",
    port: s?.port ?? 587,
    security: s?.security ?? "starttls",
    user: s?.user ?? "",
    from: s?.from ?? "",
    has_pass: await hasInstanceSecret(control, PASS),
    updated_at: s?.updated_at ?? null,
  };
}

export const instanceMailReady = async (control: ControlStore) => !!(await control.getSetting<Stored | null>(KEY))?.host;

export async function saveInstanceEmail(control: ControlStore, vault: Vault, b: Record<string, unknown>): Promise<{ view: InstanceEmailView; detail: Record<string, unknown> }> {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const host = s(b.host).trim().toLowerCase();
  if (!HOST.test(host)) throw new HttpError(400, "host must be a host name, e.g. smtp.example.com");
  const port = Number(b.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(400, "port must be a number from 1 to 65535");
  const security = s(b.security);
  if (security !== "tls" && security !== "starttls" && security !== "none") throw new HttpError(400, "security must be tls, starttls or none");
  const from = s(b.from).trim().replace(/[\r\n]/g, "");
  if (!addressOf(from)) throw new HttpError(400, 'from must be an email address, e.g. "corev <signin@example.com>"');
  const user = s(b.user).trim();
  if (user.length > 320 || /[\r\n]/.test(user)) throw new HttpError(400, "username is too long");
  const preset = s(b.preset);
  if (preset && preset !== "custom" && !EMAIL_PRESETS.some((p) => p.id === preset)) throw new HttpError(400, `unknown preset "${preset}"`);
  if (typeof b.pass === "string" && /[\r\n]/.test(b.pass)) throw new HttpError(400, "the password must be one line");
  await control.setSetting(KEY, { preset: preset || "custom", host, port, security, user, from, updated_at: Date.now() } satisfies Stored);
  if (typeof b.pass === "string" && b.pass) await setInstanceSecret(control, vault, PASS, b.pass);
  else if (b.pass === null) await setInstanceSecret(control, vault, PASS, null);
  return { view: await instanceEmail(control), detail: { preset: preset || "custom", port, security, pass: typeof b.pass === "string" && b.pass ? "replaced" : b.pass === null ? "cleared" : "kept" } };
}

export async function removeInstanceEmail(control: ControlStore, vault: Vault) {
  await control.setSetting(KEY, undefined);
  await setInstanceSecret(control, vault, PASS, null);
}

/** The SMTP config to send with, password opened; null until set up. */
export async function instanceSmtp(control: ControlStore, vault: Vault): Promise<SmtpConfig | null> {
  const s = await control.getSetting<Stored | null>(KEY);
  if (!s?.host) return null;
  const pass = await instanceSecret(control, vault, PASS);
  return { host: s.host, port: s.port, security: s.security, from: s.from, ...(s.user ? { user: s.user } : {}), ...(pass ? { pass } : {}), timeoutMs: 20_000 };
}
