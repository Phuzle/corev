# Upgrading

How to move corev to a new version with each install method, what happens to your data when it starts, and how to go back. There is no release yet: the commands for Homebrew, Scoop, the install scripts and Docker apply once corev is released. corev tells you about a new version and never installs one; you upgrade by hand.

## New version notice

When a newer release is out, corev shows a notice above every page with the release notes and the command for the way you installed it. It's only a notice: nothing is blocked, and an old version keeps working. Close it and it stays away until the next version. On an Enterprise server only instance admins see it.

- **What is asked.** corev reads `https://api.github.com/repos/phuzle/corev/releases/latest` when it starts and once a day. The request says nothing about your install, not even its version; like any request, it shows GitHub your server's address.
- **Turning it off.** System → Maintenance → Updates, or `COREV_UPDATE_URL=off` on the server. Then nothing is asked.
- **Another address.** `COREV_UPDATE_URL` can name a mirror that answers in the same format. In Enterprise a private address also has to be allowed in the instance's outbound settings.
- **Offline** is fine: corev says nothing and tries again the next day. Pre-releases aren't offered, and builds from source don't check.

## Before you upgrade

1. Take a backup of the data folder. See [backup](backup.md).
2. Make sure you have the key that opens it: `master.key`, your passphrase, or the Enterprise master key.
3. Read the release notes for the version you're moving to.

## Upgrade by install method

Stop the old server and start the new one right after the binary changes. corev starts its workspace worker processes from its own binary, so once the file changes, a server left running refuses to start new workers (requests answer 503 and say to restart); workers already running keep going until they stop. `corev up` doesn't restart a server that is already running: run `corev down` first.

**Homebrew** (macOS, Linux):

```bash
brew update
brew upgrade corev                # or corev-enterprise
brew services restart corev       # if you run it as a service
```

Without the service: `corev down`, then `corev`.

**Scoop** (Windows):

```powershell
corev down
scoop update corev                # or corev-enterprise
corev
```

**Install script** (macOS, Linux). Running it again installs the latest release; `COREV_VERSION` picks one (replace `vX.Y.Z` with the release tag):

```bash
corev down
curl -fsSL https://corev.phuzle.com/install.sh | COREV_VERSION=vX.Y.Z sh
corev
```

For Enterprise add `COREV_EDITION=enterprise`, and use `corev-enterprise` in place of `corev`. On Windows, `install.ps1` (`irm https://corev.phuzle.com/install.ps1 | iex`) reads `$env:COREV_VERSION` and `$env:COREV_EDITION` the same way. Both install to the same folder as before unless you set `COREV_INSTALL_DIR`.

**Docker.** Images are tagged with the version without the `v` (`ghcr.io/phuzle/corev:X.Y.Z`) and with `latest`; Enterprise is `ghcr.io/phuzle/corev-enterprise`. Pull the new tag and start a new container on the same volume, with the same environment (and, in Enterprise, the same master key):

```bash
docker pull ghcr.io/phuzle/corev:X.Y.Z
docker stop corev && docker rm corev
docker run -d --name corev -p 127.0.0.1:4985:4985 -v corev:/data ghcr.io/phuzle/corev:X.Y.Z
```

Pin a version tag rather than `latest`, so an upgrade happens when you choose it.

**Source checkout:**

```bash
corev down
git pull
bun install
bun run build                     # writes dist/corev
```

Then start `dist/corev` (or `bun run dev` while developing).

## Migrations run on start

Each database records which schema migrations it has had, and corev applies the missing ones when it opens the database. There is no separate migrate command.

- `control.db` is migrated when the server starts (and by commands that open it, such as `corev key`).
- Each workspace's `tenant.db` is migrated when its worker starts: on the first request to that workspace, or at start-up for workspaces with background work such as polling or chat bots. A workspace nobody uses keeps its old schema until then.
- Each migration runs in a transaction: it applies completely or not at all.

## Going back to an older version

Downgrades aren't supported once a migration has run. An older corev refuses to open a database written by a newer one:

```text
control.db was written by a newer corev (schema 4, this build knows 3)
```

To go back, stop corev, restore the backup you took before upgrading, and install the older version. Changes made since the upgrade are lost. If the new version never opened a database, the older one can still read it.

## Keys stay the same

- **Enterprise:** start the new version with the same `COREV_MASTER_KEY` or `COREV_MASTER_KEY_FILE`. With another key, corev starts but can't open any organization. See [enterprise](enterprise.md#the-master-key).
- **Personal:** your `master.key` or passphrase carries over in the data folder. Nothing to do.

## After upgrading

```bash
corev version
corev status
```

The **System** page shows the running version. Open each workspace once (or wait for its first review) so its database migrates while you're watching, and check the server's output for errors (`corev logs` for a server started with `corev up`).
