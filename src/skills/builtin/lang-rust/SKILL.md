---
name: lang-rust
description: Rust failure modes that pass the compiler and clippy, such as panics from unwrap, indexing and overflow, unsound unsafe and FFI, blocking or lock-holding in async code, ignored results, NaN ordering, inconsistent Eq and Hash, and serde or cargo feature mismatches.
kind: language
languages: [rust]
default: auto
version: 1
---
Assume `cargo check` and default `clippy` already pass: look for what compiles but panics, blocks or misbehaves at runtime. Check `edition` and `rust-version` in `Cargo.toml` before reporting version-dependent behaviour, and whether the crate is a library or a binary (panics and error types are judged differently).

## What to look for

1. **Panics on fallible paths in servers and libraries.**
   - `.unwrap()` / `.expect()` on values derived from input: `s.parse::<u32>().unwrap()`, `headers.get("x-id").unwrap()`, `serde_json::from_slice(&body).unwrap()`, `map[&key]` on a `HashMap` (panics on a missing key). In a library, return an error. In a server, a panic in a handler kills that task or connection, kills the process under `panic = "abort"`, and poisons any `std::sync::Mutex` it held, so later `lock().unwrap()` calls panic too.
   - `panic!`, `unreachable!`, `todo!`, `unimplemented!` reachable from input.
   - Indexing: `v[i]`, `&v[a..b]`, `split_at(n)` with an unchecked `i` or `n`. Prefer `v.get(i)`, `v.get(a..b)`.
   - Byte slicing of `str`: `&s[..n]` panics with "byte index n is not a char boundary" when `n` falls inside a multi-byte character, which is any user text with accents, CJK or emoji. Use `s.char_indices()`, `s.is_char_boundary(n)`, or `s.chars().take(n)`.
2. **Integer overflow and lossy casts.**
   - Arithmetic on untrusted or growing values (`len * size`, `offset + n`, `count - 1` on a `usize` that can be 0): panics in debug ("attempt to subtract with overflow"), silently wraps in release unless `overflow-checks = true`. Use `checked_*` and handle `None`, `saturating_*` when clamping is correct, `wrapping_*` only when wrap is the intent.
   - `as` casts: `x as u32` from `u64`/`usize` truncates; `-1i64 as u64` becomes `u64::MAX`; `f64 as i32` saturates and NaN becomes `0`. Use `u32::try_from(x)?` to narrow and `u64::from(x)` to widen.
3. **`unsafe` and FFI soundness.**
   - `unsafe` blocks, `unsafe fn` bodies and `unsafe impl` with no `// SAFETY:` comment, or a comment that does not match the code. Check the claim, not just its presence.
   - Two live `&mut` to the same data, or writing through a pointer derived from `&T` (`&x as *const T as *mut T`). Both are undefined behaviour even if the result "works".
   - `slice::from_raw_parts(ptr, len)`: `len` counts elements, not bytes; `ptr` must be non-null and aligned even when `len == 0` (C APIs often return NULL for empty buffers); the slice must not outlive the memory.
   - `mem::transmute` between types with different size, alignment or validity (an integer to `bool`, `char` or an enum; `&T` to `&mut T` is always UB). Prefer `from_ne_bytes`, `as`, `bytemuck`.
   - `unsafe impl Send` / `unsafe impl Sync` on types holding `Rc`, `Cell`, `RefCell` or raw pointers to data the C library does not allow to cross threads.
   - `let p = CString::new(s)?.as_ptr();` then using `p`: the `CString` is dropped at the end of the `let` statement and `p` dangles. Bind the `CString` to a variable that outlives every use of the pointer.
   - `mem::zeroed()` for types with references, `NonNull` or `Box`; `MaybeUninit::uninit().assume_init()` before every byte is written; `Vec::set_len` before the elements are initialised.
