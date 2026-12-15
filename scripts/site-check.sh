#!/bin/sh
# Checks a running site image (site/Dockerfile): pages, install scripts, the /download redirects and
# what they refuse, a 404, and the old-address redirect.
# usage: scripts/site-check.sh <base, e.g. http://127.0.0.1:8080> <site host> <an old host>
set -eu
BASE=$1
SITE_HOST=$2
OLD_HOST=$3
REL=https://github.com/phuzle/corev/releases
fail=0

# expect <path> <status> [location] [host]
expect() {
  out=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H "Host: ${4:-$SITE_HOST}" "$BASE$1")
  code=${out%% *}
  loc=${out#* }
  if [ "$code" != "$2" ] || { [ -n "${3:-}" ] && [ "$loc" != "$3" ]; }; then
    echo "FAIL $1 (host ${4:-$SITE_HOST}): got $code $loc, want $2 ${3:-}"
    fail=1
  else
    echo "ok   $1 -> $code ${3:-}"
  fi
}

expect /healthz 200
expect / 200
expect /docs/ 200
expect /docs/enterprise/ 200
expect /skills/ 200
expect /skills/concurrency/ 200
expect /install 200
expect /install.sh 200
expect /install.ps1 200
expect /sitemap.xml 200
expect /download/latest/corev_linux_amd64.tar.gz 302 "$REL/latest/download/corev_linux_amd64.tar.gz"
expect /download/latest/corev-enterprise_windows_amd64.zip 302 "$REL/latest/download/corev-enterprise_windows_amd64.zip"
expect /download/latest/checksums.txt 302 "$REL/latest/download/checksums.txt"
expect /download/v1.2.3/corev_darwin_arm64.tar.gz 302 "$REL/download/v1.2.3/corev_darwin_arm64.tar.gz"
expect /download/v1.2.3-rc.1/checksums.txt 302 "$REL/download/v1.2.3-rc.1/checksums.txt"
expect /download/latest/evil.sh 404
expect /download/latest/corev_windows_amd64.tar.gz 404
expect /download/v1.2/corev_linux_amd64.tar.gz 404
expect "/download/v1.2.3/..%2F..%2Fevil/corev_linux_amd64.tar.gz" 404
expect /download/latest/https:%2F%2Fevil.example 404
expect /no-such-page 404
expect /docs/install 301 "$BASE/docs/install/"
expect /docs/install/ 200 "" "$OLD_HOST.unknown"
expect /docs/install/?x=1 301 "https://$SITE_HOST/docs/install/?x=1" "$OLD_HOST"

curl -fs -H "Host: $SITE_HOST" "$BASE/install" | head -n 1 | grep -q '^#!/bin/sh' || { echo "FAIL /install is not the install script"; fail=1; }
curl -s -H "Host: $SITE_HOST" "$BASE/no-such-page" | grep -q '<div id="root">' || { echo "FAIL the 404 page is not the site's"; fail=1; }
[ $fail = 0 ] && echo "site checks passed"
exit $fail
