import { randomBytes } from "node:crypto";
import { asc, desc, eq, lt, lte } from "drizzle-orm";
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
  /** What webhooks said about it since, so neither a poll nor a second event acts on the same thing twice. */
  hook?: { head: string; draft: boolean; /** Seconds in which handled comments were written. */ comments: number[] };
}

/** Webhooks alone never list a repo's open PRs, so what they noted is dropped oldest first. */
const MAX_NOTED = 1000;
const second = (iso: string) => Math.floor(Date.parse(iso) / 1000);
/** Did a webhook already bring this comment? */
export const hooked = (pr: PrSeen | undefined, c: { at: string }) => !!pr?.hook?.comments.includes(second(c.at));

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

  private get o() {
    return this.store.orm;
  }

  async list(): Promise<{ provider: TriggerHost; repo: string; key: string; config: RepoTriggers; updated_at: number }[]> {
    const { db, t } = this.o;
    const rows = await db.select({ repo: t.triggers.repo, data: t.triggers.data, updated_at: t.triggers.updated_at }).from(t.triggers).orderBy(asc(t.triggers.repo));
    return rows.flatMap((r) => {
      const colon = r.repo.indexOf(":");
      const provider = r.repo.slice(0, colon);
      if (!isHost(provider)) return [];
      return [{ provider, repo: r.repo.slice(colon + 1), key: r.repo, config: cleanConfig(JSON.parse(r.data)), updated_at: r.updated_at }];
    });
  }

  async get(key: string): Promise<RepoTriggers | null> {
    const { db, t } = this.o;
    const [r] = await db.select({ data: t.triggers.data }).from(t.triggers).where(eq(t.triggers.repo, key));
    return r ? cleanConfig(JSON.parse(r.data)) : null;
  }

  async save(key: string, config: RepoTriggers) {
    const { db, t } = this.o;
    const r = { repo: key, data: JSON.stringify(config), updated_at: Date.now() };
    await db.insert(t.triggers).values(r).onConflictDoUpdate({ target: t.triggers.repo, set: { data: r.data, updated_at: r.updated_at } });
  }

  async remove(key: string): Promise<boolean> {
    const { t } = this.o;
    const n = await this.o.tx(async (db) => {
      const gone = await db.delete(t.triggers).where(eq(t.triggers.repo, key)).returning({ repo: t.triggers.repo });
      await db.delete(t.poll_state).where(eq(t.poll_state.repo, key));
      return gone.length;
    });
    await this.store.setSecret(secretName(key), null);
    return n > 0;
  }

  // ---- webhook secrets

  async hasSecret(key: string): Promise<boolean> {
    return this.store.hasSecret(secretName(key));
  }

  async secret(key: string): Promise<string | undefined> {
    return this.store.secret(secretName(key));
  }

  /** A new random secret; the old one stops working at once. */
  async rotateSecret(key: string): Promise<string> {
    const s = randomBytes(24).toString("base64url");
    await this.store.setSecret(secretName(key), s);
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

  async poll(key: string): Promise<PollData & { etag: string | null; polled_at: number | null }> {
    const { db, t } = this.o;
    const ps = t.poll_state;
    const [r] = await db.select({ etag: ps.etag, data: ps.data, polled_at: ps.polled_at }).from(ps).where(eq(ps.repo, key));
    if (!r) return { ...structuredClone(EMPTY_POLL), etag: null, polled_at: null };
    return { ...structuredClone(EMPTY_POLL), ...JSON.parse(r.data), etag: r.etag, polled_at: r.polled_at || null };
  }

  async savePoll(key: string, data: PollData, etag: string | null, polledAt: number) {
    const { db, t } = this.o;
    const r = { repo: key, etag, data: JSON.stringify(data), polled_at: polledAt };
    await db.insert(t.poll_state).values(r).onConflictDoUpdate({ target: t.poll_state.repo, set: { etag: r.etag, data: r.data, polled_at: r.polled_at } });
  }

  /** Forgets what polling knew: the next poll only remembers what's open, and starts nothing. */
  async forgetPoll(key: string) {
    const { db, t } = this.o;
    await db.delete(t.poll_state).where(eq(t.poll_state.repo, key));
  }

  async pollStatus(key: string): Promise<PollStatus> {
    const p = await this.poll(key);
    return { polled_at: p.polled_at, next_at: p.next_at, failures: p.failures, error: p.error, open: Object.keys(p.prs).length };
  }

  /** Records that a trigger started a review of `ref`, so the poller doesn't start another for the same push. */
  async markStarted(key: string, ref: string, at: number) {
    const p = await this.poll(key);
    const pr = p.prs[ref];
    if (pr) pr.started_at = at;
    else p.prs[ref] = { head: "", labels: [], updated: "", draft: false, comments_at: new Date(at).toISOString(), comment_ids: [], started_at: at };
    const { etag, polled_at, ...data } = p;
    await this.savePoll(key, data, etag, polled_at ?? 0);
  }

  /** Notes what a webhook brought about a PR, and returns what was known about it before. */
  async note(key: string, ref: string, at: number, n: { head?: string; draft?: boolean; label?: string; comment_at?: string }): Promise<{ head: string; draft: boolean } | null> {
    const p = await this.poll(key);
    const pr = (p.prs[ref] ??= { head: "", labels: [], updated: "", draft: false, comments_at: new Date(p.polled_at ?? at).toISOString(), comment_ids: [] });
    const was = pr.hook?.head ? { head: pr.hook.head, draft: pr.hook.draft } : pr.head ? { head: pr.head, draft: pr.draft } : null;
    const hook = (pr.hook ??= { head: "", draft: false, comments: [] });
    if (n.head) hook.head = n.head;
    if (n.draft !== undefined) hook.draft = n.draft;
    if (n.label && !pr.labels.some((l) => l.toLowerCase() === n.label!.toLowerCase())) pr.labels.push(n.label);
    const s = second(n.comment_at ?? "");
    if (s) hook.comments = [...hook.comments, s].slice(-50);
    const noted = Object.keys(p.prs).filter((r) => !p.prs[r]!.head);
    for (const r of noted.slice(0, Math.max(0, noted.length - MAX_NOTED))) delete p.prs[r];
    const { etag, polled_at, ...data } = p;
    await this.savePoll(key, data, etag, polled_at ?? 0);
    return was;
  }

  // ---- webhook dedupe

  /** True the first time a delivery id is seen. Old ids are pruned after a week. */
  async firstDelivery(id: string, now: number): Promise<boolean> {
    const { db, t } = this.o;
    await db.delete(t.webhook_seen).where(lt(t.webhook_seen.at, now - SEEN_KEEP_MS));
    const added = await db.insert(t.webhook_seen).values({ id, at: now }).onConflictDoNothing().returning({ id: t.webhook_seen.id });
    return added.length > 0;
  }

  // ---- the log

  async log(e: { repo: string; source: TriggerSource; kind: string; ref?: string | null; actor?: string | null; outcome: TriggerOutcome; review_id?: string | null; detail?: string | null; at?: number }): Promise<TriggerEvent> {
    const { db, t } = this.o;
    const te = t.trigger_events;
    const at = e.at ?? Date.now();
    const detail = e.detail ? e.detail.slice(0, 500) : null;
    const [r] = await db
      .insert(te)
      .values({ at, repo: e.repo, source: e.source, kind: e.kind, ref: e.ref ?? null, actor: e.actor?.slice(0, 100) ?? null, outcome: e.outcome, review_id: e.review_id ?? null, detail })
      .returning({ id: te.id });
    const id = Number(r!.id);
    if (id % 100 === 0) await db.delete(te).where(lte(te.id, id - LOG_KEEP));
    return { id, at, repo: e.repo, source: e.source, kind: e.kind, ref: e.ref ?? null, actor: e.actor ?? null, outcome: e.outcome, review_id: e.review_id ?? null, detail };
  }

  async events(opts: { repo?: string; limit?: number } = {}): Promise<TriggerEvent[]> {
    const { db, t } = this.o;
    const te = t.trigger_events;
    const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 100)), 1000);
    const q = db.select().from(te);
    const rows = await (opts.repo ? q.where(eq(te.repo, opts.repo)) : q).orderBy(desc(te.id)).limit(limit);
    return rows as TriggerEvent[];
  }

  async view(ws: string, r: { provider: TriggerHost; repo: string; key: string; config: RepoTriggers; updated_at: number }): Promise<RepoTriggersView> {
    return { ...r, has_secret: await this.hasSecret(r.key), webhook_path: webhookPath(ws, r.provider), poll: await this.pollStatus(r.key) };
  }
}
