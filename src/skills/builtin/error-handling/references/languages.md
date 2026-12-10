# Error handling by language: idioms and traps

For each language: the pattern to expect in good code, then the mistakes worth a finding.

## TypeScript and JavaScript

Idiom: throw `Error` subclasses, keep the cause, await every promise, and catch at a boundary (route wrapper, job runner, top-level `main`).

```ts
try {
  await db.insert(order);
} catch (err) {
  throw new OrderSaveError(`save order ${order.id}`, { cause: err });
}
```

Traps:
- `catch (e) { console.error(e) }` and carrying on; `.catch(() => {})`; `.catch(console.log)` on a write.
- `items.forEach(async (item) => { await save(item) })`: nothing awaits the callbacks, errors become unhandled rejections and the caller returns before the work finishes. Use `for...of` with `await`, or `await Promise.all(items.map(...))`.
- Calling an async function without `await` or `return` (a floating promise). In Node 15+ an unhandled rejection exits the process by default.
- `throw "message"` or rejecting with a string: no stack, no `instanceof` check.
- In TypeScript, `catch (e)` gives `unknown`; `(e as Error).message` crashes when something throws a non-Error. Narrow with `e instanceof Error`.
- Express 4 does not catch rejected promises from handlers; wrap them or upgrade to Express 5.
- `JSON.parse` on external input without a `try`; `res.json()` on a non-2xx response without checking `res.ok` (fetch does not reject on 4xx or 5xx).
- `Promise.race([work, timeout])` leaves `work` running. Pass an `AbortSignal` to the work.

## Python

Idiom: catch the narrowest exception, use `with` for resources, `logger.exception` inside `except`, `raise ... from err` when translating.

```python
try:
    row = repo.load(order_id)
except RecordNotFound:
    return None
except DatabaseError as err:
    raise OrderLoadError(f"load order {order_id}") from err
```

Traps:
- Bare `except:` catches `KeyboardInterrupt` and `SystemExit`; `except Exception:` around a large block hides `AttributeError` and `TypeError` bugs.
- `except Exception: pass`, or returning `None` on failure when `None` also means "not found".
- `logger.error(f"failed: {e}")` drops the traceback; use `logger.exception("...")`.
- `assert` for validating input: removed when Python runs with `-O`.
- `requests.get(url)` with no `timeout=`: waits forever on a stalled server.
- `asyncio.create_task(coro())` with the task never awaited or stored: exceptions are reported only at garbage collection, and the task itself can be collected early.
- `except asyncio.CancelledError:` without `raise`: the task can no longer be cancelled.
- `return` inside `finally` swallows the exception being raised.
- `raise X from None` hides the cause on purpose; check that hiding it is intended.

## Go

Idiom: check every error at the call, add context once per boundary with `%w`, compare with `errors.Is` and `errors.As`, `defer` cleanup right after a successful acquire.

```go
f, err := os.Open(path)
if err != nil {
	return fmt.Errorf("open config %s: %w", path, err)
}
defer f.Close()
```

Traps:
- Shadowing: `v, err := f()` inside an `if`, `for` or `switch` block declares a new `err`; an assignment to `err` later in that block never reaches the outer `err` that the function returns.
- `_ =` or `v, _ :=` on calls that can fail, then trusting the zero value.
- `defer resp.Body.Close()` before checking `err`: `resp` is nil on error.
- `defer f.Close()` on a written file ignores the error that reports a failed flush. Close explicitly and return its error, or use a named result and check it in the defer.
- `rows.Next()` loops without checking `rows.Err()` afterwards.
- `err == sql.ErrNoRows` after the error was wrapped; use `errors.Is`.
- Returning a typed nil pointer as `error`: the interface is non-nil.
- `panic` in a library for an ordinary failure; `recover` that logs and continues with half-updated state.
- `log.Fatal` outside `main`: it skips deferred cleanup.

## Rust

Idiom: return `Result`, use `?`, define error enums with `thiserror` in libraries and use `anyhow` with `.context(...)` in binaries.

```rust
let text = fs::read_to_string(&path)
    .with_context(|| format!("read config {}", path.display()))?;
```

Traps:
- `unwrap()` or `expect()` on anything that depends on input, the network, the filesystem or the environment, in library code or request handlers.
- `let _ = tx.send(msg);` or `let _ = file.flush();` dropping a `Result` that matters.
- `.map_err(|_| MyError::Io)` throws away the source; keep it with `#[source]` or `#[from]`.
- `.ok()` turning an error into `None` that callers read as "absent".
- Panicking across an FFI boundary, or inside `Drop`.

