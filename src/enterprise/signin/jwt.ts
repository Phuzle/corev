import { constants, createPublicKey, type JsonWebKeyInput, verify } from "node:crypto";

// ID token checks for OpenID Connect: the signature against the issuer's JWKS, then the
// issuer, audience, authorized party, expiry, issue time and nonce.

const ALGS: Record<string, { hash: string; kty: string; pss?: boolean; ec?: boolean }> = {
  RS256: { hash: "sha256", kty: "RSA" },
  RS384: { hash: "sha384", kty: "RSA" },
  RS512: { hash: "sha512", kty: "RSA" },
  PS256: { hash: "sha256", kty: "RSA", pss: true },
  PS384: { hash: "sha384", kty: "RSA", pss: true },
  PS512: { hash: "sha512", kty: "RSA", pss: true },
  ES256: { hash: "sha256", kty: "EC", ec: true },
  ES384: { hash: "sha384", kty: "EC", ec: true },
  ES512: { hash: "sha512", kty: "EC", ec: true },
};

export class TokenError extends Error {}

const b64json = (s: string) => {
  try {
    return JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
  } catch {
    throw new TokenError("the ID token isn't valid JSON");
  }
};

export interface Jwk {
  kty?: string;
  kid?: string;
  alg?: string;
  use?: string;
  [k: string]: unknown;
}

/** The header and claims of a JWT, unverified. */
export function decodeJwt(jwt: string): { header: any; claims: any; parts: string[] } {
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new TokenError("the ID token isn't a JWT");
  return { header: b64json(parts[0]!), claims: b64json(parts[1]!), parts };
}

/** Verifies the signature with one of `keys`; returns the claims. "none" and HMAC are refused. */
export function verifyJwt(jwt: string, keys: Jwk[]): any {
  const { header, claims, parts } = decodeJwt(jwt);
  const alg = ALGS[header?.alg];
  if (!alg) throw new TokenError(`the ID token's algorithm (${String(header?.alg)}) isn't accepted`);
  const candidates = keys.filter((k) => k.kty === alg.kty && (!k.use || k.use === "sig") && (!k.alg || k.alg === header.alg) && (!header.kid || k.kid === header.kid));
  if (!candidates.length) throw new TokenError("no key from the provider matches the ID token");
  const data = Buffer.from(`${parts[0]}.${parts[1]}`);
  const sig = Buffer.from(parts[2]!, "base64url");
  for (const k of candidates) {
    try {
      const key = createPublicKey({ key: k, format: "jwk" } as JsonWebKeyInput);
      const ok = verify(alg.hash, data, alg.pss ? { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST } : alg.ec ? { key, dsaEncoding: "ieee-p1363" } : key, sig);
      if (ok) return claims;
    } catch {
      // a malformed key: try the next one
    }
  }
  throw new TokenError("the ID token's signature doesn't match the provider's keys");
}

/** Checks the standard claims of a verified ID token. `now` in ms. */
export function checkClaims(claims: any, want: { issuer: string; clientId: string; nonce: string; now?: number; skewS?: number }) {
  const now = Math.floor((want.now ?? Date.now()) / 1000);
  const skew = want.skewS ?? 120;
  if (claims.iss !== want.issuer) throw new TokenError("the ID token is from another issuer");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(want.clientId)) throw new TokenError("the ID token is for another client");
  if (aud.length > 1 && claims.azp !== want.clientId) throw new TokenError("the ID token's authorized party isn't this client");
  if (typeof claims.exp !== "number" || claims.exp + skew < now) throw new TokenError("the ID token has expired");
  if (typeof claims.iat === "number" && claims.iat - skew > now) throw new TokenError("the ID token was issued in the future");
  if (typeof claims.nonce !== "string" || claims.nonce !== want.nonce) throw new TokenError("the ID token's nonce doesn't match this sign-in");
}
