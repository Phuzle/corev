---
name: error-handling
description: Finds errors that are swallowed, over-caught or stripped of their cause, internals leaked to users, partial failures, missing cleanup, bad retries and timeouts, unhandled rejections, and language traps such as Go err shadowing, Rust unwrap in libraries and shell set -e gaps.
kind: review
languages: [typescript, javascript, python, go, rust, java, kotlin, csharp, c, cpp, ruby, php, swift, shell]
agents: [correctness]
default: auto
version: 1
---
For every error path the change adds or touches, answer three questions: who finds out that the operation failed, what do they learn, and what state is left behind? A finding names a concrete failure (a timeout, a constraint violation, a missing file) and says what happens next.

## What to look for

1. **Swallowed errors.** The failure is caught and the code carries on as if it worked.
   - Empty or log-only handlers on a path that must succeed: `catch (e) { console.error(e) }`, `except Exception: pass`, `rescue => e; nil`, `catch (Exception e) { e.printStackTrace(); }`, `.catch(() => {})`, Swift `try?`.
   - Go: `_ = store.Save(x)`, `n, _ := strconv.Atoi(s)` with the zero value then trusted, unchecked `rows.Err()`, unchecked `Close()` on a file that was written.
   - A failure turned into a normal-looking value: `return null`, `[]`, `false` or `0` that callers read as "not found" or "empty"; HTTP 200 with the error inside the body.
   - A loop that `continue`s past failures and then reports success for the whole batch.
2. **Catching too much.** A broad catch around a large block also catches programming errors and reports them as something else.
   - Bare `except:` (also catches `KeyboardInterrupt` and `SystemExit`), `catch (Throwable t)`, Ruby `rescue Exception` (catches signals and `exit`).
   - A `TypeError` or `NullPointerException` from a bug reported as "invalid input" or "not found", or retried five times.
   - Cancellation treated as failure: `InterruptedException` caught without `Thread.currentThread().interrupt()`; Kotlin `runCatching` or `catch (e: Exception)` around suspend calls, which eats `CancellationException`; Python code that catches `asyncio.CancelledError` and doesn't re-raise.
3. **Lost cause and context.** The error that reaches the log no longer says what failed or why.
   - A new error thrown inside a catch without the original: JS `throw new Error("save failed")` (pass `{ cause: err }`), Java `new ServiceException("save failed")` without `e`, Rust `.map_err(|_| Error::Storage)`, Go `errors.New("db failed")`.
   - Go `fmt.Errorf("load: %v", err)` where a caller checks `errors.Is` or `errors.As`: use `%w`.
   - Logging only the message: `logger.error(f"failed: {e}")` instead of `logger.exception(...)`; `log.error(e.getMessage())` instead of `log.error("...", e)`.
   - Messages without the input that failed: which id, file, host or row.
   - C#: `throw ex;` resets the stack trace; use `throw;`.
4. **Internals leaked to users.** `res.status(500).json({ error: err.message, stack: err.stack })`; SQL errors, file paths, hostnames, connection strings or stack traces in responses and rendered pages; framework debug pages reachable in production. Log the detail with a request id and return a generic message. The reverse is also a bug: validation failures returned as 500, so the client can't tell what to fix.
5. **Partial failure.** Step 2 fails after step 1 has taken effect.
   - Charge the card, then save the order: the save fails and the customer is charged with no order, and a retry charges again. Put local writes in one transaction; for external calls use an idempotency key, an outbox, or a compensating action.
   - Batch loops that stop at the first error with half the items done and no record of which.
   - `Promise.all` rejects on the first failure while the other calls keep running and writing; use `allSettled` when partial results matter.
   - Per-item errors in batch APIs ignored: S3 `DeleteObjects` `Errors`, Elasticsearch bulk `errors: true`, DynamoDB `UnprocessedItems`.
6. **Cleanup on the error path.** A file, socket, lock, cursor or transaction is acquired, then an early `return` or `throw` skips the release.
   - Use `finally`, `with`, `using`, `defer`, try-with-resources, `ensure` or RAII, and check every early exit when cleanup is manual.
   - A transaction with no rollback on failure; a lock released only on the happy path.
   - `return` inside `finally` or `ensure` discards the exception in flight (Java, Python, JavaScript, Ruby).
   - An exception from `close()` or `rollback()` replacing the original error.
7. **Retries and timeouts.**
   - Outbound calls with no timeout: Python `requests`, Go's zero-value `http.Client` and Java's `HttpClient` wait forever unless configured; the built-in `fetch` has no timeout in browsers and waits up to five minutes in Node.
   - Retry loops with no backoff, jitter or attempt cap; retrying errors that can't succeed (400, 401, 404, validation); retrying non-idempotent calls without an idempotency key; retries nested inside retries (3 × 3 × 3 attempts).
   - A retry loop that ends by returning `None`, `nil` or a default instead of the last error.
   - A timeout that abandons the result but not the work: `Promise.race` against a timer leaves the request running.
