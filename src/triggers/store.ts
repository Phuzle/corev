import { randomBytes } from "node:crypto";
import { HttpError } from "../exec";
import { type PollStatus, type RepoTriggers, type RepoTriggersView, TRIGGER_DEFAULTS, type TriggerEffort, type TriggerEvent, type TriggerHost, type TriggerOutcome, type TriggerSource } from "../shared/triggers";
import type { TenantStore } from "../store/tenant";

// Trigger settings, webhook secrets, polling state and the trigger log, in the
// tenant's database (migration 6). Secrets are sealed in `secrets` as `webhook:<key>`.

export const HOSTS: TriggerHost[] = ["github", "gitlab", "gitea", "bitbucket", "azure"];
const EFFORTS: TriggerEffort[] = ["low", "medium", "high", "xhigh", "max"];
const REPO_RE = /^[\w.:-]+(?:\/[\w. -]+){1,6}$/;
const LOG_KEEP = 5000;
const SEEN_KEEP_MS = 7 * 24 * 60 * 60_000;

export const isHost = (p: unknown): p is TriggerHost => HOSTS.includes(p as TriggerHost);
export const keyOf = (provider: TriggerHost, repo: string) => `${provider}:${repo}`;
export const secretName = (key: string) => `webhook:${key}`;
export const webhookPath = (ws: string, provider: TriggerHost) => `/hooks/${ws}/${provider}`;

