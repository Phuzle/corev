---
name: security
description: Finds exploitable security flaws in changed code, mapped to OWASP Top 10 and ASVS, such as injection, missing authorization on any path, SSRF, path traversal, secrets in code or logs, unsafe deserialization, crypto misuse, CSRF and CORS mistakes, and token lifetimes.
kind: review
agents: [security]
default: on
version: 1
---
A security finding names three things: where untrusted data enters (query, path, headers, cookies, body, file names, archive entries, webhook payloads, rows other users wrote, PR content), the sink it reaches, and the control missing between them. If you can't name all three, ask the author instead of reporting. Check the framework's defaults and the middleware stack before claiming a control is missing.

## What to look for

1. **Injection: untrusted data built into a query, command or markup.**
   - SQL built with string formatting: `` `WHERE id = ${id}` ``, `f"... {name}"`, `fmt.Sprintf("... %s", q)`, `"... '" + name + "'"`, `"#{params[:q]}"`, `"... '$q'"`. Values go through placeholders.
   - Identifiers can't be bound. `ORDER BY`, column and table names from input need a fixed allowlist map, not escaping.
   - ORM escape hatches: `$queryRawUnsafe`, `knex.raw`, `sequelize.literal`, Django `.extra()`, `RawSQL`, `cursor.execute(f"...")`, Rails `where("... #{x}")`, `order(params[:sort])`, Laravel `whereRaw`, `orderByRaw`, `DB::raw`, JPA `createQuery("..." + x)`, MyBatis `${}`.
   - NoSQL operator injection: request JSON passed straight into a filter (`findOne({ email: req.body.email })` with `{"$ne": null}`), `$where` with input.
   - Shell: `` exec(`git log ${branch}`) ``, `subprocess.run(cmd, shell=True)`, `os.system`, Ruby backticks and `system("... #{x}")`, PHP `shell_exec`, Java `Runtime.exec(String)`. Use argv arrays. Without a shell, a value starting with `-` still becomes an option (`--upload-pack=...`): put `--` before positionals or reject a leading `-`.
   - XSS: `dangerouslySetInnerHTML`, `innerHTML =`, `v-html`, `bypassSecurityTrust*`, Jinja `|safe`, `mark_safe`, Rails `raw` and `html_safe`, Blade `{!! !!}`, Go `template.HTML(x)`, `href={url}` that allows `javascript:`. Templates rendered from input (`render_template_string`), `eval`, `new Function`.
   - CR/LF from input written into response headers or log lines.

```python
cur.execute(f"SELECT * FROM users WHERE email = '{email}'")   # injectable
cur.execute("SELECT * FROM users WHERE email = %s", (email,))  # bound
```

2. **Broken access control. The most common real finding.**
   - A new route, action, GraphQL resolver, RPC method or socket handler without the guard its siblings have (`@login_required`, `before_action :authenticate_user!`, `@PreAuthorize`, `[Authorize]`, router middleware). Compare with neighbours in the same file.
   - Lookups by an id from the request that aren't scoped to the caller or tenant (IDOR). Reads, updates, deletes, exports and bulk endpoints all count.
   - The check exists on one path but not its twin: `GET` guarded and `PATCH` not; the list filters by tenant and the single fetch doesn't; the UI hides a button the API still allows.
   - Mass assignment: `User.update(req.body)`, `Model(**payload)`, `params.permit!`, DRF `fields = "__all__"` on a writable serializer, Laravel `$guarded = []`, binding a request onto an entity with `role`, `isAdmin`, `ownerId` or `tenantId`.
   - Identity or role taken from the client: a body field, an `X-User-Id` header, an unverified JWT claim.
   - Multi-tenant code: any query, cache key, queue, storage path or search index without the tenant id.

```ruby
@invoice = Invoice.find(params[:id])                   # any account's invoice
@invoice = current_account.invoices.find(params[:id])  # scoped
```

3. **SSRF.** The server fetches a URL the user controls: webhook targets, import-from-URL, link previews, avatar fetches, OIDC discovery, a configurable API base URL.
   - Required: `https` only; resolve the host and refuse loopback, private, link-local and metadata ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`); connect to the address that was checked (DNS rebinding); no automatic redirects to unchecked hosts; a timeout and a size cap.
   - Prefix checks are bypassable: `url.startsWith("https://api.example.com")` accepts `https://api.example.com.evil.net` and `https://api.example.com@10.0.0.1`. Parse, then compare the host exactly.
   - Returning the fetched body or the error text to the caller turns a blind SSRF into a read.

