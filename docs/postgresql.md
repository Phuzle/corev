# PostgreSQL

corev keeps its data in SQLite unless `COREV_DATABASE_URL` is set. With it, corev uses PostgreSQL 14 or newer through Bun's built-in client, so there is nothing extra to install.

Starting corev with `COREV_DATABASE_URL` set applies pending migrations to the instance schema, and each workspace's before its worker starts. The System page's Database tab shows the server version and, per schema, its migration count, last migration, size and health; compacting runs `VACUUM (ANALYZE)` on each table. Deleting a workspace drops its schema.

## Layout

Each store gets its own schema in one database:

| Store | SQLite | PostgreSQL schema |
| --- | --- | --- |
| Instance (workspaces, people, settings) | `control.db` | `corev_control` |
| A workspace or organization | `tenants/<id>/tenant.db` | `corev_t_<id>` (`-` becomes `_`) |

A connection's `search_path` is its schema alone, so one workspace's queries can't reach another's tables, the same as with separate files. Each schema has its own migrations table. Secrets stay sealed with the workspace's own key in either backend.

## A login per workspace

corev uses the login in `COREV_DATABASE_URL` for its own work: creating schemas, applying migrations, compacting, backups. A workspace's worker doesn't get that login. The first time it starts, corev creates a role for it, named after its schema (`corev_t_acme_1a2b3c4d`), which can read and write rows in that schema and in no other. The role's password is random, kept sealed with the workspace's own key, and sent to the server only as a SCRAM hash. Deleting the workspace drops the role.

For this the corev user needs `CREATEROLE`:

```sql
ALTER ROLE corev CREATEROLE;
```

The admin user of RDS, Cloud SQL and Azure Database has it already. If the server refuses a workspace's role from the start (no `CREATEROLE`, or a connection pooler that lets in only users it knows), the worker uses corev's own login, which can read every schema. **System → Database** shows each workspace's login as **Own** or **Shared**, with the server's reason, and the log says it too. corev tries again each time the worker starts, so nothing needs resetting after you grant the right.

Once a workspace has had a login of its own, corev never goes back to the shared one by itself: if the role stops working (someone locked it, or it expired), the workspace doesn't start and the log says what to fix. `COREV_DATABASE_TENANT_ROLES` changes this:

| Value | What happens |
| --- | --- |
| `auto` (default) | as above |
| `require` | never shared: without a role of its own, a workspace doesn't start |
| `off` | always corev's login. For servers that can't sign in a role corev creates, such as some hosted poolers that answer an unknown user with a dropped connection or an internal error |

What a role doesn't stop, because PostgreSQL gives it to every login: listing the names of the database's schemas and tables, connecting to other databases on the server that let everyone in, making temporary tables and large objects, and, on PostgreSQL 14, making tables in `public`. A server whose `pg_hba.conf` says `trust` lets anyone who reaches it sign in as anyone. Give corev a database, or better a server, of its own.

## Settings

| Env | What | Default |
| --- | --- | --- |
| `COREV_DATABASE_URL` | `postgres://user:password@host:5432/database`. `?sslmode=` and `?sslrootcert=` are read too. | unset: SQLite |
| `COREV_DATABASE_SSLMODE` | `disable`, `prefer`, `require`, `verify-ca` or `verify-full` | `verify-full`, or `prefer` for `localhost` |
| `COREV_DATABASE_CA_FILE` | CA bundle to verify the server with (RDS, Cloud SQL and Azure publish theirs). Implies `verify-full`. | the system's CAs |
| `COREV_DATABASE_PASSWORD_FILE` | Read the password from this file (a Docker or Kubernetes secret) instead of the URL | |
| `COREV_DATABASE_PREFIX` | Schema names start with this, so several installs can share a database | `corev` |
| `COREV_DATABASE_POOL` | Connections each corev process keeps open at most | `10` |
| `COREV_DATABASE_TENANT_ROLES` | `auto`, `require` or `off`: [a login per workspace](#a-login-per-workspace) | `auto` |
| `COREV_DATABASE_CONNECT_TIMEOUT` | Seconds to wait for a connection | `10` |
| `COREV_DATABASE_PREPARE` | `false` turns off named prepared statements, for PgBouncer older than 1.21 in transaction mode | `true` |

The corev user needs `CREATE` on the database (it creates its schemas), and `CREATEROLE` to give each workspace [a login of its own](#a-login-per-workspace). RDS IAM authentication isn't supported yet.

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
