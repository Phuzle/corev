---
name: statechart
description: Use when writing or changing stateful code in corev (review jobs, posting, agent runs, review-run DAG nodes, worker processes, SSE progress, React views with loading and error states) to model states and transitions explicitly instead of flags and unguarded status writes.
---
# Writing stateful code in corev

Corev is mostly lifecycles: a review job, each change's posting, agent runs, the nodes of a review run, tenant workers, the live progress stream, and the views that show them. Bugs here are rarely in one line. They come from a state nobody named, an event that arrives in the wrong state, or two writers racing on one status. Before writing the code, write the table.

## Where state lives today

- `src/review.ts`: `Job.state` is `"queued" | "fetching" | "reviewing" | "done" | "error"`. `runJob` assigns `job.state` directly, and `TenantStore.failUnfinished` (called from `src/worker/main.ts` at startup) turns every non-final review into `error` after a restart.
- `postReview` checks `if (c.posted)`, awaits `provider.post`, then sets `c.posted`. There is no in-flight state, so two concurrent requests both pass the check and post the review twice.
- `src/store/tenant.ts`: `saveReview` upserts `state` with no check of the current value. Any writer can move any review to any state, including from `done` back to `reviewing`.
- `src/worker/rpc.ts`: `Endpoint.call` drops a response that arrives after its timeout (the pending entry is gone). The worker still finishes the work, so its own writes must be safe to land late.
- `src/server.ts` `/api/w/:ws/events`: SSE events for a tenant. `web/` reads data through TanStack Query, whose `status` is already a union (`pending | error | success`).

Coming soon and worth getting right from the start: agent runs (queued, running, waiting on a tool call, done, failed, cancelled), review runs with a DAG of nodes, and supervised worker processes.

## 1. Name the states and write the transition table

One string union per lifecycle, and one table that is the only source of allowed moves. Final states have no entry.

```ts
export type RunState = "queued" | "running" | "tool_call" | "done" | "failed" | "cancelled";

const NEXT: Record<RunState, readonly RunState[]> = {
  queued: ["running", "cancelled"],
  running: ["tool_call", "done", "failed", "cancelled"],
  tool_call: ["running", "failed", "cancelled"],
  done: [],
  failed: [],
  cancelled: [],
};

export const canMove = (from: RunState, to: RunState) => NEXT[from].includes(to);
```

Add a test that walks every `(from, to)` pair against the table, so a new state can't slip in without a decision.

## 2. Move persisted state with a guarded update

Never write a status without saying which status you expect to replace. The store's SQL is plain so it can move to Postgres; this form works in both.

```ts
moveReview(id: string, from: JobState, to: JobState, data: string): boolean {
  if (!canMove(from, to)) throw new Error(`review ${id}: ${from} -> ${to} is not allowed`);
  const r = this.db
    .query("UPDATE reviews SET state = ?, data = ? WHERE id = ? AND state = ?")
    .run(to, data, id, from);
  return r.changes === 1; // false: someone else moved it first; reload, don't overwrite
}
```

Workers and agent runs also carry an `attempt` (or lease token). A result is written only with `WHERE id = ? AND state = 'running' AND attempt = ?`, so a run that was cancelled, timed out or re-queued can't be marked `done` by a late finisher.

## 3. Give side effects an in-flight state

Anything that talks to GitHub, GitLab or a model provider gets a state for "started, not finished", claimed with a guarded update before the network call:

```
done --post--> posting --ok--> posted
                       --error--> done (with post_error), retry allowed
```

Claiming `posting` with `WHERE state = 'done'` makes the second click a no-op instead of a second review. If the process dies in `posting`, startup recovery moves it back to `done` with a note, the same way `failUnfinished` handles jobs.

## 4. Keep per-state data in a discriminated union

Fields that only exist in some states belong to those states, not to optional properties on one big object.

```ts
type AgentRun =
  | { state: "queued"; queuedAt: number }
  | { state: "running"; startedAt: number; attempt: number }
  | { state: "tool_call"; startedAt: number; attempt: number; tool: string; callId: string }
  | { state: "done"; finishedAt: number; findings: Finding[] }
  | { state: "failed"; finishedAt: number; error: string }
  | { state: "cancelled"; finishedAt: number; by: string };
```

Read it with a `switch (run.state)` that ends in `default: { const never: never = run; throw new Error(String(never)); }` so a new state breaks the build everywhere it is shown.

## 5. Every non-final state needs an exit

- `queued`, `running`, `tool_call`: a timeout, a cancel, and crash recovery (lease expiry or a sweep on worker restart).
- DAG nodes: `pending -> ready` when all dependencies are `done`; a failed dependency makes downstream nodes `skipped`, not stuck. The run is finished when every node is final; derive that from node states instead of keeping a separate counter.
- Worker processes: `starting -> ready -> busy/idle -> exited`, and a restart policy for `exited`. Calls to a worker that is not `ready` fail fast.

## 6. Live progress and the UI

- SSE events carry the run id, the new state and a sequence number. The client applies an event only if its sequence is newer than what it has, and after a reconnect it fetches a snapshot first, then applies newer events.
- A final event (`done`, `failed`, `cancelled`) ends that run's live updates; later progress events for it are ignored.
- In React, use the query or mutation `status` (or one union in a reducer), not parallel `isLoading` / `isError` / `data` flags. Disable actions by state (`posting` disables Post), and render every state, including `error` with a retry.
- Effects that fetch outside TanStack Query need an `AbortController` and must ignore results once aborted.

## Checklist before you push

- Is every state in the union, and every allowed move in the table?
- Does every status write say which state it expects to replace, and check the row count?
- Can an event (a click, a webhook, a late worker reply, a reconnect) arrive in a state that doesn't expect it, and what happens then?
- Does every non-final state have a timeout, a cancel path and crash recovery?
- Do switches over states end in a `never` check?
