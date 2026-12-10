# Security checklist by verification area

A diff-oriented checklist grouped the way the OWASP Application Security Verification Standard groups its requirements. It is written for reviewing a change, not for auditing a whole system: each item is something you can see (or see missing) in changed lines. For the authoritative requirement text, use the official sources:

- OWASP ASVS: https://owasp.org/www-project-application-security-verification-standard/
- OWASP Top 10: https://owasp.org/Top10/
- OWASP Cheat Sheet Series: https://cheatsheetseries.owasp.org/

## Encoding and injection

- Every query, command, template or expression built from input uses the API that keeps code and data apart (placeholders, argv arrays, auto-escaping templates).
- Identifiers, sort keys and operators chosen by the user come from a fixed map.
- Output is encoded for the context it lands in: HTML body, attribute, URL, JavaScript string, CSS, and SQL `LIKE` patterns (escape `%` and `_` when the user shouldn't get wildcards).
- Framework notes:
  - Django: `.raw()` with params is fine; `.extra()`, `RawSQL` with formatted strings and `cursor.execute(f"...")` are not.
  - Rails: hash conditions and `?` placeholders bind; string interpolation in `where`, `order`, `group`, `pluck`, `select` does not. `sanitize_sql_like` for `LIKE`.
  - Laravel: query builder methods bind; `*Raw` methods and `DB::raw` take bindings as a second argument, which is often forgotten.
  - Spring Data: derived queries and `@Query` with `:param` bind; string-concatenated JPQL or native queries do not. `Sort.by(userInput)` on a native query is an injection point.
  - Go `database/sql`: placeholders differ by driver (`?` for MySQL and SQLite, `$1` for pgx and lib/pq) but always bind; `fmt.Sprintf` into the query does not.

## Input validation and business logic

- Request bodies bind to a DTO or schema with only the fields the caller may set (no `ownerId`, `role`, `tenantId`, `price`, `status` unless the caller may set them).
- Numbers are range-checked where the business needs it: negative quantities, zero or negative amounts, huge page sizes.
- Check-then-act sequences on shared state (coupon redemption, balance checks, invite acceptance, "first user becomes admin") run in a transaction with a lock or a unique constraint; otherwise two concurrent requests both pass the check.
- Workflow steps can't be skipped by calling a later endpoint directly (pay → confirm → ship).
- Framework notes:
  - FastAPI and Pydantic: separate `Create`, `Update` and `Read` models; an `Update` model that reuses the full model exposes every column.
  - DRF: explicit `fields` and `read_only_fields`; `fields = "__all__"` on a writable serializer is mass assignment.
  - Rails: `params.require(...).permit(...)`; `permit!` permits everything.
  - Laravel: `$fillable` on models; `$guarded = []` or `forceFill` with request data defeats it.
  - Spring: bind `@RequestBody` to a record or DTO, never directly to a JPA entity.

## Web frontend

- No raw HTML sinks fed by data (see SKILL.md item 1). URLs placed in `href` or `src` are checked for `http:` or `https:` schemes.
- Content Security Policy, if the app sets one, isn't loosened with `unsafe-inline`, `unsafe-eval` or wildcard sources without a reason.
- Cookies carry `HttpOnly`, `Secure` and `SameSite`. `SameSite=None` needs a reason (a cross-site embed) and CSRF tokens.
- Pages that render user content or account settings send `X-Frame-Options: DENY` or `frame-ancestors 'none'` (clickjacking).
- Redirect targets taken from input are relative paths only, or exact matches against a list.
- `postMessage` listeners check `event.origin`; senders don't use `"*"` as the target origin for sensitive data.
- Framework notes:
  - Express and Hono: middleware order matters; `app.use(csrf())` or an auth middleware registered after the routes doesn't run for them. `cors({ origin: true, credentials: true })` reflects every origin.
  - Django: `CSRF_TRUSTED_ORIGINS`, `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE`, `SECURE_*` settings; `@csrf_exempt` on a cookie-authenticated view.
  - Rails: `protect_from_forgery with: :exception` in `ApplicationController`; `skip_forgery_protection` in a controller that uses the session.
  - ASP.NET Core: `[ValidateAntiForgeryToken]` or the global filter; `[IgnoreAntiforgeryToken]` on a cookie-authenticated action.

## API and web services

- Every handler, resolver and RPC method has authentication and authorization, including ones added to an existing controller or schema.
- GraphQL: authorization at field or resolver level, not only at the top-level query; depth and complexity limits; batching and aliases can't multiply expensive or rate-limited operations.
- Content types are enforced: a JSON API doesn't also accept `text/plain` or form posts that a cross-site form can send without preflight.
- Method override headers (`X-HTTP-Method-Override`) aren't honoured unless intended.
- Request bodies and uploads have size limits; decompression has a ratio or size cap.

## File handling

- Paths built from input are checked for containment after resolving (see SKILL.md item 4).
- Archive extraction validates each entry's resolved path and rejects symlinks and absolute names.
- Uploads: size cap, type checked by content (magic bytes) rather than extension or header, stored outside the web root under a generated name, served with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.
- Image and document processing on uploads (ImageMagick, Ghostscript, LibreOffice, `ffmpeg`) runs with a restricted policy or in a sandbox; SVG uploads are treated as active content.
- Fetching a URL to import a file goes through the SSRF checks.

## Authentication

- Passwords stored with argon2id, scrypt, bcrypt or a high-iteration PBKDF2; never reversible encryption or a fast hash.
- Login, reset and sign-up responses don't reveal whether an account exists when the product says they shouldn't (same message, similar timing).
- Rate limits or lockout on login, OTP verification, reset and invite acceptance.
- Reset and magic-link tokens: random from a CSPRNG, at least 128 bits, stored hashed, single-use, expiring in minutes to hours, and invalidated when the password changes.
- Changing email, password or MFA settings requires the current password or a recent re-authentication.
- MFA checks can't be skipped by calling the post-MFA endpoint directly.

## Session management

- New session id on login, logout and privilege change (session fixation).
- Logout and password change revoke server-side sessions and refresh tokens, not just the cookie.
- Idle and absolute timeouts exist for sensitive apps.
- Session ids and tokens never appear in URLs or logs.

## Authorization

- Default deny: a new route is protected unless explicitly marked public.
- Object-level checks on every lookup by id (scope the query by owner or tenant, or check after loading and return 404).
- Function-level checks for admin and staff actions, enforced on the server.
- Multi-tenant: the tenant comes from the authenticated principal, never from a header, subdomain or body the client controls without verification.
- Framework notes:
  - Spring Security: `requestMatchers(...).permitAll()` rules are evaluated in order; a broad pattern above a narrower one opens it. `@PreAuthorize` does nothing without `@EnableMethodSecurity`.
  - ASP.NET Core: `[AllowAnonymous]` on an action overrides `[Authorize]` on the controller.
  - FastAPI: auth in `dependencies=[Depends(...)]` on the router covers every route on it; a new router mounted without it is open.
  - Go: `net/http` has no default auth; check the new route is registered on the wrapped mux, not the bare one.
  - Next.js: middleware matchers that skip `/api/*` paths, and server actions, which are public endpoints and need their own checks.

## Self-contained tokens (JWT, PASETO, signed cookies)

- Verified with a pinned algorithm and key; `none` rejected; HS and RS keys never interchangeable.
- `exp` present and short for access tokens; `aud` and `iss` checked when the issuer serves several apps.
- No secrets or personal data in the payload (it is only encoded, not encrypted).
- Revocation story for long-lived tokens (deny list, short lifetime plus refresh, key rotation).

## OAuth and OIDC

- `state` generated per request and checked on callback; PKCE for public clients; `nonce` checked in ID tokens.
- `redirect_uri` registered and matched exactly, not by prefix.
- ID tokens validated (signature, `iss`, `aud`, `exp`) before trusting `email`; `email_verified` checked before linking accounts by email.
- Tokens from the provider stored encrypted, scoped to the minimum, and never sent to the browser unless the browser is the client.

## Cryptography

- Algorithms: AES-GCM or ChaCha20-Poly1305 for symmetric encryption, unique nonce per message, keys from a CSPRNG or a KDF, not from a hash of a password.
- Associated data binds a ciphertext to its owner (tenant id, record id) so it can't be swapped between rows.
- Constant-time comparison for MACs, tokens and password hashes.
- Key material comes from a secret store or environment, not source code; key rotation doesn't require code changes.

## Secure communication

- Outbound TLS verification stays on; custom CAs are added to the trust store rather than turning verification off.
- No plain `http://` for calls carrying credentials, except to `localhost`.
- HSTS on HTTPS sites that set cookies.

## Configuration

- Debug modes off outside development (`DEBUG = True`, `app.debug`, Spring Boot actuator endpoints exposed, `/debug/pprof` on a public mux).
- Default or sample credentials removed; admin consoles not exposed.
- Host header validation (`ALLOWED_HOSTS`, an allowlist in front of the app) when the app builds absolute URLs from `Host`, such as password-reset links.
- CI: workflows triggered by `pull_request_target` or `workflow_run` don't check out and run the PR's code with secrets; third-party actions pinned to a commit; no `curl | sh` from unpinned URLs.

## Data protection

- Sensitive responses sent with `Cache-Control: no-store`.
- Personal data and secrets kept out of logs, analytics events, error trackers and URLs.
- Exports and backups carry the same access checks as the live data.
- Deleting an account or tenant deletes or anonymizes its data in every store the change touches.

## Logging and error handling

- Security events (login failures, permission denials, admin actions, key changes) are logged with actor and target, without the secret values.
- Log lines built from input escape newlines.
- Errors returned to clients are generic; details go to server logs.
- Failures fail closed: an exception in an authorization check denies, it doesn't fall through to allow.
