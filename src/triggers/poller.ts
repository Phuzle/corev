import { HttpError } from "../exec";
import { holdBackground } from "../worker/background";
import type { ChangeComment, OpenChange } from "../providers/types";
import { actDescribe, decideDescribe, readsComments } from "../describe/triggers";
import type { DescribeConfig } from "../shared/describe";
import { type RepoTriggers, TRIGGER_DEFAULTS, type TriggerHost } from "../shared/triggers";
import { act, decide, type StartDeps, type TriggerInput } from "./engine";
import { anyOn, hooked, isHost, type PrSeen, type TriggerStore } from "./store";

// Polling (plan §4): works on a laptop with no public address. Each repo is polled
// on its own interval, with the host's ETag so an unchanged list costs nothing.
// Finds new PRs, new head commits, new labels and new comments, and hands each to
// the same decision as a webhook would.

export interface PollDeps extends StartDeps {
  open(provider: TriggerHost, repo: string, opts?: { etag?: string }): Promise<{ items: OpenChange[]; etag?: string; notModified?: boolean }>;
  comments(ref: string, since: string): Promise<ChangeComment[]>;
  /** corev's own login on the host, so its own comments never start a run. */
  self(provider: TriggerHost, ref: string): Promise<string | null>;
  allow(): string[] | Promise<string[]>;
}

/** At most this many reviews, and as many descriptions, start from one poll of one repo; the rest wait for the next poll. */
export const MAX_STARTS_PER_POLL = 5;
const MAX_PRS = 300;
const MAX_BACKOFF_MS = 6 * 60 * 60_000;
/** A host that can't list open changes yet (501) is asked again after this long. */
const UNSUPPORTED_RETRY_MS = 60 * 60_000;

/** A repo to poll: its triggers, and its description setting when that is on. */
export interface PolledRepo {
  provider: TriggerHost;
  repo: string;
  key: string;
  config: RepoTriggers;
  describe?: DescribeConfig;
  /** False when only its descriptions are polled for: its reviews start some other way, or not at all. */
  reviews?: boolean;
}

export interface PollResult {
  /** Reviews started. */
  started: number;
  notModified?: boolean;
  error?: string;
}

const iso = (ms: number) => new Date(ms).toISOString();

