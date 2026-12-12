import { createHash, randomBytes } from "node:crypto";
import type { GithubProvider, GitlabProvider, OidcProvider, ProviderConfig, SlackProvider } from "../../shared/signin";
import { idpFetch, ProviderError, providerUrl } from "./http";
import { checkClaims, type Jwk, verifyJwt } from "./jwt";
import type { Profile } from "./users";

// The redirect sign-in methods. Each builds an authorization URL (with state, PKCE and, for
// OpenID Connect, a nonce) and turns the callback's code into a verified profile.

export type RedirectProvider = GithubProvider | GitlabProvider | SlackProvider | OidcProvider;

/** What a sign-in carries from start to callback, kept server-side under its `state`. */
export interface Pending {
  provider: string;
  verifier: string;
  nonce: string;
  redirect_uri: string;
}

const b64url = (b: Buffer) => b.toString("base64url");
export const pkceChallenge = (verifier: string) => b64url(createHash("sha256").update(verifier).digest());

export function newPending(provider: string, redirect_uri: string): Pending {
  return { provider, verifier: b64url(randomBytes(32)), nonce: b64url(randomBytes(16)), redirect_uri };
}

// ---- OpenID Connect discovery and keys

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
  token_endpoint_auth_methods_supported?: string[];
  code_challenge_methods_supported?: string[];
}

const discoveries = new Map<string, { at: number; doc: Discovery }>();
const jwksCache = new Map<string, { at: number; keys: Jwk[] }>();
const CACHE_MS = 10 * 60_000;

/** Forget cached discovery documents and keys (after an admin changes a provider, and in tests). */
export function clearProviderCache() {
  discoveries.clear();
  jwksCache.clear();
}

const sameIssuer = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

export async function discover(issuer: string, what: string): Promise<Discovery> {
  const hit = discoveries.get(issuer);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.doc;
  const url = `${providerUrl(issuer, `${what} issuer`)}/.well-known/openid-configuration`;
  const r = await idpFetch(url, { what: `${what} discovery`, headers: { accept: "application/json" } });
  if (r.status !== 200 || !r.json || typeof r.json !== "object") throw new ProviderError(`${what} discovery: ${url} answered ${r.status}`);
  const d = r.json as Discovery;
  if (typeof d.issuer !== "string" || !sameIssuer(d.issuer, issuer)) throw new ProviderError(`${what} discovery: the document is for another issuer (${String(d.issuer).slice(0, 100)})`);
  for (const k of ["authorization_endpoint", "token_endpoint", "jwks_uri"] as const) {
    if (typeof d[k] !== "string") throw new ProviderError(`${what} discovery: no ${k}`);
    providerUrl(d[k], `${what} ${k}`);
  }
  if (d.userinfo_endpoint) providerUrl(d.userinfo_endpoint, `${what} userinfo_endpoint`);
  if (d.code_challenge_methods_supported && !d.code_challenge_methods_supported.includes("S256")) throw new ProviderError(`${what} doesn't support PKCE with S256`);
  discoveries.set(issuer, { at: Date.now(), doc: d });
  return d;
}

async function jwks(uri: string, what: string, fresh = false): Promise<Jwk[]> {
  const hit = jwksCache.get(uri);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.keys;
  const r = await idpFetch(uri, { what: `${what} keys`, headers: { accept: "application/json" } });
  if (r.status !== 200 || !Array.isArray(r.json?.keys)) throw new ProviderError(`${what} keys: ${r.status}`);
  const keys = (r.json.keys as Jwk[]).slice(0, 50);
  jwksCache.set(uri, { at: Date.now(), keys });
  return keys;
}

const oidcIssuer = (p: SlackProvider | OidcProvider) => (p.kind === "slack" ? p.issuer || "https://slack.com" : p.issuer);
const oidcScopes = (p: SlackProvider | OidcProvider) => (p.kind === "slack" ? "openid email profile" : p.scopes);

// ---- start

const githubWeb = (p: GithubProvider) => p.base_url || "https://github.com";
const githubApi = (p: GithubProvider) => (p.base_url ? `${p.base_url}/api/v3` : "https://api.github.com");

/** The provider's authorization URL for this sign-in. */
export async function authorizeUrl(p: RedirectProvider, state: string, pending: Pending): Promise<string> {
  const q = new URLSearchParams({ client_id: p.client_id, redirect_uri: pending.redirect_uri, state, code_challenge: pkceChallenge(pending.verifier), code_challenge_method: "S256" });
  if (p.kind === "github") {
    q.set("scope", p.allowed_orgs.length ? "read:user user:email read:org" : "read:user user:email");
    q.set("allow_signup", "false");
    return `${githubWeb(p)}/login/oauth/authorize?${q}`;
  }
  if (p.kind === "gitlab") {
    q.set("response_type", "code");
    q.set("scope", "read_user");
    return `${p.base_url}/oauth/authorize?${q}`;
  }
  const d = await discover(oidcIssuer(p), p.name);
  q.set("response_type", "code");
  q.set("scope", oidcScopes(p));
  q.set("nonce", pending.nonce);
  return `${d.authorization_endpoint}${d.authorization_endpoint.includes("?") ? "&" : "?"}${q}`;
}

// ---- finish

const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const short = (s: unknown) => String(s ?? "").replace(/[\r\n]+/g, " ").slice(0, 160);

