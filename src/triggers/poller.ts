import { HttpError } from "../exec";
import { holdBackground } from "../worker/background";
import type { ChangeComment, OpenChange } from "../providers/types";
import type { RepoTriggers, TriggerHost } from "../shared/triggers";
import { act, decide, type StartDeps, type TriggerInput } from "./engine";
import { anyOn, type PrSeen, type TriggerStore } from "./store";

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

/** At most this many reviews start from one poll of one repo; the rest wait for the next poll. */
export const MAX_STARTS_PER_POLL = 5;
const MAX_PRS = 300;
const MAX_BACKOFF_MS = 6 * 60 * 60_000;
/** A host that can't list open changes yet (501) is asked again after this long. */
const UNSUPPORTED_RETRY_MS = 60 * 60_000;

export interface PollResult {
  started: number;
  notModified?: boolean;
  error?: string;
}

const iso = (ms: number) => new Date(ms).toISOString();

export async function pollRepo(store: TriggerStore, deps: PollDeps, r: { provider: TriggerHost; repo: string; key: string; config: RepoTriggers }): Promise<PollResult> {
  const now = deps.now();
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
    await store.savePoll(r.key, data, oldEtag, lastPoll ?? 0);
    return { started: 0, error: msg };
  }
  data.failures = 0;
  data.error = null;
  data.next_at = now + interval;
  if (res.notModified) {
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
    await store.log({ repo: r.key, source: "poll", kind: "poll", outcome: "skipped", detail: `watching ${items.length} open ${items.length === 1 ? "PR" : "PRs"}; reviews start on the next change` });
    await store.savePoll(r.key, data, res.etag ?? null, now);
    return { started: 0 };
  }

  if (r.config.comment) await deps.refresh?.().catch(() => {});
  const allow = await deps.allow();
  let self: string | null | undefined;
  let started = 0;
  for (const it of items) {
    const prev = data.prs[it.ref];
    const seen: PrSeen = prev ? { ...prev } : { head: "", labels: [], updated: "", draft: it.draft, comments_at: iso(lastPoll ?? now), comment_ids: [] };
    // A webhook (or a person) that started a review after the last poll already covers this head.
    const covered = !!prev?.started_at && prev.started_at > (lastPoll ?? 0);
    const events: TriggerInput[] = [];
    if (!prev || !prev.head) {
      if (!covered) events.push({ kind: "pr.opened", ref: it.ref, draft: it.draft, author: it.author });
    } else if (prev.head !== it.head_sha) {
      if (!covered) events.push({ kind: "pr.updated", ref: it.ref, draft: it.draft, author: it.author });
    } else if (prev.draft && !it.draft && !covered) {
      events.push({ kind: "pr.opened", ref: it.ref, draft: false, author: it.author });
    }
    for (const l of it.labels) if (!seen.labels.some((x) => x.toLowerCase() === l.toLowerCase())) events.push({ kind: "pr.labeled", ref: it.ref, label: l, author: it.author });

    let newComments: ChangeComment[] = [];
    let commentsRead = false;
    if (r.config.comment && (!prev || prev.updated !== it.updated)) {
      try {
        newComments = (await deps.comments(it.ref, seen.comments_at)).filter((c) => c.at > seen.comments_at || (c.at === seen.comments_at && !seen.comment_ids.includes(c.id)));
        commentsRead = true;
      } catch (e) {
        if (!(e instanceof HttpError && e.status === 501) && data.error === null) data.error = `reading comments failed: ${(e as Error).message.slice(0, 200)}`;
      }
      self ??= await deps.self(r.provider, it.ref).catch(() => null);
      for (const c of newComments) events.push({ kind: "pr.comment", ref: it.ref, comment: { body: c.body, author: c.author } });
    }

    // Over the cap: leave this PR as it was, so the next poll sees the same change again.
    const wouldStart = events.some((ev) => decide(r.config, ev, { provider: r.provider, allow, self: self ?? null, repo: r.key })?.start);
    if (wouldStart && started >= MAX_STARTS_PER_POLL) {
      if (prev) prs[it.ref] = prev;
      continue;
    }

    let startedHere = false;
    for (const ev of events) {
      const d = decide(r.config, ev, { provider: r.provider, allow, self: self ?? null, repo: r.key });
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

    const after = (await store.poll(r.key)).prs[it.ref];
    seen.head = it.head_sha;
    seen.labels = it.labels;
    seen.updated = commentsRead || !r.config.comment ? it.updated : seen.updated;
    seen.draft = it.draft;
    if (after?.started_at) seen.started_at = after.started_at;
    if (newComments.length) {
      const last = newComments.reduce((m, c) => (c.at > m ? c.at : m), seen.comments_at);
      seen.comment_ids = [...(last === seen.comments_at ? seen.comment_ids : []), ...newComments.filter((c) => c.at === last).map((c) => c.id)].slice(-50);
      seen.comments_at = last;
    }
    prs[it.ref] = seen;
  }
  data.prs = prs;
  await store.savePoll(r.key, data, res.etag ?? null, now);
  return { started };
}

/** Repos due for a poll now. */
export async function duePolls(store: TriggerStore, now: number) {
  const due = [];
  for (const r of await store.list()) {
    if (!r.config.poll || !anyOn(r.config)) continue;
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
  const hold = async () => holdBackground("triggers.poll", (await store.list()).some((r) => !!r.config.poll && anyOn(r.config)));
  const tick = async () => {
    await hold();
    if (busy) return;
    busy = true;
    try {
      for (const r of await duePolls(store, deps.now())) {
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
