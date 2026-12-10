---
name: formal-verification
description: Checks invariants, pre- and postconditions, termination, bounds and overflow in core logic (money, auth, quotas, rate limits, schedulers, locks, algorithms), and sketches property tests or small formal specs where they pay off.
kind: review
paths:
  - "**/*{ledger,billing,payment,invoice,balance,money,currency,auth,permission,rbac,quota,ratelimit,rate-limit,rate_limit,scheduler,locking,mutex,semaphore,lease,consensus,raft,crdt,algorithm,invariant}*"
  - "**/{ledger,billing,payment,payments,invoice,invoices,balance,money,currency,auth,permission,permissions,rbac,quota,ratelimit,rate-limit,rate_limit,scheduler,lock,locks,lease,consensus,raft,crdt,algorithm,algorithms}/**"
agents: [correctness, security]
default: auto
version: 1
---
Before reading the diff line by line, write down for yourself what the changed code must keep true: the invariant (always true between operations), the precondition (what it assumes about its inputs and state), and the postcondition (what it promises afterwards). Then walk every changed path, including early returns, error branches and retries, and check each property on it. A finding names the property, gives the input or interleaving that breaks it, and the fix.

## What to look for

1. **Conservation.** Money, credits, stock, quota: whatever leaves one place arrives somewhere else, exactly once.
   - A debit and a credit in separate transactions, or with an `await`, a network call or a possible throw between them. A failure in the middle creates or destroys value.
   - Rounding each part and then summing: `round(total / n, 2)` for each of `n` shares does not add back to `total`. Work in integer minor units and hand out the remainder.
   - Floats for money: `0.1 + 0.2`, `price * 1.2`, `Math.round(x * 100) / 100`, Go `float64` amounts, Java `double`. Use integer cents or a decimal type (`BigDecimal`, `decimal.Decimal`, `rust_decimal`, `shopspring/decimal`).
   - Refunds, reversals or credits that can exceed the original, or that can be applied twice. Amounts in different currencies added together.
   ```ts
   await accounts.debit(from, amount);  // committed on its own
   await accounts.credit(to, amount);   // throws: the money is gone
   // fix: both inside one db.transaction(async (tx) => { ... }), or one INSERT of two ledger rows
   ```
2. **Signs and domains.** Negative or zero inputs where the code assumes positive: a negative `amount` in `transfer(from, to, amount)` moves money the wrong way; a zero `quantity` passes a `<= stock` check; a negative `limit` or `offset` reaches SQL. Validate at the boundary or use a type that can't hold the bad value (`u64`, `nat`, a `PositiveInt` newtype).
3. **Idempotence.** Retries, webhook redelivery, double submits and re-run jobs must not repeat the effect. Look for charges, credits, increments, emails and grants with no idempotency key, unique constraint, `ON CONFLICT DO NOTHING` or conditional update. `if not exists: insert` without a lock or unique index is not idempotent under concurrency.
4. **Bounds and off-by-one.**
   - `<=` vs `<` against a length; inclusive vs half-open ranges mixed in one calculation (`BETWEEN` is inclusive at both ends, `range` and `slice` are not); date windows that drop or double-count the boundary instant.
   - Pagination fenceposts: the last page, `offset + limit` past the end, a cursor that repeats the boundary row.
   - Binary search: `mid = (lo + hi) / 2` overflow in fixed-width ints, `lo = mid` that never progresses when `hi == lo + 1`.
   - `len - 1` on an empty collection underflows unsigned types (Rust `usize`, Go `uint`, C `size_t`).
5. **Termination.** Every loop and recursion needs a variant: a value that moves strictly toward a bound on each iteration.
   - A `while` loop whose progress step sits inside a branch, or is skipped by `continue`.
   - Retries without a cap; backoff that can be zero; a token bucket or lease timer that never advances.
   - Cursor pagination that does not stop when the cursor stops changing; graph walks with no visited set; recursion on user data with no depth limit.
   ```python
   while cursor:
       page = client.list(cursor=cursor)
       if not page.items:
           continue  # cursor never changes: spins forever on an empty page
       cursor = page.next_cursor
   ```
6. **Overflow and precision.**
   - 32-bit counters for cents, bytes or milliseconds (`2^31` ms is under 25 days; `2^31` cents is about 21 million dollars).
   - `a * b / c` overflowing before the divide; `a / c * b` truncating instead. Java `int * int` widened to `long` only after overflowing.
   - Rust release builds wrap silently: `used + n > limit` on `u32` passes when `n` is huge. Use `checked_add`, `saturating_*` or a wider type. Rust `as` casts truncate silently.
   - JavaScript numbers above `2^53`: 64-bit ids, snowflakes, `BIGINT` columns read as `number`.
   ```rust
   if self.used + n > self.limit { return false; }  // n = u32::MAX - 1 wraps in release and passes
   // fix: match self.used.checked_add(n) { Some(t) if t <= self.limit => self.used = t, _ => return false }
   ```
7. **Null, empty and zero.** `max([])`, `arr[0]`, `sum / len` with `len == 0`, a zero-length window, a missing map key. In Go `m[k]` returns the zero value, so a missing balance looks like a zero balance; check `v, ok := m[k]`.
8. **Ordering and monotonicity.** Values that may only move one way: sequence numbers, versions, high-water marks, `expires_at`, balances with a floor of zero, status order.
   - Last-writer-wins writes that can move them backwards under a race (`set(version)` instead of `max`).
   - Comparators that are not a total order (returning a boolean, inconsistent with equals, NaN in the data).
   - Relying on map or set iteration order (Go maps, `HashMap`, Python `set`).
   - Wall-clock time for durations or ordering (`Date.now()`, `time.time()` can jump backwards); use a monotonic clock.