export function checkRepo(provider: unknown, repo: unknown): { provider: TriggerHost; repo: string; key: string } {
  if (!isHost(provider)) throw new HttpError(400, `triggers work for ${HOSTS.join(", ")} repos`);
  const r = String(repo ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (!REPO_RE.test(r) || r.length > 300 || r.split("/").some((s) => s === "." || s === "..")) throw new HttpError(400, "name the repo as owner/repo (or group/sub/project)");
  return { provider, repo: r, key: keyOf(provider, r) };
}

/** Cleans a config from the UI; unknown keys are dropped and every value is bounded. */
export function cleanConfig(raw: unknown): RepoTriggers {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const bool = (k: keyof RepoTriggers) => (typeof o[k] === "boolean" ? o[k] : (TRIGGER_DEFAULTS[k] as boolean));
  const run = (o.run && typeof o.run === "object" ? o.run : {}) as Record<string, unknown>;
  const group = typeof run.group === "string" && /^[\w-]{1,64}$/.test(run.group) ? run.group : undefined;
  const effort = EFFORTS.includes(run.effort as TriggerEffort) ? (run.effort as TriggerEffort) : undefined;
  const mode = run.mode === "approve" || run.mode === "autopost" ? run.mode : "review";
  const interval = Math.round(Number(o.interval_min));
  const label = typeof o.label === "string" ? o.label.trim().slice(0, 100) : "";
  return {
    on_open: bool("on_open"),
    on_push: bool("on_push"),
    drafts: bool("drafts"),
    comment: bool("comment"),
    label,
    run: { ...(group ? { group } : {}), ...(effort ? { effort } : {}), mode },
    poll: bool("poll"),
    interval_min: Number.isFinite(interval) ? Math.min(1440, Math.max(1, interval)) : TRIGGER_DEFAULTS.interval_min,
    webhook: bool("webhook"),
  };
}

/** Is any trigger on, so there is something to watch for? */
export const anyOn = (c: RepoTriggers) => c.on_open || c.on_push || c.comment || !!c.label;

// ---------------------------------------------------------------- per-PR memory

/** What polling (and webhooks) remember about one open PR. */
export interface PrSeen {
  head: string;
  labels: string[];
  updated: string;
  /** ISO time of the newest comment read; the next read starts here. */
  comments_at: string;
  /** Comment ids read at exactly `comments_at`, so the same second isn't read twice. */
  comment_ids: string[];
  draft: boolean;
  /** When a trigger last started a review of this PR. */
  started_at?: number;
}

export interface PollData {
  /** Set after the first poll: PRs already open then don't all get reviewed at once. */
  baseline: boolean;
  prs: Record<string, PrSeen>;
  failures: number;
  error: string | null;
  next_at: number | null;
}

const EMPTY_POLL: PollData = { baseline: false, prs: {}, failures: 0, error: null, next_at: null };

// ---------------------------------------------------------------- store

export class TriggerStore {
  constructor(private store: TenantStore) {}

  private get db() {
    return this.store.db;
  }

  list(): { provider: TriggerHost; repo: string; key: string; config: RepoTriggers; updated_at: number }[] {
    const rows = this.db.query("SELECT repo, data, updated_at FROM triggers ORDER BY repo").all() as { repo: string; data: string; updated_at: number }[];
    return rows.flatMap((r) => {
      const colon = r.repo.indexOf(":");
      const provider = r.repo.slice(0, colon);
      if (!isHost(provider)) return [];
      return [{ provider, repo: r.repo.slice(colon + 1), key: r.repo, config: cleanConfig(JSON.parse(r.data)), updated_at: r.updated_at }];
    });
  }

  get(key: string): RepoTriggers | null {
    const r = this.db.query("SELECT data FROM triggers WHERE repo = ?").get(key) as { data: string } | null;
    return r ? cleanConfig(JSON.parse(r.data)) : null;
  }

  save(key: string, config: RepoTriggers) {
    this.db.query("INSERT INTO triggers (repo, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(repo) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").run(key, JSON.stringify(config), Date.now());
  }

  remove(key: string): boolean {
    const n = this.db.query("DELETE FROM triggers WHERE repo = ?").run(key).changes;
    this.db.query("DELETE FROM poll_state WHERE repo = ?").run(key);
    this.store.setSecret(secretName(key), null);
    return n > 0;
  }

  // ---- webhook secrets

  hasSecret(key: string) {
    return this.store.hasSecret(secretName(key));
  }

  secret(key: string): string | undefined {
    return this.store.secret(secretName(key));
  }

  /** A new random secret; the old one stops working at once. */
  rotateSecret(key: string): string {
    const s = randomBytes(24).toString("base64url");
    this.store.setSecret(secretName(key), s);
    return s;
  }

  // ---- comment-command allowlist (Personal; Enterprise maps logins to members in M6)

  async allow(): Promise<string[]> {
    return (await this.store.get<string[]>("triggers.allow")) ?? [];
  }

  async setAllow(list: unknown): Promise<string[]> {
    if (!Array.isArray(list)) throw new HttpError(400, "allow is a list like [\"github:alice\"]");
    const out = new Set<string>();
    for (const raw of list) {
      const s = String(raw).trim().toLowerCase().replace(/^@/, "");
      const m = /^([a-z]+):@?([\w.\-[\]@+]{1,100})$/.exec(s);
      if (!m || !isHost(m[1])) throw new HttpError(400, `"${String(raw).slice(0, 60)}" isn't host:login, e.g. github:alice`);
      out.add(`${m[1]}:${m[2]}`);
    }
    if (out.size > 500) throw new HttpError(400, "at most 500 logins");
    const v = [...out].sort();
    await this.store.set("triggers.allow", v);
    return v;
  }

  // ---- polling state

  poll(key: string): PollData & { etag: string | null; polled_at: number | null } {
    const r = this.db.query("SELECT etag, data, polled_at FROM poll_state WHERE repo = ?").get(key) as { etag: string | null; data: string; polled_at: number } | null;
    if (!r) return { ...structuredClone(EMPTY_POLL), etag: null, polled_at: null };
    return { ...structuredClone(EMPTY_POLL), ...JSON.parse(r.data), etag: r.etag, polled_at: r.polled_at || null };
  }

  savePoll(key: string, data: PollData, etag: string | null, polledAt: number) {
    this.db
      .query("INSERT INTO poll_state (repo, etag, data, polled_at) VALUES (?, ?, ?, ?) ON CONFLICT(repo) DO UPDATE SET etag = excluded.etag, data = excluded.data, polled_at = excluded.polled_at")
      .run(key, etag, JSON.stringify(data), polledAt);
  }

  pollStatus(key: string): PollStatus {
    const p = this.poll(key);
    return { polled_at: p.polled_at, next_at: p.next_at, failures: p.failures, error: p.error, open: Object.keys(p.prs).length };
  }

  /** Records that a trigger started a review of `ref`, so the poller doesn't start another for the same push. */
  markStarted(key: string, ref: string, at: number) {
    const p = this.poll(key);
    const pr = p.prs[ref];
    if (pr) pr.started_at = at;
    else p.prs[ref] = { head: "", labels: [], updated: "", draft: false, comments_at: new Date(at).toISOString(), comment_ids: [], started_at: at };
    const { etag, polled_at, ...data } = p;
    this.savePoll(key, data, etag, polled_at ?? 0);
  }

  // ---- webhook dedupe

  /** True the first time a delivery id is seen. Old ids are pruned after a week. */
  firstDelivery(id: string, now: number): boolean {
    this.db.query("DELETE FROM webhook_seen WHERE at < ?").run(now - SEEN_KEEP_MS);
    return this.db.query("INSERT OR IGNORE INTO webhook_seen (id, at) VALUES (?, ?)").run(id, now).changes > 0;
  }

  // ---- the log

  log(e: { repo: string; source: TriggerSource; kind: string; ref?: string | null; actor?: string | null; outcome: TriggerOutcome; review_id?: string | null; detail?: string | null; at?: number }): TriggerEvent {
    const at = e.at ?? Date.now();
    const detail = e.detail ? e.detail.slice(0, 500) : null;
    const r = this.db
      .query("INSERT INTO trigger_events (at, repo, source, kind, ref, actor, outcome, review_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(at, e.repo, e.source, e.kind, e.ref ?? null, e.actor?.slice(0, 100) ?? null, e.outcome, e.review_id ?? null, detail);
    const id = Number(r.lastInsertRowid);
    if (id % 100 === 0) this.db.query("DELETE FROM trigger_events WHERE id <= ?").run(id - LOG_KEEP);
    return { id, at, repo: e.repo, source: e.source, kind: e.kind, ref: e.ref ?? null, actor: e.actor ?? null, outcome: e.outcome, review_id: e.review_id ?? null, detail };
  }

  events(opts: { repo?: string; limit?: number } = {}): TriggerEvent[] {
    const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 100)), 1000);
    const rows = opts.repo
      ? this.db.query("SELECT * FROM trigger_events WHERE repo = ? ORDER BY id DESC LIMIT ?").all(opts.repo, limit)
      : this.db.query("SELECT * FROM trigger_events ORDER BY id DESC LIMIT ?").all(limit);
    return rows as TriggerEvent[];
  }

  view(ws: string, r: { provider: TriggerHost; repo: string; key: string; config: RepoTriggers; updated_at: number }): RepoTriggersView {
    return { ...r, has_secret: this.hasSecret(r.key), webhook_path: webhookPath(ws, r.provider), poll: this.pollStatus(r.key) };
  }
}
