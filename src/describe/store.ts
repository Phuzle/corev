import { and, desc, eq, sql } from "drizzle-orm";
import { HttpError } from "../exec";
import type { DescribeMode, DescribeSkill } from "../shared/describe";
import type { TriggerHost } from "../shared/triggers";
import type { TenantStore } from "../store/tenant";
import { canMove, type Cause, type DescriptionState } from "./machine";

// One row per PR in pr_descriptions. A row changes state only from the state it was read in,
// so two things that happen at once can't both win.

export interface DescriptionData {
  /** The ref as the host spells it. */
  ref: string;
  provider: TriggerHost;
  number: number | null;
  title: string;
  url: string | null;
  base_label: string;
  /** The commit the draft was written from. */
  head_sha: string;
  skill: DescribeSkill | null;
  mode: DescribeMode;
  cap_usd: number;
  cause: Cause;
  /** Restarts this draft survived: it isn't tried for ever. */
  attempts: number;
  model: string | null;
  spent_guess: boolean;
  /** The draft, without the line about who wrote it. */
  body: string;
  left_out: string;
  /** Someone changed the draft before it went out. */
  hand_edited: boolean;
  /** corev's part as it goes on the PR, or went. */
  text: string;
  shortened: { left_out: string; limit: number } | null;
  /** The author's text around corev's part when it was last read. */
  before: string;
  after: string;
  refreshed: boolean;
  /** The signature (block.ts) of what corev last put, or was told to accept, on the PR. */
  sig: string;
  /** The signature of a write that is under way: after a crash either one can be on the PR. */
  writing_sig: string | null;
  /** Who is writing it, for the same case. */
  writing_by: string | null;
  /** This draft replaces words a person wrote, so it always waits for someone to apply it. */
  replacing: boolean;
  /** Those words, and the signature from before: what the row goes back to when the draft comes to nothing. */
  over: { sig: string; found: string; edit_kind: "edited" | "gone" } | null;
  /** When someone last asked for a draft here or decided on one. An older comment has had its answer. */
  decided_at: number;
  on_pr: { at: number; by: string; auto: boolean; body: string; text: string; head_sha: string } | null;
  error: string | null;
  edit_kind: "edited" | "gone" | null;
  /** What a person made of corev's part. */
  found: string;
}

export interface DescriptionRow {
  ref: string;
  /** `${provider}:${repo}` */
  repo: string;
  state: DescriptionState;
  spent_usd: number;
  updated_at: number;
  data: DescriptionData;
}

/** The row's key: hosts ignore the case of owner and repo. */
export const refKey = (ref: string) => ref.toLowerCase();

const changed = () => new HttpError(409, "this description just changed: look at it again");

export class DescriptionStore {
  constructor(private store: Pick<TenantStore, "orm">) {}

  private row(r: { ref: string; repo: string; state: string; spent_usd: number; updated_at: number; data: string }): DescriptionRow {
    return { ...r, state: r.state as DescriptionState, data: JSON.parse(r.data) as DescriptionData };
  }

  async get(ref: string): Promise<DescriptionRow | null> {
    const { db, t } = this.store.orm;
    const [r] = await db.select().from(t.pr_descriptions).where(eq(t.pr_descriptions.ref, refKey(ref)));
    return r ? this.row(r) : null;
  }

  async list(limit = 500): Promise<DescriptionRow[]> {
    const { db, t } = this.store.orm;
    const d = t.pr_descriptions;
    const rows = await db.select().from(d).orderBy(desc(d.updated_at)).limit(limit);
    return rows.map((r) => this.row(r));
  }

  async inState(state: DescriptionState): Promise<DescriptionRow[]> {
    const { db, t } = this.store.orm;
    const rows = await db.select().from(t.pr_descriptions).where(eq(t.pr_descriptions.state, state));
    return rows.map((r) => this.row(r));
  }

  /** The PR's first row. */
  async create(ref: string, repo: string, state: DescriptionState, data: DescriptionData): Promise<DescriptionRow> {
    const { db, t } = this.store.orm;
    const r = { ref: refKey(ref), repo, state, spent_usd: 0, data: JSON.stringify(data), updated_at: Date.now() };
    const made = await db.insert(t.pr_descriptions).values(r).onConflictDoNothing().returning({ ref: t.pr_descriptions.ref });
    if (!made.length) throw changed();
    return this.row(r);
  }

  /** Moves a row on from the state it was read in. The same state again only updates its data. */
  async move(from: DescriptionRow, to: DescriptionState, patch: Partial<DescriptionData> = {}): Promise<DescriptionRow> {
    if (from.state !== to && !canMove(from.state, to)) throw new HttpError(409, `this description is ${from.state}, so it can't become ${to}`);
    const { db, t } = this.store.orm;
    const d = t.pr_descriptions;
    const data = { ...from.data, ...patch };
    const updated_at = Date.now();
    const [r] = await db
      .update(d)
      .set({ state: to, data: JSON.stringify(data), updated_at })
      .where(and(eq(d.ref, from.ref), eq(d.state, from.state)))
      .returning({ spent_usd: d.spent_usd });
    if (!r) throw changed();
    return { ...from, state: to, data, updated_at, spent_usd: r.spent_usd };
  }

  /** Adds to what this PR's drafts cost, whatever state it is in. */
  async spend(ref: string, usd: number): Promise<void> {
    const { db, t } = this.store.orm;
    const d = t.pr_descriptions;
    await db.update(d).set({ spent_usd: sql`${d.spent_usd} + ${usd}` }).where(eq(d.ref, refKey(ref)));
  }
}