4. **Path traversal and file handling.**
   - A request value joined into a path: `path.join`, `os.path.join`, `filepath.Join`, `new File(dir, name)`, `Rails.root.join`. None stop `../`, and `os.path.join(base, "/etc/passwd")` drops `base`. Resolve, then check containment against the base plus a separator, or use Go `filepath.IsLocal` / `os.Root`, Python `Path.resolve().is_relative_to()`.
   - `res.sendFile(req.query.path)`, `send_file(params[:file])`, `FileResponse(open(user_path))`.
   - Archive extraction that trusts entry names (zip slip) or follows symlinks.
   - Uploads stored under the web root, under the client's file name or extension, or typed by the client's `Content-Type`.

```go
name := r.URL.Query().Get("name")
if !filepath.IsLocal(name) { http.Error(w, "bad name", http.StatusBadRequest); return }
http.ServeFile(w, r, filepath.Join(exportDir, name))
```

5. **Secrets in code, config and logs.**
   - Real-looking credentials in source, tests, Dockerfiles or CI: `AKIA...`, `ghp_`, `github_pat_`, `glpat-`, `sk_live_`, `xoxb-`, `-----BEGIN PRIVATE KEY-----`, passwords in connection strings. Once pushed it's in history: rotate first, then remove.
   - Logs that capture secrets: whole request headers or bodies, `Authorization`, cookies, a config object, a client error that embeds a URL with a token, a user object with its password hash.
   - Secrets in URLs (query strings end up in access logs, history and `Referer`).
   - Server keys shipped to the browser through `NEXT_PUBLIC_*`, `VITE_*`, `REACT_APP_*`, or config serialized into the page.
   - Error responses with stack traces, SQL, file paths or environment values.

6. **Unsafe deserialization and parsing.**
   - Python `pickle.loads`, `yaml.load` without `SafeLoader`; Java `ObjectInputStream.readObject`, XStream, Jackson default typing or `@JsonTypeInfo(use = Id.CLASS)`; .NET `BinaryFormatter`, `TypeNameHandling` other than `None`; Ruby `Marshal.load`, `YAML.unsafe_load`; PHP `unserialize`; Node `node-serialize`.
   - XML with DTDs or external entities enabled (XXE): Java `DocumentBuilderFactory` without `disallow-doctype-decl`, `lxml` with `resolve_entities=True`, PHP `LIBXML_NOENT`.
   - Prototype pollution: request JSON fed to deep merges or path setters (`_.merge(target, req.body)`, `_.set(obj, req.query.path, v)`, a recursive merge without a `__proto__` / `constructor` guard).

7. **Crypto misuse.**
   - Passwords hashed with MD5, SHA-1 or SHA-256, salted or not. Use argon2id, scrypt, bcrypt, or PBKDF2 with a high iteration count.
   - Non-cryptographic randomness for tokens, reset codes, session ids or nonces: `Math.random`, Python `random`, Go `math/rand`, `java.util.Random`, Ruby `rand`, PHP `rand`, `mt_rand`, `uniqid`.
   - ECB mode, a fixed or reused IV or nonce (fatal with GCM), CBC without a MAC, a key made by hashing a password once, homemade schemes.
   - Secrets, MACs or tokens compared with `==`: use `crypto.timingSafeEqual`, `hmac.compare_digest`, `subtle.ConstantTimeCompare`, `MessageDigest.isEqual`, `secure_compare`, `hash_equals`.
   - TLS verification off: `verify=False`, `rejectUnauthorized: false`, `NODE_TLS_REJECT_UNAUTHORIZED=0`, `InsecureSkipVerify: true`, a trust-all `TrustManager`.
   - JWTs decoded without verifying (`jwt.decode` in jsonwebtoken, `verify_signature: False`), no pinned algorithm (`none`, HS256/RS256 confusion), `exp`, `aud` or `iss` unchecked.

8. **CSRF, CORS, cookies and redirects.**
   - Cookie-authenticated state changes without CSRF protection: `csrf_exempt`, `skip_forgery_protection`, `csrf(c -> c.disable())`, a handler outside the CSRF middleware, state-changing `GET` routes.
   - CORS that reflects any `Origin` with credentials allowed (`origin: true, credentials: true`), unanchored origin regexes (`/example\.com/` matches `example.com.evil.net`), the `null` origin allowed.
   - Session cookies without `HttpOnly`, `Secure` and `SameSite`; the session id not rotated on login or privilege change.
   - Open redirects: `redirect(req.query.next)`. Allow relative paths only and reject `//host` and `/\host`.

