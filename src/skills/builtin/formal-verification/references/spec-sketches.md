# Spec sketches

Short templates to paste into a finding. Fit the sketch to the code under review: real function names, real types, the property the PR relies on. Three to ten lines in the finding; the full versions below are for reference.

## Which tool

| Situation | Tool | What to state |
| --- | --- | --- |
| Pure function with a law (sum, round trip, idempotence, ordering) | Property-based test | the law, over generated inputs |
| A sequence of operations on one object (ledger, cache, bucket) | Stateful / model-based property test | an invariant after every step, or agreement with a simple model |
| A cheap check at a boundary | Assertion or DB constraint | the invariant, enforced at runtime |
| Several actors and interleavings (claims, leases, retries, replication) | TLA+ (TLC model checker) | a safety invariant over all interleavings |
| Relations and access rules (tenants, roles, sharing) | Alloy | an assertion over all small instances |
| A small, critical algorithm that must be right for every input | Dafny, Kani (Rust), Prusti, Creusot | pre- and postconditions, loop invariants, termination |

## Property tests

TypeScript, fast-check. Conservation and fairness of an allocation:

```ts
import fc from "fast-check";
import { test } from "bun:test";
import { allocate } from "../src/billing/allocate";

test("allocate conserves the total and is fair", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 1_000_000_000 }), fc.integer({ min: 1, max: 50 }), (cents, n) => {
      const parts = allocate(cents, n);
      return parts.length === n && parts.reduce((a, b) => a + b, 0) === cents && Math.max(...parts) - Math.min(...parts) <= 1;
    }),
  );
});

test("parse is the inverse of format", () => {
  fc.assert(fc.property(fc.integer({ min: -1e12, max: 1e12 }), (cents) => parseMoney(formatMoney(cents)) === cents));
});
```

Python, Hypothesis. A stateful test that checks conservation and no overdraft after every random transfer:

```python
from hypothesis import strategies as st
from hypothesis.stateful import RuleBasedStateMachine, invariant, rule

class LedgerMachine(RuleBasedStateMachine):
    def __init__(self):
        super().__init__()
        self.ledger = Ledger({"a": 1_000, "b": 1_000})

    @rule(src=st.sampled_from("ab"), dst=st.sampled_from("ab"), amount=st.integers(-10, 2_000))
    def transfer(self, src, dst, amount):
        try:
            self.ledger.transfer(src, dst, amount)
        except (InsufficientFunds, ValueError):
            pass  # a rejected transfer must change nothing

    @invariant()
    def conserved(self):
        assert sum(self.ledger.balances().values()) == 2_000

    @invariant()
    def no_overdraft(self):
        assert min(self.ledger.balances().values()) >= 0

TestLedger = LedgerMachine.TestCase
```

Rust, proptest. A quota that must never pass its limit, including on huge requests:

```rust
use proptest::prelude::*;

proptest! {
    #[test]
    fn quota_stays_within_limit(limit in 0u32..1_000_000, reqs in prop::collection::vec(any::<u32>(), 0..50)) {
        let mut q = Quota::new(limit);
        for n in reqs {
            let before = q.used();
            if q.try_consume(n) {
                prop_assert!(q.used() <= limit);
                prop_assert_eq!(u64::from(q.used()), u64::from(before) + u64::from(n));
            } else {
                prop_assert_eq!(q.used(), before);
            }
        }
    }
}
```

Rust, Kani (bounded proof over every input; arithmetic overflow is checked by default):

```rust
#[cfg(kani)]
#[kani::proof]
fn try_consume_keeps_limit() {
    let mut q = Quota { used: kani::any(), limit: kani::any() };
    kani::assume(q.used <= q.limit);
    if q.try_consume(kani::any()) {
        assert!(q.used <= q.limit);
    }
}
```

Java, jqwik. A comparator must be a total order before it goes into `sort` or a `TreeMap`:

```java
class VersionOrderProperties {
    @Property
    void antisymmetricAndTransitive(@ForAll("versions") Version a, @ForAll("versions") Version b, @ForAll("versions") Version c) {
        assertThat(Integer.signum(Version.ORDER.compare(a, b))).isEqualTo(-Integer.signum(Version.ORDER.compare(b, a)));
        if (Version.ORDER.compare(a, b) <= 0 && Version.ORDER.compare(b, c) <= 0) {
            assertThat(Version.ORDER.compare(a, c)).isLessThanOrEqualTo(0);
        }
    }

    @Provide
    Arbitrary<Version> versions() {
        Arbitrary<Integer> part = Arbitraries.integers().between(0, 20);
        return Combinators.combine(part, part, part).as(Version::new);
    }
}
```

Go, rapid. A token bucket: never above capacity, and a token is always available after a full interval:

```go
func TestBucketProperties(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		capacity := rapid.Int64Range(1, 100).Draw(t, "capacity")
		now := time.Unix(0, 0)
		b := NewBucket(capacity, time.Second, func() time.Time { return now })
		for _, d := range rapid.SliceOfN(rapid.Int64Range(0, int64(3*time.Second)), 1, 200).Draw(t, "steps") {
			now = now.Add(time.Duration(d))
			ok := b.Allow()
			if b.tokens < 0 || b.tokens > capacity {
				t.Fatalf("tokens = %d, capacity = %d", b.tokens, capacity)
			}
			if time.Duration(d) >= time.Second && !ok {
				t.Fatalf("no token after waiting %v", time.Duration(d))
			}
		}
	})
}
```

Haskell's QuickCheck has the same shape: `prop_split n c = n > 0 ==> sum (split c n) == c`.

## Assertions and constraints

- Put cheap invariants where the state changes: `assert!(from.balance >= 0)` after a debit in Rust (`debug_assert!` is gone in release builds), `Preconditions.checkArgument(amount > 0)` in Java, an explicit `if ... raise` in Python (plain `assert` is removed under `python -O`).
- Let the database hold the line for persisted invariants: `CHECK (balance_cents >= 0)`, `UNIQUE (idempotency_key)`, a foreign key, `CHECK (status IN (...))`. For double-entry ledgers, a deferred constraint trigger that checks `SUM(amount) = 0` per transaction id at commit.

## TLA+: two workers claiming a job

Checks the classic "select a free job, then update it" race. With `Atomic = FALSE` TLC finds a five-state trace where both workers run `j1`; with `Atomic = TRUE` (the update re-checks `owner IS NULL` and gives up on zero rows) the invariant holds.

```tla
---------------------------- MODULE JobClaim ----------------------------
CONSTANTS Workers, Jobs, Atomic, None
VARIABLES owner, pc, picked
vars == <<owner, pc, picked>>

Init == /\ owner  = [j \in Jobs |-> None]
        /\ pc     = [w \in Workers |-> "idle"]
        /\ picked = [w \in Workers |-> None]

Read(w) == /\ pc[w] = "idle"
           /\ \E j \in Jobs : /\ owner[j] = None
                              /\ picked' = [picked EXCEPT ![w] = j]
           /\ pc' = [pc EXCEPT ![w] = "read"]
           /\ UNCHANGED owner

Claim(w) == /\ pc[w] = "read"
            /\ IF Atomic /\ owner[picked[w]] # None
                 THEN /\ pc' = [pc EXCEPT ![w] = "idle"]
                      /\ UNCHANGED owner
                 ELSE /\ owner' = [owner EXCEPT ![picked[w]] = w]
                      /\ pc' = [pc EXCEPT ![w] = "running"]
            /\ UNCHANGED picked

Next == \E w \in Workers : Read(w) \/ Claim(w)
Spec == Init /\ [][Next]_vars

NoDoubleRun == \A a, b \in Workers :
                 (a # b /\ pc[a] = "running" /\ pc[b] = "running") => picked[a] # picked[b]
=============================================================================
```

`JobClaim.cfg`:

```
CONSTANTS Workers = {w1, w2}  Jobs = {j1}  Atomic = FALSE  None = None
SPECIFICATION Spec
INVARIANT NoDoubleRun
CHECK_DEADLOCK FALSE
```

The same shape covers leases (add a clock and an expiry, check that a holder never writes with an old fencing token) and retries (add a `Fail` action, check that an effect happens at most once).

## Alloy: tenant isolation

```alloy
sig Tenant {}
abstract sig Role {}
one sig Member, Admin, Staff extends Role {}
sig User { tenant: one Tenant, role: one Role }
sig Doc { owner: one Tenant }

-- the rule as the PR writes it
pred canRead[u: User, d: Doc] {
  u.tenant = d.owner or u.role = Admin
}

-- only internal staff may cross tenants
assert TenantIsolation {
  all u: User, d: Doc | (canRead[u, d] and u.role != Staff) implies u.tenant = d.owner
}
check TenantIsolation for 4
```

The analyzer returns an Admin of one tenant reading another tenant's document. Fixing the predicate to `u.tenant = d.owner or u.role = Staff` makes the check pass.

## Dafny: an exact split

```dafny
function Sum(s: seq<int>): int
{
  if |s| == 0 then 0 else Sum(s[..|s|-1]) + s[|s|-1]
}

method Split(total: nat, n: nat) returns (parts: seq<int>)
  requires n > 0
  ensures |parts| == n
  ensures Sum(parts) == total
  ensures forall k :: 0 <= k < n ==> parts[k] == total / n || parts[k] == total / n + 1
{
  var base, extra := total / n, total % n;
  parts := [];
  var i := 0;
  while i < n
    invariant 0 <= i <= n
    invariant |parts| == i
    invariant Sum(parts) == i * base + (if i < extra then i else extra)
    invariant forall k :: 0 <= k < i ==> parts[k] == base || parts[k] == base + 1
    decreases n - i
  {
    var p := if i < extra then base + 1 else base;
    assert (parts + [p])[..|parts|] == parts;
    parts := parts + [p];
    i := i + 1;
  }
}
```

`requires` is the precondition, `ensures` the postcondition, the loop `invariant`s are what holds on every iteration, and `decreases n - i` is the termination variant. If the verifier stalls on the multiplication, add `assert total == n * base + extra;` after the loop.
