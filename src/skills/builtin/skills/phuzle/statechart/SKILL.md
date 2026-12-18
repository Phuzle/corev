---
name: statechart
description: Finds unhandled events, impossible states, unguarded status updates, stuck states and stale async results in stateful code (XState, reducers, enum switches, UI status flags, workflows, order and payment lifecycles), and sketches a statechart.
kind: review
paths:
  - "**/*{machine,reducer,state,status,workflow,lifecycle,saga,fsm,slice,store}*"
  - "**/{machine,machines,reducer,reducers,state,states,status,workflow,workflows,lifecycle,saga,sagas,fsm,slice,slices,store,stores}/**"
agents: [correctness]
default: auto
version: 1
---
Before judging the diff, write down the machine the code implements, even when there is no machine library: the states (enum values, status column values, combinations of flags), the events (user actions, responses, timers, webhooks, queue messages), and for each state which events it accepts and where they lead. Three to eight rows is usually enough. Then check the changed code against that table.

| state \ event | pay | ship | refund | cancel |
| --- | --- | --- | --- | --- |
| pending | paid | reject | reject | cancelled |
| paid | ignore (redelivery) | shipped | refunded | reject |
| shipped | ignore | ignore | refunded | reject |
| refunded, cancelled | ignore | reject | ignore | ignore |

Every empty or surprising cell in the code's behaviour is a candidate finding.

## What to look for

1. **Status writes with no transition check.** The write overwrites whatever state the record is in.
   - `UPDATE orders SET status = 'shipped' WHERE id = $1`; `order.status = "refunded"; order.save()`; `Order.objects.filter(id=i).update(status="paid")`; `repo.save(order.copy(status = PAID))`; `order.update!(status: :cancelled)`.
   - A late or redelivered webhook moves a `refunded` order back to `paid`; a worker marks a `cancelled` job `done`.
   - A check in code followed by an unguarded write (`if order.status == "pending": ... order.save()`) races with a concurrent request.
   - Safe forms: `UPDATE ... WHERE id = $1 AND status = 'pending'` (or `IN (...)`) with the row count checked; `SELECT ... FOR UPDATE` then check then write in one transaction; an optimistic version column (`@Version`, Rails `lock_version`).
2. **Stale async results applied after the state moved on.** A response, timer or worker result that arrives after cancel, navigation, unmount, a newer request or a timeout.
   ```tsx
   useEffect(() => {
     fetch(`/api/search?q=${q}`).then((r) => r.json()).then(setResults); // "ab" can resolve after "abc"
   }, [q]);
   ```
   - Thunks and sagas that dispatch `success` without checking a request id; `setState` after `await` in a component that may be gone.
   - Backend: a worker finishing a job that was cancelled or re-leased to another worker, then writing `done`.
     ```go
     out, err := runJob(ctx, job)                  // minutes; the job can be cancelled meanwhile
     store.SetStatus(ctx, job.ID, StatusDone)      // overwrites "cancelled"; guard on status and attempt
     ```
   - Fixes: `AbortController` plus an ignore flag in the effect cleanup; a request id or generation counter compared on arrival; XState `invoke` (leaving the state stops the actor and drops its result); a guarded DB update keyed on the attempt.
3. **Impossible states from independent flags.** `isLoading`, `isError`, `isSuccess`, `data`, `error` as separate fields allow `isLoading && isError`, old `data` shown next to a new `error`, and `isSubmitting` stuck `true` after a throw with no `finally`. Records with `is_paid`, `is_shipped`, `is_cancelled` booleans, or both `cancelled_at` and `shipped_at` set. One discriminated union or one status column removes them:
   ```ts
   type Search = { status: "idle" } | { status: "loading"; q: string } | { status: "done"; q: string; items: Item[] } | { status: "failed"; q: string; error: string };
   ```
4. **Non-exhaustive handling of a new state or event.** The diff adds an enum value, a union member or an event, and a `switch` / `match` / `when` elsewhere doesn't handle it.
   - TS `switch` with `default: return state` or `default: break` that swallows the new case; no `assertNever(x)` or `const _: never = x`.
   - Kotlin `when` with an `else ->` branch on a sealed type or enum; Java `switch` statements with `default`; Rust `_ =>` arms; Go `switch` on a string or iota type with no `default` returning an error; Python `match` without `case _: assert_never(x)`.
     ```kotlin
     when (job.status) {
         QUEUED -> start(job)
         RUNNING -> heartbeat(job)
         else -> retry(job)   // the new CANCELLED value lands here and the job runs again
     }
     ```
   - SQL: `CASE` with no `ELSE`, a `CHECK (status IN (...))` or Postgres enum not updated for the new value.
