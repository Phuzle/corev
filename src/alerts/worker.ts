// Alerts inside a tenant worker: one bus over tenant.db, its retry loop, and the
// feed that turns what the worker already reports (review state changes, agent
// runs, limit warnings, guardrail audit entries) into alert events.

import { DEFAULT_PORT } from "../config";
import { outboundFetch } from "../engine/models";
import { resolveAll } from "../policy/resolve";
import { usageNow } from "../review";
import type { AlertSeverity } from "../shared/governance";
import { inWorker, policyLayers, tenant } from "../worker/context";
import { type AlertBus, createAlertBus } from "./bus";
import { type Actor, type AlertEvent, createEvent, type EventDataMap, type EventType, newId } from "./events";
import { SqlAlertStore } from "./store";
import type { Channel, SmtpConfig } from "./types";

const DAY = 86_400_000;
const RETENTION_DAYS = 30;

// ---- the workspace's SMTP sender (Integrations → Email)

export interface SmtpSettings {
  preset: string;
  host: string;
  port: number;
  security: "tls" | "starttls" | "none";
  user: string;
  from: string;
  updated_at: number;
}

export const SMTP_KEY = "email.smtp";
export const SMTP_PASS = "email.smtp.pass";

/** The SMTP config to send with, password opened. Null until email is set up. */
export async function smtpConfig(): Promise<SmtpConfig | null> {
  const s = await tenant().store.get<SmtpSettings>(SMTP_KEY);
  if (!s?.host) return null;
  const pass = await tenant().store.secret(SMTP_PASS);
  return { host: s.host, port: s.port, security: s.security, from: s.from, ...(s.user ? { user: s.user } : {}), ...(pass ? { pass } : {}), timeoutMs: 20_000 };
}

// ---- the bus

interface Alerts {
  bus: AlertBus;
  store: SqlAlertStore;
}

let current: Alerts | null = null;

/** Where links in alerts point. The API records the host the UI was opened on. */
const BASE_URL_KEY = "alerts.base_url";
const baseUrl = async () => (await tenant().store.get<string>(BASE_URL_KEY)) ?? `http://corev.localhost:${DEFAULT_PORT}`;

/** Records the UI's origin; the bus is rebuilt so new alerts link there. */
export async function setBaseUrl(url: string) {
  const t = tenant();
  if ((await t.store.get<string>(BASE_URL_KEY)) === url) return;
  await t.store.set(BASE_URL_KEY, url);
  if (current) {
    current.bus.stop();
    current = null;
  }
}

async function policyValues(): Promise<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(resolveAll(await policyLayers())).map(([k, v]) => [k, v.value]));
}

/** Webhook and chat sends go through the outbound guardrails, read at send time. */
const guarded: typeof fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => outboundFetch(await policyValues())(input, init), { preconnect: fetch.preconnect });

/** Fills an email channel's sender from the workspace's email setup. */
export async function withSmtp(ch: Channel | null): Promise<Channel | null> {
  if (!ch || ch.type !== "email") return ch;
  return { ...ch, config: { ...ch.config, smtp: (await smtpConfig()) ?? ({ host: "", from: "" } as SmtpConfig) } };
}

/** This worker's alerts. Created on first use; the retry loop and feed start with it. */
export function alerts(): Alerts {
  if (current) return current;
  const t = tenant();
  const store = new SqlAlertStore(t.store.orm, t.id, t.store);
  // Each delivery attempt also counts in main's /metrics (src/metrics.ts).
  const appendLog = store.appendLog.bind(store);
  store.appendLog = (r) => {
    t.metric?.("alert", { status: r.status, event: r.event_type });
    return appendLog(r);
  };
  const bus = createAlertBus({
    store,
    channels: async (id) => withSmtp(await store.channel(id)),
    subscriptions: () => store.active(),
    baseUrl,
    tenant: t.id,
    sendOptions: { fetch: guarded },
    onError: (e) => console.error("[alerts]", (e as Error).message),
  });
  current = { bus, store };
  if (inWorker()) {
    bus.start();
    const prune = async () => {
      try {
        await store.prune(Date.now() - RETENTION_DAYS * DAY);
      } catch (e) {
        console.error("[alerts] prune:", (e as Error).message);
      }
    };
    void prune();
    setInterval(() => void prune(), DAY).unref();
  }
  return current;
}

