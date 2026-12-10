# How corev's review comments should read

A corev finding has a `title`, a `body`, an optional `suggestion`, and a severity and category. The author reads it next to the line it is anchored to, so it doesn't need to describe the code they're looking at. It needs to say what is wrong, when it goes wrong, and what to change.

## Checks the verify step runs on each finding

1. Does the title name a defect? "Unbounded query on `/events`" passes. "Performance concern", "Potential issue", "Suggestion" and "Consider X" fail.
2. Does the body name a concrete trigger: an input, a sequence of events, a load level, a state? If not, either add one or drop the finding.
3. Does the body say how to fix it? One sentence is enough.
4. Is there praise, a verdict, a thank-you or a sign-off? Remove it.
5. Does the first sentence restate the diff ("This PR adds...", "Here the function now...")? Remove it.
6. More than one qualifier (might, may, could, potentially, possibly, seems)? Keep one at most, or verify and remove all of them.
7. Is it generic advice that would fit any PR? Drop it.
8. Is the body longer than four sentences, or does it use headings, bullets or bold? Cut it down.
9. Is the suggestion a drop-in replacement for exactly the anchored lines, with the original indentation and no fences or explanatory comments? If not, empty it.
10. Does the severity match the impact described? A nit with "this will corrupt data" in the body, or a critical about naming, is wrong.

## Before and after

**Bug**

> Before. Title: "Potential null pointer issue". Body: "It looks like `session` could potentially be null here in some cases, which might lead to an error. You may want to consider adding a null check to make the code more robust."
>
> After. Title: "`session` is null for API-key requests". Body: "`requireUser` returns early without setting `req.session` when the request uses an API key, so `session.userId` on line 42 throws and the endpoint returns 500 for every API-key client. Read the user from `req.auth` instead, which both paths set."

**Security**

> Before. Title: "Security consideration". Body: "Great job adding the export feature! However, it's important to ensure proper security practices are followed. Consider validating user input to prevent potential security vulnerabilities such as path traversal."
>
> After. Title: "Path traversal in export filename". Body: "`name` comes from the query string and is joined into the output path unchecked, so `?name=../../etc/cron.d/x` writes outside the export directory. Reject names containing `/` or `..`, or use `path.basename(name)`."

**Performance**

> Before. Title: "Performance could be improved". Body: "This loop makes a database call on each iteration, which could potentially lead to performance issues at scale. Consider optimizing this by batching the queries. This would make the code more efficient and scalable."
>
> After. Title: "One query per order in the list view". Body: "`order.customer` loads lazily inside the loop, so a page of 200 orders runs 201 queries. Add `select_related(\"customer\")` to the queryset on line 18."

**Tests**

> Before. Title: "Missing tests". Body: "It would be good to add more tests to ensure this functionality works correctly and to improve coverage."
>
> After. Title: "No test for the empty-cart path". Body: "The new early return on line 27 skips tax calculation when the cart is empty, and no test covers it; a regression would charge tax on zero. Add a case that checks `checkout([])` returns a total of 0."

Or drop it: if the missing test isn't tied to a specific risk in the change, it isn't a finding.

**Style (kept short and marked nit)**

> Before. Title: "Naming convention suggestion". Body: "The variable name `d` is not very descriptive. Using more descriptive variable names improves readability and maintainability. Consider renaming it to something more meaningful like `durationInMilliseconds` or similar."
>
> After. Title: "`d` holds seconds, not a date". Body: "`d` is a timeout in seconds used 40 lines later next to `Date` values. Rename it `timeoutSec`."

**Restating the diff (drop)**

> "This change introduces a new `RetryPolicy` class that encapsulates retry logic, which is a good separation of concerns. The class takes a max attempts parameter and a backoff strategy."

Nothing is wrong, so there is no finding. Delete it.

## Suggestions

The `suggestion` field replaces the anchored lines exactly. Good:

```go
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit upload %s: %w", id, err)
	}
```

Bad: a suggestion that adds `// Fixed: now wraps the error` above the code, changes lines outside the anchor, wraps the code in fences, or loses the file's indentation.

## Summary field

Two to five sentences for the author: the overall risk and the most important things to fix, in order. No headings, no verdict ("LGTM", "approve", "needs work"), no list of every finding, no praise. If there are no findings, one sentence saying what was checked is enough.
