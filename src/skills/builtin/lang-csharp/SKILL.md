---
name: lang-csharp
description: C# and .NET pitfalls that compile cleanly, such as async void and sync-over-async, unobserved tasks, HttpClient and DbContext lifetimes, LINQ deferred execution, EF Core query shape, captive DI dependencies, culture-sensitive strings, DateTime kinds and unsafe serializer settings.
kind: language
languages: [csharp]
default: auto
version: 1
---
Check `<TargetFramework>`, `<Nullable>` and `<LangVersion>` in the `.csproj`, and whether the code is a library, an ASP.NET Core app or a UI app, before reporting: `ConfigureAwait` advice and `SynchronizationContext` deadlocks differ between them.

## What to look for

1. **Async misuse.**
   - `async void` outside event handlers: callers cannot await it, and an exception is rethrown on the synchronization context or thread pool, which crashes the process. Return `Task`.
   - Sync over async: `.Result`, `.Wait()`, `.GetAwaiter().GetResult()` on an incomplete task. It deadlocks under a `SynchronizationContext` (WinForms, WPF, MAUI, classic ASP.NET) and starves the thread pool in ASP.NET Core under load. Make the chain async.
   - Library code that awaits without `.ConfigureAwait(false)`: the continuation resumes on the caller's context, so a UI caller that blocks on the result deadlocks.
   - A `CancellationToken` accepted but not passed on to `HttpClient.GetAsync(url, ct)`, `ToListAsync(ct)`, `Task.Delay(ms, ct)`, `ReadAsync(buffer, ct)`: aborted requests keep running. Controllers and minimal API handlers can take a `CancellationToken` parameter bound to `HttpContext.RequestAborted`.
   - Fire-and-forget: `_ = SendEmailAsync(order);` or a call without `await` (warning CS4014). Exceptions go unobserved, and in ASP.NET Core the request's scoped services (`DbContext`) are disposed when the response ends ("Cannot access a disposed object"). Queue the work to a `BackgroundService` that creates its own scope.
   - An async lambda passed where an `Action` is expected becomes `async void`: `items.ForEach(async x => await SaveAsync(x))`, `Parallel.ForEach(items, async x => ...)`. Nothing waits and exceptions crash. Use `foreach` with `await`, `Task.WhenAll`, or `Parallel.ForEachAsync` (.NET 6).
   - A `ValueTask` awaited twice, awaited concurrently, or read with `.Result` before completion: undefined with pooled sources. Call `.AsTask()` if it must be consumed more than once.
2. **Resource lifetimes.**
   - `IDisposable` / `IAsyncDisposable` not in `using` / `await using`: `SqlConnection`, `FileStream`, `HttpResponseMessage`, `CancellationTokenSource` (it holds a timer after `CancelAfter`), `Timer`.
   - `new HttpClient()` per call (even inside `using`): each instance opens new connections, and closed sockets linger in TIME_WAIT until the host runs out of ports. Use `IHttpClientFactory` (named or typed clients), or one long-lived client whose `SocketsHttpHandler` sets `PooledConnectionLifetime` so DNS changes are picked up.
3. **LINQ.**
   - Deferred execution: an `IEnumerable<T>` query enumerated more than once (`if (q.Any())` then `foreach (var x in q)`, `q.Count()` then `q.ToList()`) runs it each time: two database queries, side effects twice, different results. Materialise once with `ToList()`.
   - `First()` throws "Sequence contains no elements" on an empty sequence; `FirstOrDefault()` returns `null` or `default` (`0` for an `int`, which may be a valid value). `Single()` when a duplicate is a bug worth catching.
   - `Count() > 0` on a lazy `IEnumerable<T>` walks the whole sequence; `Any()` stops at the first element.
