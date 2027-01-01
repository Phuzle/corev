#!/bin/sh
# Builds archives of both editions for every platform into dist/release, plus checksums.txt.
# usage: scripts/release-build.sh <version>   (e.g. 1.2.3, no "v")
# env:   EDITIONS="personal enterprise"   TARGETS="darwin-arm64 darwin-x64 linux-arm64 linux-x64 windows-x64"
#        SKIP_WEB=1 to reuse the pages already built in web/dist and web/dist-enterprise
# Archives: corev_<os>_<arch>.tar.gz (.zip on Windows) and corev-enterprise_<os>_<arch>.…
set -eu
VERSION=${1:?usage: release-build.sh <version>}
EDITIONS=${EDITIONS:-personal enterprise}
TARGETS=${TARGETS:-darwin-arm64 darwin-x64 linux-arm64 linux-x64 windows-x64}
cd "$(dirname "$0")/.."

# Each edition has its own page: the Personal one leaves out web/src/enterprise (web/vite.config.ts).
for edition in $EDITIONS; do
  [ -n "${SKIP_WEB:-}" ] || COREV_BUILD_EDITION=$edition bun run build:web
  page=web/dist; [ "$edition" = enterprise ] && page=web/dist-enterprise
  [ -f "$page/index.html" ] || { echo "no $page/index.html: build the $edition page first" >&2; exit 1; }
done

out=dist/release
rm -rf "$out"
mkdir -p "$out"
year=$(date +%Y)

for edition in $EDITIONS; do
  case $edition in
    personal) bin=corev; licences="LICENSE THIRD_PARTY_NOTICES.md" ;;
    enterprise) bin=corev-enterprise; licences="LICENSE LICENSE-ENTERPRISE THIRD_PARTY_NOTICES.md" ;;
    *) echo "unknown edition $edition" >&2; exit 1 ;;
  esac
  COREV_BUILD_EDITION=$edition bun run embed
  for t in $TARGETS; do
    os=${t%-*}
    arch=${t#*-}
    [ "$arch" = x64 ] && arch=amd64
    name="${bin}_${os}_${arch}"
    dir="$out/$name"
    mkdir -p "$dir"
    exe=$bin
    [ "$os" = windows ] && exe=$bin.exe
    COREV_BUILD_VERSION=$VERSION COREV_BUILD_EDITION=$edition COREV_BUILD_YEAR=$year \
      bun build src/main.ts --compile --minify --target="bun-$t" --env='COREV_BUILD_*' --outfile "$dir/$exe"
    # shellcheck disable=SC2086
    cp $licences README.md "$dir/"
    files="$exe $licences README.md"
    if [ "$os" = windows ]; then
      # shellcheck disable=SC2086
      (cd "$dir" && zip -q "../$name.zip" $files)
    else
      # shellcheck disable=SC2086
      tar -czf "$out/$name.tar.gz" -C "$dir" $files
    fi
    rm -rf "$dir"
  done
done

# Leave the Personal page embedded, as a source checkout expects.
COREV_BUILD_EDITION=personal bun run embed

(
  cd "$out"
  set -- ./*
  if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi | sed 's#  \./#  #' > checksums.txt
)
cat "$out/checksums.txt"
