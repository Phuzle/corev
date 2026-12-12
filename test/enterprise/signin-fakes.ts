import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";

// A fake identity provider on loopback for the sign-in tests: OpenID Connect (discovery,
// token, JWKS, userinfo) under /oidc and /slack, GitHub's OAuth and API under /gh, and
// GitLab's under /gl. Tests register what each code returns, then drive corev's callback.

export interface Grant {
  /** OIDC: claims for the ID token (nonce comes from the authorize URL unless set). */
  claims?: Record<string, unknown>;
  /** GitHub / GitLab: the /user answer. */
  user?: Record<string, unknown>;
  emails?: { email: string; primary: boolean; verified: boolean }[];
  orgs?: string[];
  /** Sign the ID token with a key the JWKS doesn't have. */
  badSignature?: boolean;
  /** Sign with alg "none". */
  algNone?: boolean;
  nonce?: string;
  challenge: string;
  redirect_uri: string;
  client_id: string;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

function jwt(key: KeyObject, kid: string, claims: Record<string, unknown>, alg = "RS256") {
  const head = b64url(JSON.stringify({ alg, kid, typ: "JWT" }));
  const body = b64url(JSON.stringify(claims));
  if (alg === "none") return `${head}.${body}.`;
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), key);
  return `${head}.${body}.${b64url(sig)}`;
}

export async function fakeIdp() {
  const good = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const evil = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...(good.publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid: "k1", use: "sig", alg: "RS256" };
  const codes = new Map<string, Grant>();
  const tokens = new Map<string, Grant>();
  const requests: { path: string; auth?: string; body?: string }[] = [];
  let base = "";

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const u = new URL(req.url);
      const path = u.pathname;
      const body = req.method === "POST" ? await req.text() : undefined;
      requests.push({ path, auth: req.headers.get("authorization") ?? undefined, body });
      const json = (o: unknown, status = 200) => Response.json(o, { status });

      const discovery = (prefix: string) =>
        json({
          issuer: `${base}${prefix}`,
          authorization_endpoint: `${base}${prefix}/authorize`,
          token_endpoint: `${base}${prefix}/token`,
          jwks_uri: `${base}${prefix}/jwks`,
          userinfo_endpoint: `${base}${prefix}/userinfo`,
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
        });

      // Token endpoints check the code, the redirect URI and the PKCE verifier.
      const redeem = (form: URLSearchParams): Grant | Response => {
        const g = codes.get(form.get("code") ?? "");
        if (!g) return json({ error: "invalid_grant" }, 400);
        codes.delete(form.get("code")!);
        if (form.get("redirect_uri") !== g.redirect_uri) return json({ error: "invalid_grant", error_description: "redirect_uri mismatch" }, 400);
        const v = form.get("code_verifier") ?? "";
        if (b64url(createHash("sha256").update(v).digest()) !== g.challenge) return json({ error: "invalid_grant", error_description: "PKCE failed" }, 400);
        return g;
      };

      for (const prefix of ["/oidc", "/slack"]) {
        if (path === `${prefix}/.well-known/openid-configuration`) return discovery(prefix);
        if (path === `${prefix}/jwks`) return json({ keys: [jwk] });
        if (path === `${prefix}/token`) {
          const form = new URLSearchParams(body);
          const g = redeem(form);
          if (g instanceof Response) return g;
          const basic = req.headers.get("authorization");
          const id = basic ? decodeURIComponent(Buffer.from(basic.slice(6), "base64").toString().split(":")[0]!) : form.get("client_id");
          if (id !== g.client_id) return json({ error: "invalid_client" }, 401);
          const now = Math.floor(Date.now() / 1000);
          const claims = { iss: `${base}${prefix}`, aud: g.client_id, iat: now, exp: now + 300, nonce: g.nonce, ...g.claims };
          const access = b64url(randomBytes(12));
          tokens.set(access, g);
          return json({ access_token: access, token_type: "Bearer", id_token: jwt(g.badSignature ? evil.privateKey : good.privateKey, "k1", claims, g.algNone ? "none" : "RS256") });
        }
        if (path === `${prefix}/userinfo`) {
          const g = tokens.get((req.headers.get("authorization") ?? "").slice(7));
          return g ? json({ sub: g.claims?.sub, email: "from-userinfo@acme.test", email_verified: true }) : json({}, 401);
        }
      }

      if (path === "/gh/login/oauth/access_token" || path === "/gl/oauth/token") {
        const g = redeem(new URLSearchParams(body));
        if (g instanceof Response) return path.startsWith("/gh") ? json({ error: "bad_verification_code" }) : g;
        const access = b64url(randomBytes(12));
        tokens.set(access, g);
        return json({ access_token: access, token_type: "bearer" });
      }
      const g = tokens.get((req.headers.get("authorization") ?? "").slice(7));
      if (path.startsWith("/gh/api/v3/") || path.startsWith("/gl/api/v4/")) {
        if (!g) return json({ message: "Bad credentials" }, 401);
        if (path === "/gh/api/v3/user" || path === "/gl/api/v4/user") return json(g.user);
        if (path === "/gh/api/v3/user/emails") return json(g.emails ?? []);
        if (path === "/gh/api/v3/user/orgs") return json((g.orgs ?? []).map((login) => ({ login })));
      }
      return json({ error: "not found" }, 404);
    },
  });
  base = `http://127.0.0.1:${server.port}`;

  return {
    base,
    requests,
    /** Registers a code for the authorization URL corev built; returns the code. */
    grant(authorizeUrl: string, g: Omit<Grant, "challenge" | "redirect_uri" | "client_id">) {
      const u = new URL(authorizeUrl);
      const code = b64url(randomBytes(9));
      codes.set(code, {
        ...g,
        nonce: g.nonce ?? u.searchParams.get("nonce") ?? undefined,
        challenge: u.searchParams.get("code_challenge") ?? "",
        redirect_uri: u.searchParams.get("redirect_uri") ?? "",
        client_id: u.searchParams.get("client_id") ?? "",
      });
      return code;
    },
    stop: () => server.stop(true),
  };
}
