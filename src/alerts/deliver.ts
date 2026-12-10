// The delivery queue. Each (event, channel) pair is a job that's tried at once,
// then retried with exponential backoff and jitter (by default 5 tries over
// about 30 minutes: +2, +4, +8, +16 min, each ±20%). Every attempt appends a
// record to the delivery log. Jobs live in an AlertStore, so retries survive a
// restart; delivery is at-least-once, and receivers dedupe on the delivery id.
// Channel config (and its secrets) is looked up at send time, never stored here.

import { scrubText } from "./render";
import { driverFor, type DriverMap } from "./channels/index";
import { newId, type Severity } from "./events";
import { DeliveryError, type Channel, type ChannelType, type Rendered, type SendOptions } from "./types";

type Awaitable<T> = T | Promise<T>;

export type DeliveryStatus = "sent" | "failed" | "retrying";

/** One attempt, as shown in the delivery log. */
export interface DeliveryRecord {
  id: string;
  /** The job this attempt belongs to (sent as X-Corev-Delivery). */
  delivery_id: string;
  event_type: string;
  channel_id: string;
  status: DeliveryStatus;
  /** Which attempt this was, from 1. */
  attempts: number;
  last_error: string | null;
  /** ISO time of the attempt. */
  at: string;
}

/** One (event, channel) delivery. `rendered` holds no secrets. */
export interface DeliveryJob {
  id: string;
  tenant: string;
  event_id: string;
  event_type: string;
  severity: Severity;
  channel_id: string;
  channel_type: ChannelType;
  rendered: Rendered;
  status: "pending" | "sent" | "failed";
  attempts: number;
  /** Epoch ms when it's next due (pending only). */
  next_at: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

export interface LogQuery {
  channel_id?: string;
  event_type?: string;
  delivery_id?: string;
  status?: DeliveryStatus;
  /** Only records before this ISO time (for paging). */
  before?: string;
  /** Default 100. */
  limit?: number;
}

/** What the main session implements on tenant.db (see the suggested tables in the hand-over). */
export interface AlertStore {
  insertJob(job: DeliveryJob): Awaitable<void>;
  /** Saves status, attempts, next_at, last_error and updated_at. */
  updateJob(job: DeliveryJob): Awaitable<void>;
  getJob(id: string): Awaitable<DeliveryJob | null>;
  /** Pending jobs with next_at <= now, soonest first. */
  dueJobs(now: number, limit: number): Awaitable<DeliveryJob[]>;
  appendLog(record: DeliveryRecord): Awaitable<void>;
  /** Newest first. */
  listLog(q?: LogQuery): Awaitable<DeliveryRecord[]>;
  /** Deletes finished (sent or failed) jobs and log records older than `before` (epoch ms). */
  prune(before: number): Awaitable<{ jobs: number; log: number }>;
}

export interface RetryPolicy {
  /** Total tries, including the first. */
  maxAttempts: number;
  /** Delay after the first failure. */
  baseMs: number;
  factor: number;
  maxMs: number;
  /** ± this fraction of each delay. */
  jitter: number;
}

export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 5, baseMs: 2 * 60_000, factor: 2, maxMs: 30 * 60_000, jitter: 0.2 };

/** The wait after `attempt` failed tries (attempt >= 1). */
export function backoffMs(attempt: number, policy: RetryPolicy = DEFAULT_RETRY, random: () => number = Math.random): number {
  const raw = Math.min(policy.maxMs, policy.baseMs * policy.factor ** Math.max(0, attempt - 1));
  return Math.max(0, Math.round(raw * (1 + policy.jitter * (2 * random() - 1))));
}

/** Channels by id: a list, or a lookup (e.g. into tenant.db, with secrets opened). */
export type ChannelSource = readonly Channel[] | ((id: string) => Awaitable<Channel | null | undefined>);

export function channelLookup(src: ChannelSource): (id: string) => Promise<Channel | null> {
  if (typeof src === "function") return async (id) => (await src(id)) ?? null;
  return async (id) => src.find((c) => c.id === id) ?? null;
}

