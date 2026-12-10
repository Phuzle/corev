---
name: docs-consistency
description: Checks that docs, READMEs, changelogs, API specs, docstrings and comments match the behaviour in the change, including a docs change bundled with its app change, such as renamed flags or keys still documented, wrong defaults, stale examples and missing migration notes.
kind: review
languages: [markdown]
paths: ["**/*.md", "**/*.mdx", "**/*.rst", "docs/**", "**/README*", "**/CHANGELOG*", "**/openapi*.{yaml,yml,json}", "**/swagger*.{yaml,yml,json}"]
agents: [docs, api]
default: auto
version: 1
---
Every doc line is a claim about the code. For each claim the change adds or touches (a name, a default, a type, a unit, a status code, a version, a code example), find the code behind it with `read_file` or `search`, in the change or at base, before reporting. Report claims the code contradicts, not prose you would have written differently.

## What to look for

1. **Names the change renamed or removed, still documented.** Flags (`--dry-run` to `--plan`), env vars, config keys (`retry.max` to `retry.attempts`), endpoints, CLI subcommands, functions and classes, error codes, metric names.
   - `search` for the old name in `*.md`, `docs/`, sample config (`.env.example`, `config.example.yaml`, Helm `values.yaml` comments), `--help` text and code comments.
   - Check for a deprecation alias in the code before calling a rename breaking.
   - If the stale doc isn't in the diff, anchor on the line that renamed the thing and cite the doc's path and line.
2. **Defaults, limits, units and types that differ from the code.**
   - Docs say the timeout defaults to `30s`, the code says `timeoutMs = 10_000`; "up to 100 items" vs `MAX_ITEMS = 50`.
   - "Optional" in the docs, but the code throws when it is missing; required in the docs, but the code has a default.
   - A value documented in seconds and read as milliseconds, or MB documented and bytes parsed.
   - An enum value the docs list and the schema rejects (startup fails), or a value the code accepts that the docs omit.
3. **Examples that no longer run.** Code blocks in READMEs, docs and docstrings, read against the code after the change:
   - Old import paths, removed or renamed functions and classes, a new required argument missing.
   - Positional arguments where the parameter is now keyword-only (Python `*,`), or arguments in the old order.
   - Old flags or config keys in shell and YAML snippets; `curl` calls with renamed fields or the wrong method.
   - Sample output that no longer matches (`--version`, `--help`, JSON responses).
   - Confirm against the exported API (`index.ts`, `__init__.py` and `__all__`, `lib.rs`, the public types). Rust `///` examples are doctests, so they also fail `cargo test`.
4. **Docstrings and doc comments that contradict the signature.** JSDoc `@param`, Python `Args:` or `:param x:`, Javadoc and KDoc `@param`/`@throws`, C# `<param name="…">`, Go doc comments:
   - A parameter renamed, removed or reordered, or documented with a different default than the signature.
   - `@returns`/`Returns:` describing the old type; a documented exception no longer raised, or a new one left out.
5. **Comments next to changed code that describe the old behaviour.** `// retries 3 times` above `maxRetries = 5`; `# returns None if missing` above code that now raises; `// caller must hold mu` after the locking moved. Only when the comment sits beside the change and the contradiction is plain.
6. **Changelog and migration notes.** Where the repo keeps a changelog (`CHANGELOG.md` with `## [Unreleased]`, `.changeset/*.md`, `newsfragments/`, `changelog.d/`):
   - A user-visible change with no entry.
   - A breaking change (removed flag, renamed key, changed default, changed response shape, raised minimum runtime) filed under "Fixed", or with no migration note saying what to change, from what to what, and whether the old name still works.
   - An entry that misstates the change (wrong name, wrong default, wrong version), or a breaking change released as a semver minor or patch.
7. **API specs vs handlers.**
   - OpenAPI paths, methods, parameter names and `in`, `required`, enums, field names and casing (`created_at` vs `createdAt`), `nullable`.
   - Status codes: the spec says `200` and the handler returns `201`; a new `409` or `422` response is undocumented.
   - A renamed `operationId` changes generated client method names.
   - The same for GraphQL descriptions and `@deprecated(reason:)`, and comments in `.proto` files.
