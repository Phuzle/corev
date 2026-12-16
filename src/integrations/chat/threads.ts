import { and, asc, eq, isNotNull, lt } from "drizzle-orm";
import type { Orm, TenantTables } from "../../store/orm";
import type { chat_threads } from "../../store/schema/sqlite/tenant";
import type { ChatPlace, ChatUser } from "./types";

// chat_threads (tenant migration 7): one row per review a chat message started, so the
// runtime can edit the bot's message as the review runs and act on its buttons.
// Several reviews can start in one chat thread, so the row's `thread` column is
// "<thread root>|<bot message id>"; the root itself is kept in `data`.

export interface ChatThread {
  integration: string;
  place: ChatPlace;
  /** The bot's message to edit. */
  message: string;
  review_id: string;
  /** Who asked (the chat user). */
  user: ChatUser;
  created_at: number;
  /** The asker said "post": post when it's done, if still allowed. */
  post?: boolean;
  /** Set once the review's final state was rendered (and posted, when asked). */
  finished?: boolean;
  /** What happened to the "post" request, shown on the card. */
  note?: string;
  /** false when the asker couldn't post: the card has no Post to PR button. */
  may_post?: boolean;
}

type Row = typeof chat_threads.$inferSelect;

interface Data {
  thread: string;
  direct?: boolean;
  user: ChatUser;
  post?: boolean;
  finished?: boolean;
  note?: string;
  may_post?: boolean;
}

const fromRow = (r: Row): ChatThread => {
  const d = JSON.parse(r.data) as Data;
  return {
    integration: r.integration,
    place: { conversation: r.conversation, thread: d.thread, ...(d.direct ? { direct: true } : {}) },
    message: r.message ?? "",
    review_id: r.review_id ?? "",
    user: d.user,
    created_at: r.created_at,
    ...(d.post ? { post: true } : {}),
    ...(d.finished ? { finished: true } : {}),
    ...(d.note ? { note: d.note } : {}),
    ...(d.may_post === false ? { may_post: false } : {}),
  };
};

export class ChatThreadStore {
  constructor(private store: { orm: Orm<TenantTables> }) {}

  private get o() {
    return this.store.orm;
  }

  /** The row of one bot message. */
  private key(t: Pick<ChatThread, "integration" | "place" | "message">) {
    const c = this.o.t.chat_threads;
    return and(eq(c.integration, t.integration), eq(c.conversation, t.place.conversation), eq(c.thread, `${t.place.thread}|${t.message}`));
  }

  async add(t: Omit<ChatThread, "created_at">): Promise<ChatThread> {
    const now = Date.now();
    const data: Data = { thread: t.place.thread, ...(t.place.direct ? { direct: true } : {}), user: t.user, ...(t.post ? { post: true } : {}), ...(t.note ? { note: t.note } : {}), ...(t.may_post === false ? { may_post: false } : {}) };
    const c = this.o.t.chat_threads;
    const row = { integration: t.integration, conversation: t.place.conversation, thread: `${t.place.thread}|${t.message}`, review_id: t.review_id, message: t.message, user: t.user.id, created_at: now, data: JSON.stringify(data) };
    await this.o.db
      .insert(c)
      .values(row)
      .onConflictDoUpdate({ target: [c.integration, c.conversation, c.thread], set: { review_id: row.review_id, message: row.message, user: row.user, created_at: row.created_at, data: row.data } });
    return { ...t, created_at: now };
  }

  /** Every chat message following a review (a review can be asked for in two places). */
  async byReview(reviewId: string): Promise<ChatThread[]> {
    const c = this.o.t.chat_threads;
    return (await this.o.db.select().from(c).where(eq(c.review_id, reviewId)).orderBy(asc(c.created_at))).map(fromRow);
  }

  /** Review ids whose final state hasn't been rendered yet. */
  async open(): Promise<string[]> {
    const c = this.o.t.chat_threads;
    const rows = await this.o.db.select({ review_id: c.review_id, data: c.data }).from(c).where(isNotNull(c.review_id));
    const out = new Set<string>();
    for (const r of rows) if ((JSON.parse(r.data) as Data).finished !== true) out.add(r.review_id!);
    return [...out];
  }

  async update(t: ChatThread, patch: Partial<Pick<ChatThread, "finished" | "note">>) {
    const c = this.o.t.chat_threads;
    const [cur] = await this.o.db.select({ data: c.data }).from(c).where(this.key(t));
    if (!cur) return;
    const d = { ...(JSON.parse(cur.data) as Data), ...patch };
    await this.o.db.update(c).set({ data: JSON.stringify(d) }).where(this.key(t));
  }

  /** Rows older than `before` (finished or not) are dropped: their reviews are long done. */
  async prune(before: number) {
    const c = this.o.t.chat_threads;
    await this.o.db.delete(c).where(lt(c.created_at, before));
  }
}