async function exchange(what: string, url: string, body: Record<string, string>, basic?: { id: string; secret: string }) {
  const headers: Record<string, string> = { accept: "application/json", "content-type": "application/x-www-form-urlencoded" };
  if (basic) headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(basic.id)}:${encodeURIComponent(basic.secret)}`).toString("base64")}`;
  const r = await idpFetch(url, { what: `${what} token`, method: "POST", headers, body: form(body) });
  const j = r.json ?? {};
  if (r.status !== 200 || j.error || typeof j.access_token !== "string") {
    throw new ProviderError(`${what} didn't accept the sign-in code${j.error ? ` (${short(j.error)}${j.error_description ? `: ${short(j.error_description)}` : ""})` : ` (${r.status})`}`);
  }
  return j as { access_token: string; id_token?: string; token_type?: string };
}

async function apiGet(what: string, url: string, token: string): Promise<any> {
  const r = await idpFetch(url, { what, headers: { accept: "application/json", authorization: `Bearer ${token}`, "user-agent": "corev" } });
  if (r.status !== 200) throw new ProviderError(`${what}: ${r.status}`);
  return r.json;
}

/** Turns the callback's code into a verified profile, or throws ProviderError / TokenError. */
export async function finish(p: RedirectProvider, secret: string, code: string, pending: Pending): Promise<Profile> {
  if (p.kind === "github") {
    const t = await exchange(p.name, `${githubWeb(p)}/login/oauth/access_token`, { client_id: p.client_id, client_secret: secret, code, redirect_uri: pending.redirect_uri, code_verifier: pending.verifier });
    const api = githubApi(p);
    const u = await apiGet("GitHub profile", `${api}/user`, t.access_token);
    if (typeof u?.id !== "number" && typeof u?.id !== "string") throw new ProviderError("GitHub profile: no user id");
    const emails = (await apiGet("GitHub emails", `${api}/user/emails`, t.access_token)) as { email: string; primary: boolean; verified: boolean }[];
    const list = Array.isArray(emails) ? emails : [];
    const e = list.find((x) => x.primary && x.verified) ?? list.find((x) => x.verified);
    if (p.allowed_orgs.length) {
      const orgs = (await apiGet("GitHub orgs", `${api}/user/orgs?per_page=100`, t.access_token)) as { login: string }[];
      const mine = new Set((Array.isArray(orgs) ? orgs : []).map((o) => String(o.login).toLowerCase()));
      if (!p.allowed_orgs.some((o) => mine.has(o.toLowerCase()))) throw new ProviderError(`only members of ${p.allowed_orgs.join(", ")} on GitHub can sign in here`);
    }
    return { provider: p.id, subject: String(u.id), email: e?.email ?? "", email_verified: !!e, name: u.name ?? u.login, login: u.login, avatar: u.avatar_url };
  }

  if (p.kind === "gitlab") {
    const t = await exchange(p.name, `${p.base_url}/oauth/token`, {
      grant_type: "authorization_code",
      client_id: p.client_id,
      client_secret: secret,
      code,
      redirect_uri: pending.redirect_uri,
      code_verifier: pending.verifier,
    });
    const u = await apiGet("GitLab profile", `${p.base_url}/api/v4/user`, t.access_token);
    if (typeof u?.id !== "number") throw new ProviderError("GitLab profile: no user id");
    if (u.state && u.state !== "active") throw new ProviderError("this GitLab account isn't active");
    // GitLab's primary email is confirmed once `confirmed_at` is set.
    return { provider: p.id, subject: String(u.id), email: u.email ?? "", email_verified: !!u.confirmed_at && !!u.email, name: u.name ?? u.username, login: u.username, avatar: u.avatar_url };
  }

  // OpenID Connect (Slack, and any issuer).
  const d = await discover(oidcIssuer(p), p.name);
  const methods = d.token_endpoint_auth_methods_supported;
  const basic = !methods || methods.includes("client_secret_basic");
  const body: Record<string, string> = { grant_type: "authorization_code", code, redirect_uri: pending.redirect_uri, code_verifier: pending.verifier, client_id: p.client_id };
  if (!basic) body.client_secret = secret;
  const t = await exchange(p.name, d.token_endpoint, body, basic ? { id: p.client_id, secret } : undefined);
  if (!t.id_token) throw new ProviderError(`${p.name} sent no ID token`);
  let claims: any;
  try {
    claims = verifyJwt(t.id_token, await jwks(d.jwks_uri, p.name));
  } catch (e) {
    // Keys rotate: fetch them again once before giving up.
    if (!/no key/.test((e as Error).message)) throw e;
    claims = verifyJwt(t.id_token, await jwks(d.jwks_uri, p.name, true));
  }
  checkClaims(claims, { issuer: d.issuer, clientId: p.client_id, nonce: pending.nonce });
  if (typeof claims.sub !== "string" || !claims.sub) throw new ProviderError(`${p.name}: the ID token has no subject`);

  let email: unknown = claims.email;
  let verified: unknown = claims.email_verified;
  let name: unknown = claims.name;
  if (!email && d.userinfo_endpoint) {
    const info = await apiGet(`${p.name} userinfo`, d.userinfo_endpoint, t.access_token);
    if (info?.sub !== claims.sub) throw new ProviderError(`${p.name}: userinfo is for someone else`);
    email = info.email;
    verified = info.email_verified;
    name ??= info.name;
  }
  const isVerified = verified === true || verified === "true" || (p.kind === "oidc" && p.trust_email && typeof email === "string");
  let subject = claims.sub as string;
  if (p.kind === "slack") {
    const team = claims["https://slack.com/team_id"];
    if (p.team_id && team !== p.team_id) throw new ProviderError("only the configured Slack workspace can sign in here");
    subject = `${String(team ?? "")}:${claims.sub}`;
  }
  const picture = typeof claims.picture === "string" ? claims.picture : undefined;
  return { provider: p.id, subject, email: typeof email === "string" ? email : "", email_verified: isVerified, name: typeof name === "string" ? name : undefined, avatar: picture };
}

export const isRedirect = (p: ProviderConfig): p is RedirectProvider => p.kind !== "email";
