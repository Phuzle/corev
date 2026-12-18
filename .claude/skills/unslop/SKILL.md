---
name: unslop
description: Write plain, short, specific code and prose. Use when writing or editing code, comments, docs, commit messages or PR text in this repo, and when writing corev's review prompts, built-in skills, and the review comments they produce.
---
# Unslop

corev's voice is short, plain and direct: say what a thing does and for whom, then stop. `README.md` and the system prompt in `src/review.ts` are the reference. Before finishing a change, reread what you wrote and cut anything a reader wouldn't miss.

## Code

- Call the function you need. Don't add a wrapper that only forwards its arguments, an interface with one implementation, or a factory for a plain object. Add the layer when the second caller or the test seam arrives.
- Use what the repo has. Look in `src/` (`exec.ts`, `diff.ts`, `config.ts`, `providers/`) and `web/src/` before writing a new helper.
- Validate at the boundary (request bodies, provider API responses, CLI args, config files), then trust the types. Don't null-check a value you just built.
- Don't catch an error to return `[]`, `null` or a default. Let it throw, or handle the one case you expect and rethrow the rest.
- Delete parameters, imports, options and branches nobody uses. No commented-out code, no `TODO` stubs that return fake success.
- Check an API against the installed version (`bun.lock`, the package's types) before calling it. Don't guess option names.
- After copying a block, reread every identifier in the copy.
- Name things for what they hold or do: `pendingReviews`, `postComment`, `isRetry`. Not `data`, `result`, `handleStuff`, `utils2`. Short names are fine in short scopes (`i`, `err`, `res`).

## Comments

Write a comment only when it says something the code can't: why this value, why this order, what breaks if it changes, where a rule comes from.

| Before | After |
| --- | --- |
| `// Loop through the findings` | delete |
| `// Updated to use the new provider API` | delete; say it in the commit message |
| `// IMPORTANT: do not change this!` | `// GitHub rejects comment bodies over 65,536 characters.` |
| `/** Gets the workspace. @param id the id */` | delete, or `/** Returns null after the workspace is removed. */` |

A comment that disagrees with the code is a bug. Fix one of them in the same change.

## Docs, commit messages and PR text

- Lead with what it does. No openers ("This PR aims to", "In today's...") and no closers ("In conclusion", "Happy coding").
- No marketing words: seamless, robust, powerful, blazing-fast, effortless, leverage, unlock. Write the fact behind them: what is fast, and how fast.
- No emoji. Bold only the term a bullet defines, as in the README's feature list.
- One qualifier at most, and only when the doubt is real.
- Document only the flags, routes and settings the code has. Check the parser or route before writing about one.
- Commits follow the repo's style: `feat(providers): ...`, `fix: ...`, `test: ...`, a lower-case summary under about 70 characters, then why in the body if it isn't obvious.
- PR text says what changed for users, why, how it was tested, and what to look at closely. Not a list of files.

| Before | After |
| --- | --- |
| "This PR aims to enhance the review experience by improving comment handling." | "Keep edited finding text when a review is re-run." |
| "Added comprehensive, robust error handling to the GitLab provider 🚀" | "fix(gitlab): retry 502s from the merge request API, up to 3 times" |
| "It's worth noting that workspaces may potentially be isolated." | "Each workspace has its own keys, sign-ins and history." |
| "corev offers a powerful, seamless way to effortlessly review code." | "corev reviews pull requests with your own model key." |

## corev's prompts, skills and review comments

corev's findings follow the same rules. The built-in `unslop` review skill (`unslop` in Phuzle/corev-skills) checks them in the verify step, so a prompt or skill change that makes findings wordier fails there.

- Title names the defect: "Retry loop never waits between attempts", not "Potential issue with retries".
- Body: what breaks, the input or sequence where it breaks, and the fix, in two to four sentences.
- No praise, no "consider", no restating the diff, no generic advice ("add tests", "follow best practices"), no stacked hedges, no headings or bullets in a short body.
- Suggestions are code only: the replacement lines, without a comment announcing the fix.
- Prompts and skills: short imperative sentences, most important first, with a concrete example wherever the model tends to go wrong. Cut sentences that don't change what the model does.

Before: "**Potential issue:** It seems this might not handle null input, which could potentially cause unexpected behavior. Consider adding a check. Great work overall!"

After: "`parseHeader` reads `raw.length` before the null check on line 31. A request without `X-Tenant` throws and returns 500. Move the check above line 28."

## Last pass

Read the change once more and delete: sentences that restate the line above, comments that restate code, adjectives that carry no fact, and any summary longer than what it summarizes.