export async function pollRepo(store: TriggerStore, deps: PollDeps, r: PolledRepo): Promise<PollResult> {
  const now = deps.now();
  const reviews = anyOn(r.config) && r.reviews !== false;
  const comments = (reviews && r.config.comment) || readsComments(r.describe);
  const st = await store.poll(r.key);
  const { etag: oldEtag, polled_at: lastPoll, ...data } = st;
  const interval = r.config.interval_min * 60_000;

  let res: Awaited<ReturnType<PollDeps["open"]>>;
  try {
    res = await deps.open(r.provider, r.repo, oldEtag && data.baseline ? { etag: oldEtag } : undefined);
  } catch (e) {
    const unsupported = e instanceof HttpError && e.status === 501;
    const msg = (e as Error).message.slice(0, 300);
    data.failures += 1;
    data.next_at = now + (unsupported ? UNSUPPORTED_RETRY_MS : Math.min(MAX_BACKOFF_MS, interval * 2 ** Math.min(data.failures, 8)));
    // One line per new problem, not one per retry.
    if (data.error !== msg) await store.log({ repo: r.key, source: "poll", kind: "poll", outcome: "error", detail: unsupported ? `${msg}; polling again in an hour` : `polling failed: ${msg}` });
    data.error = msg;
    data.prs = (await store.poll(r.key)).prs;
    await store.savePoll(r.key, data, oldEtag, lastPoll ?? 0);
    return { started: 0, error: msg };
  }
  data.failures = 0;
  data.error = null;
  data.next_at = now + interval;
  if (res.notModified) {
    data.prs = (await store.poll(r.key)).prs;
    await store.savePoll(r.key, data, oldEtag, now);
    return { started: 0, notModified: true };
  }

  const items = res.items.slice(0, MAX_PRS);
  const prs: Record<string, PrSeen> = {};
  if (!data.baseline) {
    // First poll: remember what's already open, so turning triggers on doesn't review every old PR at once.
    for (const it of items) prs[it.ref] = { head: it.head_sha, labels: it.labels, updated: it.updated, draft: it.draft, comments_at: iso(now), comment_ids: [] };
    data.baseline = true;
    data.prs = prs;
    await store.log({ repo: r.key, source: "poll", kind: "poll", outcome: "skipped", detail: `watching ${items.length} open ${items.length === 1 ? "PR" : "PRs"}; ${reviews || !r.describe ? "reviews" : "descriptions"} start on the next change` });
    await store.savePoll(r.key, data, res.etag ?? null, now);
    return { started: 0 };
  }

  if (comments) await deps.refresh?.().catch(() => {});
  const allow = await deps.allow();
  let self: string | null | undefined;
  let started = 0;
  let described = 0;
  for (const it of items) {
    const prev = data.prs[it.ref];
    const seen: PrSeen = prev ? { ...prev } : { head: "", labels: [], updated: "", draft: it.draft, comments_at: iso(lastPoll ?? now), comment_ids: [] };
    // A webhook (or a person) that started a review after the last poll already covers this head.
    const covered = !!prev?.started_at && prev.started_at > (lastPoll ?? 0);
    const events: TriggerInput[] = [];
    if (!prev || !prev.head) events.push({ kind: "pr.opened", ref: it.ref, draft: it.draft, author: it.author });
    else if (prev.head !== it.head_sha) events.push({ kind: "pr.updated", ref: it.ref, draft: it.draft, author: it.author });
    else if (prev.draft && !it.draft) events.push({ kind: "pr.opened", ref: it.ref, draft: false, author: it.author });
    for (const l of it.labels) if (!seen.labels.some((x) => x.toLowerCase() === l.toLowerCase())) events.push({ kind: "pr.labeled", ref: it.ref, label: l, author: it.author });

    let newComments: ChangeComment[] = [];
    let commentsRead = false;
    if (comments && (!prev || prev.updated !== it.updated)) {
      try {
        newComments = (await deps.comments(it.ref, seen.comments_at)).filter((c) => c.at > seen.comments_at || (c.at === seen.comments_at && !seen.comment_ids.includes(c.id)));
        commentsRead = true;
      } catch (e) {
        if (!(e instanceof HttpError && e.status === 501) && data.error === null) data.error = `reading comments failed: ${(e as Error).message.slice(0, 200)}`;
      }
      self ??= await deps.self(r.provider, it.ref).catch(() => null);
      for (const c of newComments) if (!hooked(prev, c)) events.push({ kind: "pr.comment", ref: it.ref, comment: { body: c.body, author: c.author, at: c.at } });
    }

    // Over the cap: leave this PR as it was, so the next poll sees the same change again.
    const ctx = { provider: r.provider, allow, self: self ?? null, repo: r.key };
    const review = (ev: TriggerInput) => (reviews && !(covered && (ev.kind === "pr.opened" || ev.kind === "pr.updated")) ? decide(r.config, ev, ctx) : null);
    const text = (ev: TriggerInput) => (deps.describer ? decideDescribe(r.describe, ev, ctx) : null);
    const full = (started >= MAX_STARTS_PER_POLL && events.some((ev) => review(ev)?.start)) || (described >= MAX_STARTS_PER_POLL && events.some((ev) => text(ev)?.do === "describe"));
    if (full) {
      if (prev) prs[it.ref] = prev;
      continue;
    }

    let startedHere = false;
    for (const ev of events) {
      const t = text(ev);
      if (t && (await actDescribe(store, deps.describer!, r.key, ev, t, "poll")).outcome === "started" && t.do === "describe") described++;
      const d = review(ev);
      if (!d) continue;
      if (d.start && startedHere) {
        await store.log({ repo: r.key, source: d.source === "poll" ? "poll" : d.source, kind: ev.kind, ref: ev.ref, actor: d.actor, outcome: "skipped", detail: `${d.detail}: a review of this PR just started` });
        continue;
      }
      const out = await act(store, deps, r.key, ev, d, "poll");
      if (out.outcome === "started") {
        startedHere = true;
        started++;
      }
    }

    seen.head = it.head_sha;
    seen.labels = it.labels;
    seen.updated = commentsRead || !comments ? it.updated : seen.updated;
    seen.draft = it.draft;
    if (newComments.length) {
      const last = newComments.reduce((m, c) => (c.at > m ? c.at : m), seen.comments_at);
      seen.comment_ids = [...(last === seen.comments_at ? seen.comment_ids : []), ...newComments.filter((c) => c.at === last).map((c) => c.id)].slice(-50);
      seen.comments_at = last;
    }
    prs[it.ref] = seen;
  }
  // What reviews and webhooks noted while this ran stays noted.
  for (const [ref, after] of Object.entries((await store.poll(r.key)).prs)) {
    const before = data.prs[ref];
    const pr = prs[ref];
    if (!pr) {
      if (!before) prs[ref] = after;
      continue;
    }
    if (after.started_at) pr.started_at = after.started_at;
    if (after.hook) pr.hook = after.hook;
    pr.labels = [...pr.labels, ...after.labels.filter((l) => !before?.labels.includes(l) && !pr.labels.includes(l))];
  }
  data.prs = prs;
  await store.savePoll(r.key, data, res.etag ?? null, now);
  return { started };
}

