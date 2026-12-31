import { and, eq, inArray, lt, ne, notInArray, sql } from "drizzle-orm";
import type { ControlStore } from "../store/control";

// The replicas and what each one holds, in the control database. Every time is the database's own clock, so
// replicas with different clocks agree on when a lease ends.

export type Role = "web" | "worker" | "all";

export interface NodeRow {
  id: string;
  role: Role;
  url: string;
  version: string;
  started_at: number;
  /** How long ago it last said it's alive. */
  silent_ms: number;
  draining: boolean;
  data: NodeData;
}

export interface NodeData {
  /** Workspaces it runs a worker for (Supervisor.status). */
  workers?: { tenant: string; pid: number; jobs: number; inflight: number; held: { model: number; sandbox: number }; started: number; last_used: number; background: string[]; restart_pending: boolean }[];
}

export class Nodes {
  constructor(private control: ControlStore) {}

  private get db() {
    return this.control.orm.db;
  }
  private get t() {
    return this.control.orm.t;
  }
  private get now() {
    return this.control.orm.dialect === "postgres" ? sql<number>`(extract(epoch from clock_timestamp()) * 1000)::bigint` : sql<number>`CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`;
  }

  async beat(n: { id: string; role: Role; url: string; version: string; started_at: number; draining: boolean; data: NodeData }) {
    const row = { ...n, draining: n.draining ? 1 : 0, data: JSON.stringify(n.data), seen_at: this.now };
    const { id: _id, ...rest } = row;
    await this.db.insert(this.t.nodes).values(row).onConflictDoUpdate({ target: this.t.nodes.id, set: rest });
  }

  /**
   * Forgets the server that was at this address before, after a crash: this one has its port now, and can't
   * read what is meant for the other. What that one held stays held until its lease ends.
   */
  async replace(id: string, url: string) {
    await this.db.delete(this.t.nodes).where(and(eq(this.t.nodes.url, url), ne(this.t.nodes.id, id)));
  }

  /** Every replica heard from within `withinMs`; forgets those silent for much longer. */
  async list(withinMs: number): Promise<NodeRow[]> {
    const n = this.t.nodes;
    await this.db.delete(n).where(lt(n.seen_at, sql`${this.now} - ${withinMs * 10}`));
    const rows = await this.db.select({ row: n, silent: sql<number>`${this.now} - ${n.seen_at}` }).from(n);
    return rows
      .filter((r) => Number(r.silent) <= withinMs)
      .map(({ row, silent }) => ({ id: row.id, role: row.role as Role, url: row.url, version: row.version, started_at: row.started_at, silent_ms: Number(silent), draining: !!row.draining, data: JSON.parse(row.data) as NodeData }))
      .sort((a, b) => a.started_at - b.started_at || (a.id < b.id ? -1 : 1));
  }

  /** A clean exit: gone at once, with everything it held. */
  async leave(id: string) {
    await this.db.delete(this.t.leases).where(eq(this.t.leases.node, id));
    await this.db.delete(this.t.nodes).where(eq(this.t.nodes.id, id));
  }

  /** Takes a lease that is free, over, or this replica's already. One statement, so two replicas can't both get it. */
  async take(name: string, node: string, ms: number): Promise<boolean> {
    const l = this.t.leases;
    const until = sql`${this.now} + ${ms}`;
    const got = await this.db
      .insert(l)
      .values({ name, node, until })
      .onConflictDoUpdate({ target: l.name, set: { node, until }, setWhere: sql`${l.node} = ${node} OR ${l.until} < ${this.now}` })
      .returning({ name: l.name });
    return got.length > 0;
  }

  /** Renews what `node` still holds and says what that is. A lease that ran out isn't renewed: another replica may be taking it. */
  async renew(node: string, ms: number): Promise<Set<string>> {
    const l = this.t.leases;
    const rows = await this.db.update(l).set({ until: sql`${this.now} + ${ms}` }).where(and(eq(l.node, node), sql`${l.until} >= ${this.now}`)).returning({ name: l.name });
    return new Set(rows.map((r) => r.name));
  }

  async release(name: string, node: string) {
    const l = this.t.leases;
    await this.db.delete(l).where(and(eq(l.name, name), eq(l.node, node)));
  }

  /** The replica that holds a lease now, or null. */
  async holder(name: string): Promise<string | null> {
    const l = this.t.leases;
    return (await this.db.select({ node: l.node }).from(l).where(and(eq(l.name, name), sql`${l.until} >= ${this.now}`)))[0]?.node ?? null;
  }

  /** Workspaces with work of their own (unfinished reviews, polling, chat) that no replica runs, oldest wish first. */
  async waiting(limit: number): Promise<string[]> {
    const { settings: s, leases: l, tenants: tn } = this.t;
    const live = this.db.select({ name: l.name }).from(l).where(sql`${l.until} >= ${this.now}`);
    const rows = await this.db
      .select({ id: tn.id })
      .from(tn)
      .innerJoin(s, eq(s.key, sql`'background.' || ${tn.id}`))
      .where(and(sql`${s.value} <> '[]'`, notInArray(sql`'tenant:' || ${tn.id}`, live)))
      .orderBy(s.updated_at)
      .limit(limit);
    return rows.map((r) => r.id);
  }

  /** How many workspaces each of these replicas holds. */
  async held(nodes: string[]): Promise<Map<string, number>> {
    const l = this.t.leases;
    const out = new Map(nodes.map((n) => [n, 0]));
    if (!nodes.length) return out;
    const rows = await this.db.select({ node: l.node, n: sql<number>`count(*)` }).from(l).where(and(inArray(l.node, nodes), sql`${l.name} LIKE 'tenant:%'`, sql`${l.until} >= ${this.now}`)).groupBy(l.node);
    for (const r of rows) out.set(r.node, Number(r.n));
    return out;
  }
}