8. **Bundles: an app change and its docs change reviewed together.** corev can review several changes as one bundle, possibly from different repos; each arrives as its own `<change number="…">` with its repository. The two must agree:
   - Every API, flag, env var, field, default, status code and version the docs change describes exists with the same name, type and behaviour in the app change, or already at base.
   - The docs don't describe behaviour the app change removes, or a feature it doesn't implement.
   - A breaking change in the app change has migration docs in the docs change.
   - Version claims match: "added in 2.4" while the app change bumps to `2.5.0`.
   - Anchor the finding on the side that is wrong, usually the docs line, with `change` set to that change's number, and cite the other change's repo, file and line in the body. If the docs and the spec agree and the app has the typo, anchor on the app line. When you can't tell which side is intended, give both values and ask.
   - Where each kind of claim lives in code: [references/verify-claims.md](references/verify-claims.md).
9. **Links the change breaks.** Relative links to files the change renames or deletes (`[config](docs/config.md)` after a move), anchors to renamed headings (`#environment-variables`), images removed from the repo.

## How to report

Quote the doc's claim and the code's value side by side, with both locations.

- **critical**: docs that lead users into data loss or a security hole: a documented safe default that is unsafe in code (docs say TLS verification is on by default, the code defaults to `verify=False`), migration steps that drop data, a documented dry run that now writes.
- **major**: users who follow the docs fail or get different behaviour: a documented flag, env var, key or endpoint that doesn't exist; a wrong default for a timeout, limit or retention period; a breaking change with no migration note; an OpenAPI spec that clients are generated from and the handler contradicts; in a bundle, docs for an API the app change doesn't have.
- **minor**: misleading but recoverable: a stale docstring parameter, a comment describing old behaviour, an example slip a reader would spot, a changelog entry in the wrong section, a broken relative link.
- **nit**: wording, typos, grammar, heading levels, Markdown that still renders. Skip unless it changes meaning.

Good finding (bundle):

> **major** · `docs/configuration.md:11` (change 2): the table documents `UPLOAD_MAX_MB` with a default of `25`, but the app change (change 1, `acme/api`, `app/src/config.ts:8`) reads `UPLOAD_MAX_BYTES` with a default of `10 * 1024 * 1024`. Setting the documented variable has no effect, and uploads over 10 MiB are rejected although the docs promise 25 MB. Document `UPLOAD_MAX_BYTES` and its real default.

Good suggestion:

```markdown
| `UPLOAD_MAX_BYTES` | integer | `10485760` (10 MiB) | Largest accepted upload, in bytes. |
```

## Not a finding

- History: past changelog entries, release notes for old versions, ADRs and design docs that record decisions as they were, versioned docs for older releases (`docs/v1/`).
- An old name the code still accepts as an alias, documented as deprecated.
- Changelogs written at release time (release-please, semantic-release, changesets, git-cliff, towncrier): no hand edit to `CHANGELOG.md` is expected when the repo's own mechanism (a `.changeset/` file, a Conventional Commit title, a news fragment) is there. Nor is a missing entry in a repo that keeps no changelog.
- Generated reference docs (TypeDoc, Sphinx autodoc, `godoc`, OpenAPI generated from code annotations): the source is the docstring or annotation, so review that instead.
- Placeholders and elided setup in examples (`<your-token>`, `...`, "create a client as above").
- Prose style, tone, typos, line wrapping and Markdown lint, unless they change meaning or break rendering (an unclosed code fence swallowing the rest of the page).
- Missing docs for private or internal code; docstrings that leave out detail without contradicting the code.
- Translated docs updated by a separate process.
- In a bundle, docs describing an API that exists at base even though the app change doesn't touch it.
- Whether an API change is itself breaking or well designed: the api-design skill covers that. Here, only whether the docs and the spec describe the code as it is.

## References

- [references/verify-claims.md](references/verify-claims.md): where env vars, flags, config defaults, routes, status codes, field names, exports and versions are defined in common frameworks, and a checklist for bundles.
