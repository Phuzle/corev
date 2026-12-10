# TypeScript and React: before and after

## Fetch race in an effect

```tsx
// Before: a slow response for the previous customer can land last and win.
useEffect(() => {
  fetchOrders(customerId).then(setOrders).catch(setError);
}, [customerId]);

// After: abort the stale request (pass the signal down to fetch).
useEffect(() => {
  const controller = new AbortController();
  fetchOrders(customerId, { signal: controller.signal })
    .then(setOrders)
    .catch((err) => {
      if (!controller.signal.aborted) setError(err);
    });
  return () => controller.abort();
}, [customerId]);

// After, when the API can't take a signal: ignore late results.
useEffect(() => {
  let ignore = false;
  fetchOrders(customerId).then((o) => {
    if (!ignore) setOrders(o);
  });
  return () => {
    ignore = true;
  };
}, [customerId]);
```

Data libraries (TanStack Query, SWR, RTK Query, Next.js server fetching) handle this already; a hand-rolled effect does not.

## Stale closure in an interval

```tsx
// Before: `remaining` is captured once; the timer shows 59 forever.
useEffect(() => {
  const id = setInterval(() => setRemaining(remaining - 1), 1000);
  return () => clearInterval(id);
}, []);

// After: the updater reads the current value, so the effect can stay mount-only.
useEffect(() => {
  const id = setInterval(() => setRemaining((r) => Math.max(r - 1, 0)), 1000);
  return () => clearInterval(id);
}, []);
```

When the callback must read a prop that changes (an `onTick` handler), keep the latest value in a ref updated by an effect, rather than restarting the interval on every render.

## Hook after an early return

```tsx
// Before: when `user` goes from null to loaded, the hook count changes and React throws.
function Profile({ user }: { user: User | null }) {
  if (!user) return <Spinner />;
  const [tab, setTab] = useState("posts");
  // ...
}

// After: all hooks first, then branch.
function Profile({ user }: { user: User | null }) {
  const [tab, setTab] = useState("posts");
  if (!user) return <Spinner />;
  // ...
}
```

## State copied from props

```tsx
// Before: editing another user keeps the first user's name in the field.
function NameField({ user }: { user: User }) {
  const [name, setName] = useState(user.name);
  return <input value={name} onChange={(e) => setName(e.target.value)} />;
}

// After: reset the component when the identity changes.
<NameField key={user.id} user={user} />
```

## Rendering `0`

```tsx
// Before: an empty list renders a stray "0".
{orders.length && <OrderTable orders={orders} />}

// After
{orders.length > 0 && <OrderTable orders={orders} />}
```

## Hydration-safe values

```tsx
// Before: server and client format at different times and in different locales.
<span>Updated {new Date(updatedAt).toLocaleString()}</span>

// After: format with a fixed locale and time zone, or render on the client only.
const fmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
<time dateTime={updatedAt}>{fmt.format(new Date(updatedAt))}</time>
```

For ids that must match between server and client, use `useId()`, not `Math.random()` or `crypto.randomUUID()`.

## Exhaustive switch

```ts
type Event =
  | { type: "paid"; orderId: string }
  | { type: "shipped"; orderId: string; tracking: string }
  | { type: "refunded"; orderId: string; amount: number };

function handle(e: Event): void {
  switch (e.type) {
    case "paid":
      return markPaid(e.orderId);
    case "shipped":
      return markShipped(e.orderId, e.tracking);
    case "refunded":
      return refund(e.orderId, e.amount);
    default: {
      const unhandled: never = e; // compile error when a new member is added
      throw new Error(`unhandled event ${JSON.stringify(unhandled)}`);
    }
  }
}
```

## Server-only modules

```ts
// lib/db.ts
import "server-only"; // importing this file from a "use client" module now fails the build
import { Pool } from "pg";
export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
```
