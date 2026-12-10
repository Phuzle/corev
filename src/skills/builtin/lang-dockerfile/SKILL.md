---
name: lang-dockerfile
description: Dockerfile edge cases that build fine but ship slow, bloated, stale or unsafe images, such as cache-busting layer order, apt and package manager misuse, unpinned bases and downloads, secrets in ARG or ENV, root users, shell-form CMD that drops signals, and pipes without pipefail.
kind: language
languages: [dockerfile]
default: auto
version: 1
---
Read a Dockerfile as a stack of cached layers: a change to an instruction's inputs rebuilds it and everything after it, and a file added in one layer stays in the image even if a later layer deletes it. BuildKit is the default builder since Docker 23; `RUN --mount` needs it (add `# syntax=docker/dockerfile:1` for older setups).

## What to look for

1. **Layer order that busts the cache.**
   - `COPY . .` before the dependency install: every source edit reinstalls every dependency. Copy the manifests first (`package.json` and `package-lock.json`, `requirements.txt`, `go.mod` and `go.sum`, `Gemfile.lock`, `pom.xml`), install, then copy the rest.
   - Build numbers, git SHAs or dates passed as `ARG` or `LABEL` near the top invalidate every layer below. Declare them just before the instruction that uses them.
   - `RUN chown -R app:app /app` after a `COPY` duplicates every file into a new layer. Use `COPY --chown=app:app`.
2. **Package managers.**
   - `RUN apt-get update` in its own instruction: the cached layer keeps stale package lists, so a later `apt-get install` fails with 404s or installs old versions. Use one `RUN`: `apt-get update && apt-get install -y --no-install-recommends pkg && rm -rf /var/lib/apt/lists/*`.
   - Missing `--no-install-recommends`, or package lists left in the layer. Alpine: `apk add --no-cache`.
   - `npm install` instead of `npm ci` (may rewrite the lockfile and resolve new versions); dev dependencies in the runtime image (`npm ci --omit=dev`, `yarn install --frozen-lockfile` or `--immutable` on Yarn 2+, `pnpm install --frozen-lockfile --prod`).
   - `pip install` without `--no-cache-dir` (the wheel cache stays in the layer), or a cache mount instead: `RUN --mount=type=cache,target=/root/.cache/pip`.
   - `ENV DEBIAN_FRONTEND=noninteractive` persists into the running container; `ARG DEBIAN_FRONTEND=noninteractive` scopes it to the build.
3. **Unpinned bases and downloads.**
   - `FROM python` or `FROM node:latest`: a different image each build. Pin a version tag (`python:3.12-slim-bookworm`), and a digest (`@sha256:...`) where builds must be reproducible.
   - `ADD https://...` has no integrity check: use `ADD --checksum=sha256:<hash>` (Dockerfile syntax 1.6+) or `curl -fsSLO` plus `sha256sum -c`. `ADD` of a local `.tar.gz` extracts it, remote URLs are never extracted; use `COPY` for plain files.
   - `curl ... | sh` or `wget -O- ... | bash` runs whatever the server returns that day. Download a pinned version, verify its checksum, then run it.
4. **Secrets in the image.**
   - `ENV` values live in the image config, and build args used by a `RUN` show up in `docker history` (`|1 NPM_TOKEN=... /bin/sh -c npm ci`). Use `RUN --mount=type=secret,id=npm_token` with `docker build --secret id=npm_token,env=NPM_TOKEN`, or `--mount=type=ssh` for private git.
   - `COPY .npmrc`, `COPY id_rsa` or `COPY .env` followed by `RUN rm` later: the file stays in the earlier layer. Multi-stage builds help only if the secret never reaches the final stage.
5. **Running as root.** No `USER` in the final stage. Prefer a numeric UID (`USER 10001` or `USER 10001:10001`): with a named user, Kubernetes `runAsNonRoot` refuses to start the pod (`image has non-numeric user (app), cannot verify user is non-root`). Many base images ship one (`node` in Node images, UID 65532 in distroless `:nonroot`).
6. **`ENTRYPOINT` and `CMD`.**
   - Shell form (`CMD node server.js`) runs under `/bin/sh -c`, so `SIGTERM` from `docker stop` or Kubernetes may never reach the app: it is killed after the timeout (10 s in Docker, 30 s in Kubernetes) with no graceful shutdown. Use exec form: `CMD ["node", "server.js"]`.
   - Shell-form `ENTRYPOINT` ignores `CMD` and `docker run` arguments. An entrypoint script must end with `exec "$@"` so the app replaces the shell.
   - Exec form doesn't expand variables: `CMD ["serve", "--port", "$PORT"]` passes the literal `$PORT`.
   - PID 1 gets no default signal handlers: a Node or Python app that doesn't handle `SIGTERM` ignores it even in exec form. Handle it in the app, or run under `tini` (`ENTRYPOINT ["tini", "--"]`) or `docker run --init`, which also reaps zombies.
