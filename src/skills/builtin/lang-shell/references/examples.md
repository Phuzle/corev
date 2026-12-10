# Shell and Makefile edge cases: before and after

## `set -e` gaps

```bash
#!/usr/bin/env bash
set -euo pipefail

# Before: `local` succeeds, so a failing git command leaves sha empty and the script carries on.
tag_release() {
  local sha=$(git rev-parse --verify "$1")
  git tag "v$2" "$sha"
}

# After
tag_release() {
  local sha
  sha=$(git rev-parse --verify "$1")
  git tag "v$2" "$sha"
}

# Before: set -e is off inside deploy because it is called from `if`; a failed build still deploys.
if deploy; then echo "deployed"; fi

# After: call it plainly and let set -e stop the script, or check each step inside deploy.
deploy
echo "deployed"
```

## Pipelines and subshells

```bash
# Before: the while loop runs in a subshell; failed stays 0 after the loop.
failed=0
kubectl get pods -o name | while read -r pod; do
  check "$pod" || failed=$((failed + 1))
done
[ "$failed" -eq 0 ]

# After (bash): the loop runs in the current shell.
failed=0
while read -r pod; do
  check "$pod" || failed=$((failed + 1))
done < <(kubectl get pods -o name)
[ "$failed" -eq 0 ]
```

## Temp files and cleanup

```bash
# Before: fixed path, shared by concurrent runs, never removed on failure.
curl -o /tmp/bundle.tgz "$URL"
tar -xzf /tmp/bundle.tgz -C "$DEST"

# After
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/bundle.tgz" "$URL"
tar -xzf "$tmp/bundle.tgz" -C "${DEST:?}"
```

## Portable `sed -i`

```bash
# Before: GNU only; BSD sed reads 's/.../' as the backup suffix and fails.
sed -i 's/^version=.*/version=2.0/' config.ini

# After: works with GNU and BSD sed.
sed -i.bak 's/^version=.*/version=2.0/' config.ini && rm config.ini.bak
```

## POSIX sh entrypoint

```sh
#!/bin/sh
# Before: [[ ]] and == are bashisms; dash fails with "[[: not found".
if [[ "$1" == "migrate" ]]; then

# After
if [ "$1" = "migrate" ]; then
```

## Makefile recipes

```make
# Before: `cd build` runs in its own shell; cmake runs in the repo root.
# $f is make's variable f (empty), not the shell loop variable.
build:
	mkdir -p build
	cd build
	cmake ..
	for f in proto/*.proto; do protoc --go_out=. $f; done

# After
.PHONY: build
build:
	mkdir -p build
	cd build && cmake ..
	for f in proto/*.proto; do protoc --go_out=. "$$f"; done
```