export interface DeliveryQueueOptions {
  store: AlertStore;
  channels: ChannelSource;
  now?: () => number;
  random?: () => number;
  retry?: Partial<RetryPolicy>;
  /** Replace drivers (tests, or a different transport). */
  drivers?: Partial<DriverMap>;
  /** Passed to every send (e.g. a fetch for tests, timeouts). */
  sendOptions?: SendOptions;
  /** How many sends run at once. Default 4. */
  concurrency?: number;
  /** Errors the background loop swallows (store failures). Default: console.error. */
  onError?: (err: unknown) => void;
}

export type NewJob = Pick<DeliveryJob, "tenant" | "event_id" | "event_type" | "severity" | "channel_id" | "channel_type" | "rendered"> & { id?: string };

export interface DeliveryQueue {
  readonly policy: RetryPolicy;
  /** Stores a job, due now. */
  enqueue(job: NewJob): Promise<DeliveryJob>;
  /** Tries one job now (even before its next_at); null if it's being tried, isn't pending, or this copy is stale. */
  attempt(job: DeliveryJob): Promise<DeliveryRecord | null>;
  /** Tries these jobs now (bounded concurrency). */
  deliver(jobs: DeliveryJob[]): Promise<DeliveryRecord[]>;
  /** Tries every job that's due. */
  runDue(limit?: number): Promise<DeliveryRecord[]>;
  /** Runs `runDue` every `intervalMs` (default 15 s) until stop(). */
  start(intervalMs?: number): void;
  stop(): void;
  /** Resolves when no attempt is in flight. */
  idle(): Promise<void>;
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return scrubText(msg).replace(/\s+/g, " ").slice(0, 500) || "unknown error";
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

export function createDeliveryQueue(opts: DeliveryQueueOptions): DeliveryQueue {
  const { store } = opts;
  const now = opts.now ?? Date.now;
  const random = opts.random ?? Math.random;
  const policy: RetryPolicy = { ...DEFAULT_RETRY, ...opts.retry };
  const lookup = channelLookup(opts.channels);
  const concurrency = Math.max(1, opts.concurrency ?? 4);
  const onError = opts.onError ?? ((e: unknown) => console.error("[alerts]", e));
  const inflight = new Map<string, Promise<DeliveryRecord | null>>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<unknown> | null = null;

  async function tryOnce(job: DeliveryJob): Promise<DeliveryRecord> {
    const attempt = job.attempts + 1;
    let error: unknown = null;
    try {
      const ch = await lookup(job.channel_id);
      if (!ch) throw new DeliveryError("the channel was deleted", { retryable: false, kind: "channel" });
      if (ch.enabled === false) throw new DeliveryError("the channel is turned off", { retryable: false, kind: "channel" });
      if (ch.type !== job.channel_type) throw new DeliveryError(`the channel changed from ${job.channel_type} to ${ch.type}`, { retryable: false, kind: "channel" });
      await driverFor(ch.type, opts.drivers).send(ch.config, job.rendered, { ...opts.sendOptions, deliveryId: job.id, now });
    } catch (e) {
      error = e;
    }
    const t = now();
    let status: DeliveryStatus;
    if (!error) {
      status = "sent";
      job.status = "sent";
      job.last_error = null;
    } else {
      const retryable = error instanceof DeliveryError ? error.retryable : true;
      job.last_error = errorText(error);
      if (retryable && attempt < policy.maxAttempts) {
        status = "retrying";
        job.status = "pending";
        const hinted = error instanceof DeliveryError && error.retryAfterMs ? Math.min(error.retryAfterMs, policy.maxMs) : 0;
        job.next_at = t + Math.max(backoffMs(attempt, policy, random), hinted);
      } else {
        status = "failed";
        job.status = "failed";
      }
    }
    job.attempts = attempt;
    job.updated_at = t;
    const record: DeliveryRecord = {
      id: newId("dla"),
      delivery_id: job.id,
      event_type: job.event_type,
      channel_id: job.channel_id,
      status,
      attempts: attempt,
      last_error: job.last_error,
      at: new Date(t).toISOString(),
    };
    await store.updateJob(job);
    await store.appendLog(record);
    return record;
  }

  const q: DeliveryQueue = {
    policy,

    async enqueue(init) {
      const t = now();
      const job: DeliveryJob = { ...init, id: init.id ?? newId("dlv"), status: "pending", attempts: 0, next_at: t, last_error: null, created_at: t, updated_at: t };
      await store.insertJob(job);
      return job;
    },

    attempt(job) {
      if (job.status !== "pending" || inflight.has(job.id)) return Promise.resolve(null);
      const p = (async () => {
        // Re-read: a copy from an earlier dueJobs() may already have been tried.
        const fresh = await store.getJob(job.id);
        if (!fresh || fresh.status !== "pending" || fresh.attempts !== job.attempts) return null;
        return tryOnce(fresh);
      })().finally(() => inflight.delete(job.id));
      inflight.set(job.id, p);
      return p;
    },

    async deliver(jobs) {
      const out = await pool(jobs, concurrency, (j) => q.attempt(j));
      return out.filter((r): r is DeliveryRecord => r !== null);
    },

    async runDue(limit = 100) {
      const jobs = await store.dueJobs(now(), limit);
      return q.deliver(jobs);
    },

    start(intervalMs = 15_000) {
      if (timer) return;
      timer = setInterval(() => {
        if (running) return;
        running = q
          .runDue()
          .catch(onError)
          .finally(() => (running = null));
      }, intervalMs);
      (timer as { unref?: () => void }).unref?.();
    },

    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },

    async idle() {
      while (inflight.size || running) await Promise.allSettled([...inflight.values(), running]);
    },
  };
  return q;
}

