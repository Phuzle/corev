import { and, asc, eq, gt, inArray, lt, notInArray, or, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { DescriptionData } from "../describe/store";
import type { Job } from "../review";
import type { Orm, OrmDb } from "../store/orm";
import type { TenantStore } from "../store/tenant";
import { deleting } from "./in-use";

// data.retention_days and data.audit_retention_days, one pass over one tenant's database.
// Main starts it once a day (src/retention.ts). Reviews go in small batches, each in its own
// short transaction, so a review running meanwhile is never kept waiting for long.

const DAY = 86_400_000;
/** Reviews deleted at a time: with their agent runs, about 500 to 1,000 rows. */
export const REVIEW_BATCH = 50;
/** And at most this much of them in memory (one larger review goes alone): parsing blocks the worker. */
const BATCH_CHARS = 4_000_000;
export const AUDIT_BATCH = 500;

/** Descriptions a person decided about (src/describe/machine.ts), and how much longer that is kept. */
const ANSWERED = ["edited", "kept", "removed"];
const ANSWER_MS = 365 * DAY;

const ENDED = ["done", "error", "cancelled"];

export interface Pruned {
  reviews: number;
  agent_runs: number;
  audit: number;
  /** Old enough to delete, and kept (keepWhy). */
  kept: number;
}

/** What a workspace's other pages still point at. */
export interface Ties {
  /** Reviews with an issue filed from one of their findings. */
  linked: Set<string>;
  /** PRs in a PR group, as lower-case refs, and each group's last bundle review. */
  grouped: Set<string>;
  bundles: Set<string>;
}

/** corev's ref for what someone typed, or null when it can't tell. A review that failed early has only that. */
export type Canon = (ref: string) => string | null;

/**
 * Why an old review stays, or null when it may go. This is the only place that decides: deleting
 * can't be undone, so when in doubt it keeps. corev doesn't know whether a linked issue is still
 * open, so any link counts. The setting's help text and docs/configuration.md say the same.
 */
export function keepWhy(j: Pick<Job, "id" | "state" | "options" | "mode" | "changes" | "findings">, t: Ties, canon: Canon = (r) => r): string | null {
  if (!ENDED.includes(j.state)) return "unfinished";
  if (j.state === "done" && j.changes.some((c) => c.can_post && !c.posted)) {
    // An auto-post that failed waits for a person too, unless there was nothing to post.
    const mode = j.mode ?? j.options?.mode;
    if (mode !== "review" && !(mode === "autopost" && !j.findings.length)) return "waiting for approval to post";
  }
  if (t.linked.has(j.id)) return "linked issue";
  if (t.bundles.has(j.id)) return "in a PR group";
  if (t.grouped.size) {
    for (const c of j.changes) {
      if (c.ref.startsWith("local:")) continue;
      // Fetched once (it has a repo): the ref is corev's own by then.
      const ref = c.repo || t.grouped.has(c.ref.toLowerCase()) ? c.ref : canon(c.ref);
      if (ref === null || t.grouped.has(ref.toLowerCase())) return "in a PR group";
    }
  }
  return null;
}

async function tiesOf(store: TenantStore, db: OrmDb, ids: string[]): Promise<Ties> {
  const { t } = store.orm;
  const links = await db.selectDistinct({ id: t.issue_links.review_id }).from(t.issue_links).where(inArray(t.issue_links.review_id, ids));
  const refs = await db.selectDistinct({ ref: t.pr_group_members.ref_key }).from(t.pr_group_members);
  const bundles = new Set<string>();
  for (const g of await db.select({ data: t.pr_groups.data }).from(t.pr_groups)) {
    try {
      const id = (JSON.parse(g.data) as { last_review?: { id?: string } }).last_review?.id;
      if (id) bundles.add(id);
    } catch {}
  }
  return { linked: new Set(links.map((l) => l.id)), grouped: new Set(refs.map((r) => r.ref)), bundles };
}

/** Lets waiting requests and running reviews go first. */
const breathe = () => Bun.sleep(1);

export interface PruneOptions {
  now?: number;
  /** Running, being posted, filed from or edited right now. */
  isRunning?: (id: string) => boolean;
  canon?: Canon;
  /** Tests: runs after a batch is chosen, before it is deleted. */
  beforeDelete?: () => Promise<void>;
  /** Tests: runs once a batch is being deleted. */
  whileDeleting?: () => Promise<void>;
}

/** Deletes some old reviews. Decides on the rows as they are inside the transaction, locked, not as they were listed. */
async function deleteBatch(store: TenantStore, ids: string[], o: PruneOptions): Promise<{ reviews: number; agent_runs: number }> {
  const { t } = store.orm;
  const v = t.reviews;
  return store.orm.tx(async (tx) => {
    // On SQLite the transaction is the lock. PostgreSQL locks these rows, in one order so two passes can't
    // deadlock, and holds off changes to PR groups for these few milliseconds.
    let q = tx.select({ id: v.id, data: v.data }).from(v).where(inArray(v.id, ids)).orderBy(asc(v.id));
    if (store.orm.dialect === "postgres") {
      const pg = tx as unknown as { execute(q: SQL): Promise<unknown> };
      await pg.execute(sql`LOCK TABLE ${t.pr_groups}, ${t.pr_group_members} IN SHARE MODE`);
      q = (q as unknown as { for(s: "update"): typeof q }).for("update");
    }
    const rows = await q;
    if (!rows.length) return { reviews: 0, agent_runs: 0 };
    const ties = await tiesOf(store, tx, ids);
    const about = new Map<string, { member: string | null; created: number }>();
    for (const r of rows) {
      try {
        const j = JSON.parse(r.data) as Job;
        if (!o.isRunning?.(r.id) && !keepWhy(j, ties, o.canon)) about.set(r.id, { member: j.by?.id ?? null, created: j.created });
      } catch (e) {
        console.error(`[retention] ${store.id}: keeping review ${r.id}, which can't be read:`, (e as Error).message);
      }
    }
    const go = [...about.keys()];
    if (!go.length) return { reviews: 0, agent_runs: 0 };
    // Marked in the same breath as isRunning was asked, so nothing gets in between.
    return deleting(go, async () => {
      await o.whileDeleting?.();
      const agent_runs = await store.history.retire(go, about, tx);
      await tx.delete(t.chat_threads).where(inArray(t.chat_threads.review_id, go));
      const gone = await tx.delete(v).where(inArray(v.id, go)).returning({ id: v.id });
      return { reviews: gone.length, agent_runs };
    });
  });
}

async function pruneReviews(store: TenantStore, cutoff: number, out: Pruned, o: PruneOptions): Promise<void> {
  const { db, t } = store.orm;
  const v = t.reviews;
  let after: { at: number; id: string } | null = null;
  for (;;) {
    const page: { id: string; at: number; size: number }[] = await db
      .select({ id: v.id, at: v.created_at, size: sql<number>`length(${v.data})`.mapWith(Number) })
      .from(v)
      .where(and(lt(v.created_at, cutoff), after ? or(gt(v.created_at, after.at), and(eq(v.created_at, after.at), gt(v.id, after.id))) : undefined))
      .orderBy(asc(v.created_at), asc(v.id))
      .limit(REVIEW_BATCH);
    if (!page.length) break;
    after = { at: page.at(-1)!.at, id: page.at(-1)!.id };
    while (page.length) {
      const ids: string[] = [];
      for (let size = 0; page.length && (!ids.length || size + page[0]!.size <= BATCH_CHARS); ) {
        const r = page.shift()!;
        size += r.size;
        ids.push(r.id);
      }
      await o.beforeDelete?.();
      const n = await deleteBatch(store, ids, o);
      out.reviews += n.reviews;
      out.agent_runs += n.agent_runs;
      out.kept += ids.length - n.reviews;
      await breathe();
    }
  }
  // What corev wrote for PRs nobody touched since. Its runs go below, with the other orphans.
  const d = store.orm.t.pr_descriptions;
  // Where a person said no, that answer outlives the texts: corev must not start again on a PR still open.
  await store.orm.db.delete(d).where(and(lt(d.updated_at, cutoff), notInArray(d.state, ["writing", ...ANSWERED])));
  await store.orm.db.delete(d).where(and(lt(d.updated_at, cutoff - ANSWER_MS), inArray(d.state, ANSWERED)));
  for (const r of await store.orm.db.select({ ref: d.ref, state: d.state, data: d.data, updated_at: d.updated_at }).from(d).where(and(lt(d.updated_at, cutoff), inArray(d.state, ANSWERED)))) {
    const data = JSON.parse(r.data) as DescriptionData;
    if (!(data.body || data.text || data.found || data.before || data.after || data.on_pr)) continue;
    const bare: DescriptionData = { ...data, body: "", text: "", found: "", before: "", after: "", on_pr: null, shortened: null };
    await store.orm.db.update(d).set({ data: JSON.stringify(bare) }).where(and(eq(d.ref, r.ref), eq(d.updated_at, r.updated_at)));
  }
  // Runs of reviews someone deleted by hand: they outlived their review, and are as old.
  for (;;) {
    const ids = await store.history.orphans(cutoff, REVIEW_BATCH);
    if (!ids.length) break;
    out.agent_runs += await store.orm.tx((tx) => store.history.retire(ids, new Map(), tx));
    await breathe();
  }
}

/** Deletes audit rows from before `cutoff`, in batches; the same for a tenant's log and the instance's. */
export async function pruneAudit(o: Pick<Orm<unknown>, "db">, audit: SQLiteTable & { id: SQLiteColumn; at: SQLiteColumn }, cutoff: number): Promise<number> {
  let n = 0;
  for (;;) {
    const ids = (await o.db.select({ id: audit.id }).from(audit).where(lt(audit.at, cutoff)).limit(AUDIT_BATCH)).map((r) => r.id as number);
    if (!ids.length) return n;
    await o.db.delete(audit).where(inArray(audit.id, ids));
    n += ids.length;
    await breathe();
  }
}

const startOfMonth = (now: number) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
};

