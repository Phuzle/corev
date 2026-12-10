# Review skills

A skill tells corev's review agents what to look for in one area. It uses the
Agent Skills layout: a folder with a `SKILL.md` and
optional reference files.

```
my-skill/
  SKILL.md
  references/checklist.md
```

Skills come from three places:

- **Built-in**: `src/skills/builtin/<name>/`, embedded in the binary.
- **Tenant library**: added in the UI, uploaded as a zip, or imported from a git URL.
- **Repo**: `.corev/skills/**` and `.claude/skills/**` in the repo under review,
  read from the **base branch** only, so a pull request can't change its own review.
  A repo skill can't replace a built-in or tenant skill of the same name.

Nothing in a skill is executed. Scripts inside a skill folder are only readable text.

## SKILL.md

```markdown
---
name: data-migrations            # kebab-case, same as the folder
description: One sentence on what it checks and when it applies.
kind: review                     # review | language
languages: [sql]                 # optional language ids (src/engine/languages.ts)
paths: ["**/migrations/**"]      # optional globs
agents: [data, correctness]      # optional agent ids; * allowed (lang-*)
default: auto                    # on | off | auto
version: 1
---
## What to look for
## How to report
## Not a finding
## References
```

Only `name` and `description` are required, so a Claude Code skill works as is.
Built-in skills also follow the section layout above (checked by `bun test test/skills`).

## When a skill attaches

- `default: on`: always, for the agents it lists (all agents if `agents` is empty).
- `default: off`: only when picked in the run options.
- `default: auto`: when a changed file is in one of `languages` or matches one of
  `paths`. A skill with neither always attaches.

Globs: `**` spans folders, `*` and `?` stay inside one, `{a,b}` and `[abc]` work, and a
pattern without `/` matches the file name anywhere (`*.sql`). Case is ignored.

Agents get a short index of the attached skills (name and description) and load the
full text with the `read_skill` tool when they need it.

## Adding a built-in skill

1. Create `src/skills/builtin/<name>/SKILL.md` (60–180 lines) and any `references/`.
2. Add eval fixtures in `test/fixtures/skills/<name>/`: two or more cases with seeded
   issues and one clean case. `bun test/skills/make-fixture.ts spec.json` builds them
   from before/after file contents.
3. Run `bun scripts/embed-skills.ts`, then `bun test test/skills`.
