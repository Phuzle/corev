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

- **Built-in**: Phuzle's skills from [Phuzle/corev-skills](https://github.com/Phuzle/corev-skills),
  pinned by tag and checksum in `skills.lock`. `bun run skills` puts that release in
  `src/skills/builtin/` and `scripts/embed-skills.ts` embeds the preinstalled ones.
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

## Adding or changing a built-in skill

Built-in skills live in [Phuzle/corev-skills](https://github.com/Phuzle/corev-skills), with
their eval fixtures; its CONTRIBUTING.md has the rules. To try a change in corev, link
`src/skills/builtin` to your clone:

```sh
bun run skills --link ../corev-skills    # the link and the old folder stay out of git
bun scripts/embed-skills.ts && bun test test/skills
bun test/skills/make-fixture.ts spec.json   # writes into the clone's fixtures/
bun run skills --unlink                  # back to the release in skills.lock
```

A new corev-skills release reaches corev by updating `skills.lock` (tag and the zip's
sha256, printed in the release notes) and running `bun run skills`.

## Names and state

Phuzle's skills keep their bare names (`security`); a skill from any other publisher is
`publisher/name` (`acme/xstate`), so it can never take a built-in's place. A workspace's own
skill can replace a built-in only on purpose: saving under a built-in's name needs `fork: true`.

Whether a skill is on comes from two sets of state, never mixed (`src/skills/market.ts`): the
marketplace's (index.json: status, default_on…) and the workspace's (the `skill_state` table:
enabled, pinned version, source, forked, who changed it). Order: revoked (unless an admin turned
it back on), then a locked policy, then the workspace's choice, then `default_on`.