/**
 * Every repo to poll: those with a trigger on and polling, and those where corev writes
 * descriptions and hears of nothing by webhook. The latter need no triggers of their own.
 */
export async function polledRepos(store: TriggerStore, deps: Pick<PollDeps, "describer"> = {}): Promise<PolledRepo[]> {
  const describing = (await deps.describer?.repos()) ?? new Map<string, DescribeConfig>();
  const out: PolledRepo[] = [];
  const rows = await store.list();
  for (const { provider, repo, key, config } of rows) {
    const describe = describing.get(key);
    if ((config.poll && (anyOn(config) || describe)) || (describe && !config.webhook)) out.push({ provider, repo, key, config, reviews: config.poll, ...(describe ? { describe } : {}) });
  }
  const known = new Set(rows.map((r) => r.key));
  for (const [key, describe] of describing) {
    const colon = key.indexOf(":");
    const provider = key.slice(0, colon);
    if (!known.has(key) && isHost(provider)) out.push({ provider, repo: key.slice(colon + 1), key, config: TRIGGER_DEFAULTS, describe });
  }
  return out;
}

/** Repos due for a poll now. */
export async function duePolls(store: TriggerStore, now: number, deps: Pick<PollDeps, "describer"> = {}) {
  const due = [];
  for (const r of await polledRepos(store, deps)) {
    const next = (await store.poll(r.key)).next_at;
    if (next === null || next <= now) due.push(r);
  }
  return due;
}

/**
 * The tenant's poller: every `tickMs`, polls the repos that are due, one at a time
 * (each runs its own subprocess or HTTP calls through the tenant's gates).
 */
export function startPoller(store: TriggerStore, deps: PollDeps, tickMs = 20_000) {
  let busy = false;
  // Repos with polling on keep this worker running (and bring it back after a restart).
  const hold = async () => holdBackground("triggers.poll", (await polledRepos(store, deps)).length > 0);
  const tick = async () => {
    await hold();
    if (busy) return;
    busy = true;
    try {
      for (const r of await duePolls(store, deps.now(), deps)) {
        try {
          await pollRepo(store, deps, r);
        } catch (e) {
          console.error(`[triggers] polling ${r.key}:`, (e as Error).message);
        }
      }
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void tick(), tickMs);
  setTimeout(() => void hold().catch((e) => console.error("[triggers] reading repos:", (e as Error).message)), 0);
  timer.unref?.();
  return { tick, stop: () => clearInterval(timer) };
}