/** Publishes an event; a failure is logged, never thrown into the code that raised it. */
export function raise<T extends EventType>(type: T, init: { data: EventDataMap[T]; repo?: string; severity?: AlertSeverity; id?: string; actor?: Actor }) {
  const { bus } = alerts();
  const event = createEvent(type, { tenant: tenant().id, ...init });
  bus.publish(event as AlertEvent).catch((e) => console.error(`[alerts] ${type}:`, (e as Error).message));
}

// ---- the feed

interface JobLike {
  id: string;
  ws: string;
  title: string;
  state: string;
  created: number;
  private_to?: string;
  error?: string | null;
  changes: { repo: string; url?: string; provider?: string }[];
  findings?: { id: string; severity: string; title: string; path: string; line: number; category: string; state?: string }[];
}

const FINAL = new Set(["done", "error", "cancelled"]);
/** Most critical findings announced per review; the rest are in the review. */
const MAX_CRITICAL = 5;

function repoOf(j: JobLike) {
  const c = j.changes[0];
  return c && c.provider !== "local" ? c.repo : undefined;
}

/** Tracks each review's state (in event order); a run this worker watched finish is announced. */
function onReview(s: { id: string; state: string }, seen: Map<string, string>) {
  const prev = seen.get(s.id);
  if (FINAL.has(s.state)) seen.delete(s.id);
  else seen.set(s.id, s.state);
  // Only a run this worker watched finish: later saves (posting, edits) of a done review say nothing new.
  if (!prev || FINAL.has(prev) || !FINAL.has(s.state)) return;
  announce(s).catch((e) => console.error("[alerts] feed:", (e as Error).message));
}

async function announce(s: { id: string; state: string }) {
  const job = await tenant().store.review<JobLike>(s.id);
  if (!job) return;
  const repo = repoOf(job);
  const base = { review_id: job.id, title: job.title, ...(job.changes[0]?.url ? { url: job.changes[0].url } : {}) };
  if (s.state === "done") {
    const counts: Record<string, number> = {};
    for (const f of job.findings ?? []) counts[f.severity] = (counts[f.severity] ?? 0) + 1;
    raise("review.finished", { repo, id: `review.finished:${job.id}`, data: { ...base, findings: counts, duration_ms: Date.now() - job.created } });
    for (const f of (job.findings ?? []).filter((f) => f.severity === "critical").slice(0, MAX_CRITICAL)) {
      raise("review.critical_finding", { repo, id: `review.critical:${job.id}:${f.id}`, data: { ...base, finding: f.title, path: f.path, line: f.line, category: f.category } });
    }
  } else if (s.state === "error") {
    raise("review.failed", { repo, id: `review.failed:${job.id}`, data: { ...base, error: job.error || "unknown error" } });
  }
  void checkBudgets();
}

const CONNECTOR_ERROR = /\b(401|403|429|5\d\d)\b|api key|unauthori[sz]ed|rate.?limit|overloaded|timed? ?out|ECONNREFUSED|ENOTFOUND|fetch failed|connector/i;

function onRun(e: { type: string; review: string; run?: { agent: string; state: string; model: string; error?: string } }, once: Set<string>) {
  if (e.type !== "node" || !e.run || e.run.state !== "failed" || !e.run.error) return;
  const key = (k: string) => {
    if (once.has(k)) return false;
    if (once.size > 2000) once.clear();
    once.add(k);
    return true;
  };
  const { agent, model, error } = e.run;
  // Fan-out copies of one agent fail together: one alert per agent per review.
  if (key(`run:${e.review}:${agent}`)) raise("agents.run.failed", { data: { agent, review_id: e.review, error } });
  const connector = model.split("/")[0] || model;
  if (CONNECTOR_ERROR.test(error) && key(`conn:${e.review}:${connector}`)) raise("agents.connector.error", { data: { connector, model, error } });
}

const BUDGETS = [
  { key: "limits.daily_tokens", pick: "tokens_today", metric: "tokens", period: "day" },
  { key: "limits.monthly_cost_usd", pick: "cost_month_usd", metric: "cost", period: "month" },
] as const;
const SENT_KEY = "alerts.budget_sent";

