# Java and Kotlin edge cases: before and after

## `Collectors.toMap` on keys that can repeat

```java
// Before: an order with the same SKU on two lines throws IllegalStateException: Duplicate key.
Map<String, Integer> qtyBySku = order.getLines().stream()
    .collect(Collectors.toMap(Line::getSku, Line::getQuantity));

// After: say what happens to duplicates.
Map<String, Integer> qtyBySku = order.getLines().stream()
    .collect(Collectors.toMap(Line::getSku, Line::getQuantity, Integer::sum));
```

## Spring self-invocation

```java
// Before: importAll calls saveBatch through `this`, so the @Transactional proxy never runs
// and each save commits on its own.
@Service
public class ImportService {
    public void importAll(List<Row> rows) {
        for (List<Row> batch : Lists.partition(rows, 500)) {
            saveBatch(batch);
        }
    }

    @Transactional
    public void saveBatch(List<Row> batch) { ... }
}

// After: put the boundary on the method callers enter through, or move saveBatch to another bean
// (or call it through TransactionTemplate).
@Transactional(rollbackFor = Exception.class)
public void importAll(List<Row> rows) { ... }
```

## Entity equality with a generated id

```java
// Before: id is null until persist, so hashCode changes after flush and the entity
// can no longer be found in the HashSet it was added to.
@Override public int hashCode() { return Objects.hash(id); }

// After: equal only when both ids are set; a constant hash keeps set membership stable.
@Override
public boolean equals(Object o) {
    if (this == o) return true;
    if (!(o instanceof Invoice other)) return false;
    return id != null && id.equals(other.id);
}

@Override public int hashCode() { return Invoice.class.hashCode(); }
```

## `ThreadLocal` on pooled threads

```java
// Before: the next request handled by this thread still sees the previous tenant.
TenantContext.set(tenantId);
chain.doFilter(request, response);

// After
TenantContext.set(tenantId);
try {
    chain.doFilter(request, response);
} finally {
    TenantContext.clear(); // calls ThreadLocal.remove()
}
```

## Interrupts

```java
// Before: the interrupt flag is cleared and the worker loop never notices shutdown.
try {
    queue.take();
} catch (InterruptedException e) {
    log.warn("interrupted", e);
}

// After
} catch (InterruptedException e) {
    Thread.currentThread().interrupt();
    return;
}
```

## Kotlin: structured scope instead of `GlobalScope`

```kotlin
// Before: the job outlives the component, keeps running after shutdown, and its failure is only logged.
fun start() {
    GlobalScope.launch { poller.run() }
}

// After: the owner cancels its scope when it stops.
class SyncService(private val poller: Poller) : AutoCloseable {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun start() {
        scope.launch { poller.run() }
    }

    override fun close() = scope.cancel()
}
```

## Kotlin: blocking call on the wrong dispatcher

```kotlin
// Before: JDBC blocks the caller's thread: Main freezes the UI, Default has only one thread per core.
suspend fun load(id: Long): User = jdbc.queryForObject(SQL, mapper, id)

// After
suspend fun load(id: Long): User = withContext(Dispatchers.IO) {
    jdbc.queryForObject(SQL, mapper, id)
}
```