export const cutoffOf = (days: number | null, now: number) => (typeof days === "number" && days >= 1 ? now - days * DAY : null);

/**
 * One pass. A setting that's empty deletes nothing. Writes one data.pruned audit entry when
 * anything went, also when the pass then failed; reviews and the audit log don't wait for each other.
 */
export async function pruneTenant(store: TenantStore, days: { reviews: number | null; audit: number | null }, o: PruneOptions = {}): Promise<Pruned> {
  const now = o.now ?? Date.now();
  const out: Pruned = { reviews: 0, agent_runs: 0, audit: 0, kept: 0 };
  const before = cutoffOf(days.reviews, now);
  const auditBefore = cutoffOf(days.audit, now);
  const errors: unknown[] = [];
  const step = (fn: () => Promise<unknown>) => fn().catch((e) => void errors.push(e));
  if (before !== null) await step(() => pruneReviews(store, before, out, o));
  await step(() => store.history.forgetMembers(startOfMonth(now)));
  if (auditBefore !== null) await step(async () => (out.audit = await pruneAudit(store.orm, store.orm.t.audit, auditBefore)));
  if (out.reviews || out.agent_runs || out.audit) {
    await store.audit({
      actor: "system",
      action: "data.pruned",
      detail: {
        ...(before !== null ? { reviews: out.reviews, agent_runs: out.agent_runs, kept: out.kept, reviews_before: new Date(before).toISOString() } : {}),
        ...(auditBefore !== null ? { audit: out.audit, audit_before: new Date(auditBefore).toISOString() } : {}),
        ...(errors.length ? { error: "stopped early: the log says why" } : {}),
      },
    });
  }
  if (errors.length) throw errors[0];
  return out;
}
