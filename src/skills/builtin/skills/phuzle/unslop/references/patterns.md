# Slop patterns and plain rewrites

Each entry shows the pattern and what to write instead. When the right rewrite is "delete it", the entry says so.

## Code

**Forwarding wrapper.** A function that adds no name, type or behaviour.

```python
# Slop
def get_user_by_id(user_id):
    return user_repository.get_user_by_id(user_id)

# Rewrite: call user_repository.get_user_by_id directly and delete the wrapper.
```

**One-implementation interface.** `PaymentProcessor` with only `StripePaymentProcessor`, no fake in tests, no second provider planned in the change. Rewrite: use the concrete class; extract the interface when the second implementation or the test double arrives.

**Factory for a plain object.**

```ts
// Slop
class ConfigFactory { static create(port: number, host: string) { return new Config(port, host); } }
// Rewrite
const config = new Config(port, host);
```

**Impossible check.**

```go
// Slop: u was built two lines up and can't be nil.
u := &User{ID: id}
if u == nil {
	return errors.New("failed to create user")
}
// Rewrite: delete the check.
```

**Fallback that hides failure.**

```ts
// Slop: a network error, a 500 and "no orders" all look the same.
try { return await api.listOrders(userId); } catch { return []; }
// Rewrite: let it throw, or handle the one error you expect.
try {
  return await api.listOrders(userId);
} catch (err) {
  if (err instanceof NotFoundError) return [];
  throw err;
}
```

**Type check on a typed internal parameter.**

```python
# Slop
def apply_discount(price: Decimal, pct: Decimal) -> Decimal:
    if not isinstance(price, Decimal):
        raise TypeError("price must be a Decimal")
# Rewrite: delete it, unless price arrives from outside the process (JSON, CSV, a form).
```

**Dead parameter.** `def send(msg, retries=3, verbose=False)` where neither `retries` nor `verbose` is read. Rewrite: remove them and update the callers in the same change.

**Fake-success stub.**

```java
// Slop
public boolean verifySignature(byte[] body, String sig) {
    // TODO: implement verification
    return true;
}
// Rewrite: implement it, or throw new UnsupportedOperationException("signature verification not implemented").
```

**Copy-paste drift.** Diff the copy against its source by eye. Typical leftovers: the old variable in one condition, the old field in an error message, the old metric or log key, the old test fixture name.

```kotlin
// Slop
val width = parseDimension(params["width"]) ?: return badRequest("width is required")
val height = parseDimension(params["height"]) ?: return badRequest("width is required")
// Rewrite
val height = parseDimension(params["height"]) ?: return badRequest("height is required")
```

**Re-implemented helper.** A new `slugify` in `utils/strings.ts` when `lib/slug.ts` exports one. Rewrite: import the existing one; if it lacks a case, extend it there.

**Vague names.**

| Slop | Rewrite |
| --- | --- |
| `data = fetch()` | `invoices = fetch_unpaid_invoices()` |
| `result` | what it holds: `matched_rows`, `exitCode` |
| `handleStuff(e)` | what it handles: `handleUploadComplete(e)` |
| `utils2.ts`, `helpers/misc.py` | a module per topic: `money.ts`, `paths.py` |
| `processData(items)` | the verb that happens: `dedupeByEmail(items)` |
| `flag`, `check`, `temp` | the condition: `isRetry`, `hasSeat`, `pendingWrites` |

**Lying names.** `isValid()` that also writes; `getConfig()` that creates a file; `users` holding one user. Rewrite: rename to what it does (`validateAndSave`), or split the side effect out.

## Comments

| Slop | Rewrite |
| --- | --- |
| `// increment the counter` above `count++` | delete |
| `# Initialize an empty list to store results` | delete |
| `// Loop through each user` | delete |
| `// Updated to use the new client` | delete; put it in the commit message |
| `// Fixed the bug where X happened` | delete; if the fix is subtle, say why the code is like this: `// X happens when the list is empty; see #812` |
| `// This function handles the processing of data` | delete, then rename the function |
| `// IMPORTANT: Do not change this!!!` | say why: `// The API rejects page sizes above 100.` |
| `/** Gets the user. @param id the id @return the user */` | delete, or say something the signature doesn't: `/** Returns null for soft-deleted users. */` |

A comment is worth keeping when it answers a question the code can't: why this value, why this order, what breaks if you change it, where the rule comes from.

A comment that contradicts the code is a bug report, not a style note:

```python
# Amounts are in dollars.
total = sum(line.amount_cents for line in lines) / 100
```

Rewrite: fix whichever side is wrong, and make units part of the name (`total_dollars`, `amount_cents`).

## Docs and READMEs

| Slop | Rewrite |
| --- | --- |
| "In today's fast-paced development world, syncing files is more important than ever." | delete |
| "corev offers a seamless, powerful and robust way to effortlessly review code." | "corev reviews pull requests with your own model key." |
| "It's worth noting that the cache is per workspace." | "The cache is per workspace." |
| "This may potentially help to improve performance in some cases." | "This halves cold-start time on repos over 1 GB." or delete |
| "## 🚀 Getting Started" | "## Install" |
| "**Note:** You **must** set the **token**." | "Set `GITHUB_TOKEN` before running." |
| "Let's dive in!" / "Happy coding!" | delete |
| "In summary, this section covered..." | delete |

Other patterns:

- **Documented features that don't exist.** A flag, endpoint, env var or default in the docs that the code doesn't define, or a default that differs (`--retries` documented as default 5, code says 3). Check the CLI parser, route table or config schema in the same change.
- **Example code that can't run**: wrong import path, a function renamed in this PR, placeholder values with no hint of what goes there.
- **Bullet lists of single words** ("Fast", "Secure", "Simple"). Rewrite as one sentence that says what is fast and how much.
- **One heading per paragraph.** Merge short sections; use headings for things readers search for.

## PR descriptions and commit messages

| Slop | Rewrite |
| --- | --- |
| "This PR aims to enhance the user experience by improving the login flow." | "Login now keeps the return URL, so users land back on the page they came from." |
| A bullet per file: "Updated auth.ts", "Modified login.tsx", "Changed tests" | say what changed and why; the file list is in the diff |
| "Comprehensive refactor of the payment module" | "Move refund logic into `refunds.ts`; no behaviour change." |
| "Fixed various bugs and improved code quality" | one line per bug: "Fix double charge when the webhook retries (#431)." |
| A 40-line summary for a 12-line diff | two or three sentences |
| "✨ feat: add amazing new export feature 🎉" | "feat: export reviews as Markdown" (keep emoji only if the repo's convention uses them) |

A good PR description says what changed for users or callers, why, what was tested, and anything a reviewer should look at closely. Nothing else.
