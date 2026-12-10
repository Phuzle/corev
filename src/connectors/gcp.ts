// Google Cloud credentials for the Vertex connector. Tenant workers run with a scrubbed
// environment, so Application Default Credentials are not available: the connector's secret is
// either a service-account JSON key (exchanged here for an OAuth access token, cached until
// shortly before it expires) or an access token used as-is.

import { createSign } from "node:crypto";
import { ConnectorError } from "./types";

const SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

const cache = new Map<string, { token: string; expires: number }>();

function b64url(data: string | Buffer): string {
  return Buffer.from(data).toString("base64url");
}

function parseServiceAccount(secret: string): ServiceAccount | undefined {
  if (!secret.trimStart().startsWith("{")) return undefined;
  let sa: unknown;
  try {
    sa = JSON.parse(secret);
  } catch {
    throw new ConnectorError("auth", "the Vertex key looks like JSON but doesn't parse: paste the whole service-account key file");
  }
  const s = sa as Partial<ServiceAccount> & { type?: string };
  if (typeof s.client_email !== "string" || typeof s.private_key !== "string") {
    throw new ConnectorError("auth", "the Vertex key is not a service-account key (needs client_email and private_key)");
  }
  return s as ServiceAccount;
}

/** A signed JWT assertion for the OAuth jwt-bearer grant. Exported for tests. */
export function serviceAccountAssertion(sa: ServiceAccount, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri ?? DEFAULT_TOKEN_URI, iat: nowSec, exp: nowSec + 3600 }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

/**
 * Resolve the Vertex secret to an access token (and, for a service account, its project id).
 * Tokens are cached per service account until a minute before they expire.
 */
export async function vertexAccessToken(secret: string, opts: { fetch?: typeof fetch } = {}): Promise<{ token: string; project?: string }> {
  const sa = parseServiceAccount(secret);
  if (!sa) return { token: secret.trim() };
  const cached = cache.get(sa.client_email);
  if (cached && cached.expires > Date.now() + 60_000) return { token: cached.token, project: sa.project_id };

  const doFetch = opts.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(sa.token_uri ?? DEFAULT_TOKEN_URI, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: serviceAccountAssertion(sa) }).toString(),
    });
  } catch (e) {
    throw new ConnectorError("unreachable", "couldn't reach Google's token endpoint", { cause: e });
  }
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !body.access_token) {
    throw new ConnectorError("auth", `Google rejected the service-account key: ${body.error_description ?? body.error ?? `HTTP ${res.status}`}`, {
      upstream_status: res.status,
    });
  }
  cache.set(sa.client_email, { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 });
  return { token: body.access_token, project: sa.project_id };
}

/** Forget cached tokens (tests, key rotation). */
export function clearVertexTokenCache(): void {
  cache.clear();
}
