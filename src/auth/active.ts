import { sql } from "drizzle-orm";
import type { ControlStore } from "../store/control";
import { rawRows } from "../store/info";
import type { OrmDb } from "../store/orm";

// An instance admin can turn a person's account off (src/enterprise/instance/users.ts), which
// ends their sessions and cancels their tokens. A request already under way could add a new one
// just after, so whatever creates one asks here first, in the transaction that creates it.

/**
 * Whether this person exists and their account is on, holding their row until `db`'s
 * transaction ends: turning the account off waits for it, or this waits for that. SQLite runs
 * one write transaction at a time, so there the transaction itself is the lock.
 */
export async function holdActive(control: ControlStore, db: OrmDb, userId: string): Promise<boolean> {
  const { orm } = control;
  const lock = orm.dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const [u] = await rawRows<{ disabled: number }>({ ...orm, db }, sql`SELECT disabled FROM users WHERE id = ${userId}${lock}`);
  return !!u && !Number(u.disabled);
}
