# Dockerfile edge cases: before and after

## Build secrets

```dockerfile
# Before: the token is recorded in `docker history` for every RUN after the ARG.
ARG NPM_TOKEN
RUN echo "//npm.pkg.github.com/:_authToken=${NPM_TOKEN}" > .npmrc && npm ci && rm .npmrc

# After: the secret is mounted for this one RUN and never written to a layer.
# Build with: docker build --secret id=npmrc,src=$HOME/.npmrc .
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci
```

Private git dependencies: `RUN --mount=type=ssh git clone git@github.com:org/private.git`, built with `docker build --ssh default .`.

## Node: cache, lockfile, runtime stage, user, signals

```dockerfile
# Before
FROM node:20
COPY . .
RUN npm install && npm run build
CMD npm start

# After
FROM node:20.11-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:20.11-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
CMD ["node", "dist/server.js"]
```

`npm start` also puts npm between the signal and the app; run `node` directly.

## Python on Debian slim

```dockerfile
FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends libpq5 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY src/ ./src/

RUN useradd --uid 10001 --no-create-home app
USER 10001
CMD ["python", "-m", "src.main"]
```

On `python:*-alpine`, any dependency without a `musllinux` wheel for that Python version and CPU architecture compiles from source: it needs `build-base` and headers, takes minutes, and C extensions often fail to build.

## Entrypoint scripts

```sh
#!/bin/sh
set -eu
# Before: `node server.js` here keeps the shell as PID 1; SIGTERM stops at the shell.
# After: exec replaces the shell, and "$@" passes CMD through.
./bin/wait-for-db
exec "$@"
```

```dockerfile
COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/server.js"]
```

`COPY --chmod` needs BuildKit.

## Pipes that hide failures

```dockerfile
# Before: the RUN succeeds even when tests fail, because tee exits 0.
RUN go test ./... | tee /tmp/test.log

# After
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
RUN go test ./... | tee /tmp/test.log
```

## Downloads with a checksum

```dockerfile
# Dockerfile syntax 1.6+
ADD --checksum=sha256:<sha256 of the release asset> \
    https://github.com/yannh/kubeconform/releases/download/v0.6.7/kubeconform-linux-amd64.tar.gz /tmp/kubeconform.tar.gz

# Any BuildKit version
RUN curl -fsSLo /tmp/tool.tar.gz "https://example.com/tool-${TOOL_VERSION}.tar.gz" \
    && echo "${TOOL_SHA256}  /tmp/tool.tar.gz" | sha256sum -c - \
    && tar -xzf /tmp/tool.tar.gz -C /usr/local/bin tool \
    && rm /tmp/tool.tar.gz
```

Download, verify and delete in one `RUN`: an `ADD` followed by `RUN rm` leaves the archive in the `ADD` layer.

## `ARG` scope across `FROM`

```dockerfile
# Before: VERSION is empty inside the stage, so the URL ends in "tool-v-linux.tar.gz".
ARG VERSION=1.4.2
FROM debian:bookworm-slim
RUN curl -fsSLO "https://example.com/tool-v${VERSION}-linux.tar.gz"

# After: declared before FROM for FROM lines, redeclared (without a value) to use it in the stage.
ARG VERSION=1.4.2
FROM debian:bookworm-slim
ARG VERSION
RUN curl -fsSLO "https://example.com/tool-v${VERSION}-linux.tar.gz"
```
