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
| `--role=ROLE` | `COREV_ROLE` | `all` | `web` or `worker` runs one part of a corev on [several servers](scaling.md) |
| | `COREV_REPLICA_URL` | its first network address | with a role: where the other servers reach this one |
| | `COREV_DRAIN_SECONDS` | `600` | with `--role=worker`: how long running reviews may finish when it's asked to stop |
| `--workspace=ID` | | first workspace | for `corev key`: which workspace gets the key |
| `--model=NAME` | | | for `corev key openai`: the model reviews run on (required the first time) |

Without `--workers`, `--concurrency` and `--sandboxes`, the values come from the [System page](system.md). Set by flag or variable, they are locked there.

## Data and keys

| Variable | |
| --- | --- |
| `COREV_HOME` | the data folder. Default `~/.config/corev`, `$XDG_CONFIG_HOME/corev`, or `%APPDATA%\corev` on Windows; `/data` in the Docker image |
| `COREV_MASTER_KEY` | the key that encrypts every tenant's keys: 32 bytes as base64 or 64 hex characters (`openssl rand -base64 32`). Required by `corev-enterprise`; optional in Personal, where it replaces `master.key` |
| `COREV_MASTER_KEY_FILE` | a file holding the same, for Docker and Kubernetes secrets. Prefer it to `COREV_MASTER_KEY`: a key in the environment can be read by other processes of the same user and shows in `docker inspect` |
| `COREV_UPDATE_URL` | where corev asks for the newest release: an address that answers like `https://api.github.com/repos/phuzle/corev/releases/latest` (the default), or `off` for never (see [upgrading](upgrading.md#new-version-notice)) |
| `COREV_PRICES_URL` | where corev asks for model prices once a day: an address that answers like `https://openrouter.ai/api/v1/models` (the default), or `off` for never (see [models](models.md#prices)) |
| `COREV_TRUST_PROXY=1` | trust `X-Forwarded-For` and `X-Forwarded-Proto` from a proxy in front (see [running](running.md#behind-a-proxy)) |

Lose the master key, or the Personal passphrase, and the saved secrets can't be read. Back it up apart from the data; see [backup](backup.md).

## How long corev keeps data

By default corev keeps everything. Two settings under **Governance → Limits & guardrails → Data** delete old data, once a day, in each workspace:

| Setting | What it deletes | What it keeps |
| --- | --- | --- |
| **Keep reviews for (days)**, `data.retention_days` | Reviews created longer ago than that, with their diffs, findings, chat links and agent runs | A review that isn't finished, one that waits for your approval to post (or whose automatic post failed), one whose PR is in a PR group (archived groups count), and one with an issue filed from it. corev doesn't know whether that issue is still open, so any link counts. Descriptions corev wrote for PRs go too; where someone edited, kept or removed one, corev deletes the texts and remembers that answer for a year longer |
| **Keep audit logs for (days)**, `data.audit_retention_days`, at least 90 | Audit log entries older than that | |

- Both are empty unless someone sets them, and empty deletes nothing. When several layers set one, the shortest wins.
- Deleting can't be undone: only a [backup](backup.md) brings a review back.
- The usage page, agent cards, limits and budgets read the same afterwards. corev keeps the totals of each deleted review (time, model, agent, repository, tokens) under a random id instead of the review's own, and who started it only until the end of that month, for their budget. An agent's **History** tab and the estimate before a run use only the reviews that are left.
- The audit log and the trigger history can still name a deleted review by its id.
- corev also forgets which findings of a deleted review were rejected, so a new review of the same PR can raise them again, and it no longer replies "looks fixed" under comments that review posted.
- Each pass that deleted something writes one `data.pruned` entry to the audit log, with the counts and the date it went back to.
- The instance's own audit log (Enterprise) follows `data.audit_retention_days` of the instance layer, set with `PUT /api/instance/policy/data.audit_retention_days`.
- The first pass runs within an hour or so of corev starting, and not while corev is locked with a passphrase.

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
