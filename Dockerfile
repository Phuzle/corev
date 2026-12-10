# corev in a container: docker run -p 127.0.0.1:4985:4985 -v corev:/data ghcr.io/phuzle/corev
FROM oven/bun:1 AS build
WORKDIR /src
COPY package.json bun.lock* ./
COPY web/package.json web/
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
ARG VERSION=0.0.0-docker
RUN bun run build:web && bun run embed \
 && COREV_BUILD_VERSION=$VERSION COREV_BUILD_YEAR=$(date +%Y) bun build src/main.ts --compile --minify --env='COREV_BUILD_*' --outfile /out/corev

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git gh \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 corev \
 && mkdir /data && chown corev /data
COPY --from=build /out/corev /usr/local/bin/corev
USER corev
ENV COREV_HOME=/data COREV_IN_CONTAINER=1
VOLUME /data
EXPOSE 4985
HEALTHCHECK --interval=30s --timeout=5s CMD ["corev", "status"]
ENTRYPOINT ["corev"]
CMD ["serve", "--host=0.0.0.0"]
