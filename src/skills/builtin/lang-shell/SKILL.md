---
name: lang-shell
description: Shell script and Makefile bugs, such as unquoted expansions, set -e and pipefail gaps, unchecked cd and curl, bashisms under /bin/sh, subshell variable loss, unsafe temp files and eval, GNU vs BSD tool differences, leaked secrets, and Makefile tab, $$ and per-line shell traps.
kind: language
languages: [shell]
default: auto
version: 1
---
Read the shebang first: `#!/bin/sh` is POSIX sh (dash on Debian and Ubuntu, BusyBox ash on Alpine), `#!/usr/bin/env bash` allows bashisms, and zsh has different splitting rules. Note where the script runs (CI on Linux, developer Macs, a container) before reporting portability. Cite ShellCheck codes where they apply.

## What to look for

1. **Unquoted expansions** (SC2086, SC2046).
   - `$var`, `$(cmd)` and `${arr[@]}` unquoted are split on whitespace and glob-expanded: paths with spaces break, a `*` in a value expands to files.
   - `rm -rf $DIR/` or `rm -rf "$DIR/"*` with `DIR` empty or unset deletes from `/` (SC2115). Use `"${DIR:?}"`, which aborts when it is empty.
   - `[ $x = y ]` with `x` empty becomes `[ = y ]` ("unary operator expected"); `[ -n $x ]` is always true when `x` is empty (SC2070). Quote, or use `[[ ]]` in bash.
   - `$*` or unquoted `$@` re-split arguments (SC2048, SC2068): forward them with `"$@"`.
   - Inside `[[ ]]` the right side of `==` and `!=` is a glob pattern unless quoted: `[[ $a == $b ]]` matches `b='*'`.
2. **Error handling.**
   - No `set -euo pipefail` (bash) or `set -eu` (sh) in a script that runs several dependent steps: a failed build step is followed by the deploy step. `set -o pipefail` is not in older `dash`, which rejects it under `#!/bin/sh`.
   - `set -e` is ignored inside a function called from `if`, `while`, `&&`, `||` or `!`: the whole function body then runs without it.
   - `local x=$(cmd)`, `export x=$(cmd)` and `readonly x=$(cmd)` return the status of `local`, so the failure of `cmd` is lost (SC2155). Declare first, then assign.
   - `((count++))` when `count` is 0 returns status 1, which kills a `set -e` script on bash 4.1+. Use `count=$((count + 1))`.
   - `grep` exits 1 when nothing matches: under `set -e` with `pipefail`, `grep pattern file | wc -l` aborts. Add `|| true` where no match is fine.
   - `cd "$dir"` without `|| exit` (SC2164) when `set -e` is off: later commands run in the wrong directory.
   - `$?` read after another command (an `echo`, a `[ ]` test) reports that command's status. Test the command directly: `if ! cmd; then` (SC2181).
   - `A && B || C` is not if/else: `C` also runs when `B` fails (SC2015).
3. **POSIX sh vs bash.** Under `#!/bin/sh`: `[[ ]]`, arrays, `==` in `[ ]`, `function name {`, `source`, `$'...'`, `{1..5}`, `<<<` and `<(...)` are bash or zsh features (ShellCheck SC3xxx). Change the shebang to bash or rewrite in POSIX. macOS ships bash 3.2: no `declare -A`, `mapfile`/`readarray`, or `${var,,}`.
4. **Input and loops.**
   - `read` without `-r` mangles backslashes (SC2162); `IFS= read -r line` keeps leading spaces.
   - `cmd | while read -r line; do count=$((count + 1)); done` runs the loop in a subshell, so `count` is unchanged afterwards (SC2030, SC2031). Use `done < <(cmd)` in bash, or `done < file`. `set -e` never sees a failure inside `<(cmd)`, so a CI check that reads from one can pass on a failed `cmd`: validate inputs first, or capture with `out=$(cmd)`, which does fail.
   - `for f in $(ls *.txt)` (SC2045) and `for f in $(find . -name '*.log')` (SC2044) break on spaces and newlines in names. Use a glob (`for f in ./*.txt`), `find ... -exec`, or `find ... -print0 | xargs -0`.
   - `echo -e` and `echo -n` differ between shells (and `echo "$var"` misbehaves when `var` starts with `-`): use `printf '%s\n' "$var"`. Never put variables in the `printf` format string (SC2059).
   - Arithmetic on values with leading zeros: `$((08))` and `$((09))` fail with "value too great for base" (bash treats them as octal), which bites `date +%m` and `%d` output. Use `$((10#$month))`.
   - `[[ $a > $b ]]` and `[ "$a" \> "$b" ]` compare strings (`"10" < "9"`); unescaped `[ $a > $b ]` redirects into a file named `$b` (SC2071). Use `-gt` or `(( a > b ))`.
5. **Temp files, cleanup and eval.**
   - Fixed or predictable temp paths (`/tmp/build.$$`, `/tmp/out.txt`): collisions between runs and symlink attacks. Use `tmp=$(mktemp)` or `mktemp -d`.
   - No `trap 'rm -rf "$tmp"' EXIT` after creating temp files or starting background processes: failures leave them behind.
   - `eval "$input"`, `eval "cmd $args"` or `bash -c "$var"` on anything user- or file-controlled: command injection. Build an array and run `"${args[@]}"`.
