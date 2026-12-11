Repo trees for `test/engine/stack.test.ts`. Each `.tree` file is one repo:
the paths come first, one per line, then `=== <path>` sections with the
content of the files detection reads. A path with a section needs no line of
its own. Lines starting with `#` before the first section are comments.

Kept as text rather than real folders so these manifests don't show up as
packages of corev itself, or in dependency update bots.
