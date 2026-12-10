# C# edge cases: before and after

## Fire-and-forget work in a request

```csharp
// Before: the task outlives the request. When the response completes, the scoped
// DbContext inside _mailer is disposed, so SendReceiptAsync fails with
// ObjectDisposedException, and nobody observes the exception.
[HttpPost]
public async Task<IActionResult> Checkout(CheckoutRequest req, CancellationToken ct)
{
    var order = await _orders.CreateAsync(req, ct);
    _ = _mailer.SendReceiptAsync(order.Id);
    return Ok(order);
}

// After: hand the work to a queue drained by a BackgroundService that opens its own scope.
public async Task<IActionResult> Checkout(CheckoutRequest req, CancellationToken ct)
{
    var order = await _orders.CreateAsync(req, ct);
    await _receiptQueue.EnqueueAsync(order.Id, ct);
    return Ok(order);
}

public sealed class ReceiptWorker(IReceiptQueue queue, IServiceScopeFactory scopes, ILogger<ReceiptWorker> log)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var orderId in queue.ReadAllAsync(stoppingToken))
        {
            await using var scope = scopes.CreateAsyncScope();
            var mailer = scope.ServiceProvider.GetRequiredService<IMailer>();
            try
            {
                await mailer.SendReceiptAsync(orderId, stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Receipt for order {OrderId} failed", orderId);
            }
        }
    }
}
```

## `HttpClient` lifetimes

```csharp
// Before: a new client and connection pool per call.
public async Task<Rate> GetRateAsync(string pair, CancellationToken ct)
{
    using var client = new HttpClient { BaseAddress = new Uri("https://rates.example.com") };
    return (await client.GetFromJsonAsync<Rate>($"/v1/rates/{pair}", ct))!;
}

// After: a typed client from IHttpClientFactory.
builder.Services.AddHttpClient<RatesClient>(c => c.BaseAddress = new Uri("https://rates.example.com"));

public sealed class RatesClient(HttpClient http)
{
    public async Task<Rate> GetRateAsync(string pair, CancellationToken ct) =>
        await http.GetFromJsonAsync<Rate>($"/v1/rates/{Uri.EscapeDataString(pair)}", ct)
            ?? throw new InvalidOperationException($"No rate for {pair}");
}

// Or one long-lived client that still sees DNS changes.
private static readonly HttpClient Shared = new(new SocketsHttpHandler
{
    PooledConnectionLifetime = TimeSpan.FromMinutes(2),
});
```

## Captive dependency

```csharp
// Before: PriceCache is a singleton, so the AppDbContext it receives is created once
// and shared by every request and thread.
builder.Services.AddDbContext<AppDbContext>(...);
builder.Services.AddSingleton<PriceCache>();
public sealed class PriceCache(AppDbContext db) { ... }

// After: create a scope per refresh.
public sealed class PriceCache(IServiceScopeFactory scopes)
{
    public async Task RefreshAsync(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        _prices = await db.Prices.AsNoTracking().ToDictionaryAsync(p => p.Sku, p => p.Amount, ct);
    }
}
```

## Deferred LINQ enumerated twice

```csharp
// Before: `overdue` is a query. Any() runs it once, the foreach runs it again;
// against EF Core that is two round trips, and rows may change in between.
var overdue = db.Invoices.Where(i => i.DueAt < now && !i.Paid);
if (!overdue.Any()) return;
foreach (var invoice in overdue) await _notifier.RemindAsync(invoice, ct);

// After
var overdue = await db.Invoices.Where(i => i.DueAt < now && !i.Paid).ToListAsync(ct);
if (overdue.Count == 0) return;
foreach (var invoice in overdue) await _notifier.RemindAsync(invoice, ct);
```

## EF Core: filtering after `ToList()`

```csharp
// Before: loads every order, then filters and pages in memory.
var page = db.Orders.ToList()
    .Where(o => o.CustomerId == customerId)
    .OrderByDescending(o => o.CreatedAt)
    .Take(20)
    .ToList();

// After: one SQL query with WHERE, ORDER BY and a row limit.
var page = await db.Orders.AsNoTracking()
    .Where(o => o.CustomerId == customerId)
    .OrderByDescending(o => o.CreatedAt)
    .Take(20)
    .ToListAsync(ct);
```

## Culture-safe comparisons

```csharp
// Before: in tr-TR, "ID".ToLower() is "ıd", so the header check fails.
if (header.Name.ToLower() == "x-request-id") { ... }
if (path.StartsWith("/admin")) { ... } // culture-sensitive

// After
if (string.Equals(header.Name, "X-Request-Id", StringComparison.OrdinalIgnoreCase)) { ... }
if (path.StartsWith("/admin", StringComparison.Ordinal)) { ... }
```
