# corev

An AI code reviewer people run themselves, in two editions built from this one codebase: **corev** (Personal) and **corev-enterprise**. User docs are in [`docs/`](docs/README.md); this file is for working on the code.

## Stack

- **Server**: Bun 1.4, TypeScript, [Hono](https://hono.dev), `bun:sqlite` or PostgreSQL through [Drizzle](https://orm.drizzle.team). One binary per edition, made by `bun build --compile` with the web page embedded.
- **Web**: React 19, Vite, Tailwind v4, [shadcn/ui](https://ui.shadcn.com) on Radix, TanStack Router and Query, lucide icons.
- **Site**: the same React and shadcn setup, built to static files and served by nginx (`site/`).

## Layout

| Path | What |
| --- | --- |
| `src/main.ts` | CLI entry: `corev up`, `serve`, `down`, `key`, `review`, `mcp`… |
| `src/server.ts` | the main process: HTTP server, host and request guards, routes |
| `src/worker/` | one worker process per workspace or organization, over Bun IPC; `sandbox.ts` builds subprocess environments |
| `src/api/` | API areas (`index.ts`): the methods workers serve |
| `src/auth/` | `methods.ts` (a rule for every API method), `rbac.ts` (roles and permissions) |
| `src/store/` | `control.db` and per-tenant stores on SQLite or PostgreSQL: Drizzle schemas (`schema/`), migrations, `corev db` and backup |
| `src/vault.ts`, `src/crypto.ts` | master key, per-tenant keys, sealed secrets |
| `src/engine/` | agents, groups, tools, skills, languages, verify, runs |
| `src/graph/` | the code graph: tree-sitter parsing (`parse.ts`) and which definition a call means (`match.ts`) |
| `src/connectors/` | model connectors and presets, including the mock connector |
| `src/providers/`, `src/hosts/` | git hosts: GitHub, GitLab, Gitea/Forgejo, Bitbucket, Azure DevOps, local |
| `src/policy/` | policy registry, layers and locks, limits, guardrails, redaction |
| `src/triggers/`, `src/ci/` | polling, webhooks, comment commands, CI-aware reviews |
| `src/describe/` | PR descriptions: corev's own part of a PR's text, drafts, applying, the per-PR limit |
| `src/integrations/`, `src/alerts/` | chat apps, issue trackers, email, webhooks, corev's MCP server; the alert bus |
| `src/skills/builtin/` | the [corev-skills](https://github.com/Phuzle/corev-skills) release pinned in `skills.lock` (`bun run skills`); `builtin.gen.ts` embeds its preinstalled skills |
| `src/enterprise/` | Enterprise only: sign-in, orgs, teams, members, invites, tokens, audit |
| `src/shared/` | types shared by the server and the web page |
| `web/src/pages/`, `web/src/app/` | the app's pages and shell |
| `web/src/enterprise/` | Enterprise-only web code |
| `web/src/components/ui/` | shadcn components |
| `web/src/mockups/` | the approved mockups of every screen (served at `/mockups` in dev) |
| `web/src/site/` | the public site; `docs/*.md` and the built-in skills are its content |
| `ci/` | the GitHub Action and the GitLab CI template |
| `scripts/` | dev server, embedding, release builds, manifests, smoke and site checks |
| `test/` | `bun test` suites; Enterprise ones are `*.ent.ts` |

## Editions

The edition is fixed at build time: `COREV_BUILD_EDITION=enterprise`. `src/edition.ts` holds the build-time facts (`EDITION`, `VERSION`, `SITE_URL`). Core code must not import `src/enterprise/**` or `web/src/enterprise/**`: that code is under a different licence (PolyForm Noncommercial; the rest is FSL-1.1-ALv2), and the Personal binary and page must not contain it. Core reaches it only through `src/edition-ext.ts` (`enterprise()`) and `web/src/app/edition.ts` (`enterpriseUi()`), which load `src/enterprise/ext.ts` and `web/src/enterprise/ext.tsx` in the Enterprise build only; add new hooks there. Each edition has its own page build (`web/dist`, `web/dist-enterprise`). Never call corev "open source".

## Run it

```bash
bun install && (cd web && bun install) && bun run skills   # skills: the corev-skills release in skills.lock
bun run dev                          # API and page with hot reload, data in .dev-data/
bun run dev --edition=enterprise
bun src/main.ts dev seed             # demo data
```

There is no model key in development: use the mock connector, which source checkouts show.

## Checks before a pull request

```bash
bunx tsc --noEmit -p . && (cd web && bunx tsc -b --noEmit && bunx oxlint src)
(cd web && bun run build) && bun run embed      # after web changes, before bun test
bun scripts/embed-skills.ts --check             # after changing a built-in skill
bun scripts/check-edition.ts                    # no Enterprise code in the Personal server bundle or page
bun test
COREV_BUILD_EDITION=enterprise bun test ./test/enterprise/<suite>.ent.ts   # one Enterprise suite
```

Packaging and the site, when you touch them:

```bash
sh scripts/release-build.sh 0.0.0-local                          # both editions, 5 platforms, in dist/release
sh scripts/smoke-release.sh dist/release darwin_arm64            # your platform: linux_amd64, windows_amd64…
(cd web && bun run build:site)                                   # the site, in site/dist
docker build -f site/Dockerfile -t corev-site . && docker run -d -p 8080:8080 corev-site
sh scripts/site-check.sh http://127.0.0.1:8080 corev.phuzle.com old.example.test
```

CI runs these on every pull request: `ci.yml` (checks and tests on Linux, macOS and Windows) and `build.yml` (release archives, smoke tests on four platforms, the Docker images and the site image). Nothing is released or published from a pull request.

## Conventions

- **Every API method needs a rule** in `src/auth/methods.ts`, or it is refused. Enterprise permissions are in `src/auth/rbac.ts`.
- **Migrations** come from Drizzle: change the table in both `src/store/schema/sqlite/` and `src/store/schema/pg/`, then run `bun run db:generate`. `test/store/schema.test.ts` fails when the two schemas drift apart. Until the first release the migrations are squashed into one baseline per database now and then, so a dev data folder from before a squash is refused: use a new folder or reseed.
- **Secrets**: sealed in the vault, never returned by the API, never logged. Tests build fake tokens at run time (`["xoxb", "1", "fake"].join("-")`), so no secret-shaped string is committed. Tokens can contain `_`: never `split("_")` one.
- **Isolation**: tenant data goes through the tenant's own worker and store. Subprocesses get the sandbox environment, never the host's credentials (Enterprise).
- **Model input is data**: PR content, repo files and skills go to the model as data, after never-send paths and redaction. Agents get read-only tools.
- **Posting**: corev only comments. It never approves, requests changes or votes, and every post says AI agents wrote it. The one exception is a person's own click with their own account (`src/prs/act.ts`): nothing else may reach that code or a person's token (`src/accounts/`).
- **Private reviews** (`Job.private_to`): read reviews for others through `getJob`, `listJobs` or `reviewsOfPr`, and report them through `tell` in `src/review.ts`.
- **Stateful code** (jobs, posting, runs, SSE, views with loading and error states): model states and transitions explicitly, not with flags.
- **Tests** must not depend on how fast the mock connector finishes. On Windows, close every SQLite store a test opens and compare real paths.

### UI

- shadcn components only, with the theme tokens (`bg-primary`, `text-muted-foreground`…), never literal colours. Every screen handles loading, empty and error states and works at phone width.
- New screens get a mockup in `web/src/mockups/` first.
- Icons everywhere: lucide for UI, official brand marks (`BrandIcon`) for third-party products. The corev logo is always Ember; the UI accent is chosen by the user, Plum by default.
- **Data views**: every collection can be shown as cards in a grid and as a table, with a toggle (full-width cards where a table makes no sense). Every filter can be multi-select, with each option's own metadata (avatars, host icons, status icons, counts). Every table has sortable headers, checkboxes for selection (the header box selects all rows shown) and bulk actions for the selection. Use the shared components in `web/src/components/data/` rather than building tables by hand.
- Accessibility: WCAG 2.2 AA. Native elements, labelled fields, visible focus.

### Writing

Code, comments, docs, commit messages and corev's own review output are plain, short and specific. No filler, no marketing. The repo's skills in `.claude/skills/` (`unslop`, `ui`, `icons`, `accessibility`, `security`, `statechart`) spell out these rules; read the matching one before changing that kind of code.

### Commits

Conventional commit subjects (`feat(engine): …`, `fix(web): …`, `test: …`, `docs: …`). One change per commit, with the checks passing.
