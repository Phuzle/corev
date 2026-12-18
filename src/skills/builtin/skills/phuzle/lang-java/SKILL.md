---
name: lang-java
description: Java and Kotlin bugs that compile cleanly, such as boxed equality, broken equals and hashCode, stream collector traps, BigDecimal and overflow, leaked resources and threads, Spring proxy and JPA pitfalls, and Kotlin null-safety and coroutine cancellation mistakes.
kind: language
languages: [java, kotlin]
default: auto
version: 1
---
Assume the compiler, IDE inspections and SpotBugs-style checks already ran: look for what they miss. Check the JDK release (`maven.compiler.release`, Gradle `toolchain`), Spring Boot and Kotlin versions before reporting version-dependent behaviour.

## What to look for

1. **Equality and hashing.**
   - `==` on `String`, `Integer`, `Long` or other boxed values compares references. It passes tests with small numbers because `Integer.valueOf` and `Long.valueOf` cache −128..127, then fails for real ids. Use `equals` or `Objects.equals`.
   - `equals` overridden without `hashCode` (or the reverse): instances break as `HashMap` keys and `HashSet` elements.
   - `hashCode` reading mutable fields of an object used as a map key or set element: mutate it after insertion and `get`, `contains` and `remove` stop finding it.
   - `BigDecimal.equals` compares scale: `new BigDecimal("2.0").equals(new BigDecimal("2.00"))` is false, also as a `HashMap` key. Use `compareTo(...) == 0`.
   - JPA entities: `equals`/`hashCode` on a generated `@Id` (null until persist, so the hash changes and the entity is lost in a `HashSet`), or Lombok `@Data`/`@EqualsAndHashCode` on entities (touches lazy collections, recurses on bidirectional relations).
2. **Null and unboxing.**
   - Unboxing null throws `NullPointerException`: `int n = map.get(key)`, `long total = order.getDiscount()` on a `Long` getter, `if (user.getActive())` on a `Boolean`.
   - A ternary mixing boxed and primitive operands unboxes: `Integer x = cond ? map.get(k) : 0` throws when `map.get(k)` is null.
   - `Optional.get()` without a presence check; `Optional.of(v)` where `v` can be null (use `ofNullable`).
   - `List.of`, `Set.of` and `Map.of` reject null elements, and their `contains(null)` throws.
3. **Collections.**
   - `list.remove(x)` or `add` inside a for-each over the same list: `ConcurrentModificationException`, or a silently skipped element when the removed one is second to last. Use `removeIf` or `Iterator.remove()`.
   - `Arrays.asList(...)` is fixed-size (`add`/`remove` throw `UnsupportedOperationException`, `set` writes through to the array). `List.of`, `Stream.toList()` (Java 16+) and `Collections.unmodifiableList` reject mutation; a later `add` fails at runtime.
   - `subList` is a view: structural changes to the parent make it throw `ConcurrentModificationException`, and holding it keeps the whole parent alive.
   - `HashMap`/`HashSet` iteration order is not insertion order: output that must be stable needs `LinkedHashMap` or a sort.
4. **Streams.**
   - `Collectors.toMap(k, v)` throws `IllegalStateException` ("Duplicate key") when two elements share a key and `NullPointerException` when a value is null. Pass a merge function or use `groupingBy`.
   - A `Stream` kept in a variable and consumed twice: "stream has already been operated upon or closed".
   - Side effects in `peek` (since Java 9, `list.stream().peek(...).count()` may skip the pipeline entirely), or `parallel()` streams whose `forEach`/`map` add to a shared `ArrayList` or `HashMap`. Collect instead.
   - `Files.lines`, `Files.list` and `Files.walk` hold open file handles: use them in try-with-resources.
5. **Numbers.**
   - `new BigDecimal(0.1)` is 0.1000000000000000055511151231257827…: use `BigDecimal.valueOf(double)` or the `String` constructor. `a.divide(b)` with no scale or `RoundingMode` throws `ArithmeticException` on non-terminating results such as 1/3.
   - `Math.abs(Integer.MIN_VALUE)` is still negative, so `Math.abs(key.hashCode()) % n` can be a negative index; `hashCode() % n` alone is negative for half of all hashes. Use `Math.floorMod(key.hashCode(), n)`.
   - `(int) someLong` truncates silently: use `Math.toIntExact`. `int` math overflows before widening: `long ms = days * 24 * 60 * 60 * 1000` with `int days` wraps from 25 days. Write `24L` or use `Duration`.
