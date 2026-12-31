# Configuration

Most of corev is set up in its page: models, git hosts, policies, integrations. This page lists what is set when corev starts: command-line flags and environment variables, all of them, from the code.

A flag wins over its variable.

## Server

| Flag | Variable | Default | |
| --- | --- | --- | --- |
| `--port=N` | `COREV_PORT` | `4985` | port to listen on |
| `--host=ADDR` | `COREV_BIND` | `127.0.0.1` (Docker image: `0.0.0.0`) | address to listen on. Personal needs a passphrase for anything but loopback |
| `--public-port=N` | `COREV_PUBLIC_PORT` | the port | port browsers use, when a proxy or Docker maps another one |
| `--allow-host=NAME` | `COREV_ALLOWED_HOSTS` (comma-separated) | none | more host names the page may be opened at; repeat the flag for several |
| `--no-open` | | | `corev up` doesn't open the browser |
| `--workers=N` | `COREV_WORKERS` | `8` | tenant worker processes alive at once |
| `--concurrency=N` | `COREV_CONCURRENCY` | `16` | model calls in flight across the instance |
| `--sandboxes=N` | `COREV_SANDBOXES` | `8` | git, gh and glab subprocesses at once |
| `--workspace=ID` | | first workspace | for `corev key`: which workspace gets the key |
| `--model=NAME` | | | for `corev key openai`: the model reviews run on (required the first time) |

Without `--workers`, `--concurrency` and `--sandboxes`, the values come from the [System page](system.md). Set by flag or variable, they are locked there.

## Data and keys

| Variable | |
| --- | --- |
| `COREV_HOME` | the data folder. Default `~/.config/corev`, `$XDG_CONFIG_HOME/corev`, or `%APPDATA%\corev` on Windows; `/data` in the Docker image |
| `COREV_MASTER_KEY` | the key that encrypts every tenant's keys: 32 bytes as base64 or 64 hex characters (`openssl rand -base64 32`). Required by `corev-enterprise`; optional in Personal, where it replaces `master.key` |
| `COREV_MASTER_KEY_FILE` | a file holding the same, for Docker and Kubernetes secrets. Prefer it to `COREV_MASTER_KEY`: a key in the environment can be read by other processes of the same user and shows in `docker inspect` |
| `COREV_TRUST_PROXY=1` | trust `X-Forwarded-For` and `X-Forwarded-Proto` from a proxy in front (see [running](running.md#behind-a-proxy)) |

Lose the master key, or the Personal passphrase, and the saved secrets can't be read. Back it up apart from the data; see [backup](backup.md).

## Models and git hosts on this computer (Personal)

With **Settings → Use this computer's logins** on, corev Personal may use credentials already on the computer when a workspace has none saved. Workers get these only in Personal; Enterprise workers never see the host's credentials.

| Variable | Used for |
| --- | --- |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` | Anthropic, when no key is saved. An `ant auth login` profile works too (`ANTHROPIC_CONFIG_DIR`) |
| `OPENAI_API_KEY` | OpenAI, after `corev key openai --model=NAME` with no key typed (see [models](models.md)) |
| `GITLAB_TOKEN` | GitLab, when no token is saved |
| `gh` and `glab` logins | GitHub and GitLab, through their CLIs |

See [models](models.md) and [git hosts](git-hosts.md).

## Containers

| Variable | |
| --- | --- |
| `COREV_IN_CONTAINER=1` | set by the image. Lets Personal listen on `0.0.0.0` without a passphrase (with a warning) |
| `COREV_IN_DOCKER=1` or `0` | overrides the container check. In a container, corev suggests `host.docker.internal` in place of a `localhost` model address |

## `corev review` and `corev mcp`

These talk to a running corev, so they have their own options (`corev review --help`, `corev mcp --help`):

| Variable | |
| --- | --- |
| `COREV_SERVER` | the corev to call; default the one on this computer |
| `COREV_TOKEN` | an Enterprise API token (or MCP token). Prefer the variable to the flag, so it doesn't show in process lists |
| `COREV_WORKSPACE` | the workspace, when a Personal corev has several |
| `COREV_PASSPHRASE` | unlock a Personal corev that has a passphrase |

See [CI](ci.md) and [MCP](mcp.md).

## Development

| Variable | |
| --- | --- |
| `COREV_DEV=1` | in a built binary: show the mock model and allow `corev dev seed`. Source checkouts have both already |
| `COREV_SLACK_API_URL` | point Slack calls at a fake server (source checkouts, for tests) |

## Build time

Release builds inline these with `bun build --env='COREV_BUILD_*'`. They are not read at run time.

| Variable | |
| --- | --- |
| `COREV_BUILD_EDITION` | `personal` (default) or `enterprise` |
| `COREV_BUILD_VERSION` | the version `corev version` prints. Without it, the build counts as a source checkout |
| `COREV_BUILD_YEAR` | the year in the copyright line |
| `COREV_BUILD_SITE_URL` | the public site's address, in `--help` and SARIF output. Default `https://corev.phuzle.com` |

## Set by corev itself

`COREV_TENANT`, `COREV_USER_HOME` and `COREV_HOST_CREDENTIALS` are set by corev for its worker processes. Don't set them yourself.
