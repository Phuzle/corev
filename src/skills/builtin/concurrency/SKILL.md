---
name: concurrency
description: Finds races and ordering bugs, such as lost updates, check-then-act, missing locks or transactions, deadlocks, leaked goroutines and tasks, dropped cancellation, swallowed async errors, retries without idempotency and unbounded fan-out.
kind: review
languages: [go]
paths:
  - "**/*{worker,queue,job,consumer,producer,scheduler,cron,pool,mutex,semaphore,sync,concurren,parallel,channel,actor,task}*"
  - "**/*{cache,loader,singleflight,quota,counter,inventory,stock,balance,wallet,ledger}*"
  - "**/*{lock,locks,locking,locker}.{go,py,ts,js,rs,java,kt,cs,rb,php,swift,c,cc,cpp,h}"
  - "**/{worker,queue,job,consumer,producer,scheduler,cron,pool,lock,mutex,sync,async,concurrency,parallel,channel,actor,task,cache}{,s}/**"
agents: [correctness, performance]
default: auto
version: 1
---
A concurrency finding names two actors (two requests, two replicas, a goroutine and its parent, a retry and the original) and the interleaving that breaks. If nothing in the code or its deployment runs the path concurrently, it isn't a race.

## What to look for

1. **Lost updates: read, modify, write back.** A value is read, changed in application code, and written back with no lock, transaction, version check or atomic operation.
   - `const item = await repo.get(id); item.stock -= qty; await repo.save(item)`; Django `obj.count += 1; obj.save()`; Rails `user.update(credits: user.credits + 5)`; Redis `GET` then `SET`.
   - Go `c.n++` or `m[k] = append(m[k], v)` from several goroutines; Python `self.total += x` across threads.
   - Fix in one step: `UPDATE items SET stock = stock - $1 WHERE id = $2 AND stock >= $1`, Django `F("count") + 1`, Redis `INCRBY`, `atomic.AddInt64`, a mutex, or a `version` column checked in the `UPDATE`.
2. **Check-then-act.** A decision made on state that can change before the action.
   - `if not exists: insert` with no unique constraint: duplicates under concurrent requests. Use a unique index with `INSERT ... ON CONFLICT` or catch the violation.
   - `if balance >= amount` in code, then debit; `os.path.exists(p)` then `open(p, "w")`; "is the slot free" then book it.
   - Fixes: put the condition in the write (`WHERE stock >= $1`), `SELECT ... FOR UPDATE` in a transaction, `O_EXCL`, `putIfAbsent`/`computeIfAbsent`, `sync.Map.LoadOrStore`, Redis `SET NX`.
3. **Shared mutable state without synchronization.**
   - Go maps written from more than one goroutine: the runtime aborts with "concurrent map writes", which `recover` can't catch. `append` to a shared slice from goroutines.
   - Java `HashMap`, `ArrayList` or `SimpleDateFormat` in a singleton, servlet or Spring bean field; C# `Dictionary` and `List` shared across requests.
   - Per-request data stored in module-level or singleton fields: `let currentUser` in a Node module, a mutable field on a Spring `@Service`.
   - Rust `static mut`, `unsafe impl Sync` on types that aren't.
4. **Interleaving across `await`.** One thread is still concurrent when tasks yield. In JavaScript and Python asyncio, state read before an `await` and written after it races with every other task: `const n = this.count; await save(); this.count = n + 1`. Move the write before the `await`, use an `asyncio.Lock`, or make the store do the increment. React: `setCount(count + 1)` in async code uses a stale value; use `setCount((c) => c + 1)`.
5. **Missing or misused transactions.**
   - Several writes that must land together, issued without a transaction.
   - Check-then-insert inside a transaction at the default isolation level (READ COMMITTED in Postgres, REPEATABLE READ in MySQL) still races without a row lock or a unique constraint.
   - `SELECT ... FOR UPDATE` outside an explicit transaction: under autocommit the lock is released at once.
   - HTTP calls, emails or queue publishes inside a transaction that can still roll back; use an outbox.
   - Spring `@Transactional` on a private method or called from the same class: the proxy is bypassed and no transaction starts.
6. **Deadlocks and lock misuse.**
   - Two locks taken in different orders on different paths; two transactions updating the same rows in different orders (sort ids first).
   - A lock held across I/O, an `await`, a network call or a callback into unknown code.
   - Go: `mu.Lock()` without `defer mu.Unlock()` and an early return in between; a struct holding a `sync.Mutex` copied by value; `RLock` taken again while already held, which deadlocks once a writer is waiting.
   - Java `synchronized` on a non-final field, a boxed `Integer` or a string literal; C# `lock (this)`; `.Result` or `.Wait()` on async code.
7. **Leaked goroutines, tasks and threads.**
   - A goroutine blocked forever on a send after the receiver returned early (timeout, first error). Buffer the channel to the number of senders or select on `ctx.Done()`.
   - Loops with no exit: `for { ... }` without a `ctx.Done()` case; tickers never stopped; `setInterval` never cleared.
   - Python `asyncio.create_task(...)` with no reference kept; Kotlin `GlobalScope.launch`; a Java `ExecutorService` created per request and never shut down.
