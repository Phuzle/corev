---
name: performance
description: Finds changes that make code measurably slower or hungrier at realistic scale, such as N+1 queries, unbounded work, quadratic loops, blocking I/O on async paths, hot-path allocation, bundle bloat and render churn.
kind: review
languages: [typescript, javascript, python, go, rust, java, kotlin, csharp, c, cpp, ruby, php, swift, sql]
agents: [performance, correctness]
default: auto
version: 1
---
Judge every cost against a real `n`: rows in the table, items in the request, users on the page, calls per second. A change is a performance finding only when you can say what grows, on which path, and roughly how much worse it gets.

## What to look for

1. **N+1 queries and calls in loops.** A query, HTTP call or cache round trip inside a loop over rows or items.
   - ORM lazy loads: `order.customer.email` in Django without `select_related`, `post.author` in Rails without `includes`, Prisma or TypeORM relation reads per row, Hibernate `@ManyToOne` defaulting to lazy inside a stream, EF Core navigation properties without `Include`.
   - Per-row aggregates: `order.items.count()`, `.size` on an unloaded association. Use `annotate(Count(...))`, `counter_cache`, a grouped query.
   - `await fetch(...)` or `await repo.findOne(...)` inside `for` over a list; GraphQL field resolvers that query per parent without a DataLoader.
   - Read the queryset or query builder above the loop before claiming one: the prefetch may already be there. See [references/n-plus-one.md](references/n-plus-one.md).
2. **Unbounded work on a request path.**
   - Queries with no `LIMIT` or pagination over tables that grow with users (`findAll()`, `Model.objects.filter(...)` iterated whole, `SELECT *` with no `WHERE` on an events table). A removed `[:50]` or `.limit()` counts.
   - Reading whole files, response bodies or uploads into memory (`readFileSync` on user uploads, `resp.read()`, `io.ReadAll` with no `LimitReader`).
   - `Promise.all(items.map(...))`, `asyncio.gather(*tasks)` or a goroutine per item where `items` is user-sized: no concurrency cap.
   - Recursion on user-controlled depth (JSON trees, comment threads).
3. **Quadratic or worse on growing input.**
   - Membership tests on lists inside loops: `arr.includes`, `arr.indexOf`, `x in some_list`, `list.contains` in Java. Build a `Set` or `Map` once.
   - `array.find` / `filter` inside `map` to join two collections; nested loops matching ids.
   - Repeated `list.remove(0)`, `shift()` in a loop, `insert(0, x)`; string building with `+=` in Java/C#/Go loops over large inputs.
   - Re-sorting inside a loop, or sorting to take the min or max.
4. **Blocking the event loop or a thread pool.**
   - Node: `fs.*Sync`, `child_process.execSync`, `crypto.pbkdf2Sync`, `bcrypt.hashSync`, big `JSON.parse`/`JSON.stringify` in request handlers.
   - Python asyncio: `requests`, `time.sleep`, sync DB drivers, CPU-heavy work inside `async def` without `run_in_executor` or `asyncio.to_thread`.
   - C#: `.Result`, `.Wait()`, `GetAwaiter().GetResult()` on async calls (also deadlock risk). Java: blocking calls on Netty/WebFlux/Vert.x event-loop threads.
5. **Expensive setup moved onto the hot path.** Work that used to happen once now happens per call or per row:
   - `new RegExp(...)` or Java `Pattern.compile` / `String.matches` / `String.split(regex)` per call; `new Intl.NumberFormat` or `DateTimeFormatter.ofPattern` per row.
   - Creating DB pools, HTTP clients (`new HttpClient()` in .NET, `requests.Session()` per call), gRPC channels or SDK clients per request.
   - Parsing static config or templates per request; reflection in tight loops.
   - Building log strings eagerly at a disabled level (`log.debug("x " + bigObject)`, `logger.debug(f"{expensive()}")`).
