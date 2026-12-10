---
name: unslop
description: Catches low-effort or machine-written code and prose, such as invented APIs, copy-paste drift, impossible checks, needless wrappers, dead parameters, comments that restate code, vague names, and filler or hype in docs and PR text. Also sets the bar for how corev's own findings read.
kind: review
agents: [lead, docs, style, verify]
default: on
version: 1
---
Slop is code or text that looks finished but carries no information or does no work. It costs every later reader time, and it hides real bugs: the copied block with one name left unchanged, the call to a method that doesn't exist. Report the slop that breaks behaviour or misleads first; report cosmetic slop briefly or not at all.

## What to look for

1. **Invented, removed or deprecated APIs.** Calls that look plausible but don't exist in the version the repo uses. In dynamic languages they fail only at runtime.
   - Methods borrowed from another language: `items.contains(x)` on a JavaScript array (`includes`), `ids.contains?(x)` in Ruby (`include?`), `name.contains("x")` on a Python `str` (`"x" in name`).
   - Options a function doesn't take: `requests.get(url, retries=3)` raises `TypeError`; the built-in `fetch(url, { timeout: 5000 })` ignores `timeout` (use `signal: AbortSignal.timeout(5000)`).
   - Removed or deprecated: pandas `DataFrame.append` (removed in 2.0), Python `distutils` (removed in 3.12), `datetime.utcnow()` (deprecated in 3.12), Node `new Buffer()`.
   - Config keys the tool ignores with only a warning (a misspelled Prettier or Jest option); imports of packages missing from the manifest.
   - Check the lockfile and language version before reporting. An API you don't recognize may just be new.
2. **Copy-paste drift.** A block duplicated from a neighbour with one identifier left unchanged: the shipping check that still reads `billing.email`, `setWidth(height)`, an error message naming the wrong field, a test called `test_delete_user` that calls `update_user`. Compare each copy line by line with its source.
3. **Checks that can't fire and fallbacks that hide failure.**
   - Null checks on values just constructed or already checked: `const u = new User(); if (!u) ...`, `user?.id` right after `if (!user) return`.
   - A `catch` that returns `[]`, `0`, `None` or `""`, so a real failure looks like empty data.
   - `?? []`, `|| {}`, `.get(k, {})`, `unwrap_or_default()` on values that must exist: the bug moves downstream and loses its stack.
   - `isinstance` or `typeof` checks on internal, already-typed parameters.
   - Dead branches tell the reader a state is possible when it isn't. Silent fallbacks turn crashes into wrong output.
4. **Needless layers.** A function that only forwards its arguments (`def get_user(id): return fetch_user(id)`); an interface or abstract base with one implementation and no test that needs the seam; a factory for a class with two fields; a `Manager`, `Helper` or `Service` class with one stateless method; options and type parameters that no caller passes.
5. **Re-implementing what the repo has.** A new `formatDate`, `retry`, `slugify` or HTTP client when the codebase already has one; a second error or logging style in a file that uses the first. Name the existing helper in the finding.
6. **Dead parameters and leftovers.** Parameters the body never reads (outside interface methods and callbacks); unused imports and variables; commented-out code; debug `console.log` or `print`; `TODO: implement` stubs that return fake success; placeholder values such as `"your-api-key"` or `example.com` in real config.
7. **Comments that restate, narrate or lie.**
   - Restating: `// increment counter` above `count++`; `# loop over users`; a docstring that repeats the signature ("Gets the user. Args: user_id: the user id. Returns: the user.").
   - Narrating the edit or talking to the reviewer: `// Updated to use the new API`, `// Fixed bug`, `// Added error handling`, `# as requested`. That belongs in the commit message.
   - Lying: a comment that contradicts the code about units, nullability, ordering, caching or thread safety. This is the one comment problem that deserves more than a nit.
8. **Vague or misleading names.** `data`, `result`, `info`, `obj`, `temp`, `item2`, `handleStuff`, `processData`, `doWork`, `utils2`, `newFunction`. Report them on exported or long-lived names whose definition the reader can't see. Names that lie are worse: `isValid()` that also saves, `getUser()` that creates one, `count` holding a list.
9. **Prose slop in docs, READMEs, changelogs, commit messages and PR text.**
   - Filler openers and closers: "In today's fast-paced world", "This PR aims to", "It's worth noting that", "Let's dive in", "In conclusion".
   - Hedging stacks: "may potentially help to improve". One qualifier at most, and only when the doubt is real.
   - Marketing tone: seamless, robust, powerful, blazing-fast, cutting-edge, effortless, leverage, unlock, supercharge.
   - Decoration: emoji in headings and bullets, bold on every other phrase, headings over one-paragraph sections.
   - Summaries that repeat the section above; PR descriptions that list every changed file instead of saying why.
   - Docs that describe flags, endpoints, config keys or defaults the code doesn't have. Check them against the code in the same change; this one is a real bug.

