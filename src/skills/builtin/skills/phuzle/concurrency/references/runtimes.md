# Concurrency primitives and race patterns by runtime

## Go

Primitives: `sync.Mutex`, `sync.RWMutex`, `sync.Once` / `sync.OnceValue` (1.21), `sync/atomic` typed values (`atomic.Int64`, 1.19), channels, `sync.WaitGroup`, `golang.org/x/sync/errgroup`, `golang.org/x/sync/semaphore`, `context.Context`.

Race patterns:

```go
// Concurrent map writes: fatal, not recoverable.
var cache = map[string]string{}
func handler(w http.ResponseWriter, r *http.Request) {
	cache[r.URL.Path] = "seen" // every request runs on its own goroutine
}

// Fix: a mutex next to the map, or sync.Map for write-once, read-many keys.
type Cache struct {
	mu sync.Mutex
	m  map[string]string
}
```

```go
// Leak: on timeout the function returns and the goroutine blocks on send forever.
ch := make(chan result)
go func() { ch <- slowCall() }()
select {
case r := <-ch:
	return r, nil
case <-time.After(2 * time.Second):
	return result{}, errTimeout
}
// Fix: make(chan result, 1), and pass a ctx to slowCall so it stops too.
```

```go
// Request context used after the handler returns: cancelled as soon as ServeHTTP returns.
go s.process(r.Context(), evt)
// Fix: detach on purpose and bound it.
ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 30*time.Second) // Go 1.21
go func() { defer cancel(); s.process(ctx, evt) }()
```

Also check:
- `wg.Add(1)` inside the goroutine instead of before `go`.
- A struct with a `sync.Mutex` passed or returned by value, or with value receivers (`go vet` copylocks catches some).
- Errors from goroutines collected into a shared slice without a lock; prefer `errgroup`.
- `errgroup.WithContext`: the derived `ctx` is cancelled after `Wait` returns; don't keep using it.
- Bounded fan-out: `g.SetLimit(n)` before `g.Go`.

## Java and Kotlin

Primitives: `synchronized`, `ReentrantLock`, `volatile`, `java.util.concurrent` (`ConcurrentHashMap`, `AtomicLong`, `LongAdder`, `ExecutorService`, `CompletableFuture`, `Semaphore`), virtual threads (21). Kotlin: coroutines, `Mutex`, structured concurrency with `coroutineScope`.

Race patterns:
- Check-then-act on a concurrent collection: `if (!map.containsKey(k)) map.put(k, load(k))` races even on `ConcurrentHashMap`. Use `computeIfAbsent`.
- `HashMap`, `ArrayList`, `SimpleDateFormat`, `StringBuilder` held in a Spring singleton, servlet or static field.
- Double-checked locking without `volatile`: another thread can see a non-null reference to a partly constructed object. Use `volatile`, a holder class, or an enum singleton.
- `synchronized` on a field that is reassigned, on a boxed `Integer`, or on a string literal (shared across the JVM).
- Virtual threads pinned by `synchronized` blocks around blocking I/O (before Java 24): prefer `ReentrantLock` there.
- `executor.submit(task)` with the `Future` discarded: exceptions vanish. `execute` at least reaches the uncaught handler.
- `parallelStream()` with side effects on shared collections.
- Kotlin: `GlobalScope.launch` (no parent, no cancellation); catching `CancellationException` in a general `catch`; `runBlocking` inside a coroutine or on a request thread.

## Python threads

Primitives: `threading.Lock`, `RLock`, `Condition`, `Semaphore`, `queue.Queue`, `concurrent.futures.ThreadPoolExecutor`.

- The GIL makes single bytecode-level operations on built-ins atomic (`d[k] = v`, `lst.append(x)`), not compound ones: `counter += 1`, `if k not in d: d[k] = ...`, `x = d[k]; d[k] = x + 1` all race.
- Free-threaded builds (3.13t and later) keep built-in containers internally consistent but compound updates still race.
- Module-level clients created lazily from several threads: two clients, or a half-initialized one.
- `ThreadPoolExecutor.submit` futures never read: exceptions are lost. Use `as_completed` and call `result()`.
- Django and SQLAlchemy model instances shared between threads; ORM sessions are not thread-safe.

## Python asyncio

Primitives: `asyncio.Lock`, `Semaphore`, `Queue`, `TaskGroup` (3.11), `timeout` (3.11), `gather`, `shield`.

- Interleaving happens only at `await`. A read before an `await` and a write after it races with other tasks:

```python
# Race: two calls both read 5 and both write 6.
async def bump(self):
    n = self.count
    await self.store.save(n + 1)
    self.count = n + 1
```

- `asyncio.create_task` without keeping a reference: the loop holds only a weak reference, so the task can be garbage collected mid-run. Keep tasks in a set or use a `TaskGroup`.
- `except Exception` does not catch `CancelledError` (a `BaseException` since 3.8), but `except BaseException` or a bare `except` does; re-raise it.
- `gather(*coros)` with hundreds of coroutines and no `Semaphore`.
- Blocking calls inside `async def` (`requests`, `time.sleep`, sync DB drivers) stall every task.

## JavaScript and TypeScript (single thread, event loop)

- Synchronous code runs to completion: no other callback runs between two lines without an `await`, `then` or callback boundary. A check and a set with no `await` between them are safe.
- Across an `await`, any other request's handler can run. Module-level state (`let current`, a cache object, a counter) shared by requests races across awaits.
- Single-flight to avoid duplicate loads: store the promise, not the result, before the first `await`.

```ts
const inFlight = new Map<string, Promise<User>>();
function loadUser(id: string) {
  let p = inFlight.get(id);
  if (!p) {
    p = fetchUser(id).finally(() => inFlight.delete(id));
    inFlight.set(id, p);
  }
  return p;
}
```

- `Promise.all(items.map(fn))` starts every call at once. Cap with `p-limit` or chunking for user-sized arrays.
- Worker threads and `SharedArrayBuffer` need `Atomics`; multiple Node processes (cluster, several pods) share nothing in memory, so an in-memory lock or rate limiter only works per process.
- React: stale closures in async handlers (`setX(x + 1)` after an `await`); effects that fetch without aborting on unmount or on dependency change, so a slow old response overwrites a newer one.

## Rust

- The compiler rules out data races in safe code; logic races (check-then-act, lost updates against a database) remain.
- `Arc<Mutex<T>>`: holding a `std::sync::Mutex` guard across `.await` makes the future `!Send` and can deadlock a runtime; scope the guard or use `tokio::sync::Mutex` when the lock must span an await.
- `static mut` and `unsafe impl Send/Sync` need a justification in a comment and a review.
- `tokio::spawn` handles dropped without `.await`: panics and errors are lost. Use `JoinSet`.
- Blocking work in async tasks without `spawn_blocking`.
- Lock ordering across several `Mutex`es is not checked by the compiler.

## C#

- `lock` on a private readonly object, not `this` or a `Type`. `SemaphoreSlim` for async code (`lock` can't contain `await`).
- `Dictionary` and `List` shared across requests; use `ConcurrentDictionary` and note that `GetOrAdd` can run the factory more than once.
- `async void`, `.Result` and `.Wait()` (deadlocks under a synchronization context, thread-pool starvation elsewhere).
- `Lazy<T>` instead of hand-written double-checked locking.
- `CancellationToken` accepted but not passed to the calls that do the work.
