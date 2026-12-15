#!/bin/sh
# Install corev from the latest GitHub release (macOS, Linux).
#   curl -fsSL https://corev.phuzle.com/install.sh | sh
# Options (env): COREV_VERSION=v0.1.0  COREV_INSTALL_DIR=~/.local/bin  COREV_EDITION=enterprise
set -eu

REPO=phuzle/corev
DIR=${COREV_INSTALL_DIR:-$HOME/.local/bin}
case ${COREV_EDITION:-personal} in
  personal) bin=corev ;;
  enterprise) bin=corev-enterprise ;;
  *) echo "corev: COREV_EDITION is personal or enterprise" >&2; exit 1 ;;
esac

case $(uname -s) in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) echo "corev: unsupported OS $(uname -s) (on Windows use install.ps1 or scoop)" >&2; exit 1 ;;
esac
case $(uname -m) in
  x86_64 | amd64) arch=amd64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) echo "corev: unsupported architecture $(uname -m)" >&2; exit 1 ;;
esac

if [ -n "${COREV_VERSION:-}" ]; then
  base="https://github.com/$REPO/releases/download/$COREV_VERSION"
else
  base="https://github.com/$REPO/releases/latest/download"
fi
file="${bin}_${os}_${arch}.tar.gz"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "downloading $file..."
curl -fsSL "$base/$file" -o "$tmp/$file"
curl -fsSL "$base/checksums.txt" -o "$tmp/checksums.txt"

want=$(awk -v f="$file" '$2 == f { print $1 }' "$tmp/checksums.txt")
if command -v sha256sum >/dev/null; then
  got=$(sha256sum "$tmp/$file" | awk '{ print $1 }')
else
  got=$(shasum -a 256 "$tmp/$file" | awk '{ print $1 }')
fi
[ -n "$want" ] && [ "$want" = "$got" ] || { echo "corev: checksum mismatch for $file" >&2; exit 1; }

tar -xzf "$tmp/$file" -C "$tmp" "$bin"
mkdir -p "$DIR"
install -m 0755 "$tmp/$bin" "$DIR/$bin"
echo "installed $bin $("$DIR/$bin" version) to $DIR/$bin"

case ":$PATH:" in
  *":$DIR:"*) ;;
  *) echo "note: $DIR is not on your PATH" ;;
esac
echo "start it with: $bin"
