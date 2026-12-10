# corev in a container: docker run -p 127.0.0.1:4985:4985 -v corev:/data ghcr.io/shivamdevs/corev
FROM oven/bun:1 AS build
WORKDIR /src
COPY package.json bun.lock* ./
COPY web/package.json web/
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
ARG VERSION=0.0.0-docker
RUN bun run build:web && bun run embed \
 && COREV_VERSION=$VERSION bun build src/main.ts --compile --minify --env='COREV_VERSION*' --outfile /out/corev

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git gh \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 corev \
 && mkdir /data && chown corev /data
COPY --from=build /out/corev /usr/local/bin/corev
USER corev
ENV COREV_HOME=/data
VOLUME /data
EXPOSE 4985
HEALTHCHECK --interval=30s --timeout=5s CMD ["corev", "status"]
ENTRYPOINT ["corev"]
CMD ["serve", "--host=0.0.0.0"]