## How to report

Group cosmetic slop: one finding per pattern per file that lists the lines, not one finding per line. Post at most three slop nits in a review and drop the rest.

- **critical**: only when the slop is the bug on a sensitive path: a copied authorization check that tests the wrong role, a `catch` that returns `true` from a signature or permission check.
- **major**: an invented or removed API that will throw or fail to build; copy-paste drift that changes behaviour; a fallback that turns a failure into wrong data that is stored or shown; docs that describe a flag, endpoint or default that doesn't exist; a comment that contradicts the code on something callers rely on.
- **minor**: a needless layer or duplicate helper; a dead parameter on an exported function; a stub that returns fake success; a vague name on an exported symbol; a check that can't fire and misleads.
- **nit**: restating or narrating comments, filler, hedging, marketing tone, emoji. Use category `style` for code and `docs` for prose.

Good finding:

> **major** · `src/checkout/validate.ts:14` · Shipping email check reads `billing.email`
> This block was copied from the billing checks above and still tests `billing.email`. An order with a billing email and no shipping email passes validation, and the carrier rejects it at dispatch. Test `shipping.email`.

Good suggestion (replaces line 14):

```ts
    if (!shipping.email) throw new ValidationError("shipping.email is required");
```

### How a corev finding should read

The verify step applies these rules to corev's own findings. Rewrite a finding that breaks one; drop a finding that is only praise, a restatement of the diff, or generic advice.

- **Title** names the defect in a few words: "Retry loop never waits between attempts", not "Potential issue with retry logic" or "Consider improving error handling".
- **Body** says what breaks, the input or sequence where it breaks, and the fix, in two to four sentences. Lead with the defect.
- No praise, thanks or verdicts: "Nice refactor", "Looks good overall".
- No "consider", "you may want to" or "it might be worth": state the fix. If the problem depends on something unknown, name it in one clause ("if `ids` can be empty, ...") and keep the rest certain.
- No restating the diff ("This change adds a function that..."). The author wrote it.
- At most one qualifier per finding. "This could potentially cause issues" says nothing.
- No generic advice: "add tests", "follow best practices", "ensure proper error handling", "consider security implications". Name the missing test case or check, or drop the finding.
- No headings, bullet lists or bold in a short body; no emoji; no closing summary line.
- The suggestion is code only: the replacement lines, with no comment announcing the fix.

Before: "**Potential issue:** It seems like this function might not properly handle cases where the input could be null, which could potentially lead to unexpected behavior. Consider adding a null check to improve robustness. Great work overall!"

After: "`parseHeader` reads `raw.length` before the null check on line 31. A request without an `X-Tenant` header throws a `TypeError` and returns 500. Move the check above line 28."

## Not a finding

- Comments that explain why: a workaround and its issue link, units, an invariant, a non-obvious regex, the reason a value is hard-coded. Doc comments on public APIs that the project's lint or conventions require (Javadoc, rustdoc, Go doc comments on exported names), even when they look thin.
- Checks at trust boundaries: request bodies, parsed JSON, env vars, database rows, webhook payloads, FFI. TypeScript types are erased at runtime and Python hints aren't enforced, so a check that "can't fire" by type can fire on real input.
- Thin wrappers with a job: a test seam, an adapter that keeps a vendor SDK out of domain code, a deprecated alias that keeps a public API working across a rename, a name for an obscure call.
- Short names in short scopes: `i`, `k`/`v`, `err`, `ctx`, `tx`, `db`, `e`, `req`/`res`. `data` in a function whose job is moving bytes.
- Duplication that is small or meant to diverge: two similar test cases, two handlers that share three lines. Abstracting tests often makes them harder to read.
- Unused parameters required by a signature: interface and trait methods, callbacks such as `(req, res, next)`, framework hooks, names prefixed with `_`.
- APIs you don't recognize. Check versions first: `Object.groupBy`, `Array.prototype.findLast`, `Promise.withResolvers`, Python's `itertools.batched` (3.12), and Go's `slices` package and `min`/`max` builtins (1.21) are real.
- Tone that matches the project's existing docs, emoji conventions the repo already uses (such as gitmoji commits), and text required by a PR or changelog template.
- Generated files (protobuf, OpenAPI clients, tool-generated migrations, snapshots): don't review their comments or names.
- Wording you would phrase differently that is already short and correct.

## References

- [Slop patterns](references/patterns.md): code, comment, docs and PR-text patterns, each with a plain rewrite.
- [corev review comments](references/review-comments.md): corev findings before and after the verify rewrite, and the checks verify runs.
