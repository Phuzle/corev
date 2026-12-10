#!/bin/sh
# Builds release archives for every platform into dist/release, plus checksums.txt.
# usage: scripts/release-build.sh <version>   (e.g. 1.2.3, no "v")
set -eu
VERSION=${1:?usage: release-build.sh <version>}
cd "$(dirname "$0")/.."

bun run build:web
bun run embed

out=dist/release
rm -rf "$out"
mkdir -p "$out"

for t in darwin-arm64 darwin-x64 linux-arm64 linux-x64 windows-x64; do
  os=${t%-*}
  arch=${t#*-}
  [ "$arch" = x64 ] && arch=amd64
  name="corev_${os}_${arch}"
  dir="$out/$name"
  mkdir -p "$dir"
  exe=corev
  [ "$os" = windows ] && exe=corev.exe
  COREV_BUILD_VERSION=$VERSION COREV_BUILD_YEAR=$(date +%Y) bun build src/main.ts --compile --minify --target="bun-$t" --env='COREV_BUILD_*' --outfile "$dir/$exe"
  cp LICENSE LICENSE-ENTERPRISE README.md "$dir/"
  if [ "$os" = windows ]; then
    (cd "$dir" && zip -q "../$name.zip" "$exe" LICENSE LICENSE-ENTERPRISE README.md)
  else
    tar -czf "$out/$name.tar.gz" -C "$dir" "$exe" LICENSE LICENSE-ENTERPRISE README.md
  fi
  rm -rf "$dir"
done

(cd "$out" && if command -v sha256sum >/dev/null; then sha256sum ./*.tar.gz ./*.zip; else shasum -a 256 ./*.tar.gz ./*.zip; fi | sed 's#  \./#  #' > checksums.txt)
cat "$out/checksums.txt"