4. **Async on Tokio.**
   - Blocking calls inside `async fn`: `std::fs::*`, `std::thread::sleep`, `std::net`, `reqwest::blocking`, sync database drivers, password hashing or large compression. Each stalls a worker thread and every task queued on it. Use `tokio::fs`, `tokio::time::sleep`, `tokio::task::spawn_blocking`, or `rayon` for CPU work.
   - A `std::sync::Mutex` or `RwLock` guard alive across `.await`. `tokio::spawn` rejects it (the future is not `Send`), so it shows up in `current_thread` runtimes, `LocalSet` and `spawn_local` code: another task on the same thread that takes the lock deadlocks. End the guard's scope before the `.await`, or use `tokio::sync::Mutex` when the lock must span it.
   - `tokio::spawn(fut);` with the `JoinHandle` dropped: the task runs detached and its panic or returned `Err` is never seen. Await the handle, collect into a `JoinSet`, or handle and log errors inside the task.
   - `tokio::select!` in a loop: losing branches are dropped every iteration. `read_exact`, `write_all` and `Mutex::lock` are not cancel-safe (data or queue position is lost). A `sleep(d)` created inside the loop restarts on every iteration, so it never fires while other branches keep winning: create it once with `tokio::pin!` or use `tokio::time::interval`.
   - `Runtime::block_on` or `Handle::block_on` inside async code panics with "Cannot start a runtime from within a runtime"; `futures::executor::block_on` there blocks the worker and can deadlock. Use `.await`.
5. **Interior mutability and ownership.**
   - `RefCell` double borrows panic at runtime. Common shape: `match self.cache.borrow().get(&k) { None => { self.cache.borrow_mut().insert(..) } .. }`: the scrutinee's `Ref` lives until the end of the `match` (and through the `else` of an `if let` before edition 2024). Copy the value out first.
   - `Rc`/`Arc` cycles (parent and child both strong, a struct storing a closure that captures its own `Rc`) are never freed. Use `Weak` (`Rc::downgrade`) for back references.
6. **Ignored results and lazy work.**
   - `let _ = fallible();` or `_ = tx.send(..)` hiding failures that matter (`flush`, `sync_all`, `fs::remove_file` of a lock file, a commit). `#[must_use]` warnings silenced this way.
   - `let _ = mutex.lock().unwrap();` releases the lock immediately; `let _guard = ...` holds it to the end of scope.
   - Iterator adapters never consumed: `items.iter().map(|i| notify(i));` does nothing. Use a `for` loop or `for_each`.
7. **Errors.**
   - `?` on `io::Error` or a parse error with no context: the log says "No such file or directory (os error 2)" with no path. Add `.with_context(|| format!("reading {}", path.display()))` (anyhow) or a `thiserror` variant carrying the path.
   - `Box<dyn Error>` or `anyhow::Error` in a library's public API: callers cannot match on variants. `Box<dyn Error>` without `+ Send + Sync` cannot cross `tokio::spawn`. Use a `thiserror` enum in libraries.
   - `.map_err(|_| MyError::Io)` dropping the source error.
8. **Ordering, equality and hashing.**
   - `a.partial_cmp(&b).unwrap()` in `sort_by` or `max_by` panics on NaN. Use `f64::total_cmp`.
   - Manual `PartialEq` that compares a subset of fields while `Hash` is derived over all of them (or the reverse): equal keys hash differently and `HashMap` lookups miss. `Ord` must agree with `Eq`; since Rust 1.81, `sort` and `sort_unstable` may panic on an inconsistent order.
   - Relying on `HashMap`/`HashSet` iteration order (output, snapshots, "first" element, signatures): it is randomised per process. Use `BTreeMap`, `IndexMap`, or sort.
9. **Serde.**
   - `#[serde(default)]` on a field that must be present: a typo in the key silently becomes `0`, `""` or `false`. Conversely, a new non-`Option` field without `default` breaks deserialising stored data and old clients.
   - Unknown fields are ignored by default; `#[serde(deny_unknown_fields)]` catches config typos but breaks forward compatibility for API payloads, and is not supported together with `#[serde(flatten)]`.
   - `#[serde(untagged)]`: variants are tried in order and the first that parses wins. A variant whose fields are all optional matches everything after it. Put specific variants first or use a tag.
   - `u64`/`i64` ids serialised as JSON numbers lose precision in JavaScript clients above 2^53. Serialise them as strings.
