# corev's public site: the static build of web/src/site and docs/, served by nginx with the
# /download redirects and the old-address redirects (site/nginx/default.conf.template).
#   docker build -f site/Dockerfile -t corev-site --build-arg SITE_URL=https://corev.phuzle.com .
#   docker run -p 8080:8080 -e COREV_SITE_HOST=corev.phuzle.com corev-site
FROM oven/bun:1 AS build
WORKDIR /src
COPY package.json bun.lock* ./
COPY web/package.json web/
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
# The built-in skills: the corev-skills release in skills.lock (skipped if the context already holds it).
RUN bun run skills
ARG SITE_URL=https://corev.phuzle.com
RUN cd web && COREV_BUILD_SITE_URL=$SITE_URL bun run build:site

FROM nginxinc/nginx-unprivileged:1-alpine
COPY site/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /src/site/dist /usr/share/nginx/html
# The address the site answers on, and old ones that redirect to it (space-separated).
ENV COREV_SITE_HOST=corev.phuzle.com \
    COREV_OLD_HOSTS=old-address.invalid
LABEL org.opencontainers.image.title="corev-site" \
      org.opencontainers.image.url="https://github.com/phuzle/corev/tree/main/site" \
      org.opencontainers.image.source="https://github.com/phuzle/corev" \
      org.opencontainers.image.vendor="Phuzle Labs"
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
