import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { HttpError } from "../../exec";
import { IS_DEV } from "../../edition";
import {
  OIDC_PRESETS,
  type OidcPreset,
  type ProviderConfig,
  type ProviderKind,
  type ProviderWrite,
  SESSION_DEFAULTS,
  type Signup,
} from "../../shared/signin";
import type { ControlStore } from "../../store/control";
import type { Vault } from "../../vault";
import { providerUrl } from "../signin/http";

// The instance's sign-in settings (control.db `settings`, key "instance.signin") and its
// secrets (control.db `instance_secrets`, sealed with the master key and bound to their name).

const KEY = "instance.signin";

export interface SignInSettings {
  public_url: string;
  session_days: number;
  idle_hours: number;
  signup: Signup;
  providers: ProviderConfig[];
}

export async function signInSettings(control: ControlStore): Promise<SignInSettings> {
  const s = (await control.getSetting<Partial<SignInSettings>>(KEY)) ?? {};
  return {
    public_url: s.public_url ?? "",
    session_days: s.session_days ?? SESSION_DEFAULTS.session_days,
    idle_hours: s.idle_hours ?? SESSION_DEFAULTS.idle_hours,
    signup: s.signup ?? "restricted",
    providers: s.providers ?? [],
  };
}

export async function saveSignInSettings(control: ControlStore, s: SignInSettings) {
  await control.setSetting(KEY, s);
}

export const provider = async (control: ControlStore, id: string) => (await signInSettings(control)).providers.find((p) => p.id === id);
export const enabledProvider = async (control: ControlStore, id: string) => {
  const p = await provider(control, id);
  return p?.enabled ? p : undefined;
};

const OIDC_BRANDS: Record<string, string> = { google: "google", okta: "okta", entra: "microsoft", keycloak: "keycloak", authentik: "authentik", custom: "" };
/** Which logo a sign-in method shows; "" for none. */
export const brandOf = (p: ProviderConfig): string => (p.kind === "oidc" ? (OIDC_BRANDS[p.preset] ?? "") : p.kind === "email" ? "" : p.kind);

// ---- secrets

export async function setInstanceSecret(control: ControlStore, vault: Vault, name: string, value: string | null) {
  const { db, t } = control.orm;
  const s = t.instance_secrets;
  if (value === null) {
    await db.delete(s).where(eq(s.name, name));
    return;
  }
  const r = { name, sealed: vault.sealInstance(name, value), updated_at: Date.now() };
  await db.insert(s).values(r).onConflictDoUpdate({ target: s.name, set: { sealed: r.sealed, updated_at: r.updated_at } });
}

export async function instanceSecret(control: ControlStore, vault: Vault, name: string): Promise<string | null> {
  const { db, t } = control.orm;
  const [r] = await db.select({ sealed: t.instance_secrets.sealed }).from(t.instance_secrets).where(eq(t.instance_secrets.name, name));
  return r ? vault.openInstance(name, r.sealed) : null;
}

export async function hasInstanceSecret(control: ControlStore, name: string): Promise<boolean> {
  const { db, t } = control.orm;
  return (await db.select({ name: t.instance_secrets.name }).from(t.instance_secrets).where(eq(t.instance_secrets.name, name))).length > 0;
}

export const clientSecretName = (providerId: string) => `signin.${providerId}.client_secret`;

// ---- this instance's address

/**
 * Where people open corev: the admin-set public URL, else the request's origin. The Host
 * header has already passed the allowed-hosts check. In source checkouts the page runs on
 * Vite's port and proxies /api, so the browser's Origin (same host name) wins there.
 */
export async function instanceBaseUrl(control: ControlStore, c: Context): Promise<string> {
  const set = (await signInSettings(control)).public_url;
  if (set) return set;
  const host = c.req.header("host") ?? "corev.localhost";
  const https = new URL(c.req.url).protocol === "https:" || (process.env.COREV_TRUST_PROXY === "1" && c.req.header("x-forwarded-proto") === "https");
  const own = `${https ? "https" : "http"}://${host}`;
  if (IS_DEV) {
    const origin = c.req.header("origin") ?? (c.req.header("referer") ? new URL(c.req.header("referer")!).origin : "");
    try {
      if (origin && new URL(origin).hostname === new URL(own).hostname) return origin;
    } catch {}
  }
  return own;
}

export const callbackUrl = (base: string, providerId: string) => `${base}/api/auth/${encodeURIComponent(providerId)}/callback`;

// ---- validation

