---
name: lang-go
description: Go edge cases that compile cleanly but break in production, such as nil maps and typed-nil errors, goroutine and context leaks, slice aliasing, defer misuse, response bodies and client timeouts, and silent integer truncation.
kind: language
languages: [go]
default: auto
version: 1
---
Assume `go vet` and `staticcheck` already ran: spend attention on what they miss. Check the `go` directive in `go.mod` before reporting version-dependent behaviour (loop variables changed in 1.22, `time.After` garbage collection in 1.23).

## What to look for

1. **Nil and zero values that panic or lie.**
   - Writing to a nil map: `var m map[string]int` or a struct field never initialised, then `m[k] = v`. Reads are fine; writes panic.
   - Typed nil in an interface: a function returning `error` that returns a `*MyErr` variable which is nil. The caller's `err != nil` is true. Return a literal `nil` on success.
   - Using a result before checking its error: `resp, err := client.Do(req); defer resp.Body.Close(); if err != nil {...}` dereferences a nil `resp` on failure.
   - Method calls on nil pointers that the method doesn't guard; zero-value structs whose fields are required (a `sync.WaitGroup` is fine at zero, an `http.Client{}` has no timeout).
2. **Goroutine and context leaks.**
   - Sending on an unbuffered channel when the receiver can return early (timeout, `ctx.Done()`, first error): every remaining sender blocks forever. Buffer it to the number of senders, or select on `ctx.Done()` in the sender.
   - `context.Background()` or `context.TODO()` inside a request path where a caller's `ctx` was available; dropping `ctx` when calling `db.QueryContext`, `http.NewRequestWithContext`, or a gRPC client.
   - `ctx, cancel := context.WithTimeout(...)` with `cancel` never called on some path.
   - Goroutines started with no way to stop them (`for { ... }` with no `ctx.Done()` case), tickers never stopped, `time.After` inside a hot `for`/`select` loop on Go < 1.23.
3. **Data races.**
   - Maps, slices or struct fields written from several goroutines without a mutex; `append` to a shared slice from goroutines.
   - `wg.Add(1)` inside the goroutine instead of before `go`; `wg.Wait()` racing with `Add`.
   - Copying a struct that holds a `sync.Mutex` (value receivers, passing by value, `range` over a slice of such structs).
   - Mixing `atomic` and plain reads of the same variable.
   - Loop variables captured by goroutines or closures when `go.mod` says `go 1.21` or lower.
4. **`defer` misuse.**
   - `defer` inside a loop: files, rows or locks are held until the function returns, not the iteration. Move the body into a function.
   - Deferred `Close()` on a file you wrote to discards the error that reports a failed flush. Check it, or call `Close` explicitly and return its error.
   - Arguments to a deferred call are evaluated at the `defer` line: `defer log.Printf("took %v", time.Since(start))` logs roughly zero.
   - `recover()` only works in a deferred function of the same goroutine; a panic in a spawned goroutine still kills the process.
5. **Errors.**
   - `fmt.Errorf("...: %v", err)` where callers use `errors.Is`/`errors.As`: use `%w`.
   - `err == ErrNotFound` on errors that may be wrapped; `sql.ErrNoRows` compared after a wrap.
   - Shadowed `err` with `:=` in an inner block, so the outer `err` returned later is stale (often `nil`).
   - Ignored errors from `json.Unmarshal`, `rows.Scan`, `w.Write`, `strconv.Atoi` where the zero value is then trusted.
   - `rows.Err()` not checked after iterating; `rows` not closed.
6. **Slices and strings.**
   - `append` aliasing: `b := a[:n]; b = append(b, x)` overwrites `a[n]` when `a` has capacity. Same when two results are appended to one base slice.
   - Ranging over a slice of structs and mutating the copy: `for _, it := range items { it.Done = true }` changes nothing. Index into the slice.
   - Small sub-slices of large buffers kept long-term pin the whole buffer; copy them.
   - `len(s)` and `s[i]` count bytes, not runes; truncating user text with `s[:n]` can split a UTF-8 character.
7. **Integers and conversions.**
   - Narrowing conversions of untrusted values: `int32(n)`, `uint16(port)`, `int(size64)` on 32-bit builds. Check range before converting.
   - Unsigned underflow: `len(a) - 1` stored in a `uint`, or `uint` subtraction in bounds checks.
   - `time.Duration(n)` where `n` is seconds: it's nanoseconds. Write `time.Duration(n) * time.Second`.
8. **HTTP.**
   - `http.Client{}` or `http.DefaultClient` / `http.Get` with no `Timeout`: a slow server hangs the caller forever.
   - Response body not closed on every path, or not drained before reuse when the body is ignored; status code not checked before decoding.
   - `http.Server` with no `ReadHeaderTimeout` (Slowloris).
   - Writing headers after `w.WriteHeader` or after the first `w.Write`; forgetting `return` after `http.Error`.
   - Unbounded `io.ReadAll(r.Body)` on request input: wrap with `http.MaxBytesReader`.
9. **Encoding.**
   - Unexported struct fields are skipped by `encoding/json` without any error, even with a tag.
   - `omitempty` on fields whose zero value is meaningful (`false`, `0`), dropping them from requests.
   - Decoding numbers into `interface{}`/`any` gives `float64`, which loses precision above 2^53 (ids). Use `json.Number` or a typed struct.
10. **Channels and `select`.** Closing a channel twice, closing from the receiver, or sending after close (all panic). A `select` with `default` inside `for` that spins a CPU. Reading from a nil channel blocks forever.
11. **Time.** `t1 == t2` on `time.Time` compares location and monotonic reading: use `t1.Equal(t2)`. `time.Now()` in code that tests need to control.

## How to report

- **critical**: crashes or corrupts in normal operation: nil map write or nil dereference on a common path, a data race on shared state, a goroutine leak per request, an unbounded body read on a public endpoint.
- **major**: fails under realistic conditions: missing client timeout on a network call, leaked goroutines on the error or timeout path only, lost error wrapping that breaks an `errors.Is` check, `defer` in a loop over many files, typed-nil error.
- **minor**: correct today but fragile: unchecked `Close` on a read-only file, `%v` where nothing unwraps yet, `context.Background()` in a background job that has no parent context.
- **nit**: idiom only (error string capitalisation, receiver names). Skip unless asked.

Good finding:

> **critical** · `worker/pool.go:24`: `errs` is declared as a nil map, so the first failed job panics at `errs[r.ID] = r.Err` (line 35) with "assignment to entry in nil map". Initialise it: `errs := make(map[string]error)`.

Good suggestion (leak-free fan-out):

```go
done := make(chan Result, len(jobs)) // buffered: senders never block if we return early
```

## Not a finding

- Loop variables captured by closures or goroutines when `go.mod` declares `go 1.22` or later: each iteration has its own variable.
- `defer f.Close()` without checking the error on a file opened read-only.
- Reading from a nil map, or `len` of a nil slice or map: both are safe.
- `context.Background()` in `main`, in tests, or at the root of a background job.
- `err` shadowing that is never read after the inner block.
- Ignored errors from `fmt.Println`, `fmt.Fprintf` to `os.Stderr`, or `(*bytes.Buffer).Write` (documented to return nil).
- A `select` with `default` that is a deliberate non-blocking send or receive, not inside a spin loop.
- Generic style debates (`any` vs `interface{}`, named returns) and anything `gofmt` would fix.

## References

- [references/examples.md](references/examples.md): before/after code for the leak, aliasing, typed-nil and `defer` cases.
