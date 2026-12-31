# Running corev

This page covers the `corev` commands, where corev keeps its data, and how to keep it running: as a background process, a service, a container, or behind a proxy. Every flag and variable is listed in [configuration](configuration.md).

## Commands

```bash
corev               # start in the background and open http://corev.localhost:4985
corev serve         # run in the foreground (Docker, brew services, systemd)
corev down          # stop the background server
corev status        # is it running? (exit code 1 if not)
corev logs          # follow the log
corev open          # open the page (starts corev first if needed)
corev key           # save an Anthropic key without the browser, typed hidden
corev key openai --model=gpt-5   # save an OpenAI key and the model to use
corev review <PR>   # review from a terminal or CI (corev review --help)
corev mcp           # corev's MCP server over stdio (corev mcp --help)
corev version       # print the version
corev --version     # edition, version and copyright
```

`corev-enterprise` takes the same commands, plus `corev-enterprise admin reset` for when [no admin can sign in](enterprise.md#when-no-admin-can-sign-in). `corev dev seed` adds a Demo workspace with finished reviews; it works in source checkouts, or with `COREV_DEV=1`.

## The page

corev listens on `127.0.0.1:4985` and answers only requests addressed to `corev.localhost`, `localhost`, `127.0.0.1` or `[::1]`. Open `http://corev.localhost:4985`. Other names are refused, which blocks DNS-rebinding attacks; add yours with `--allow-host`. Every change must come from corev's own page, which sends a header other sites can't send.

## Where data lives

| OS | Folder |
| --- | --- |
| macOS, Linux | `~/.config/corev` (or `$XDG_CONFIG_HOME/corev`) |
| Windows | `%APPDATA%\corev` |
| Docker | `/data` |

Set `COREV_HOME` to use another folder. It holds `control.db` (instance settings, tenants, and in Enterprise users and sessions), `tenants/<id>/` (each workspace's or organization's own database and home folder), `master.key` (Personal, unless you use a passphrase or `COREV_MASTER_KEY`), `corev.log` and `corev.pid`. corev creates the folder with mode `0700` and the log `0600`, and tightens them at start if they're looser (not on Windows). Secrets are encrypted; see the [threat model](threat-model.md#secrets-at-rest) and [backup](backup.md).

Use one data folder per edition. If you run `corev` and `corev-enterprise` on the same computer, give one of them its own `COREV_HOME` and `--port`.

## Personal: passphrase

A Personal corev has no sign-in. Set a passphrase in the page to encrypt its keys with it instead of `master.key`; corev then starts locked and asks for the passphrase in the browser.

corev Personal refuses to listen on anything but loopback (`--host=0.0.0.0`) unless a passphrase is set, because anyone who can reach the port could use your keys. In a container it starts anyway with a warning, so publish the port to `127.0.0.1` only.

## As a service

**Homebrew**: `brew services start corev` (or `corev-enterprise`).

**systemd** (Linux):

```ini
# /etc/systemd/system/corev.service
[Unit]
Description=corev
After=network-online.target

[Service]
User=corev
Environment=COREV_HOME=/var/lib/corev
ExecStart=/usr/local/bin/corev serve
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

For `corev-enterprise`, add `Environment=COREV_MASTER_KEY_FILE=/etc/corev-enterprise/master.key` and make that file readable only by the `corev` user.

**Docker**: see [install](install.md#docker). The image runs `corev serve --host=0.0.0.0` with its data in `/data`.

## Behind a proxy

When corev sits behind nginx, Caddy, Traefik or a load balancer under its own name:

```bash
corev-enterprise serve --host=0.0.0.0 --public-port=443 --allow-host=corev.example.com
```

- `--allow-host` (or `COREV_ALLOWED_HOSTS`): the name people open corev at. The proxy must pass the original `Host` header.
- `--public-port`: the port browsers use, so links and the `Host` check match.
- `COREV_TRUST_PROXY=1`: read the client's address and `https` from the proxy's `X-Forwarded-For` and `X-Forwarded-Proto`. Set it only when every request comes through that proxy.

Webhooks from git hosts and chat apps need corev to be reachable from them; see [git hosts](git-hosts.md) and [integrations](integrations.md).

## Capacity

One main process serves the page and the API, and runs one worker process per workspace or organization. `--workers`, `--concurrency` and `--sandboxes` (or `COREV_WORKERS`, `COREV_CONCURRENCY`, `COREV_SANDBOXES`) cap the workers alive at once, the model calls in flight, and the git subprocesses running. Without them, an instance admin sets them on the [System page](system.md), and changes apply live. A flag or variable wins and locks the value.

When one machine isn't enough, run [several servers](scaling.md).