// ---- in-memory store (tests, and a fallback) ---------------------------------------

export class MemoryAlertStore implements AlertStore {
  readonly jobs = new Map<string, DeliveryJob>();
  readonly log: DeliveryRecord[] = [];

  insertJob(job: DeliveryJob) {
    if (this.jobs.has(job.id)) throw new Error(`delivery ${job.id} already exists`);
    this.jobs.set(job.id, structuredClone(job));
  }
  updateJob(job: DeliveryJob) {
    if (!this.jobs.has(job.id)) throw new Error(`delivery ${job.id} not found`);
    this.jobs.set(job.id, structuredClone(job));
  }
  getJob(id: string) {
    const j = this.jobs.get(id);
    return j ? structuredClone(j) : null;
  }
  dueJobs(now: number, limit: number) {
    return [...this.jobs.values()]
      .filter((j) => j.status === "pending" && j.next_at <= now)
      .sort((a, b) => a.next_at - b.next_at)
      .slice(0, limit)
      .map((j) => structuredClone(j));
  }
  appendLog(r: DeliveryRecord) {
    this.log.push({ ...r });
  }
  listLog(q: LogQuery = {}) {
    return this.log
      .filter(
        (r) =>
          (!q.channel_id || r.channel_id === q.channel_id) &&
          (!q.event_type || r.event_type === q.event_type) &&
          (!q.delivery_id || r.delivery_id === q.delivery_id) &&
          (!q.status || r.status === q.status) &&
          (!q.before || r.at < q.before),
      )
      .reverse()
      .slice(0, q.limit ?? 100);
  }
  prune(before: number) {
    let jobs = 0;
    for (const [id, j] of this.jobs)
      if (j.status !== "pending" && j.updated_at < before) {
        this.jobs.delete(id);
        jobs++;
      }
    const iso = new Date(before).toISOString();
    const keep = this.log.filter((r) => r.at >= iso);
    const log = this.log.length - keep.length;
    this.log.splice(0, this.log.length, ...keep);
    return { jobs, log };
  }
}