6. **Resources and control flow.**
   - `InputStream`, `Reader`, JDBC `Connection`/`PreparedStatement`/`ResultSet`, `ZipFile` opened without try-with-resources, or closed only on the happy path.
   - `return` or `throw` inside `finally` discards the exception from the `try` block.
   - `catch (InterruptedException e)` that logs or ignores it without `Thread.currentThread().interrupt()`: the cancel signal is lost and the thread keeps working.
7. **Threads and executors** (the `concurrency` skill owns generic races).
   - A `static` or shared `SimpleDateFormat`, `DecimalFormat` or `MessageDigest` used from several threads: wrong output, no exception. Use `DateTimeFormatter`.
   - Double-checked locking on a field that is not `volatile`.
   - `synchronized` on a boxed value, a `String` literal, or a field that gets reassigned (`synchronized (count)` around `count++`): threads lock different objects, or unrelated code shares an interned lock.
   - `Executors.newFixedThreadPool(...)` created per call or never shut down: threads leak and non-daemon threads keep the JVM alive. `ExecutorService` is `AutoCloseable` from Java 19.
   - `CompletableFuture.runAsync`/`supplyAsync` whose result is dropped: exceptions vanish. Chain `exceptionally`/`whenComplete` or join it. Blocking I/O in `supplyAsync` without an executor runs on the shared `ForkJoinPool.commonPool()`.
   - `ThreadLocal.set` on pooled threads (servlet containers, executors) without `remove()` in `finally`: the next task on that thread sees the previous request's user or tenant.
   - Virtual threads on JDK 21–23: blocking I/O inside `synchronized` pins the carrier thread and can stall the scheduler. Use `ReentrantLock`. JDK 24 removed this pinning (JEP 491).
8. **Spring.**
   - `@Transactional`, `@Async` or `@Cacheable` on a `private` or `final` method (before Spring 6, any non-`public` method), or called from the same class (`this.saveBatch(...)`): the proxy is bypassed, so there is no transaction, no async thread, no cache.
   - Rollback happens only for unchecked exceptions by default. A checked exception (`IOException`, a custom `extends Exception`) thrown from a `@Transactional` method commits the partial work. Add `rollbackFor = Exception.class` or throw an unchecked exception.
   - Catching an exception from an inner `@Transactional` call and carrying on: the shared transaction is already rollback-only, and the outer commit throws `UnexpectedRollbackException`.
   - Instance fields in singleton beans (`@Service`, `@RestController`, `@Component`) that hold per-request state: every concurrent request shares them.
9. **JPA and Hibernate.**
   - `FetchType.EAGER` on collections, and the JPA default of EAGER on `@ManyToOne`/`@OneToOne`: every load pulls the graph; two eager `List` collections throw `MultipleBagFetchException`.
   - `LazyInitializationException`: a lazy association read after the transaction closed (a controller with `spring.jpa.open-in-view=false`, Jackson serialising an entity, an `@Async` method). Fetch it in the query (`JOIN FETCH`, `@EntityGraph`) or map to a DTO inside the transaction.
10. **Kotlin.**
   - `!!` on values that can really be null (map lookups, JSON fields, Java getters): an NPE far from the cause. Use `?:` with `error(...)`, `requireNotNull(x) { "..." }`, or handle the null.
   - Platform types: a Java return value stored without a declared type keeps unknown nullability (`String!`) and fails later. Declare `String?` at the boundary unless the Java side is annotated `@NonNull`.
   - `lateinit var` read before assignment throws `UninitializedPropertyAccessException`; check `::field.isInitialized` on paths that can run first.
   - `data class` with `var` properties used as map keys or set elements (mutation changes `hashCode`); `copy()` is shallow, so a `MutableList` inside is shared; properties declared in the class body are left out of `equals`, `hashCode` and `copy`.
   - `===` (reference identity) used where `==` (calls `equals`) was meant.
   - `when` on a sealed type or enum with an `else ->` branch: a new subclass falls into the fallback silently. List the cases. Kotlin 1.7+ rejects non-exhaustive `when` statements on sealed types; earlier versions only warn.
