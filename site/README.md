# corev's public site

The home page, the docs (rendered from [`docs/`](../docs)) and the built-in skills, as static files served by nginx from one container image.

| Path | What |
| --- | --- |
| `/` | home page |
| `/docs/`, `/docs/<page>/` | `docs/README.md` and `docs/<page>.md` |
| `/skills/`, `/skills/<name>/` | `src/skills/builtin/skills/phuzle/<name>/SKILL.md` (the corev-skills release in `skills.lock`) |
| `/install`, `/install.sh`, `/install.ps1` | the install scripts |
| `/download/latest/<file>`, `/download/vX.Y.Z/<file>` | 302 to the GitHub release file |
| `/healthz` | `ok`, for the container's health check |

`/download` accepts only corev's own archive names (`corev[-enterprise]_<os>_<arch>.tar.gz` or `.zip`, `checksums.txt`) and versions shaped `vX.Y.Z` or `vX.Y.Z-pre`. Anything else is a 404, so the redirect can't send anyone elsewhere.

## Where things are

- `web/src/site/`: the pages (React, shadcn components from `web/src/components`).
- `web/site.html`, `web/vite.site.config.ts`: the entry and the build. The build writes one `index.html` per page with its own title and canonical address, `404.html`, `sitemap.xml`, `robots.txt` and the install scripts.
- `site/public/`: files copied as they are (favicon).
- `site/nginx/default.conf.template`: nginx's config.
- `site/Dockerfile`: builds the files, then the nginx image (unprivileged, port 8080).

## Develop

```bash
cd web
bun run dev:site      # Vite with hot reload
bun run build:site    # static files in site/dist
```

## The address

The site's address is one value, `COREV_BUILD_SITE_URL`, default `https://corev.phuzle.com`. The site build, the binaries (`corev --help`, SARIF output) and the Homebrew and Scoop manifests all read it. In GitHub Actions it comes from the repository variable `COREV_SITE_URL`.

## Run the image

```bash
docker build -f site/Dockerfile -t corev-site --build-arg SITE_URL=https://corev.example.com .
docker run -p 8080:8080 -e COREV_SITE_HOST=corev.example.com corev-site
scripts/site-check.sh http://127.0.0.1:8080 corev.example.com old.example.com   # with COREV_OLD_HOSTS=old.example.com
```

| Variable | Default | |
| --- | --- | --- |
| `COREV_SITE_HOST` | `corev.phuzle.com` | the host name the site answers on |
| `COREV_OLD_HOSTS` | none | old host names, space-separated: they answer with a 301 to `https://$COREV_SITE_HOST` and the same path |

TLS is not handled in the image: put it behind a proxy that ends TLS (Traefik, Caddy, a load balancer).

## Publish and deploy

Nothing publishes on its own. **Actions → Site → Run workflow** (`.github/workflows/site.yml`) builds the image for amd64 and arm64, pushes `ghcr.io/phuzle/corev-site:<commit>` and `:latest`, and then calls the deploy webhook in the `DOKPLOY_WEBHOOK_URL` secret, if it is set.

### On a Dokploy server

1. Create an **Application** with the Docker provider and the image `ghcr.io/phuzle/corev-site:latest`. If the package is private, add a registry login for ghcr.io.
2. Environment: `COREV_SITE_HOST=<your address>` and, when moving from an old address, `COREV_OLD_HOSTS=<old address>`.
3. **Domains**: add the address with container port `8080` and HTTPS on (Let's Encrypt). Add every old address the same way, so Traefik has a certificate for it and nginx can redirect it.
4. Copy the application's deploy webhook into the repository secret `DOKPLOY_WEBHOOK_URL`.
5. Set the repository variable `COREV_SITE_URL` to `https://<your address>`, then run the Site workflow.

### DNS

- The new address: an `A` record (and `AAAA` for IPv6) for the apex, e.g. `corev.sh`, pointing to the server. Add `www` as a `CNAME` to the apex if you want it, and list it in `COREV_OLD_HOSTS`.
- An old address, e.g. `corev.phuzle.com`: keep it registered and pointing to the same server (`CNAME` to the new apex, or the same `A` record), and list it in `COREV_OLD_HOSTS`. Installed apps and old links keep working through the redirect.
- Moving: first serve the new address alongside the old one, then switch `COREV_SITE_HOST` and `COREV_SITE_URL` to the new address and move the old one to `COREV_OLD_HOSTS`.
