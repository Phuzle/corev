# Statechart patterns

Ways to make states and transitions explicit, by stack. Use the smallest one that fits: a union and a reducer for one screen, a transition table for a persisted lifecycle, a machine library when there are timers, nested states or invoked work.

## XState v5: a request with cancel, timeout and retry

Leaving `loading` stops the invoked actor, so a late response can't land in the wrong state. `reenter: true` restarts the request when a new search arrives mid-flight.

```ts
import { assign, fromPromise, setup } from "xstate";

type Item = { id: string; title: string };

const search = fromPromise<Item[], { q: string }>(async ({ input, signal }) => {
  const res = await fetch(`/api/search?q=${encodeURIComponent(input.q)}`, { signal });
  if (!res.ok) throw new Error(`search failed: ${res.status}`);
  return res.json();
});

export const searchMachine = setup({
  types: {
    context: {} as { q: string; items: Item[]; error: string | null },
    events: {} as { type: "SEARCH"; q: string } | { type: "RETRY" } | { type: "CLEAR" },
  },
  actors: { search },
}).createMachine({
  id: "search",
  initial: "idle",
  context: { q: "", items: [], error: null },
  states: {
    idle: { on: { SEARCH: { target: "loading", actions: assign({ q: ({ event }) => event.q }) } } },
    loading: {
      invoke: {
        src: "search",
        input: ({ context }) => ({ q: context.q }),
        onDone: { target: "done", actions: assign({ items: ({ event }) => event.output, error: null }) },
        onError: { target: "failed", actions: assign({ error: ({ event }) => String(event.error) }) },
      },
      after: { 10_000: { target: "failed", actions: assign({ error: "timed out" }) } },
      on: {
        SEARCH: { target: "loading", reenter: true, actions: assign({ q: ({ event }) => event.q }) },
        CLEAR: "idle",
      },
    },
    done: { on: { SEARCH: { target: "loading", actions: assign({ q: ({ event }) => event.q }) }, CLEAR: "idle" } },
    failed: { on: { RETRY: "loading", CLEAR: "idle" } },
  },
});
```

An order lifecycle with guards and final states:

```ts
export const orderMachine = setup({
  types: {
    context: {} as { captured: number; refunded: number },
    events: {} as { type: "PAID"; amount: number } | { type: "SHIP" } | { type: "REFUND"; amount: number } | { type: "CANCEL" },
  },
  guards: {
    refundFits: ({ context, event }) => event.type === "REFUND" && event.amount > 0 && context.refunded + event.amount <= context.captured,
  },
}).createMachine({
  initial: "pending",
  context: { captured: 0, refunded: 0 },
  states: {
    pending: { on: { PAID: { target: "paid", actions: assign({ captured: ({ event }) => event.amount }) }, CANCEL: "cancelled" } },
    paid: { on: { SHIP: "shipped", REFUND: { guard: "refundFits", target: "refunded" } } },
    shipped: { on: { REFUND: { guard: "refundFits", target: "refunded" } } },
    refunded: { type: "final" },
    cancelled: { type: "final" },
  },
});
```

Things to check in XState code: every `invoke` has `onError`; long waits have `after`; guards are named in `setup` (testable); events that matter in a state are listed there (unlisted events are ignored silently).

## TypeScript: discriminated-union reducer

```ts
type State =
  | { status: "idle" }
  | { status: "submitting"; requestId: string }
  | { status: "succeeded"; orderId: string }
  | { status: "failed"; error: string };

type Action =
  | { type: "submit"; requestId: string }
  | { type: "resolved"; requestId: string; orderId: string }
  | { type: "rejected"; requestId: string; error: string }
  | { type: "reset" };

function assertNever(x: never): never {
  throw new Error(`unhandled: ${JSON.stringify(x)}`);
}

export function checkout(state: State, action: Action): State {
  switch (action.type) {
    case "submit": // a second click while submitting does nothing
      return state.status === "submitting" ? state : { status: "submitting", requestId: action.requestId };
    case "resolved": // a response for an older request is ignored
      return state.status === "submitting" && state.requestId === action.requestId ? { status: "succeeded", orderId: action.orderId } : state;
    case "rejected":
      return state.status === "submitting" && state.requestId === action.requestId ? { status: "failed", error: action.error } : state;
    case "reset":
      return { status: "idle" };
    default:
      return assertNever(action);
  }
}
```

Render with a `switch (state.status)` that ends in `assertNever(state)` too, so a new status breaks the build instead of rendering nothing.

## React: dropping stale results without a library

```tsx
useEffect(() => {
  const ctrl = new AbortController();
  setState({ status: "loading", q });
  fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((items) => { if (!ctrl.signal.aborted) setState({ status: "done", q, items }); })
    .catch((e) => { if (!ctrl.signal.aborted) setState({ status: "failed", q, error: String(e) }); });
  return () => ctrl.abort();
}, [q]);
```

Outside React the same idea is a generation counter: `const gen = ++this.gen; const r = await load(); if (gen !== this.gen) return;`.

## Kotlin: sealed types and an exhaustive transition function

