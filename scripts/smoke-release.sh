#!/bin/sh
# Unpacks this platform's archives of both editions from a release-build.sh folder and checks
# that each binary reports its edition, can parse code and serves /healthz.
# usage: scripts/smoke-release.sh <dist/release> <os>_<arch>   (e.g. linux_amd64, windows_amd64)
set -eu
dir=$1
plat=$2
tmp=$(mktemp -d)
# Windows holds an .exe open for a moment after it ends; a leftover temp folder is no failure.
trap 'rm -rf "$tmp" 2>/dev/null || { sleep 3; rm -rf "$tmp" || true; }' EXIT
port=4990

for bin in corev corev-enterprise; do
  name=${bin}_$plat
  mkdir -p "$tmp/$name"
  case $plat in
    windows_*)
      exe=$bin.exe
      # PowerShell reads an MSYS path like /tmp/x as \tmp\x on the current drive: hand it Windows paths.
      powershell -NoProfile -Command "Expand-Archive -Path '$(cygpath -w "$dir/$name.zip")' -DestinationPath '$(cygpath -w "$tmp/$name")'"
      ;;
    *)
      exe=$bin
      tar -xzf "$dir/$name.tar.gz" -C "$tmp/$name"
      ;;
  esac
  b=$tmp/$name/$exe

  v=$("$b" --version)
  echo "$v"
  case $v in
    "$bin "*) ;;
    *) echo "expected \"$bin …\" from $exe --version" >&2; exit 1 ;;
  esac
  [ -f "$tmp/$name/LICENSE" ] || { echo "$name has no LICENSE" >&2; exit 1; }
  [ -f "$tmp/$name/THIRD_PARTY_NOTICES.md" ] || { echo "$name has no THIRD_PARTY_NOTICES.md" >&2; exit 1; }
  # The code parser is WebAssembly inside the binary: read a file of each language with it.
  "$b" parser-check
  if [ "$bin" = corev-enterprise ]; then
    [ -f "$tmp/$name/LICENSE-ENTERPRISE" ] || { echo "$name has no LICENSE-ENTERPRISE" >&2; exit 1; }
    # Hex, not base64: Git Bash on Windows rewrites a value starting with "/" as a path for .exe files.
    export COREV_MASTER_KEY="$(openssl rand -hex 32)"
  fi

  COREV_HOME="$tmp/home-$bin" "$b" serve --port=$port &
  pid=$!
  ok=
  for _ in $(seq 1 80); do
    if curl -fs "http://127.0.0.1:$port/healthz"; then ok=1; break; fi
    sleep 0.25
  done
  echo
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  unset COREV_MASTER_KEY
  [ -n "$ok" ] || { echo "$exe serve didn't answer /healthz" >&2; exit 1; }
  port=$((port + 1))
done
echo "both editions run on $plat"