6. **Network.**
   - `curl` without `-f`/`--fail` (or `--fail-with-body`, curl 7.76+) exits 0 on HTTP 404 and 500, so an error page is saved as the artifact or piped onward. `wget` already fails on HTTP errors.
   - `curl ... | bash` or `| sh`: runs whatever arrives, including a truncated download, with no checksum or signature check. Download, verify the hash, then run.
7. **GNU vs BSD (macOS) tools.**
   - `sed -i 's/a/b/' f` is GNU; BSD needs `sed -i '' ...`. `sed -i.bak ... && rm f.bak` works on both.
   - `date -d '1 day ago'` is GNU-only (BSD: `date -v-1d`); `stat -c` vs `stat -f`; `grep -P` is missing from BSD grep; `readlink -f` is missing on older macOS; `base64 -d` vs `-D` on older macOS.
   - GNU `xargs` runs the command once even with empty input (`... | xargs rm` then fails or misbehaves); add `-r`, or `find ... -delete`/`-exec`.
8. **Secrets and output.**
   - Secrets as command arguments (`docker login -p "$PASS"`, `--token "$TOKEN"`) are visible to other users in `ps` and `/proc/*/cmdline`, and land in logs when commands are echoed. Pass them via stdin (`docker login --password-stdin`), a file, or an environment variable the tool reads.
   - `set -x` with secrets in scope prints every expanded command, token included. Turn it off around them (`set +x`).
   - Unquoted heredoc delimiters (`<<EOF`) expand `$var`, `$(cmd)` and backticks while writing a script or config. Use `<<'EOF'` when the text must stay literal; with `ssh host <<EOF` the expansion happens locally (SC2087).
9. **Sourcing and line endings.**
   - `exit` in a file meant to be sourced (`. ./env.sh`, `.envrc`) closes the caller's shell; use `return`.
   - CRLF line endings: `/bin/bash^M: bad interpreter` or `$'\r': command not found` (SC1017). Add `*.sh text eol=lf` to `.gitattributes`.
10. **Makefiles.**
   - Recipe lines must start with a tab ("missing separator. Stop.").
   - Each recipe line runs in its own shell: `cd build` on one line does not affect the next. Join with `&&`, or use `.ONESHELL:` (GNU make 3.82+; macOS ships 3.81).
   - `$` belongs to make: a shell variable or loop variable needs `$$` (`for f in *.proto; do protoc $$f; done`). `$HOME` in a recipe is make's `$H` followed by `OME`.
   - Targets that are not files (`test`, `build`, `clean`, `deploy`) without `.PHONY`: a file or directory with that name makes `make test` report "up to date" and do nothing.
   - A `-` prefix (`-rm -rf dist`, `-npm test`) ignores the failure; on a test or deploy step that hides real errors.
   - Recipes run with `/bin/sh` unless `SHELL := /bin/bash` is set, so bashisms and `pipefail` don't apply; a pipeline's status is its last command's.

## How to report

- **critical**: destroys data or ships broken output: `rm -rf "$DIR/"` with a possibly empty `DIR`, `eval` on input, `curl | bash` from a mutable URL, a deploy that continues after a failed build because `set -e` is missing or masked.
- **major**: fails on realistic input or machines: unquoted paths that will contain spaces, `curl` without `--fail` feeding later steps, `local x=$(cmd)` hiding a failure, bashisms under `#!/bin/sh` on Debian images, `sed -i` in a script developers run on macOS, a secret printed by `set -x`.
- **minor**: correct today but fragile: unquoted variables that are always simple tokens, `read` without `-r` on input that has no backslashes, a missing `.PHONY` with no clashing file.
- **nit**: style (`$(...)` over backticks, `[[ ]]` over `[ ]` in bash). Skip.

Good finding:

> **critical** · `scripts/clean-release.sh:14`: `rm -rf "$RELEASE_DIR/"*` runs with `RELEASE_DIR` taken from the CI environment. When the variable is empty (a renamed secret, a local run), it expands to `rm -rf /*`. Use `rm -rf "${RELEASE_DIR:?}/"*` so the script stops instead (ShellCheck SC2115).

Good suggestion (status kept and the download checked):

```bash
local version
version=$(git describe --tags --abbrev=0) # under set -e, a failure now stops the script
curl -fsSL -o "$tmp/app.tgz" "https://releases.example.com/app-${version}.tgz"
```

## Not a finding

- Unquoted `$#`, `$?`, `$$`, and variables inside `$(( ))`; unquoted values on the right of an assignment (`x=$y`) or in `case $x in`; the left side of `[[ ]]`.
- Deliberate splitting of a flag list (`$CFLAGS`, `$EXTRA_ARGS`) with a comment or `# shellcheck disable=SC2086`; arrays are better but this is not a bug.
- Bashisms in scripts whose shebang is bash or zsh; `.bashrc`, `.zshrc` and other interactive files (they must not `set -e`).
- zsh scripts: unquoted `$var` is not word-split or globbed unless `SH_WORD_SPLIT` or `GLOB_SUBST` is set. ShellCheck doesn't support zsh.
- Missing `set -e` in a script that checks every status explicitly, or in a library meant to be sourced.
- `cd` without `|| exit` under `set -e`, or in a subshell `( cd dir && make )`.
- GNU-only flags in scripts that only run in a known Linux container or CI image.
- SC1090/SC1091 ("can't follow non-constant source") and other ShellCheck info-level notes.

## References

- [references/examples.md](references/examples.md): before/after for `set -e` gaps, pipelines and subshells, temp files with `trap`, portable `sed -i`, and Makefile recipes.
