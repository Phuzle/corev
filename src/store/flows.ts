import { createHash } from "node:crypto";
import { and, count, eq, lt } from "drizzle-orm";
import { openText, seal } from "../crypto";
import type { ControlStore } from "./control";

/**
 * Short-lived steps that leave corev and come back (a sign-in at a provider, an MCP client's approval), in the
 * database because the browser may come back to another web replica. The id travels in the URL and isn't stored:
 * the row is found by the id's hash and sealed with a key made from it, so a copy of the database opens none.
 */
export class Flows<T> {
  constructor(private control: ControlStore, private kind: string, private ttlMs: number, private max: number) {}

  private get t() {
    return this.control.orm.t.flows;
  }
  private row = (id: string) => createHash("sha256").update(`${this.kind}:${id}`).digest("hex");
  private key = (id: string) => createHash("sha256").update(`flow key:${this.kind}:${id}`).digest();
  private mine = (id: string) => and(eq(this.t.id, this.row(id)), eq(this.t.kind, this.kind));

  /** Keeps it, or changes one it has. False when too many are under way. */
  async put(id: string, data: T): Promise<boolean> {
    const { db } = this.control.orm;
    const now = Date.now();
    await db.delete(this.t).where(lt(this.t.expires_at, now));
    const [n] = await db.select({ n: count() }).from(this.t).where(eq(this.t.kind, this.kind));
    if (Number(n!.n) >= this.max && !(await this.get(id))) return false;
    const sealed = seal(this.key(id), JSON.stringify(data), this.kind);
    // A change keeps the first deadline.
    await db.insert(this.t).values({ id: this.row(id), kind: this.kind, data: sealed, expires_at: now + this.ttlMs }).onConflictDoUpdate({ target: this.t.id, set: { data: sealed } });
    return true;
  }

  private read(id: string, r?: { data: string; expires_at: number }): T | undefined {
    return r && r.expires_at >= Date.now() ? (JSON.parse(openText(this.key(id), r.data, this.kind)) as T) : undefined;
  }

  async get(id: string): Promise<T | undefined> {
    return this.read(id, (await this.control.orm.db.select().from(this.t).where(this.mine(id)))[0]);
  }

  /** Gets it and removes it, in one statement: only one request can have it. */
  async take(id: string): Promise<T | undefined> {
    return this.read(id, (await this.control.orm.db.delete(this.t).where(this.mine(id)).returning())[0]);
  }
}