4. **EF Core.**
   - `ToList()`, `AsEnumerable()` or an `IEnumerable<T>` parameter before `Where`, `OrderBy` or `Take`: the whole table is loaded and filtered in memory. Keep `IQueryable<T>` until the end.
   - Tracking: read-only queries without `AsNoTracking()` pay for change tracking; entities loaded with `AsNoTracking()`, modified, then `SaveChanges()` are not saved unless attached with `Update`.
   - `DbContext` is not thread-safe and is meant to be short-lived: registered as a singleton, kept in a static, or shared across `Task.WhenAll` it fails with "A second operation was started on this context instance before a previous operation completed". Use one context per request or unit of work, and `IDbContextFactory<T>` for parallel or background work.
   - `SaveChanges()` / `SaveChangesAsync()` inside a loop: one round trip and transaction per item. Call it once after the loop.
   - `FromSqlRaw` / `ExecuteSqlRaw` with an interpolated string is injectable; `FromSql` and `ExecuteSql` (EF Core 7) parameterise interpolations.
5. **Dependency injection.** A singleton that takes a scoped service (`DbContext`, a scoped repository) in its constructor keeps the first instance forever, shared across requests and threads. Scope validation catches it only in Development ("Cannot consume scoped service ... from singleton"). Inject `IServiceScopeFactory` and create a scope per operation; the same applies inside `BackgroundService`.
6. **Nullable reference types.**
   - The null-forgiving `!` on values that can be null: `user!.Email` after `FirstOrDefault()`, `GetService<T>()!`, `= null!` on a property nothing ever sets. It silences the warning, not the `NullReferenceException`.
   - `#nullable disable` or `<Nullable>disable</Nullable>` added to make warnings go away.
   - Annotations are not enforced at runtime: System.Text.Json fills non-nullable properties with `null` when the JSON has `null` (unless `RespectNullableAnnotations`, .NET 9). Validate at the boundary.
7. **Structs, records and hashing.**
   - Mutable structs mutated through a copy: a method that changes a `readonly` field of struct type runs on a defensive copy (`private readonly SpinLock _lock;` never locks); `list[0].Move(5)` on a `List<Point>` changes a copy.
   - Records with mutable collections: `record Order(string Id, List<Line> Lines)` compares `Lines` by reference, and `with` makes a shallow copy that shares the list. Use `ImmutableArray<T>` or `IReadOnlyList<T>`, and custom equality if value equality is expected.
   - `GetHashCode` computed from mutable state on objects used as `Dictionary` or `HashSet` keys: mutate after insertion and lookups miss. `Equals` overridden without `GetHashCode`.
8. **Strings and culture.**
   - `ToLower()` / `ToUpper()` to compare or build keys: culture-sensitive (in tr-TR, `"TITLE".ToLower()` is `"tıtle"`). Use `string.Equals(a, b, StringComparison.OrdinalIgnoreCase)` or `ToLowerInvariant()`.
   - `StartsWith(string)`, `EndsWith(string)`, `IndexOf(string)`, `string.Compare(a, b)` and `CompareTo` use the current culture. On .NET 5+ with ICU, `"a\r\nb".IndexOf("\n")` returns `-1`. Pass `StringComparison.Ordinal` for identifiers, paths, headers and protocol text.
   - `double.Parse(s)`, `decimal.Parse(s)` and `ToString()` of numbers and dates in files, URLs or APIs use the current culture (`1,5` in de-DE). Pass `CultureInfo.InvariantCulture`.
9. **Dates.** `DateTime.Now` stored, compared or used for expiry: local time, shifts with DST and differs per server. Use `DateTime.UtcNow` or `DateTimeOffset.UtcNow`, or inject `TimeProvider` (.NET 8). A `DateTime` with `Kind = Unspecified` (from `DateTime.Parse` or a database column) is treated as local by `ToUniversalTime()`. Npgsql 6+ rejects non-UTC `DateTime` values for `timestamp with time zone`.
10. **Exceptions and locking.**
    - `throw ex;` resets the stack trace to the current method: use `throw;`, or wrap with `throw new SyncException("...", ex)`.
    - `lock (this)`, `lock (typeof(Foo))`, `lock ("name")` (interned strings are shared process-wide): other code can take the same lock and deadlock. Lock a `private readonly object _gate = new();` (or `System.Threading.Lock` on .NET 9).
    - `await` is not allowed inside `lock` (CS1996), and `Monitor.Enter` before an `await` fails on exit from another thread. Use `SemaphoreSlim.WaitAsync` with `Release` in `finally`.