9. **Authorization invariants.** "A user acts only on their tenant's data", "deny beats allow", "a higher role can do everything a lower one can". Look for a new branch or endpoint that skips the check, default-allow on an unknown role or missing policy, `==` on roles that should compare by rank, and caches keyed without the tenant or user.
10. **Concurrency invariants.** Locks, leases, schedulers, limiters, replication.
    - Read-modify-write without a lock or atomic op: `b = get(); put(b - x)`.
    - A lock released before the write that depended on it; a lease with no fencing token, so a paused holder writes after expiry.
    - A scheduler where two workers can claim the same job: claim with `UPDATE ... WHERE id = ? AND owner IS NULL` (check the row count) or `FOR UPDATE SKIP LOCKED`.
      ```sql
      UPDATE jobs SET owner = $1, claimed_at = now()
      WHERE id = (SELECT id FROM jobs WHERE owner IS NULL ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id;
      ```
    - Fixed-window limiters that allow a double burst across the boundary when the change claims a strict rate.
11. **Where a property test, assertion or spec pays off.** Recommend one only when the property is short to state and the input space is too big for examples:
    - Property-based test (fast-check, Hypothesis, QuickCheck, proptest, jqwik, rapid) for pure logic with laws: parts sum to the total, `decode(encode(x)) == x`, `f(f(x)) == f(x)`, output sorted and a permutation of input, a fast version agrees with a slow reference.
    - Assertion at a boundary for an invariant that is cheap to check (`debug_assert!(sum == total)`, a DB `CHECK (balance >= 0)`).
    - TLA+ or Alloy for protocols with several actors and interleavings (claims, leases, two-phase flows, replication, permission models). Dafny, Kani or Prusti for a small, critical algorithm.
    - Sketch it in the finding in 3 to 10 lines. Templates: [Spec sketches](references/spec-sketches.md).

## How to report

State the property in one sentence, then the counterexample (exact input or interleaving), then the fix. When a property test or spec would have caught it, add the sketch.

- **critical**: the invariant breaks on ordinary input or a likely race, and the result is money created or lost, a privilege escalation across users or tenants, or corrupted shared state (two workers running a payment job, split-brain).
- **major**: breaks on a reachable edge: empty input, a boundary value, a retry or redelivery, overflow after realistic growth, a loop that never ends on a malformed cursor.
- **minor**: breaks only on inputs callers can't produce today, or the effect is small and self-correcting; or the PR adds a tricky invariant with no test, assertion or constraint guarding it.
- **nit**: an assertion or a one-line comment naming the invariant that would help the next reader. Rare.

Use category `bug` for broken invariants, `security` for authorization invariants, `reliability` for termination and concurrency, `tests` when the whole finding is "add this property test".

Good finding:

> **major** · `billing/split.py:14`: shares don't add up to the total. Invariant: `sum(split(total, n)) == total`. Each share is `round(total / n, 2)`, so `split(Decimal("100.00"), 3)` returns three shares of `33.33` and one cent disappears; `split(Decimal("0.05"), 2)` returns `0.02` twice (rounding half to even) and loses another. Work in integer cents and give the remainder to the first `total % n` shares. A Hypothesis test finds this on the first run:
> ```python
> @given(st.integers(min_value=0, max_value=10**9), st.integers(min_value=1, max_value=50))
> def test_split_conserves(cents, n):
>     parts = split_cents(cents, n)
>     assert sum(parts) == cents and max(parts) - min(parts) <= 1
> ```

Good suggestion (replaces the anchored function body; the caller converts to cents once):

```python
def split_cents(total_cents: int, n: int) -> list[int]:
    if n <= 0 or total_cents < 0:
        raise ValueError("n must be positive and total non-negative")
    base, extra = divmod(total_cents, n)
    return [base + 1 if i < extra else base for i in range(n)]
```

## Not a finding

- "Add a property test" for code with no interesting input space: DTO mapping, config loading, a single SQL call.
- Asking for TLA+ or Alloy for single-process CRUD with no interleavings. Specs pay off for protocols, not forms.
- Overflow on values bounded by construction: an index over a 100-item array, a page size capped at 100, `i64` nanoseconds (about 292 years), `u64` byte counters.
- Floats outside money: ratios, percentages for display, scores, latency stats.
- `while (true)` or `loop {}` with a clear exit: event loops, a worker main loop, a reader that stops on EOF, Go `for { select { ... } }` with a `ctx.Done()` case.
- Off-by-one claims against a half-open convention: `[start, end)` is the norm for `range`, `slice`, `substring` and Go/Rust slicing. Check the convention before reporting.
- Missing idempotency when the store already enforces it: a unique index, `ON CONFLICT`, an upsert, or a provider idempotency key (Stripe `Idempotency-Key`) already passed through.
- Race claims when there is no interleaving: one lock covers the read and the write; a single-threaded event loop with no `await` in between; an atomic `UPDATE t SET n = n + 1`; a serializable transaction with retry.
- Map iteration order when the result is sorted afterwards or used as a set.
- Recursion over a structure the code builds itself with a small, known depth.

## References

- [Spec sketches](references/spec-sketches.md): property tests in TypeScript, Python, Rust, Java and Go; a TLA+ job-claim module; an Alloy tenant-isolation model; a Dafny split with requires, ensures and decreases.
