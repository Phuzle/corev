# Install

corev ships as one binary per edition: `corev` (Personal) and `corev-enterprise`. Each holds the server and the web page, so nothing else is needed to run it. This page covers every way to get it.

> **No release yet.** The Homebrew, Scoop, script and Docker commands below work once corev is released. Until then, [build from source](#from-source).

## Platforms

| OS | Architectures | Archive |
| --- | --- | --- |
| macOS | arm64, x64 | `corev_darwin_arm64.tar.gz`, `corev_darwin_amd64.tar.gz` |
| Linux | arm64, x64 | `corev_linux_arm64.tar.gz`, `corev_linux_amd64.tar.gz` |
| Windows | x64 | `corev_windows_amd64.zip` |

Enterprise archives are named the same way with `corev-enterprise_` in front. Every release has a `checksums.txt` (SHA-256) beside the archives.

## Homebrew (macOS, Linux)

```bash
brew tap phuzle/corev https://github.com/phuzle/corev
brew install corev               # or: brew install corev-enterprise
```

Keep it running in the background with `brew services start corev`. The `corev-enterprise` service needs a master key first: `brew info corev-enterprise` shows how to create it (see [Enterprise](enterprise.md#the-master-key)).

## Install script (macOS, Linux)

```bash
curl -fsSL https://corev.phuzle.com/install.sh | sh
```

It downloads the archive for your OS and CPU from the latest GitHub release, checks it against `checksums.txt`, and puts the binary in `~/.local/bin`.

| Variable | Effect |
| --- | --- |
| `COREV_EDITION=enterprise` | install `corev-enterprise` instead of `corev` |
| `COREV_VERSION=v1.2.3` | install that release instead of the latest |
| `COREV_INSTALL_DIR=/path` | install there instead of `~/.local/bin` |

```bash
curl -fsSL https://corev.phuzle.com/install.sh | COREV_EDITION=enterprise sh
```

## Windows

PowerShell:

```powershell
irm https://corev.phuzle.com/install.ps1 | iex
```

It installs to `%USERPROFILE%\.corev\bin` and adds that folder to your PATH. It reads the same `COREV_EDITION`, `COREV_VERSION` and `COREV_INSTALL_DIR` variables.

Scoop:

```powershell
scoop bucket add corev https://github.com/phuzle/corev
scoop install corev              # or: scoop install corev-enterprise
```

## Docker

```bash
docker run -d --name corev -p 127.0.0.1:4985:4985 -v corev:/data ghcr.io/phuzle/corev
```

Keep the `127.0.0.1:` part so only your machine can reach it. In a container there is no `gh` login, so use a token or a GitHub App, and local-repo reviews only see folders you mount.

Enterprise needs a master key that stays the same across restarts:

```bash
openssl rand -base64 32 > master.key
docker run -d --name corev-enterprise -p 4985:4985 -v corev:/data \
  -v "$PWD/master.key:/run/secrets/corev_master_key:ro" \
  -e COREV_MASTER_KEY_FILE=/run/secrets/corev_master_key \
  ghcr.io/phuzle/corev-enterprise
```

Images are built for `linux/amd64` and `linux/arm64`, run as an unprivileged user, and keep their data in `/data`. Tags are the version without the `v` (`1.2.3`) and `latest`.

## Downloads

Every archive is also at `https://corev.phuzle.com/download/latest/<file>` or `https://corev.phuzle.com/download/v1.2.3/<file>`, which redirect to the GitHub release.

## From source

You need [Bun](https://bun.sh) 1.4 or later and git.

```bash
git clone https://github.com/phuzle/corev && cd corev
bun install
bun run build          # dist/corev, the Personal edition
./dist/corev
```

`bun run local` builds both editions for this computer and installs them to `~/.local/bin` (or `$COREV_INSTALL_DIR`), so you can use them like a release.

To build one edition yourself:

```bash
bun run build:web && bun run embed
COREV_BUILD_EDITION=enterprise COREV_BUILD_VERSION=0.0.0-local \
  bun build src/main.ts --compile --minify --env='COREV_BUILD_*' --outfile dist/corev-enterprise
```

`scripts/release-build.sh <version>` builds the archives of both editions for all five platforms, the same way a release does.

## Next

[Run corev](running.md), then add a [model](models.md) and a [git host](git-hosts.md).
