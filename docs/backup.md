# Backup and restore

What corev keeps in its data folder, how to copy it safely, and how to restore it or move it to another machine. A backup is only usable with the key that opens it: the `master.key` file, your passphrase, or the Enterprise master key.

## Where the data folder is

| Install | Folder |
| --- | --- |
| `COREV_HOME` set | that folder |
| macOS, Linux | `$XDG_CONFIG_HOME/corev`, else `~/.config/corev` |
| Windows | `%APPDATA%\corev` |
| Docker image | `/data`, a volume |
| Homebrew service for `corev-enterprise` | `$(brew --prefix)/var/corev-enterprise` |

The **System** page shows the folder and how much space each part takes.

## What's in it

| Path | What | Back it up |
| --- | --- | --- |
| `control.db` | The list of workspaces (organizations) with each one's wrapped data key, instance settings and policies, the instance audit log. Enterprise: people, sign-in identities, sessions, memberships, teams, invites, API tokens, sealed instance secrets. Personal: the passphrase's salt and check value. | yes |
| `master.key` | Personal without a passphrase: the master key. Absent with a passphrase, and in Enterprise. | yes, separately (see below) |
| `tenants/<id>/tenant.db` | One workspace: settings, sealed secrets (model keys, git host tokens, webhook secrets), connectors, agents, skills, memory, reviews, usage history, triggers, integrations, its audit log | yes |
| `tenants/<id>/home/` | The workspace's sandbox home folder: `gh` and `glab` logins made inside corev, its git config | yes, if you signed in to a git host from corev |
| `*.db-wal`, `*.db-shm` | SQLite's write-ahead log next to each database | with the database, when present |
| `mcp-local.token` | Personal: the token `corev mcp` uses; replaced at every start | no |
| `corev.pid` | The background server's process id (`corev up`) | no |
| `corev.log` | The background server's log (`corev up`), mode `0600` | no |
| `setup-link` | Enterprise, until the first instance admin exists or after `admin reset`: the one-time setup link | no |

`tenants/<id>/home/.config/gh/hosts.yml` holds a `gh` token in plain text. Treat the backup as secret.

## The key you need to restore

Secrets in `tenant.db` are sealed with the workspace's data key, and `control.db` holds that data key wrapped by the master key. To use a backup you need `control.db`, the `tenant.db` files, and the master key that wrapped them:

| Setup | The master key is |
| --- | --- |
| Personal, no passphrase | `master.key` in the data folder |
| Personal, with a passphrase | your passphrase. corev can't recover it. |
| Enterprise | `COREV_MASTER_KEY` or the file in `COREV_MASTER_KEY_FILE` |

With the wrong key, corev starts but can't open any workspace. Keep the master key apart from the data backup: a copy of both in one place is a copy of every secret. In Enterprise, back up the key file (or wherever `COREV_MASTER_KEY` comes from) on its own.

Setting, changing or removing the passphrase re-wraps the data keys under a new master key. A `control.db` from before that change needs the old passphrase or the old `master.key`. Each workspace's data key itself never changes, so a `tenant.db` opens with any `control.db` that has its workspace.

## Back up with the server stopped

The simplest consistent backup: stop corev, copy the folder, start it again.

```bash
corev down                       # or: brew services stop corev
tar -czpf corev-backup.tgz -C ~/.config corev
corev
```

Keep `-p` (or your tool's equivalent): the folder is `0700` and the databases and `master.key` are `0600`.

## Back up while it runs

corev's databases use SQLite in WAL mode: recent writes can sit in the `-wal` file, so copying `tenant.db` alone while corev runs can give you an old or broken copy. Use SQLite's online backup instead, one database at a time:

```bash
cd ~/.config/corev
mkdir -p /backups/corev/tenants
sqlite3 control.db ".backup '/backups/corev/control.db'"
for d in tenants/*/; do
  id=$(basename "$d")
  mkdir -p "/backups/corev/tenants/$id"
  sqlite3 "$d/tenant.db" ".backup '/backups/corev/tenants/$id/tenant.db'"
done
```

This needs the `sqlite3` command-line tool. Each copy is consistent on its own; the set is not one snapshot, which is fine for corev (see [the key you need](#the-key-you-need-to-restore)). Copy `tenants/<id>/home/` and, in Personal, `master.key` as files.

## Old reviews

With [a retention setting](configuration.md#how-long-corev-keeps-data), corev deletes old reviews and audit entries for good. A backup from before still has them, so keep or delete old backups to match how long you mean to keep the data. After restoring such a backup, the next daily pass deletes them again.

## Restore

1. Stop corev.
2. Move the current data folder aside, and put the backup in its place.
3. Leave out any `-wal` and `-shm` files that don't belong to the backed-up databases. Files made with `.backup` need none.
4. Start corev with the same master key: the same `master.key`, passphrase, or `COREV_MASTER_KEY`.

The first request to each workspace starts its worker; if a workspace's data key can't be opened, that workspace reports an error and the others still work.

Restoring a backup made by a newer corev fails: an older build refuses a database with a newer schema. See [upgrading](upgrading.md).

## Move to another machine

Copy the data folder (stopped, or with `.backup`) to the same place on the new machine, or point `COREV_HOME` at it, and start corev there with the same master key. Then check:

- **Local repos** are stored by their absolute path. If a repo lives somewhere else on the new machine, add it again from there.
- **"Use this computer's logins"** (Personal) uses the new machine's `gh`, `glab` and Anthropic logins. Sign in there, or turn it off.
- **Addresses**: if corev's public address changes, update git host webhooks, sign-in callback URLs (Enterprise) and chat app URLs. See [git hosts](git-hosts.md) and [enterprise](enterprise.md).

## Docker volumes

The image keeps everything in the `/data` volume and runs as user `10001`. It has no `sqlite3`, so stop the container and archive the volume:

```bash
docker stop corev
docker run --rm -v corev:/data -v "$PWD":/backup debian:bookworm-slim \
  tar -czpf /backup/corev-data.tgz -C /data .
docker start corev
```

Restore into a new or empty volume:

```bash
docker run --rm -v corev:/data -v "$PWD":/backup debian:bookworm-slim \
  sh -c 'tar -xzpf /backup/corev-data.tgz -C /data && chown -R 10001 /data'
```

In Enterprise the master key is not in the volume: back up the secret you pass as `COREV_MASTER_KEY_FILE` separately, and give the restored container the same one.

## PostgreSQL

`corev backup [--out=<folder>]` makes a consistent copy from either backend, as a SQLite data folder: `control.db`, one `tenant.db` per workspace or organization, and a `manifest.json` with row counts. On PostgreSQL each schema is read in one `REPEATABLE READ` transaction, so corev can keep running.

To restore, run corev on that folder, or load it into PostgreSQL with `corev db migrate --from=<folder>` into empty schemas. Snapshots of the database server (`pg_dump`, RDS snapshots) work too. Use `pg_dump --no-acl` to restore on another server: the dump otherwise grants rights to the [workspaces' roles](postgresql.md#a-login-per-workspace), which don't exist there. corev makes new ones when each workspace starts.

As with SQLite, the backup holds no keys: keep `master.key`, your passphrase or `COREV_MASTER_KEY` separately. See [PostgreSQL](postgresql.md#backups).
