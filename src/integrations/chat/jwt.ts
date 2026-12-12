// Bearer tokens that chat apps put on the requests they send corev (Microsoft Bot
// Framework for Teams, Google for Google Chat): RS256 JWTs checked against the issuer's
// published keys (a JWKS), with the issuer, audience and lifetime checked too.
//
// Keys are cached per JWKS URL for a day; an unknown key id fetches them again, at most
// once every five minutes, so a flood of forged tokens can't make corev hammer the issuer.

export interface Jwk {
  kty: string;
  kid?: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
  /** Bot Framework: the channels this key may sign for ("msteams"). */
  endorsements?: string[];
  [k: string]: unknown;
}

export interface JwtCheck {
  /** Where the keys are. */
  jwks: string | (() => Promise<string>);
  issuers: string[];
  audiences: string[];
  /** Allowed clock difference, seconds (default 300). */
  skewSec?: number;
  /** Tokens older than this (iat) are refused even if not expired, seconds. */
  maxAgeSec?: number;
}

export class JwtError extends Error {}

const KEYS_TTL = 24 * 3600_000;
const REFETCH_GAP = 5 * 60_000;
const cache = new Map<string, { keys: Jwk[]; at: number; tried: number }>();

const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

async function fetchKeys(url: string): Promise<Jwk[]> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new JwtError(`couldn't fetch the signing keys (${res.status})`);
  const body = (await res.json().catch(() => null)) as { keys?: Jwk[] } | null;
  if (!body || !Array.isArray(body.keys)) throw new JwtError("the signing keys aren't a JWKS");
  return body.keys.filter((k) => k && k.kty === "RSA" && typeof k.n === "string" && typeof k.e === "string");
}

async function keyFor(url: string, kid: string | undefined): Promise<Jwk | null> {
  const now = Date.now();
  let c = cache.get(url);
  const find = () => c?.keys.find((k) => (kid ? k.kid === kid : true)) ?? null;
  if (!c || c.at < now - KEYS_TTL) {
    c = { keys: await fetchKeys(url), at: now, tried: now };
    cache.set(url, c);
    return find();
  }
  const hit = find();
  if (hit || c.tried > now - REFETCH_GAP) return hit;
  c.tried = now;
  c.keys = await fetchKeys(url);
  c.at = now;
  return find();
}

/** For tests: forget cached keys. */
export function clearJwksCache() {
  cache.clear();
}

export interface Verified {
  claims: Record<string, unknown>;
  key: Jwk;
}

/** Verifies `token` (no "Bearer "). Throws a JwtError saying why it was refused. */
export async function verifyJwt(token: string, check: JwtCheck): Promise<Verified> {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => !/^[\w-]*$/.test(p))) throw new JwtError("not a JWT");
  let header: { alg?: string; kid?: string; typ?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(b64(parts[0]!).toString("utf8"));
    claims = JSON.parse(b64(parts[1]!).toString("utf8"));
  } catch {
    throw new JwtError("not a JWT");
  }
  if (!header || header.alg !== "RS256") throw new JwtError(`unexpected algorithm ${String(header?.alg)}`);
  if (!claims || typeof claims !== "object") throw new JwtError("no claims");
  const url = typeof check.jwks === "string" ? check.jwks : await check.jwks();
  const jwk = await keyFor(url, header.kid);
  if (!jwk) throw new JwtError("signed with an unknown key");
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64(parts[2]!), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new JwtError("bad signature");
  const now = Math.floor(Date.now() / 1000);
  const skew = check.skewSec ?? 300;
  const exp = Number(claims.exp);
  if (!Number.isFinite(exp)) throw new JwtError("no expiry");
  if (exp + skew < now) throw new JwtError("expired");
  if (claims.nbf !== undefined && Number(claims.nbf) - skew > now) throw new JwtError("not valid yet");
  if (check.maxAgeSec !== undefined && claims.iat !== undefined && Number(claims.iat) + check.maxAgeSec + skew < now) throw new JwtError("too old");
  if (!check.issuers.includes(String(claims.iss))) throw new JwtError(`unexpected issuer ${String(claims.iss)}`);
  const aud = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud)];
  if (!aud.some((a) => check.audiences.includes(a))) throw new JwtError("meant for someone else (audience)");
  return { claims, key: jwk };
}

/** "Bearer <token>" → token, or null. */
export function bearer(headers: Record<string, string>): string | null {
  const h = headers.authorization ?? headers.Authorization ?? "";
  const m = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/.exec(h.trim());
  return m ? m[1]! : null;
}