## Java and Kotlin

Idiom: try-with-resources (`use` in Kotlin), catch specific exceptions, wrap with the cause, restore the interrupt flag.

```java
try (var in = Files.newInputStream(path)) {
    return parser.parse(in);
} catch (IOException e) {
    throw new ConfigException("read config " + path, e);
}
```

Traps:
- `catch (Exception e) { e.printStackTrace(); }` or `catch (Exception e) {}`.
- `throw new RuntimeException("failed")` without `e`: the stack of the real failure is gone.
- `catch (InterruptedException e) {}`: call `Thread.currentThread().interrupt()` or rethrow.
- `return` in `finally`; a `close()` that throws and hides the original (try-with-resources handles this with suppressed exceptions; manual `finally` does not).
- `Optional.get()` without `isPresent()`; `orElse(null)` passed on to code that doesn't expect null.
- `CompletableFuture` chains with no `exceptionally`, `handle` or `join`: failures vanish.
- Kotlin: `runCatching { }` or `catch (e: Exception)` around suspend calls catches `CancellationException`; rethrow it. `!!` on platform types from Java APIs.

## C#

Idiom: `using` declarations, `throw;` to rethrow, `catch (X ex) when (...)` filters, pass `CancellationToken` through.

Traps:
- `throw ex;` resets the stack trace.
- `async void` methods (outside event handlers): exceptions crash the process or go unobserved.
- `.Result` and `.Wait()` wrap failures in `AggregateException` and can deadlock.
- `catch (Exception)` that also catches `OperationCanceledException` and logs cancellation as an error.

## C and C++

Traps:
- Unchecked return values: `malloc`, `realloc` (assigning the result over the only pointer leaks on failure), `fwrite`, `fclose`, `close`, `write` (short writes), `snprintf` truncation.
- Reading `errno` after another library call has overwritten it.
- Cleanup with early returns and no `goto cleanup` or RAII: leaked handles on error paths.
- C++: throwing from a destructor, or from a `noexcept` function (calls `std::terminate`); catching by value (`catch (std::exception e)`) slices the exception.

## Ruby

Traps:
- `rescue Exception` catches `Interrupt` and `SystemExit`; plain `rescue => e` (StandardError) is usually what's meant.
- `rescue => e; nil` or inline `foo rescue nil`.
- `return` inside `ensure` swallows the exception.
- `raise "message"` inside `rescue` loses the class; Ruby keeps `cause` automatically, but log it.
- ActiveRecord `save` returns `false` on validation failure; code that ignores the return value thinks it saved. Use `save!` or check the result.

## PHP

Traps:
- The `@` operator hides warnings that report real failures.
- Functions that return `false` on failure (`file_get_contents`, `fopen`) checked loosely, so an empty string or `0` counts as a failure, or a failure is passed on as data. Use `=== false`.
- `json_decode` returns `null` on invalid JSON; pass `JSON_THROW_ON_ERROR`.
- `catch (Exception $e)` misses `Error` (TypeError and friends); `catch (\Throwable $e)` at the boundary.

## Swift

Traps:
- `try!` on anything that depends on input or I/O.
- `try?` turning a failure into `nil` that callers read as "no value".
- `fatalError` in library code for recoverable failures.

## Shell (bash)

Idiom: `set -euo pipefail` at the top, `trap cleanup EXIT`, explicit checks where failure is allowed.

```bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
pg_dump "$DATABASE_URL" | gzip > "$tmp/db.sql.gz"
```

Traps:
- No `pipefail`: a pipeline's status is the last command's, so `curl ... | tee file`, `pg_dump | gzip` succeed when the first command fails.
- `set -e` doesn't apply inside a command tested by `if`, `while`, `&&` or `||`, nor inside a function called from one of those.
- `local x=$(cmd)` and `export x=$(cmd)` return the status of `local`/`export`, not `cmd`. Declare first, then assign.
- `cd "$dir"` followed by `rm -rf ./*` with no `|| exit 1` and no `set -e`.
- `rm -rf "$DIR/"*` with an unset `DIR` and no `set -u`.
- Command substitution in a string (`echo "v=$(cmd)"`) ignores `cmd`'s failure even under `set -e`.