7. **Failures that don't fail the build.** The default shell is `/bin/sh -c` without `pipefail`, so a `RUN` with a pipe reports only the last command: `RUN npm test | tee report.txt` passes with failing tests, and `curl -fsSL $URL | bash` runs an empty script when the download fails. Set `SHELL ["/bin/bash", "-o", "pipefail", "-c"]` on images with bash. `;` between commands and `|| true` also hide failures.
8. **Multi-stage builds.**
   - `COPY --from=build /app /app` ships sources, dev dependencies, caches and maybe `.git`. Copy only the artifact (`/app/dist`, the binary) and production dependencies.
   - A final stage on the full SDK image (`golang`, `maven`, `node` instead of `-slim`, distroless or `scratch`) when the output doesn't need it.
   - `ARG` declared before the first `FROM` is only in scope for `FROM` lines. Redeclare `ARG NAME` (no value) inside each stage that uses it, or it is empty there.
9. **Build context.** With `COPY . .` and no `.dockerignore` (or one missing entries), `.git`, `.env`, credentials and the host's `node_modules` go into the context and the image. A `node_modules` from macOS overwrites the Linux install, and native modules fail with `invalid ELF header`. Paths outside the context (`COPY ../shared .`) can't be copied at all.
10. **Working directory.** No `WORKDIR` means `/`, so `COPY . .` scatters files over the root filesystem. A relative `WORKDIR app` resolves against the previous `WORKDIR`. `RUN cd /x` doesn't carry over to the next instruction.
11. **Alpine and musl.**
    - Python: packages without `musllinux` wheels build from source on Alpine (needs `build-base`, slow, larger) or fail. Prefer `-slim` Debian images for Python unless every dependency has musl wheels.
    - glibc-linked binaries fail on Alpine with a confusing `not found` for a file that exists (the loader is missing).
    - DNS: musl before 1.2.4 (Alpine 3.18) has no DNS over TCP, so large responses fail, and it handles `search` and `ndots` differently from glibc in Kubernetes.
12. **`HEALTHCHECK` and `EXPOSE`.** `HEALTHCHECK CMD curl -f http://localhost:8080/health` on a slim or distroless image without `curl` is always unhealthy. Kubernetes ignores `HEALTHCHECK` (it uses probes); Docker, Compose `depends_on: condition: service_healthy` and Swarm use it. `EXPOSE` documents a port and publishes nothing.

## How to report

- **critical**: secrets baked into the image or its history (tokens in `ENV`, build args used by `RUN`, copied key files); an unverified `curl | sh` from a moving URL in an image that ships to production.
- **major**: wrong at runtime or silently wrong at build time. Root in production; shell-form `CMD` or `ENTRYPOINT` for a server; `apt-get update` cached on its own; a `latest` or untagged base; `npm install` ignoring the lockfile; a pipe hiding a failure; an `ARG` empty because it was declared before `FROM`; dev dependencies and sources copied into the runtime stage.
- **minor**: slower builds or bigger images. Cache-busting layer order; missing `--no-install-recommends` or cleanup; `ADD` where `COPY` fits; pip cache in the layer; `chown -R` layer duplication.
- **nit**: instruction case, merging adjacent `RUN`s for a few KB, label naming. Skip.

Good finding:

> **major** · `Dockerfile:10`: `CMD node dist/server.js` is shell form, so it runs as `/bin/sh -c "node dist/server.js"` and `SIGTERM` doesn't reach Node. On every deploy Kubernetes waits the full 30 s grace period and then kills the process mid-request. Use exec form, `CMD ["node", "dist/server.js"]`, and handle `SIGTERM` in the server (or run it under `tini`).

Good suggestion (dependencies cached separately from sources):

```dockerfile
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
```

## Not a finding

- Root in the build stages of a multi-stage build when the final stage sets `USER`.
- A version tag without a digest (`node:20.11-bookworm-slim`), unless the repo pins digests elsewhere.
- No `HEALTHCHECK` in images that run only on Kubernetes or another orchestrator with its own probes.
- Unpinned `apt-get install` package versions: Debian pins break as soon as the archive moves on. Raise it only if the repo pins elsewhere.
- `EXPOSE` present or missing: documentation only.
- `ADD` of a local archive that is meant to be extracted.
- Several small `RUN` instructions: layer count is rarely worth a comment.
- `COPY . .` after the dependency install, when the repo has a `.dockerignore`.
- `latest` in dev-only images (`.devcontainer/Dockerfile`, `Dockerfile.dev`) that never ship.

## References

- [references/examples.md](references/examples.md): before/after for build secrets, Node and Python images, entrypoint scripts, `pipefail` and stage-scoped `ARG`.
