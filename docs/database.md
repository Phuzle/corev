# Database

corev keeps its data in SQLite today: one `control.db` for the instance and one `tenant.db` per workspace or organization, in the [data folder](running.md#where-data-lives). This page will cover choosing and running a database.

## SQLite

SQLite needs no setup. Every database runs in WAL mode, and its schema is migrated when corev opens it: `control.db` when the server starts, each `tenant.db` when that tenant's worker starts. A database written by a newer corev is refused. See [backup](backup.md) and [upgrading](upgrading.md).

## PostgreSQL

> This section is being written with the PostgreSQL backend.