5. **Events the current state doesn't handle.** For each event, ask what happens in every state: `payment_failed` after `paid`; `cancel` while `shipping`; a second `submit` while `submitting` (a double click creates two orders); `retry` while `running`. Each needs a decision: ignore it on purpose, reject it with an error, or transition.
6. **States with no exit.** `pending`, `processing`, `running` with no timeout, no failure transition and no recovery after a crash: a job claimed by a worker that died stays `running` forever; a spinner with no error branch; an XState `invoke` without `onError`; a saga step with no compensation. Look for a lease expiry, a heartbeat, an `after` timer or a sweeper.
7. **Missing guards.** Transitions that need a condition: `ship` only when paid; `refund` only while `refunded + amount <= captured`; `retry` only while `attempts < max`; `approve` only by someone other than the author. A guard that lives only in the UI (a disabled button) is missing on the server.
8. **Side effects on the wrong edge.** An email sent on every save that lands in `shipped`, not on the `paid → shipped` transition, so a re-save sends it again. An effect run before the state is persisted (send, then the write fails, then the retry sends again). `fetch`, `Date.now()` or random values inside a reducer.
   ```ruby
   after_save :send_shipped_email, if: -> { status == "shipped" }  # fires on every later save too
   after_commit :send_shipped_email, if: -> { saved_change_to_status?(to: "shipped") }  # once, after commit
   ```
9. **Reducer mistakes.** Mutating state in place without Immer (no re-render, broken time travel); returning `undefined` for an unknown action; spreading the old state into a new variant so fields from the old variant leak (`{ ...state, status: "idle" }` keeps `error`).

## How to report

Show the part of the machine that matters: the state, the event, what the code does, what it should do. A two-to-four-line transition list in the body is enough. When the logic spans more than about four states spread over flags or files, suggest an explicit statechart and show a small one:

```
idle     --search(q)--> loading(q)
loading  --done(q')--> done     only if q' == q, otherwise ignore
loading  --error-->     failed
loading  --search(q2)-> loading(q2)   (the earlier request is aborted)
failed   --retry-->     loading(q)
```

- **critical**: a wrong transition that moves money or access: shipped or refunded twice, a cancelled subscription re-activated by a late webhook, a revoked session or key marked active again.
- **major**: reachable with ordinary timing: stale search results shown for the wrong query, a double submit creating two records, a job stuck in `running` after a crash, a new enum value falling into `default` and silently doing nothing.
- **minor**: impossible states the types allow but no current path produces; a missing exhaustiveness check with every case handled today; flags that should be a union with no bug yet.
- **nit**: state naming or case order.

Use category `bug` for wrong transitions, `reliability` for stuck states and races, `maintainability` for unions and exhaustiveness checks with no current bug.

Good finding:

> **critical** · `orders/order_status.py:24`: a redelivered `charge.succeeded` moves a refunded order back to `paid`. The handler runs `Order.objects.filter(id=order_id).update(status="paid")` for every event, whatever the current status. Stripe retries webhooks and does not guarantee order, so the sequence `pending → paid → refunded`, then a retry of the first `charge.succeeded`, ends in `paid`, and the nightly fulfilment job ships a refunded order. Allowed: `pending → paid`, `paid → refunded`; `refunded` is final. Make the update conditional on the source state and treat 0 updated rows as "ignored".

Good suggestion (replaces the anchored line):

```python
        updated = Order.objects.filter(id=order_id, status=OrderStatus.PENDING).update(status=OrderStatus.PAID)
        if not updated:
            log.info("ignored %s for order %s: not pending", event["type"], order_id)
```

## Not a finding

- `default: return state` in a Redux or `combineReducers` slice reducer: every action in the app reaches it, so the default is required. Report only when a reducer typed to its own action union loses exhaustiveness.
- An XState machine ignoring an event in a state that doesn't list it: that is the defined behaviour. Report only when that event matters in that state.
- Booleans that are truly independent: `isOpen` and `isDirty`, `isMuted` and `isPlaying`. The problem is impossible combinations, not booleans.
- An unguarded status write inside a transaction that already locked the row (`SELECT ... FOR UPDATE`) and checked the status, or under an optimistic version check.
- Final states with no exits: `done`, `cancelled`, `refunded`, `archived` are meant to be terminal.
- Fetches through React Query, SWR, RTK Query or Apollo: they key and discard stale responses already. A bare `fetch` in an effect whose key can't change while mounted is minor at most.
- Kotlin `when` expressions over sealed types without `else`, Rust `match` without `_`, Swift `switch` without `default`, TS switches ending in a `never` check: the compiler already enforces exhaustiveness.
- Asking to adopt XState or a state library for a two-state toggle or a single request.
- Status writes in migrations, seeds, admin repair scripts and tests that set up fixtures.

## References

- [Statechart patterns](references/patterns.md): XState v5 machines, a TypeScript discriminated-union reducer, a Kotlin sealed class, Go and Python transition tables, a status column with guarded updates, and stale-result guards.