const ID = /^[a-z][a-z0-9-]{1,31}$/;
const FIXED: Partial<Record<ProviderKind, string>> = { github: "github", gitlab: "gitlab", slack: "slack", email: "email" };
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Builds a provider config from a write, keeping what the write leaves out. */
export function applyProviderWrite(id: string, prev: ProviderConfig | undefined, w: ProviderWrite): ProviderConfig {
  const kind = w.kind;
  if (!["github", "gitlab", "slack", "oidc", "email"].includes(kind)) throw new HttpError(400, "unknown provider kind");
  if (prev && prev.kind !== kind) throw new HttpError(400, `"${id}" is already a ${prev.kind} provider`);
  if (FIXED[kind] && id !== FIXED[kind]) throw new HttpError(400, `the ${kind} provider's id is "${FIXED[kind]}"`);
  if (kind === "oidc" && (!ID.test(id) || Object.values(FIXED).includes(id))) throw new HttpError(400, "an OIDC provider's id is 2-32 lowercase letters, digits or dashes, and not github, gitlab, slack or email");
  const any = w as Record<string, unknown>;
  const p = { ...(prev ?? {}), id, kind } as Record<string, unknown>;
  const pick = (k: string, fallback: unknown) => (any[k] !== undefined ? any[k] : (p[k] ?? fallback));
  p.enabled = pick("enabled", false) === true;
  const names: Record<ProviderKind, string> = { github: "GitHub", gitlab: "GitLab", slack: "Slack", email: "Email", oidc: "" };
  p.name = str(pick("name", names[kind]), 40) || names[kind] || id;

  if (kind !== "email") {
    p.client_id = str(pick("client_id", ""), 300);
    if (p.enabled && !p.client_id) throw new HttpError(400, "add the client ID before turning this provider on");
  }
  if (kind === "github") {
    const b = str(pick("base_url", ""));
    p.base_url = b ? providerUrl(b, "GitHub Enterprise URL") : "";
    const orgs = pick("allowed_orgs", []);
    p.allowed_orgs = (Array.isArray(orgs) ? orgs : String(orgs).split(","))
      .map((o) => String(o).trim())
      .filter(Boolean)
      .slice(0, 50);
    for (const o of p.allowed_orgs as string[]) if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(o)) throw new HttpError(400, `"${o}" isn't a GitHub org name`);
  }
  if (kind === "gitlab") p.base_url = providerUrl(str(pick("base_url", "https://gitlab.com")) || "https://gitlab.com", "GitLab URL");
  if (kind === "slack") {
    p.team_id = str(pick("team_id", ""), 30);
    if (p.team_id && !/^T[A-Z0-9]{2,20}$/.test(p.team_id as string)) throw new HttpError(400, "a Slack team ID looks like T0123ABCD");
    p.issuer = providerUrl(str(pick("issuer", "https://slack.com")) || "https://slack.com", "Slack issuer");
  }
  if (kind === "oidc") {
    const preset = String(pick("preset", "custom")) as OidcPreset;
    if (!OIDC_PRESETS.some((x) => x.id === preset)) throw new HttpError(400, "unknown OIDC preset");
    p.preset = preset;
    const iss = str(pick("issuer", ""));
    if (!iss) throw new HttpError(400, "add the issuer URL");
    // Issuers are compared exactly with the token's `iss`; keep what the admin typed, minus spaces.
    providerUrl(iss, "Issuer URL");
    if (/TENANT-ID|YOUR-ORG|\/REALM\b|\/SLUG\b/.test(iss)) throw new HttpError(400, "replace the placeholder in the issuer URL");
    p.issuer = iss;
    const scopes = str(pick("scopes", "openid email profile"), 300).split(/\s+/).filter(Boolean);
    if (!scopes.includes("openid")) scopes.unshift("openid");
    if (!scopes.includes("email")) scopes.push("email");
    if (scopes.some((s) => !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(s))) throw new HttpError(400, "scopes are space-separated words");
    p.scopes = scopes.join(" ");
    p.trust_email = pick("trust_email", false) === true;
    p.groups_claim = str(pick("groups_claim", ""), 60);
    if (!p.name) p.name = OIDC_PRESETS.find((x) => x.id === preset)?.name ?? id;
  }
  if (kind === "email") {
    const mode = String(pick("mode", "both"));
    if (!["link", "code", "both"].includes(mode)) throw new HttpError(400, 'mode is "link", "code" or "both"');
    p.mode = mode;
    const exp = Number(pick("expires_min", 15));
    if (!Number.isInteger(exp) || exp < 5 || exp > 60) throw new HttpError(400, "codes expire after 5 to 60 minutes");
    p.expires_min = exp;
  }
  return p as unknown as ProviderConfig;
}

export function applySettingsWrite(s: SignInSettings, w: Record<string, unknown>): SignInSettings {
  const out = { ...s };
  if (w.public_url !== undefined) {
    const u = str(w.public_url);
    if (u) {
      let url: URL;
      try {
        url = new URL(u);
      } catch {
        throw new HttpError(400, "the public URL must be a URL like https://corev.acme.dev");
      }
      if (!/^https?:$/.test(url.protocol) || url.pathname !== "/" || url.search || url.username) throw new HttpError(400, "the public URL is a scheme and host only, like https://corev.acme.dev");
      out.public_url = url.origin;
    } else out.public_url = "";
  }
  if (w.session_days !== undefined) {
    const n = Number(w.session_days);
    if (!Number.isInteger(n) || n < 1 || n > 90) throw new HttpError(400, "session lifetime is 1 to 90 days");
    out.session_days = n;
  }
  if (w.idle_hours !== undefined) {
    const n = Number(w.idle_hours);
    if (!Number.isInteger(n) || n < 1 || n > 24 * 30) throw new HttpError(400, "idle timeout is 1 hour to 30 days");
    out.idle_hours = n;
  }
  if (w.signup !== undefined) {
    if (w.signup !== "open" && w.signup !== "restricted") throw new HttpError(400, 'signup is "open" or "restricted"');
    out.signup = w.signup;
  }
  return out;
}
