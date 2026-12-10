---
name: security
description: Use when writing or changing corev code that handles tokens or secrets, runs git or other processes, adds routes to the local server, fetches URLs, touches tenant data, or puts PR content, repo files or skills in front of the model.
---
# Writing secure code in corev

corev holds the keys to people's source hosts (GitHub and GitLab tokens, a GitHub App private key, LLM API keys), runs git on repositories it didn't write, and feeds pull request content written by strangers to a model whose output it posts back. The enterprise edition serves many tenants from one install. Write every change as if the PR under review were hostile.

## What counts as untrusted

- PR and MR content: titles, descriptions, branch names, file paths, diffs, file contents, commit messages, author names.
- Repo files read for context: `CLAUDE.md`, `AGENTS.md`, `REVIEW.md`, `.corev/skills/**`, `.claude/skills/**`.
- Model output: findings, suggestions, summaries, tool calls. A prompt-injected PR controls all of it.
- Bodies and query strings sent to the local API, including settings patches.
- Responses from GitHub, GitLab and model providers (size and shape, not just values).

## Running git and other processes (`src/exec.ts`)

- Spawn only through `run`, `must` or `mustJson` with an argv array. No `sh -c`, no string commands.
- Refs, branch names and paths from a PR or the UI can start with `-` and turn into options. Put `--end-of-options` before revisions and `--` before paths, or validate refs with `git rev-parse --verify --quiet "<ref>^{commit}"` first.
- Diff commands on untrusted repos pass `--no-ext-diff` and `--no-textconv`. Never run anything from the PR's tree: no installs, builds, tests or hook scripts.
- Always set a timeout, and cap sizes and counts (`src/providers/local.ts` skips files over 300 KB and reads at most 100 untracked files).
- `must` puts stderr into an `HttpError` the browser shows. Keep secrets out of argv (it's visible in `ps` and echoed in errors); pass them through env or `stdin`.

## Tokens and secrets

- Seal stored secrets with `seal(key, value, aad)` from `src/crypto.ts`, with `aad` naming the tenant and the secret, so a sealed value copied to another row or tenant fails to open. Never put secrets in `kv`, plain config, review JSON or audit `detail`.
- Never return a secret from a route. A new secret field gets stripped in `publicWorkspace` (expose `has_x: boolean`) and is write-only in `applyPatch`: replace or clear, never read.
- Never log secrets, put them in thrown messages, URLs or query strings, or send them to the model. Send them as `Authorization` headers; `rest()` already drops the query string from its error text.
- Generate tokens with `randomToken()` or `randomBytes`, never `Math.random`. Compare secrets and signatures with `timingSafeEqual`.
- Token caches (`ghTokens`, `installTokens`) must key on everything that scopes the token. In the enterprise edition a key without the tenant id hands one tenant's token to another.
- Keep lifetimes short: installation tokens refresh before `expires_at`, App JWTs live under ten minutes, one-time `state` values (the App manifest flow) are deleted on first use and expire.

## The local server (`src/server.ts`)

- Routes sit behind the middleware that checks `Host` against `allowedHosts` (DNS rebinding) and requires `X-Corev: 1` on non-GET requests (CSRF). Only `/healthz` is registered before it. Register new routes after it, and never add CORS headers.
- GET skips the `X-Corev` check, so GET and HEAD routes must not change state. The GitHub App callback is the one exception and relies on a one-time `state`; copy that pattern for any redirect-based flow.
- Validate ids before they reach a path: workspaces go through `getWorkspace`, review ids must match `/^[\w.-]+$/` before `join(paths.reviews(ws), ...)`. Any other name from input gets the same check plus a containment check after resolving.
- Redirect only to relative paths or URLs built from configured hosts, never to a `next` parameter.
- `HttpError` messages are shown to the user: no secrets, no paths outside the user's own repo.
- In `web/`, render PR content and model output as text. Findings go through `react-markdown`; don't add `rehype-raw` or `dangerouslySetInnerHTML`, and keep its default URL transform, which drops `javascript:` links.

## PR content, repo skills and the model

- Keep PR content inside delimiters that the prompt calls data (see `SYSTEM_PROMPT` in `src/review.ts`). New context sources follow the same rule; never splice PR text into the instructions.
- Guideline files and repo skills are read from the base branch (`change.readBase`), never the head, so a PR can't rewrite the rules it is reviewed by.
- Repo skills are text. Never execute, import or follow commands from a skill folder. They are capped by `SKILL_LIMITS`, and `mergeSkills` never lets a repo skill replace a built-in or tenant skill; keep both properties.
- Model output is untrusted: validate it against `REVIEW_SCHEMA`, anchor findings to lines that exist in the diff, post only to the change under review with the workspace's own credentials, and ignore any repo, URL or path the model names.
- Tools offered to the model are read-only (`read_skill` returns text). A new tool must not reach the network, files outside the review's data, or secrets.

## Outbound requests

- `github.host` and `gitlab.host` are validated as bare host names; `openai_base_url` is a free-form URL. In the enterprise edition a tenant-set URL makes the server send requests, with the tenant's key, wherever it points: require `https`, refuse loopback, private and link-local addresses unless the instance admin allows them, and don't follow redirects to other hosts.
- Every `fetch` gets `AbortSignal.timeout(...)` and a cap on how much of the body is read.
- Webhooks, when added: verify the HMAC over the raw body with `timingSafeEqual` before parsing, and de-duplicate by delivery id.

## Tenants (enterprise edition)

- A tenant's data lives in its own `tenant.db`; `control.db` never holds tenant secrets in the clear or review data. Keep it that way.
- The tenant comes from the authenticated session, never from a body field, header or query parameter. Check the caller's role in that tenant on every route, reads and exports included.
- SQL uses `?` placeholders. Column names built into SQL (as in `updateTenant`) come from a typed allowlist, never from request keys.
- Audit admin actions with actor, target and ip; `detail` never holds secret values.
- Gate enterprise-only code on `EDITION === "enterprise"`. Never relax a security check on `IS_DEV`.

## Before you commit

- New route: non-GET if it writes, checks the workspace or tenant, and returns nothing secret.
- New spawn: argv array, `--end-of-options` and `--`, a timeout, no secrets in argv.
- New outbound call: timeout, size cap, validated host.
- Search the diff for logs and error strings near `token`, `key`, `secret` or `Authorization`.
- Add a test for the rejection path: wrong `Host`, missing `X-Corev`, a foreign tenant id, a `../` id.