9. **Token and session lifetime.**
   - Access tokens or JWTs with no `exp` or one measured in months; API keys that never expire and can't be revoked.
   - Refresh tokens not rotated on use; sessions and tokens that survive logout, password change or role removal.
   - Reset, verification and magic-link tokens that are guessable, reusable, never expire, or are stored in plaintext (store a hash).
10. **Missing limits on auth surfaces.** Login, OTP, reset and invite endpoints with no rate limit or lockout; nested-quantifier regexes run on user input (ReDoS); unbounded bodies or decompression.

## How to report

Use category `security`. The body names the source, the sink, a concrete input or request sequence that exploits it, the impact, and the fix.

- **critical**: exploitable by an anonymous user or any signed-in user, with severe impact. SQL or command injection, authentication bypass, reading or writing another tenant's data, SSRF that reaches internal services or cloud metadata, deserializing request data, a live credential committed.
- **major**: real but narrower. IDOR inside one tenant, stored XSS, missing CSRF on a state change, read-only path traversal, TLS verification off on an outbound call, a fast hash for new password storage, tokens that never expire or can be replayed, secrets written to logs.
- **minor**: defense in depth where another control already blocks the attack. A missing cookie flag when `SameSite=Lax` already stops the CSRF, a stack trace in a 500 on an internal tool, a non-constant-time compare of a low-value token.
- **nit**: don't use it for security. If it isn't worth `minor`, drop it.

Lower the severity when the code can't be reached from outside (a CLI run by its owner, migrations, build scripts) and say why. Raise it when the path needs no login.

Good finding:

> **critical** · `src/routes/invoices.ts:42` · SQL injection through `sort`
> `req.query.sort` is pasted into `ORDER BY ${sort}`. Placeholders can't bind identifiers, so this needs an allowlist, and nothing restricts it. `GET /invoices?sort=(CASE WHEN (SELECT substr(password_hash,1,1) FROM users LIMIT 1)='$' THEN total ELSE id END)` orders rows by a secret and leaks it a character per request; the same parameter runs any subquery the database user can. Map `sort` to a fixed set of columns and fall back to a default.

Good suggestion (replaces the lines that pick the column and run the query):

```ts
const SORTABLE = new Map([["created", "created_at"], ["total", "total"], ["number", "invoice_number"]]);
const column = SORTABLE.get(String(req.query.sort)) ?? "created_at";
const rows = await db.query(`SELECT * FROM invoices WHERE account_id = $1 ORDER BY ${column} DESC`, [req.user.accountId]);
```

## Not a finding

- Tagged-template SQL that binds values: postgres.js and Bun `` sql`... ${x}` ``, Prisma `` $queryRaw`...` ``, Drizzle `sql`, slonik. Only the `unsafe`, `Unsafe` and `raw` variants concatenate.
- A value in SQL or a command that comes from a constant, an enum, or an allowlist map in the same function.
- Spawning with an argument array and no shell (`execFile`, `spawn` without `shell: true`, `subprocess.run([...])`, `exec.Command`, `ProcessBuilder`). That is not command injection; check only for option injection.
- MD5 or SHA-1 for cache keys, ETags, dedupe or content addressing. `Math.random` for jitter, sampling, display order or non-secret UI ids.
- `dangerouslySetInnerHTML` or `|safe` on sanitizer output (DOMPurify, bleach) or on static markup. React, Vue, Angular, Jinja with autoescape, ERB and Blade `{{ }}` escape by default.
- Placeholder or test credentials (`sk_test_`, `changeme`, `.env.example`, local emulator keys), public keys, and publishable keys (Stripe `pk_`, Firebase web config).
- CSRF on APIs authenticated only by an `Authorization` header with no cookies. CORS `*` on public, unauthenticated, read-only endpoints.
- Routes public by design (login, health checks, webhooks that verify a signature: check that they do).
- TLS verification disabled in tests against a local fixture server.
- "Add input validation" or "add rate limiting" with no concrete sink or abuse path. "Library X has CVEs" from memory, which the diff can't confirm.
- Attacks that need the attacker to already control the server, its config, or the base branch.

## References

- [ASVS map](references/asvs-map.md): checklist by verification area, with notes for Express and Hono, Django and FastAPI, Rails, Spring, Laravel, Go and ASP.NET Core.
- [Sinks and safe APIs](references/sinks.md): dangerous calls per language and what to use instead.