```kotlin
sealed interface Payment {
    data object Created : Payment
    data class Authorized(val authId: String) : Payment
    data class Captured(val amount: Long) : Payment
    data class Refunded(val amount: Long) : Payment
    data class Failed(val reason: String) : Payment
}

sealed interface PaymentEvent {
    data class Authorize(val authId: String) : PaymentEvent
    data class Capture(val amount: Long) : PaymentEvent
    data class Refund(val amount: Long) : PaymentEvent
    data class Fail(val reason: String) : PaymentEvent
}

/** The next state, or null when the event is not allowed in this state. */
fun Payment.next(e: PaymentEvent): Payment? = when (this) {
    Payment.Created -> when (e) {
        is PaymentEvent.Authorize -> Payment.Authorized(e.authId)
        is PaymentEvent.Fail -> Payment.Failed(e.reason)
        else -> null
    }
    is Payment.Authorized -> when (e) {
        is PaymentEvent.Capture -> Payment.Captured(e.amount)
        is PaymentEvent.Fail -> Payment.Failed(e.reason)
        else -> null
    }
    is Payment.Captured -> if (e is PaymentEvent.Refund && e.amount in 1..amount) Payment.Refunded(e.amount) else null
    is Payment.Refunded, is Payment.Failed -> null
}
```

The outer `when` has no `else`, so adding a state fails to compile until it is handled. The inner `else -> null` is a deliberate "not allowed here".

## Go: status type and transition table

```go
type Status string

const (
	Queued    Status = "queued"
	Running   Status = "running"
	Done      Status = "done"
	Failed    Status = "failed"
	Cancelled Status = "cancelled"
)

// Done and Cancelled are final: no entry.
var next = map[Status][]Status{
	Queued:  {Running, Cancelled},
	Running: {Done, Failed, Cancelled, Queued}, // Queued: lease expired, retry
	Failed:  {Queued},
}

func CanMove(from, to Status) bool { return slices.Contains(next[from], to) }

var ErrStale = errors.New("status changed underneath us")

func Move(ctx context.Context, db *sql.DB, id int64, from, to Status) error {
	if !CanMove(from, to) {
		return fmt.Errorf("job %d: %s -> %s is not allowed", id, from, to)
	}
	res, err := db.ExecContext(ctx, `UPDATE jobs SET status = $1, updated_at = now() WHERE id = $2 AND status = $3`, to, id, from)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrStale
	}
	return nil
}
```

Test it by walking every pair: for each `from` and `to` in the full status list, assert `CanMove` matches the table you wrote in the design doc.

## Python: enum, table and match

```python
from enum import StrEnum
from typing import assert_never

class OrderStatus(StrEnum):
    PENDING = "pending"
    PAID = "paid"
    SHIPPED = "shipped"
    REFUNDED = "refunded"
    CANCELLED = "cancelled"

ALLOWED: dict[OrderStatus, frozenset[OrderStatus]] = {
    OrderStatus.PENDING: frozenset({OrderStatus.PAID, OrderStatus.CANCELLED}),
    OrderStatus.PAID: frozenset({OrderStatus.SHIPPED, OrderStatus.REFUNDED}),
    OrderStatus.SHIPPED: frozenset({OrderStatus.REFUNDED}),
    OrderStatus.REFUNDED: frozenset(),
    OrderStatus.CANCELLED: frozenset(),
}
assert set(ALLOWED) == set(OrderStatus), "every status needs a row"

def move(order_id: int, to: OrderStatus) -> bool:
    sources = [s for s, targets in ALLOWED.items() if to in targets]
    return Order.objects.filter(id=order_id, status__in=sources).update(status=to) == 1

def label(s: OrderStatus) -> str:
    match s:
        case OrderStatus.PENDING | OrderStatus.PAID:
            return "open"
        case OrderStatus.SHIPPED:
            return "on its way"
        case OrderStatus.REFUNDED | OrderStatus.CANCELLED:
            return "closed"
        case _:
            assert_never(s)
```

## A status column the database protects

```sql
CREATE TABLE orders (
  id         bigserial PRIMARY KEY,
  status     text NOT NULL DEFAULT 'pending'
             CHECK (status IN ('pending', 'paid', 'shipped', 'refunded', 'cancelled')),
  version    integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A guarded transition: one row back means it happened, none means the order was not 'paid'.
UPDATE orders SET status = 'shipped', version = version + 1, updated_at = now()
WHERE id = $1 AND status = 'paid'
RETURNING id;

-- A worker finishes only the attempt it holds (fencing against a re-leased job).
UPDATE jobs SET status = 'done', finished_at = now()
WHERE id = $1 AND status = 'running' AND attempt = $2;
```

Optionally let the database refuse illegal transitions for every writer, including scripts:

```sql
CREATE TABLE order_transitions (from_status text, to_status text, PRIMARY KEY (from_status, to_status));

CREATE FUNCTION check_order_transition() RETURNS trigger AS $$
BEGIN
  IF NEW.status <> OLD.status AND NOT EXISTS (
    SELECT 1 FROM order_transitions WHERE from_status = OLD.status AND to_status = NEW.status
  ) THEN
    RAISE EXCEPTION 'illegal order transition % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER order_transition BEFORE UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION check_order_transition();
```

The same guard in other stacks:

- MySQL: the same `UPDATE ... WHERE id = ? AND status = ?`, then check `ROW_COUNT()` or the driver's affected-rows count.
- Rails: `Order.where(id: id, status: "paid").update_all(status: "shipped", updated_at: Time.current) == 1`, or `lock_version` for optimistic locking.
- Django: `Order.objects.filter(id=id, status="paid").update(status="shipped") == 1`, or `select_for_update()` inside `transaction.atomic()`.
- JPA: `@Version` on the entity, or a `@Modifying @Query("update Order o set o.status = :to where o.id = :id and o.status = :from")` returning the count.
- Prisma: `prisma.order.updateMany({ where: { id, status: "paid" }, data: { status: "shipped" } })` and check `count`; in Prisma 5+, `update({ where: { id, status: "paid" }, ... })` throws `P2025` when the order is no longer paid.
