# System page

Instance admins manage how one corev instance runs: how many worker processes it keeps alive, how many model calls and subprocesses run at once, and what is running now. In Personal you are the instance admin; in Enterprise it is the person who used the setup link, and anyone an instance admin [made one](enterprise.md#users-and-instance-admins). Open it from **System** in the sidebar.

## Capacity

The `--workers`, `--concurrency` and `--sandboxes` flags (or `COREV_WORKERS`, `COREV_CONCURRENCY`, `COREV_SANDBOXES`) set the instance's capacity when it starts, and lock it. Without them, the values are edited in the page and apply without a restart. See [configuration](configuration.md#server).

## The page

It has five tabs:

| Tab | What |
| --- | --- |
| Overview | Version, uptime, the database, reviews running, the queue, workers alive and restarts this week; capacity in use; recent worker exits, restarts and drains; and the **Capacity** settings. |
| This machine (or Docker, Kubernetes) | The server process and one worker per workspace or organization, with state, reviews, PID and uptime; restart one, several or all. With the Helm chart, also [corev's pods](kubernetes.md#pods-on-the-system-page): scale, drain and restart them. Server memory, the data folder's size by part, and the runtime. |
| Database | SQLite or PostgreSQL: each store's size, schema version, last migration and health, with **Check**. On PostgreSQL also whether each workspace's worker has [a login of its own](postgresql.md#a-login-per-workspace). |
| Maintenance | **Drain**, the check for [new versions](upgrading.md#new-version-notice), **Compact** (`VACUUM`, or `VACUUM (ANALYZE)` on PostgreSQL), **Prune** old logs, a link to the database check, and whether metrics are on. |
| Audit log | The instance's own log: unlocks, passphrase and capacity changes, workspaces created and deleted, worker restarts, drains and maintenance. Each workspace keeps its own log too. |

**Drain** refuses new reviews in every workspace, from people, triggers and chat, and lets queued and running ones finish: use it before a restart or an upgrade. It turns off when corev restarts, except on [several servers](scaling.md), where it is for all of them and stays until you turn it off.

**Prune** deletes trigger history, seen webhook ids, CI check history, alert deliveries and their log, and MCP call logs older than the days you pick (30 by default). Reviews, findings, memory and audit logs are kept.

Every action on the page goes in the instance audit log.

## Metrics

`COREV_METRICS=1` serves Prometheus metrics at `/metrics`: workers, capacity in use and waiting, queue depth, reviews and their duration, model tokens and cost, alert deliveries, HTTP requests, worker starts and restarts, and build info. `/healthz` says the process is alive, and `/readyz` whether it should get traffic.

| Env | What |
| --- | --- |
| `COREV_METRICS` | `1` turns `/metrics` on. Off by default. |
| `COREV_METRICS_TOKEN` | Scrapers must send `Authorization: Bearer <token>`. |
| `COREV_METRICS_ALLOW` | Comma-separated addresses or CIDR ranges that may scrape. |
| `COREV_METRICS_TENANTS` | `1` adds a `tenant` label. Off by default, because organization ids are often names. |

With neither a token nor an allowlist, Personal answers only this machine and Enterprise refuses every scrape. With both, a scrape needs both.