/** Budget alerts at 80% and 100%, once per threshold per day or month. */
export async function checkBudgets() {
  const t = tenant();
  const u = await usageNow(t.id);
  const sent = (await t.store.get<Record<string, string>>(SENT_KEY)) ?? {};
  const d = new Date();
  const stamp = { day: d.toISOString().slice(0, 10), month: d.toISOString().slice(0, 7) };
  let changed = false;
  for (const b of BUDGETS) {
    const x = u[b.pick];
    if (!x.limit) continue;
    const level = x.used >= x.limit ? 100 : x.used >= x.limit * 0.8 ? 80 : 0;
    if (!level) continue;
    const mark = `${stamp[b.period]}:${level}`;
    const last = sent[b.key];
    // Don't announce 80% after 100% in the same period.
    if (last === mark || (level === 80 && last === `${stamp[b.period]}:100`)) continue;
    sent[b.key] = mark;
    changed = true;
    raise(level === 100 ? "limits.budget.100" : "limits.budget.80", { data: { scope: "tenant", metric: b.metric, period: b.period, used: x.used, limit: x.limit } });
  }
  const r = u.reviews_today;
  if (r.limit && r.used >= r.limit && sent["limits.reviews_per_day"] !== stamp.day) {
    sent["limits.reviews_per_day"] = stamp.day;
    changed = true;
    raise("limits.rate_limited", { data: { limit: "limits.reviews_per_day", scope: "workspace" } });
  }
  if (changed) await t.store.set(SENT_KEY, sent);
}

async function onAudit(e: { action: string; target?: string | null; detail?: unknown }) {
  if (!e.target) return;
  const d = (e.detail ?? {}) as Record<string, unknown>;
  if (e.action !== "guardrail.post_blocked" && e.action !== "review.posted") return;
  const job = await tenant().store.review<JobLike>(e.target);
  if (job?.private_to && e.action !== "review.posted") return;
  const base = { review_id: e.target, ...(job ? { title: job.title, ...(job.changes[0]?.url ? { url: job.changes[0].url } : {}) } : {}) };
  const repo = job ? repoOf(job) : undefined;
  if (e.action === "guardrail.post_blocked") raise("review.post_blocked", { repo, data: { ...base, reason: `blocked by ${String(d.by ?? "policy")}`, policy: typeof d.by === "string" ? d.by : undefined } });
  else raise("review.posted", { repo, data: { ...base, comments: Number(d.inline ?? 0) + Number(d.summary_only ?? 0) } });
}

let wired = false;

/**
 * Taps the worker's event stream and audit log, and starts the bus. Called once
 * when the worker installs its handlers. What the tap sees is unchanged: the
 * original emit and audit run first, and an alert failure never reaches them.
 */
export function wireAlerts() {
  if (wired || !inWorker()) return;
  wired = true;
  const c = tenant();
  const seen = new Map<string, string>();
  const once = new Set<string>();
  const emit = c.emit;
  c.emit = (name, data) => {
    emit(name, data);
    try {
      if (name === "review") onReview(data as { id: string; state: string }, seen);
      else if (name === "review.run") onRun(data as Parameters<typeof onRun>[0], once);
      else if (name === "limit.warning") void checkBudgets().catch(() => {});
    } catch (e) {
      console.error("[alerts] feed:", (e as Error).message);
    }
  };
  const store = c.store;
  const audit = store.audit.bind(store);
  store.audit = async (e) => {
    await audit(e);
    onAudit(e).catch((err) => console.error("[alerts] feed:", (err as Error).message));
  };
  alerts();
}

/** Logs a test send in the delivery log, so the Email and Alerts pages show it. */
export async function logTest(channelId: string, result: { ok: boolean; response?: string; error?: string }, deliveryId = newId("tst")) {
  await alerts().store.appendLog({
    id: newId("dla"),
    delivery_id: deliveryId,
    event_type: "test",
    channel_id: channelId,
    status: result.ok ? "sent" : "failed",
    attempts: 1,
    last_error: result.ok ? null : (result.error ?? "failed"),
    response: result.response ?? null,
    at: new Date().toISOString(),
  });
}