8. **Cancellation and context.**
   - Go: `context.Background()` inside a request path; a goroutine given `r.Context()` that outlives the handler (the context is cancelled when the handler returns); `cancel` not called on every path.
   - Not passing the signal or token on: `fetch` without `signal`, C# calls without the `CancellationToken`, `db.Query` instead of `QueryContext`.
   - Swallowing cancellation: Python `except asyncio.CancelledError` without `raise`; Kotlin `catch (e: Exception)` around suspend calls.
9. **Async errors that go nowhere.** `go doWork()` whose error is ignored (use `errgroup`); `sync.WaitGroup` where goroutines can fail; `executor.submit` with the `Future` never read; `Promise.allSettled` or `gather(return_exceptions=True)` results never checked for failures.
10. **At-least-once delivery without idempotency.**
    - Queue consumers (SQS, Kafka, RabbitMQ, Pub/Sub, Sidekiq, Celery with `acks_late` or retries) see each message at least once. A handler that charges, emails or increments must dedupe: an idempotency key, a unique constraint on the message id, or a state check inside the same transaction.
    - Task retries rerun the whole task, including the side effects that already succeeded before the failing step.
    - Cron jobs on several replicas run once per replica unless there is a lock or leader; a lock with a TTL shorter than the job lets a second run start halfway.
11. **Double-checked locking and lazy init.** Java double-checked locking without `volatile`; Go `if instance == nil { mu.Lock() ... }` reading outside the lock (use `sync.Once` or `sync.OnceValue`); C# hand-rolled singletons instead of `Lazy<T>`.
12. **Unbounded fan-out.** A goroutine, promise or task per item over user-sized input: `Promise.all(ids.map(fetch))`, `asyncio.gather(*[...])`, `for _, x := range xs { go ... }`. It exhausts sockets, the DB pool and rate limits. Cap it with `errgroup.SetLimit`, a semaphore, `p-limit`, or `Parallel.ForEachAsync` with `MaxDegreeOfParallelism`. Unbounded queues (`asyncio.Queue()` with no `maxsize`, a huge buffered channel) only move the problem into memory.

## How to report

Write the interleaving: "Request A reads stock 5, request B reads 5, A writes 3, B writes 2: one reservation is lost and stock is wrong." Name the shared state and both actors.

- **critical**: lost updates or duplicate processing on money, stock, credits or permissions; Go concurrent map writes on a request path (the process dies); a deadlock on a common path; a non-idempotent consumer that charges or sends twice.
- **major**: races that corrupt persisted data or counts; a goroutine or task leaked per request; a request context used after the handler returns; check-then-insert without a unique constraint; unbounded fan-out over user input.
- **minor**: races on best-effort state (metrics, a cache that is recomputed), leaks in short-lived CLIs, lazy init that can run twice and only wastes work.
- **nit**: lock granularity or primitive preferences with no bug. Usually skip.

Good finding:

> **critical** · `src/inventory/reserve.ts:12` · Concurrent reservations overwrite each other's stock
> `reserve` reads `available`, checks it in code and writes `item.available - qty` back. Two requests for the last 3 units that run together both read 3, both pass the check, and both write 0 or 1: the item is oversold. Do the check and the decrement in one statement, `UPDATE inventory SET available = available - $1 WHERE sku = $2 AND available >= $1`, and treat 0 updated rows as out of stock.

Good suggestion (replaces the read, check and write on lines 10-13 with one conditional update):

```ts
  const updated = await db.inventory.updateMany({
    where: { sku, available: { gte: qty } },
    data: { available: { decrement: qty } },
  });
  if (updated.count === 0) throw new OutOfStockError(sku);
```

## Not a finding

- Code that runs on one thread or task by construction: a single consumer, an actor's mailbox, a Go struct owned by one goroutine. In JavaScript and Python asyncio, code with no `await` between the read and the write can't interleave.
- Read-only shared data built before the goroutines or threads start: config, lookup tables, compiled regexes.
- Updates done by the database in one statement (`SET n = n + 1`, `INSERT ... ON CONFLICT`), and single-statement writes that "lack a transaction".
- Single operations on a `dict` or `list` under the CPython GIL (`d[k] = v`, `lst.append(x)`). Compound updates (`d[k] += 1`, check-then-set) still race.
- Locks around channel operations, atomics, `sync.WaitGroup.Done` or `ConcurrentHashMap` methods: those are already safe.
- Sequential awaits that could run in parallel. That is a performance question, not a race.
- Lazy init that may run twice where both results are equal and cheap (memoizing a pure function).
- Idempotent handlers: setting a status to a fixed value, upserting by a natural key, deleting by id.
- Loop variables captured by goroutines when `go.mod` says `go 1.22` or later.

## References

- [Primitives and race patterns by runtime](references/runtimes.md): Go, Java and Kotlin, Python threads and asyncio, the JavaScript event loop, Rust and C#.
- [Databases, queues and distributed locks](references/databases.md): isolation levels, row locks, optimistic locking, upserts, idempotent consumers and leader election.
