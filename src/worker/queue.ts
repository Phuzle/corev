import { asc, eq, sql } from "drizzle-orm";
import type { Actor } from "../auth/rbac";
import { holdBackground, backgroundReasons } from "./background";
import { tenant } from "./context";

// Reviews that aren't finished, stored while corev runs on several replicas (src/cluster/): when this worker
// dies, the replica that takes the workspace next reads them here and runs them again. On one server nothing is
// stored, and a restart marks them as interrupted.

export interface Waiting {
  id: string;
  refs: string[];
  who: Actor | null;
  attempts: number;
}

const on = () => tenant().replicated === true;
const open = new Set<string>();

/** While any is open, main keeps this worker running, and another replica starts it when this one dies. */
const hold = () => holdBackground("reviews", open.size > 0);

/** Stored before the person hears that the review started. */
export async function remember(id: string, refs: string[], who: Actor | null): Promise<void> {
  if (!on()) return;
  const { db, t } = tenant().store.orm;
  await db.insert(t.review_queue).values({ review_id: id, refs: JSON.stringify(refs), who: who ? JSON.stringify(who) : null, created_at: Date.now() });
  open.add(id);
  hold();
  try {
    await tenant().main.call("background.save", { reasons: backgroundReasons() });
  } catch (e) {
    // The person hears that it didn't start, so it mustn't start later either.
    await forget(id).catch(() => {});
    throw e;
  }
}

/** Finished, and everything that follows a finished review is done too. */
export async function forget(id: string): Promise<void> {
  if (!on()) return;
  const { db, t } = tenant().store.orm;
  await db.delete(t.review_queue).where(eq(t.review_queue.review_id, id));
  open.delete(id);
  hold();
}

/** It begins to run: counted, so a review that takes its worker down with it isn't tried for ever. */
export async function began(id: string): Promise<void> {
  if (!on()) return;
  const { db, t } = tenant().store.orm;
  const q = t.review_queue;
  await db.update(q).set({ attempts: sql`${q.attempts} + 1` }).where(eq(q.review_id, id));
}

/** What an earlier worker left, oldest first. Held from now on. */
export async function left(): Promise<Waiting[]> {
  if (!on()) return [];
  const { db, t } = tenant().store.orm;
  const q = t.review_queue;
  const rows = await db.select().from(q).orderBy(asc(q.created_at), asc(q.review_id));
  for (const r of rows) open.add(r.review_id);
  hold();
  return rows.map((r) => ({ id: r.review_id, refs: JSON.parse(r.refs) as string[], who: r.who ? (JSON.parse(r.who) as Actor) : null, attempts: r.attempts }));
}
