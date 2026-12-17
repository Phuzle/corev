# Database

corev keeps its data in SQLite by default: one `control.db` for the instance and one `tenant.db` per workspace or organization, in the [data folder](running.md#where-data-lives). Set `COREV_DATABASE_URL` to use PostgreSQL instead.

## SQLite

SQLite needs no setup. Every database runs in WAL mode, and its schema is migrated when corev opens it: `control.db` when the server starts, each `tenant.db` when that tenant's worker starts. A database written by a newer corev is refused. See [backup](backup.md) and [upgrading](upgrading.md).

## PostgreSQL

Set `COREV_DATABASE_URL=postgres://user:password@host:5432/database` and corev keeps the same stores in one PostgreSQL database, one schema each: `corev_control` for the instance and `corev_t_<id>` for each workspace or organization. Migrations run on start, as with SQLite. PostgreSQL 14 or newer; nothing extra to install.

Pick PostgreSQL for a managed database with its own backups, or when one database server already holds your other services' data. A single person doesn't need it.

To move an existing install, stop corev, run `corev db migrate --from=sqlite` with `COREV_DATABASE_URL` set, then start corev again. The SQLite files are kept. Settings, TLS, connection pooling and the commands are in [PostgreSQL](postgresql.md).