11. **Kotlin coroutines.**
   - `GlobalScope.launch`/`async`: no owner, never cancelled, failures only reach the default handler. Use a lifecycle scope (`viewModelScope`, `lifecycleScope`, an injected `CoroutineScope`) or `coroutineScope { }`.
   - `runBlocking` on a request thread, the Android main thread or inside a coroutine: blocks the thread (ANR, exhausted server threads, deadlock on a single-threaded dispatcher).
   - `catch (e: Exception)` or `runCatching { }` around suspending calls swallows `CancellationException`, so a cancelled coroutine keeps running (a `while (true)` loop around `delay` spins). Rethrow it before the general catch.
   - Blocking calls (`Thread.sleep`, JDBC, `File.readText`, OkHttp `execute()`) without `withContext(Dispatchers.IO)`; `Thread.sleep` where `delay` was meant.
   - `coroutineScope` cancels all children when one fails; `supervisorScope` keeps siblings running, and a failed `launch` child goes to the `CoroutineExceptionHandler`. `launch(SupervisorJob()) { }` supervises nothing: it detaches the coroutine from its parent.

## How to report

- **critical**: crashes or corrupts on a common path: unboxing null or `!!` on normal input in a request handler, `@Transactional` silently missing around multi-row writes, a shared `SimpleDateFormat` corrupting dates, a `ThreadLocal` leaking one user's identity into another request.
- **major**: fails under realistic conditions: boxed `==` on ids, `toMap` without a merge function on keys that can repeat, a checked exception committing partial work, a swallowed `CancellationException`, `GlobalScope` work that outlives its owner, an unclosed stream or connection per request, a `LazyInitializationException` path.
- **minor**: correct today but fragile: `Optional.get()` guarded by a check elsewhere, `EAGER` on a small to-one relation, an executor that is never shut down in a short-lived CLI, `HashMap` order in log output.
- **nit**: idiom only (`var`, `final` everywhere, Kotlin scope-function choice). Skip unless asked.

Good finding:

> **major** · `src/main/java/com/acme/cache/ShardRouter.java:18`: `Math.abs(key.hashCode()) % shards.length` is negative when `hashCode()` returns `Integer.MIN_VALUE` (`Math.abs` overflows and returns it unchanged), so every request for such a key throws `ArrayIndexOutOfBoundsException`. Use `Math.floorMod(key.hashCode(), shards.length)`.

Good suggestion (a loop that still stops on cancellation):

```kotlin
try {
    syncOnce()
} catch (e: CancellationException) {
    throw e // let the scope stop this loop
} catch (e: Exception) {
    log.warn("sync failed", e)
}
```

## Not a finding

- `==` on primitives, enums, or against `null`; `Integer == int` (it unboxes and compares values); `==` on strings in Kotlin (it calls `equals`).
- `Optional.get()` right after `isPresent()` in the same branch; `orElseThrow()`.
- `Collectors.toMap` on keys unique by construction (primary keys from one query, `Function.identity()` over a `Set`).
- No try-with-resources for `ByteArrayInputStream`, `StringReader` or `StringWriter` (nothing to release).
- An executor or `CoroutineScope` owned by a bean with a shutdown hook (`@PreDestroy`, a Spring-managed `ThreadPoolTaskExecutor`).
- `SimpleDateFormat` as a local variable; `synchronized` blocks on JDK 24+ or on platform threads.
- `runBlocking` in `main`, in tests, or at a CLI entry point; `!!` in tests.
- `lateinit` fields set by dependency injection, `@BeforeEach`, or Android `onCreate` before any use.
- Lombok `@Data` on DTOs and value objects that are not JPA entities.
- `@Transactional` or `@Service` on a final-by-default Kotlin class when the build applies the `kotlin-spring` (all-open) plugin.
- Generated code (protobuf, jOOQ, MapStruct, OpenAPI clients).

## References

- [references/examples.md](references/examples.md): before/after code for `toMap` merges, Spring self-invocation, entity equality, `ThreadLocal` cleanup and coroutine scopes.
