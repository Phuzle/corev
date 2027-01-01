# corev in a container. Builds either edition:
#   docker build -t corev .                                       (Personal)
#   docker build -t corev-enterprise --build-arg EDITION=enterprise .
# Run:
#   docker run -p 127.0.0.1:4985:4985 -v corev:/data ghcr.io/phuzle/corev
#   docker run -p 4985:4985 -v corev:/data -e COREV_MASTER_KEY_FILE=/run/secrets/corev_master_key ghcr.io/phuzle/corev-enterprise
FROM oven/bun:1 AS build
WORKDIR /src
COPY package.json bun.lock* ./
COPY web/package.json web/
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
# The built-in skills: the corev-skills release in skills.lock (skipped if the context already holds it).
RUN bun run skills
ARG VERSION=0.0.0-docker
ARG EDITION=personal
ARG SITE_URL=
RUN export COREV_BUILD_EDITION=$EDITION && bun run build:web && bun run embed \
 && COREV_BUILD_VERSION=$VERSION COREV_BUILD_EDITION=$EDITION COREV_BUILD_SITE_URL=$SITE_URL COREV_BUILD_YEAR=$(date +%Y) \
    bun build src/main.ts --compile --minify --env='COREV_BUILD_*' --outfile /out/corev

FROM debian:bookworm-slim
ARG EDITION=personal
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git gh \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 corev \
 && mkdir /data && chown corev /data
COPY --from=build /out/corev /usr/local/bin/corev
COPY LICENSE LICENSE-ENTERPRISE THIRD_PARTY_NOTICES.md /usr/share/doc/corev/
# The Enterprise binary answers to both names.
RUN if [ "$EDITION" = enterprise ]; then ln -s corev /usr/local/bin/corev-enterprise; fi
LABEL org.opencontainers.image.title="corev" \
      org.opencontainers.image.url="https://corev.phuzle.com" \
      org.opencontainers.image.source="https://github.com/phuzle/corev" \
      org.opencontainers.image.vendor="Phuzle Labs" \
      dev.corev.edition="$EDITION"
USER corev
ENV COREV_HOME=/data COREV_IN_CONTAINER=1
VOLUME /data
EXPOSE 4985
HEALTHCHECK --interval=30s --timeout=5s CMD ["corev", "status"]
ENTRYPOINT ["corev"]
CMD ["serve", "--host=0.0.0.0"]