10. **Cargo features.** Features are unified across the dependency graph, so they must be additive: `#[cfg(not(feature = "x"))]` that removes an API, or mutually exclusive features guarded by `compile_error!`, break builds where two dependents pick differently.

## How to report

- **critical**: panics or UB on a common path: `unwrap` on request input in a handler, byte-slicing user text, a dangling FFI pointer, a wrong `from_raw_parts` length, blocking I/O in every request on a Tokio worker, `block_on` inside the runtime.
- **major**: fails under realistic conditions: overflow or truncating casts on untrusted sizes, a lock held across `.await`, a `select!` that loses data or never times out, a dropped `JoinHandle` on important work, `partial_cmp().unwrap()` on data that can be NaN, an `Eq`/`Hash` mismatch, `u64` ids sent to a JS client, an ambiguous untagged enum, a non-additive feature.
- **minor**: correct today but fragile: missing `.context()`, `Box<dyn Error>` in an internal crate, a sound `unsafe` block with no `// SAFETY:` comment, `let _ =` on a cleanup that should at least be logged.
- **nit**: idiom (`&String` parameters, `iter().for_each` vs `for`, needless `clone`). clippy territory: skip.

Good finding:

> **critical** · `src/routes/upload.rs:31`: `&req.file_name[..MAX_NAME]` slices by bytes, so any file name where byte offset 64 falls inside a multi-byte character (accents, CJK, emoji) panics with "byte index 64 is not a char boundary" and the request dies with a dropped connection. Truncate on a char boundary: `req.file_name.char_indices().nth(MAX_NAME).map_or(req.file_name.as_str(), |(i, _)| &req.file_name[..i])`.

Good suggestion (end the guard's scope before awaiting):

```rust
let cached = {
    let tokens = self.tokens.lock().unwrap();
    tokens.get(&tenant).cloned()
}; // guard dropped here, before any .await
let token = match cached {
    Some(t) => t,
    None => self.fetch_token(&tenant).await?,
};
```

## Not a finding

- `unwrap()` / `expect()` in tests, examples, benches and `build.rs`; at startup before serving (bad config should fail fast); on invariants the code just established, such as `Regex::new(LITERAL).unwrap()` in a `LazyLock`, `"0.0.0.0:8080".parse::<SocketAddr>().unwrap()`, or `mutex.lock().unwrap()` (propagating poisoning is the common idiom).
- `std::sync::Mutex` in async code when the guard never crosses an `.await`: Tokio's docs recommend it for short critical sections.
- Lossless `as` casts: `u8 as u32`, `u32 as u64`, `char as u32`, `i32 as f64`. Wrapping arithmetic that is the point: hashes, checksums, `Wrapping<T>`, `wrapping_add` on sequence numbers.
- `f(CString::new(s)?.as_ptr())` passed directly as an argument: the temporary lives until the end of the call statement. It dangles only if the C side keeps the pointer.
- Slicing a `str` at indices from `char_indices`, `find` of a char or ASCII pattern, or after `is_char_boundary`.
- `let _ = tx.send(x)` where the receiver going away is expected (shutdown), and ignored errors from `writeln!` to stderr.
- `tokio::spawn` without keeping the handle when the task handles and logs its own errors and is meant to be detached.
- `HashMap` iteration whose result does not depend on order (sums, collecting into another map or set, sorting afterwards).
- Generated code (`bindgen` output, `prost` and `tonic` builds under `OUT_DIR`) and style debates clippy or `rustfmt` would settle.

## References

- [references/examples.md](references/examples.md): before/after code for `select!` timers, `RefCell` scrutinee borrows, dangling `CString` pointers, NULL buffers in `from_raw_parts`, NaN sorting, `Eq`/`Hash` mismatches and `u64` ids in JSON.
