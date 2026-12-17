# PostgreSQL

corev keeps its data in SQLite unless `COREV_DATABASE_URL` is set. With it, corev uses PostgreSQL 14 or newer through Bun's built-in client, so there is nothing extra to install.

Starting corev with `COREV_DATABASE_URL` set applies pending migrations to the instance schema, and each workspace's when its worker starts. The System page's Database tab shows the server version and, per schema, its migration count, last migration, size and health; compacting runs `VACUUM (ANALYZE)` on each table. Deleting a workspace drops its schema.

## Layout

Each store gets its own schema in one database:

| Store | SQLite | PostgreSQL schema |
| --- | --- | --- |
| Instance (workspaces, people, settings) | `control.db` | `corev_control` |
| A workspace or organization | `tenants/<id>/tenant.db` | `corev_t_<id>` (`-` becomes `_`) |

A connection's `search_path` is its schema alone, so one workspace's queries can't reach another's tables, the same as with separate files. Each schema has its own migrations table. Secrets stay sealed with the workspace's own key in either backend.

## Settings

| Env | What | Default |
| --- | --- | --- |
| `COREV_DATABASE_URL` | `postgres://user:password@host:5432/database`. `?sslmode=` and `?sslrootcert=` are read too. | unset: SQLite |
| `COREV_DATABASE_SSLMODE` | `disable`, `prefer`, `require`, `verify-ca` or `verify-full` | `verify-full`, or `prefer` for `localhost` |
| `COREV_DATABASE_CA_FILE` | CA bundle to verify the server with (RDS, Cloud SQL and Azure publish theirs). Implies `verify-full`. | the system's CAs |
| `COREV_DATABASE_PASSWORD_FILE` | Read the password from this file (a Docker or Kubernetes secret) instead of the URL | |
| `COREV_DATABASE_PREFIX` | Schema names start with this, so several installs can share a database | `corev` |
| `COREV_DATABASE_POOL` | Connections each corev process keeps open at most | `10` |
| `COREV_DATABASE_CONNECT_TIMEOUT` | Seconds to wait for a connection | `10` |
| `COREV_DATABASE_PREPARE` | `false` turns off named prepared statements, for PgBouncer older than 1.21 in transaction mode | `true` |

The corev user needs `CREATE` on the database (it creates its schemas). RDS IAM authentication isn't supported yet.

When the server can't be reached, corev says why: refused, timed out, host not found, wrong password, missing database, or a TLS problem with the fix for it.

## Commands

```bash
corev db check                 # connection, TLS, server version, latency, pending migrations, drift
corev db migrate               # apply pending migrations to every store (starting corev does it too)
corev db migrate --from=sqlite # copy the SQLite data folder into PostgreSQL, checking row counts
corev backup                   # a consistent copy of everything, as SQLite files
```

`corev db check --json` prints the same as JSON. It exits non-zero when something needs attention.

`--from=sqlite` copies into empty schemas only and keeps the SQLite files; delete them once you've moved. `--from=<folder>` copies from another folder, such as a backup.

## Backups

`corev backup [--out=<folder>]` writes `control.db`, `tenants/<id>/tenant.db` and a `manifest.json` with row counts, by default to `backups/<time>` in the data folder. It works the same from either backend:

- SQLite: `VACUUM INTO`, safe while corev runs.
- PostgreSQL: each schema is read in one `REPEATABLE READ` transaction. Pending migrations must be applied first.

The result is a SQLite data folder. Run corev on it directly, or load it into PostgreSQL with `corev db migrate --from=<folder>`. The backup has no keys in it: keep `master.key`, your passphrase or `COREV_MASTER_KEY` separately. Snapshots of the database server (RDS snapshots, `pg_dump`) work too.

## Developing

The schema is in `src/store/schema/sqlite/*.ts` and `src/store/schema/pg/*.ts`, one file per database and dialect, kept in step by `test/store/schema.test.ts`. After changing both, run `bun run db:generate [name]`: drizzle-kit writes the next migration for each dialect and `src/store/migrations/index.ts` embeds them in the binary.

The PostgreSQL tests run when `COREV_TEST_DATABASE_URL` is set:

```bash
docker run -d --name corev-pg -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=corev postgres:17
COREV_TEST_DATABASE_URL=postgres://postgres:corev@127.0.0.1:55432/postgres bun test test/store
```

The whole suite runs on PostgreSQL too: with `COREV_DATABASE_URL` set, each test home gets its own schemas and the run drops them at the end. Tests that read or seed rows directly use `test/db.ts`, which works on either backend.

```bash
COREV_DATABASE_URL=postgres://postgres:corev@127.0.0.1:55432/postgres bun test
```