8. **Async errors with nowhere to go.**
   - Promises neither awaited nor returned: `items.forEach(async (x) => ...)`, a fire-and-forget call with no `.catch`. Node 15+ exits on an unhandled rejection by default.
   - Express 4 `async` route handlers without a wrapper: the rejection never reaches error middleware and the request hangs.
   - Python `asyncio.create_task` never awaited ("Task exception was never retrieved"); C# `async void`; Java `executor.submit` with the `Future` never read; `CompletableFuture` chains with no `exceptionally` or `handle`.
9. **Language traps.** Details and fixes in [the language reference](references/languages.md).
   - Go: `err` shadowed by `:=` in an inner block, so the `err` returned later is the stale outer one; `panic` in library code; `==` instead of `errors.Is` on wrapped errors.
   - Rust: `unwrap()` or `expect()` on input-dependent values in library or request code; `let _ = fallible();` dropping a `Result`.
   - Java and Kotlin: checked exceptions wrapped in `RuntimeException` without the cause; `Optional.get()` without a check.
   - Python: `assert` used for input validation (stripped under `-O`).
   - PHP: the `@` operator; `json_decode` returning `null` on bad input without `JSON_THROW_ON_ERROR`.
   - C and C++: unchecked returns from `malloc`, `fwrite`, `close`, `snprintf`; `errno` read after another call; throwing from a destructor.
   - Shell: no `set -o pipefail`, so `pg_dump | gzip > backup.gz` succeeds when the dump fails; `set -e` is off inside `if`, `&&`, `||` and functions called from them; `local x=$(cmd)` hides `cmd`'s status; `cd "$dir"` without `|| exit` before `rm`.

## How to report

Name the failure, what the caller or user sees, and the state left behind.

- **critical**: data loss, money moved, or a security check bypassed with no signal: a swallowed write error on the only copy, charge-then-save with no idempotency, a backup that reports success while empty, an auth or signature check that returns `true` from its `catch`, stack traces or secrets returned to unauthenticated clients, a failed `cd` that runs `rm -rf` in the wrong directory.
- **major**: an error dropped on a path callers rely on; `err` shadowing that returns nil on failure; a missing timeout on an outbound call in a request or job; retrying a non-idempotent call; an unhandled rejection that can crash the process; a resource leaked on every failed request in a server.
- **minor**: lost cause or context while the failure is still reported; a broad catch that re-raises but mislabels; cleanup missing in a short-lived CLI; an error message without the failing id.
- **nit**: wording of error messages. Usually skip.

Good finding:

> **major** · `internal/release/publish.go:31` · Index write failure is returned as nil
> `entry, err := p.index.Get(...)` declares a new `err` inside the `if` block, so `err = p.index.Put(...)` sets the inner variable and `Publish` returns the outer `err`, which is still nil from the upload. When the index write fails (a conflict, a network error), the release job reports success and the uploaded artifact is never listed. Declare `entry` with `var` and assign `err` with `=`, or return the `Put` error inside the block.

Good suggestion (keeps the cause and the order id):

```ts
  } catch (err) {
    throw new Error(`charge failed for order ${order.id}`, { cause: err });
  }
```

## Not a finding

- Ignoring an error on purpose where failure is harmless and the code says so: removing a temp file, closing a read-only file, sending telemetry, writing to a cache.
- Broad catches at the top of a request, job or process: middleware that logs and returns 500, a job runner that records the failure and moves on, `main` that logs and exits non-zero. That is where they belong.
- `unwrap()` or `expect()` in tests, examples, build scripts, startup config in `main`, or on values that can't fail: `Regex::new` on a literal, `"127.0.0.1".parse()`. Go `Must*` helpers on constants; `panic` in `init` on bad embedded data.
- Returning an error unchanged from a thin function (`return err`) when the caller adds context. One layer of context per boundary is enough; wrapping at every level produces "a: b: c: d" chains.
- A generic message to users while the details are logged server-side. That is correct, not lost context.
- `Promise.all` where all-or-nothing is the intent and nothing is written before the failure.
- A missing timeout on a call whose client is configured elsewhere: a shared axios instance, an `http.Client` built in a constructor, a session with a default timeout. Check before reporting.
- Python `raise NewError(...)` inside `except` without `from err`: Python 3 chains it implicitly and the traceback shows both. Only `from None` hides the cause.
- Errors as values where that is the idiom (`Result`, `(value, err)`): don't ask for exceptions.
- `set -e` scripts that check specific commands with `|| true` or `if ! cmd; then` on purpose.

## References

- [Per-language idioms and traps](references/languages.md): the right pattern and the common mistake for each language corev supports.
- [Retries, timeouts and partial failure](references/retries.md): backoff, idempotency keys, outbox, batch APIs and cleanup order.