6. **Queries the database can't serve well.** A new `WHERE`, `JOIN` or `ORDER BY` column with no index in the same PR on a table that is large; `LIKE '%term'`; functions on indexed columns (`WHERE lower(email) = ?` without an expression index); `OFFSET` pagination deep into big tables; `COUNT(*)` on every page load.
7. **Memory that grows without bound.** In-process caches or maps with no size limit or TTL; event listeners, intervals or subscriptions never removed; module-level arrays appended per request; Go sub-slices that pin large backing arrays; .NET `ToList()` on an `IQueryable` before filtering.
8. **Sequential work that could overlap.** Independent awaits in sequence on a latency-sensitive path (`const a = await getA(); const b = await getB();` with no dependency). Only report it when both calls are slow (network, disk) and the path is user-facing.
9. **Frontend bundle and rendering.**
   - Whole-library imports into client code: `import _ from "lodash"`, `import moment from "moment"` (with all locales), icon packs imported from the root, a server-only SDK pulled into a client component.
   - Render churn: new object, array or arrow-function props passed to `memo` children every render; a context `value={{...}}` rebuilt each render; `useEffect` that sets state on every render; list `key={index}` on reorderable lists.
   - Long lists rendered without virtualization; images without dimensions (layout shift) or lazy loading below the fold.
   - Layout thrash: reading `offsetHeight` / `getBoundingClientRect` in a loop that also writes styles.
10. **Caching mistakes.** A new cache whose key misses a dimension (user, tenant, locale) is a correctness or security bug, report it as such. A cache with no invalidation on write; thundering herd on expiry of a hot key.

## How to report

Name `n`, the path and the cost. "Slow" alone isn't a finding.

- **critical**: will take down or seriously degrade production at today's scale. Unbounded query or memory growth on a request path over a table that is already large; O(n²) on attacker-controlled input (a DoS vector); blocking the event loop for seconds per request.
- **major**: a clear regression on a common path. N+1 on a list endpoint; a missing index for a new query on a big table; a whole-library import in the client bundle; a per-request client or pool; sequential network calls in a loop on a user-facing path.
- **minor**: real but bounded, or on a cold path. Regex compiled per call in a function called a few times per request; an avoidable copy of a mid-size array; a sorted copy to find the max.
- **nit**: micro-optimizations. Report one only when it sits in a proven hot loop and the fix is a one-liner. Otherwise stay silent.

Lower the severity when `n` is small and bounded by design (an enum, a config list, a page of 20), and say why if you still report it.

Good finding:

> **major** · `shop/views.py:19`: N+1 query. `order.customer.email` loads the customer with one `SELECT` per order, and `order.items.count()` on the next line adds a second per order. With 500 orders this view makes about 1,000 queries. Fetch both up front: `select_related("customer")` and `annotate(item_count=Count("items"))`.

Good suggestion (replace the loop's data source, keep the shape):

```python
orders = (
    Order.objects.filter(shop=request.user.shop)
    .select_related("customer")
    .annotate(item_count=Count("items"))
    .order_by("-created_at")[:50]
)
```

## Not a finding

- Loops over small, fixed collections: enum values, configured regions, the three tabs on a page.
- Code that runs once: startup, CLI flag parsing, migrations, build scripts, one-off admin commands. Unless the PR moves it onto a request path.
- Sequential awaits that depend on each other, or that are sequential on purpose (rate limits, ordering, a comment saying so).
- `in`/`includes` on a list that is tiny by construction, or already a `Set`/`dict` (check the type).
- An ORM relation read in a loop when the query above already uses `select_related`, `prefetch_related`, `includes`, `preload`, `joinedload`, `Include`, `with` or a JOIN.
- Test code and fixtures, unless the change makes the suite much slower (real sleeps, real network).
- Style preferences dressed up as speed: `map` vs `for`, comprehension vs loop, `const` vs `let`, string templates vs concatenation for a handful of values.
- "Consider caching this" with no evidence that the same input repeats or that the call is expensive.
- Estimated savings below the noise of the path (shaving microseconds off a handler that does a 50 ms database call).

## References

- [references/n-plus-one.md](references/n-plus-one.md): how N+1 shows up in each common ORM and the idiomatic fix.