11. **Numbers.** `double` or `float` for money: use `decimal`. `Convert.ToInt32(2.5)` and `Math.Round(2.5)` return `2` (banker's rounding); `(int)2.7` truncates to `2`. Pass `MidpointRounding.AwayFromZero` when the rule is "round half up". Integer arithmetic wraps silently unless `checked`.
12. **Serialization.**
    - System.Text.Json differs from Newtonsoft: property names are case-sensitive on deserialisation (ASP.NET Core's web defaults are not, a bare `JsonSerializer.Deserialize<T>` is), fields are ignored without `IncludeFields`, enums are numbers without `JsonStringEnumConverter`. A switch from Newtonsoft silently leaves properties at their defaults.
    - Newtonsoft `TypeNameHandling` other than `None` on untrusted input allows remote code execution through gadget types. `BinaryFormatter` is unsafe for any untrusted data and removed in .NET 9.

## How to report

- **critical**: outage, crash or security hole on a common path: `async void` that throws in production code, sync-over-async on a UI thread or a hot ASP.NET Core path, a singleton `DbContext`, `new HttpClient()` per request on a busy service, `TypeNameHandling.Auto` on request bodies.
- **major**: wrong under realistic conditions: fire-and-forget work using disposed scoped services, a dropped `CancellationToken` on expensive queries, `ToList()` before filtering a large table, a captive dependency, a culture-sensitive comparison of identifiers, `DateTime.Now` persisted, `double` money, `ValueTask` awaited twice.
- **minor**: correct today but fragile or wasteful: `Count() > 0`, a missing `AsNoTracking()` on a small read, `throw ex;`, a missing `ConfigureAwait(false)` in a library, `First()` where `Single()` states the intent.
- **nit**: `var` vs explicit types, expression-bodied members, naming. Analyzer and `dotnet format` territory: skip.

Good finding:

> **critical** · `src/Billing/InvoiceService.cs:44`: `_client.SendAsync(request).Result` blocks a thread-pool thread for the whole HTTP call. Under load the pool starves and every request queues behind it; from the WPF admin tool, which calls `CreateInvoice` on the UI thread, it deadlocks. Make `CreateInvoice` async and `await _client.SendAsync(request, ct)` up the chain.

Good suggestion (an async-safe lock):

```csharp
private readonly SemaphoreSlim _refreshGate = new(1, 1);

public async Task<string> GetTokenAsync(CancellationToken ct)
{
    await _refreshGate.WaitAsync(ct);
    try
    {
        if (_token is null || _token.ExpiresAt <= _time.GetUtcNow())
            _token = await FetchTokenAsync(ct);
        return _token.Value;
    }
    finally
    {
        _refreshGate.Release();
    }
}
```

## Not a finding

- `async void` event handlers (`private async void OnSaveClicked(object sender, EventArgs e)`).
- No `ConfigureAwait(false)` in ASP.NET Core application code, tests, or UI code that needs the context after the `await`.
- `.Result` on a task that already completed (`await Task.WhenAll(a, b); var x = a.Result;`).
- One static or singleton `HttpClient` with `PooledConnectionLifetime` set, and clients from `IHttpClientFactory` disposed after use (that does not close the pooled handler).
- `==`, `string.Equals(a, b)`, `Contains(string)`, `Replace(string, string)`, `IndexOf(char)` and `Dictionary<string, T>` with the default comparer: all ordinal already.
- `FirstOrDefault()` followed by a null check; `First()` where an empty sequence really is a bug.
- `Count()` on a `List<T>`, array or other `ICollection<T>`: LINQ uses the `Count` property.
- `= null!` on EF Core `DbSet<T>` and required navigation properties (the documented pattern), and `!` right after a check the compiler cannot see through.
- `DateTime.Now` for display in a desktop app; `double` for measurements, ratios and coordinates.
- `ToList()` before filtering a small in-memory collection, or because EF Core cannot translate the predicate (it throws instead of silently loading everything).

## References

- [references/examples.md](references/examples.md): before/after code for fire-and-forget work, `HttpClient` lifetimes, captive dependencies, deferred LINQ, EF Core query shape and culture-safe comparisons.
