import type { TenantStore } from "../../store/tenant";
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

interface Row {
  integration: string;
  conversation: string;
  thread: string;
  review_id: string | null;
  message: string | null;
  user: string | null;
  created_at: number;
  data: string;
}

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
  constructor(private store: TenantStore) {}

  private get db() {
    return this.store.db;
  }

  add(t: Omit<ChatThread, "created_at">): ChatThread {
    const now = Date.now();
    const data: Data = { thread: t.place.thread, ...(t.place.direct ? { direct: true } : {}), user: t.user, ...(t.post ? { post: true } : {}), ...(t.note ? { note: t.note } : {}), ...(t.may_post === false ? { may_post: false } : {}) };
    this.db
      .query("INSERT OR REPLACE INTO chat_threads (integration, conversation, thread, review_id, message, user, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(t.integration, t.place.conversation, `${t.place.thread}|${t.message}`, t.review_id, t.message, t.user.id, now, JSON.stringify(data));
    return { ...t, created_at: now };
  }

  /** Every chat message following a review (a review can be asked for in two places). */
  byReview(reviewId: string): ChatThread[] {
    return (this.db.query("SELECT * FROM chat_threads WHERE review_id = ? ORDER BY created_at").all(reviewId) as Row[]).map(fromRow);
  }

  /** Review ids whose final state hasn't been rendered yet. */
  open(): string[] {
    return (this.db.query("SELECT DISTINCT review_id FROM chat_threads WHERE review_id IS NOT NULL AND COALESCE(json_extract(data, '$.finished'), 0) != 1").all() as { review_id: string }[]).map((r) => r.review_id);
  }

  update(t: ChatThread, patch: Partial<Pick<ChatThread, "finished" | "note">>) {
    const cur = this.db.query("SELECT data FROM chat_threads WHERE integration = ? AND conversation = ? AND thread = ?").get(t.integration, t.place.conversation, `${t.place.thread}|${t.message}`) as { data: string } | null;
    if (!cur) return;
    const d = { ...(JSON.parse(cur.data) as Data), ...patch };
    this.db.query("UPDATE chat_threads SET data = ? WHERE integration = ? AND conversation = ? AND thread = ?").run(JSON.stringify(d), t.integration, t.place.conversation, `${t.place.thread}|${t.message}`);
  }

  /** Rows older than `before` (finished or not) are dropped: their reviews are long done. */
  prune(before: number) {
    this.db.query("DELETE FROM chat_threads WHERE created_at < ?").run(before);
  }
}
