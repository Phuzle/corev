# Several servers

One corev server runs everything: the page, the API and a worker process per workspace. That is enough for most teams; raise its [capacity](running.md#capacity) first. When one machine isn't enough, or corev must stay up while a machine is replaced, run it as **web** and **worker** replicas that share a PostgreSQL database.

| Role | Does | How many |
| --- | --- | --- |
| `corev serve --role=web` | the page, the API, webhooks, sign-in, MCP | two or more, behind a load balancer |
| `corev serve --role=worker` | reviews, chat connections, polling, git: the workspaces' worker processes | as many as the reviews need |
| `corev serve` (`all`) | both, on one server | exactly one |

`COREV_ROLE` sets the same. One server without a role and servers with one can't share a database, and neither can two without a role: corev refuses to start and says so.

## What it needs

- **PostgreSQL**, in `COREV_DATABASE_URL`, the same for all. A SQLite file can't be shared between servers.
- **The master key** from `COREV_MASTER_KEY_FILE` (or `COREV_MASTER_KEY`), the same for all. A Personal passphrase doesn't work here: every server would have to be unlocked.
- **Web replicas must reach worker replicas** on corev's port. People need to reach only the web replicas. Worker replicas serve no page and no API.
- **The same corev version** on all. While you roll out a new one, a page may ask an old worker for something it doesn't know yet; that ends with the rollout.

Each replica tells the others its address: its first network address and `--port`. Set `COREV_REPLICA_URL` (like `http://10.1.2.3:4985`) where that guess is wrong.

```bash
export COREV_DATABASE_URL=postgres://corev@db.internal:5432/corev
export COREV_DATABASE_PASSWORD_FILE=/run/secrets/db-password
export COREV_MASTER_KEY_FILE=/run/secrets/master-key
```

On the web servers:

```bash
corev-enterprise serve --role=web --host=0.0.0.0 --allow-host=corev.example.com
```

On the worker servers:

```bash
corev-enterprise serve --role=worker --host=0.0.0.0
```

On Kubernetes, the [Helm chart](kubernetes.md) sets this up.

The load balancer needs no sticky sessions. Point its health check at `/readyz`: it answers 503 when a replica can't reach the database. A web replica that is asked to stop takes no new connections and gives the requests it has 10 seconds, so take it out of the load balancer a few seconds before (the Helm chart does). `/healthz` only says that the process is alive.

## How work is spread

A workspace runs on one worker replica at a time, the one that holds its lease in the database. So a workspace's limits, chat connections and polling work as on a single server. A workspace nobody runs goes to the worker replica with the fewest.

**When a worker replica dies**, its leases end after 30 seconds. Another one takes its workspaces and starts their unfinished reviews again from the beginning, as the person who started them; the review says so. A review that was running when its server stopped three times is marked as failed instead. Requests for those workspaces wait up to 45 seconds (webhooks 15), then get an error that asks to try again.

**Nothing is posted twice.** corev notes that a post begins before it sends it. If the server stops in between, corev can't know whether the comment arrived, so it doesn't post again by itself: the next try says to look at the pull request first.

**A replica that loses the database** stops its workers after 20 seconds, before anyone else may start them.

**When a worker replica is asked to stop** (`SIGTERM`), it takes no new work, finishes the reviews it runs, and hands over the ones that wait. After `COREV_DRAIN_SECONDS` (600) it stops anyway, and what still ran starts again elsewhere. Give your service manager a minute longer than that before it kills the process.

**Drain** on the [System page](system.md) is for all replicas and, unlike on one server, stays on until you turn it off.

## Limits: together or per replica

| Setting | Counted |
| --- | --- |
| A workspace's own limits: reviews at once, budgets, model calls, comments | over everything |
| `--concurrency`: model calls in flight | over everything: each worker replica gets an equal part, at least one |
| `--workers`, `--sandboxes` | per worker replica, since they use its memory and processor |
| Sign-in, MCP and API rate limits | per web replica |

**Database connections.** Each corev process, workers included, keeps up to `COREV_DATABASE_POOL` (10) connections. Plan for replicas + workspaces running at once, times that, and raise `max_connections`, lower the pool, or put [PgBouncer](postgresql.md) in front.

## What differs from one server

- **Files on a server aren't shared.** Reviews, settings, skills and secrets are in the database. Local git repos and a `gh` login made inside corev exist only on the server they're on: use a git account or GitHub App instead.
- **Metrics** are per replica: scrape `/metrics` on each. Reviews and model calls are counted by the worker replicas, HTTP requests by the web replicas.
- **The first-run setup link** is in the data folder of the web replica that started last, and the links in the others don't work. When several start together you can't tell which that was: `corev-enterprise admin reset` prints a new link in any replica.
