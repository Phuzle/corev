import { VERSION, EDITION } from "./edition";

// Prometheus metrics for the main process, in the text exposition format (no client
// library). Served at /metrics when COREV_METRICS=1 (src/server.ts decides who may read it).
// Labels never carry tenant ids unless COREV_METRICS_TENANTS=1: org ids are often org names.

type Labels = Record<string, string>;

const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
const key = (l: Labels) =>
  Object.keys(l)
    .sort()
    .map((k) => `${k}="${esc(l[k]!)}"`)
    .join(",");
const fmt = (n: number) => (Number.isFinite(n) ? String(n) : n > 0 ? "+Inf" : n < 0 ? "-Inf" : "NaN");

interface Family {
  name: string;
  help: string;
  type: "counter" | "gauge" | "histogram";
  lines(): string[];
}

export class Counter implements Family {
  readonly type = "counter";
  private values = new Map<string, number>();
  constructor(readonly name: string, readonly help: string) {}
  inc(labels: Labels = {}, by = 1) {
    if (!(by >= 0)) return;
    const k = key(labels);
    this.values.set(k, (this.values.get(k) ?? 0) + by);
  }
  get(labels: Labels = {}) {
    return this.values.get(key(labels)) ?? 0;
  }
  lines() {
    return [...this.values].map(([k, v]) => `${this.name}${k ? `{${k}}` : ""} ${fmt(v)}`);
  }
}

/** A gauge read when scraped. */
export class Gauge implements Family {
  readonly type = "gauge";
  constructor(readonly name: string, readonly help: string, private read: () => [Labels, number][]) {}
  lines() {
    return this.read().map(([l, v]) => {
      const k = key(l);
      return `${this.name}${k ? `{${k}}` : ""} ${fmt(v)}`;
    });
  }
}

export class Histogram implements Family {
  readonly type = "histogram";
  private series = new Map<string, { counts: number[]; sum: number; count: number }>();
  constructor(readonly name: string, readonly help: string, private buckets: number[]) {}
  observe(value: number, labels: Labels = {}) {
    if (!Number.isFinite(value)) return;
    const k = key(labels);
    let s = this.series.get(k);
    if (!s) this.series.set(k, (s = { counts: this.buckets.map(() => 0), sum: 0, count: 0 }));
    this.buckets.forEach((b, i) => {
      if (value <= b) s!.counts[i]!++;
    });
    s.sum += value;
    s.count++;
  }
  lines() {
    const out: string[] = [];
    for (const [k, s] of this.series) {
      const pre = k ? `${k},` : "";
      this.buckets.forEach((b, i) => out.push(`${this.name}_bucket{${pre}le="${fmt(b)}"} ${s.counts[i]}`));
      out.push(`${this.name}_bucket{${pre}le="+Inf"} ${s.count}`);
      out.push(`${this.name}_sum${k ? `{${k}}` : ""} ${fmt(s.sum)}`);
      out.push(`${this.name}_count${k ? `{${k}}` : ""} ${s.count}`);
    }
    return out;
  }
}

export class Registry {
  private families: Family[] = [];
  add<T extends Family>(f: T): T {
    this.families.push(f);
    return f;
  }
  render(): string {
    const out: string[] = [];
    for (const f of this.families) {
      out.push(`# HELP ${f.name} ${f.help.replace(/\\/g, "\\\\").replace(/\n/g, "\\n")}`, `# TYPE ${f.name} ${f.type}`, ...f.lines());
    }
    return `${out.join("\n")}\n`;
  }
}

// ---------------------------------------------------------------- corev's metrics

/** A review's end, reported by its tenant worker (src/review.ts). */
export interface ReviewMetric {
  state: "done" | "error" | "cancelled";
  seconds: number;
  models: { model: string; input: number; output: number; cache_read: number; cache_write: number; cost_usd: number | null }[];
}

/** One alert delivery attempt, reported by a tenant worker (src/alerts/worker.ts). */
export interface AlertMetric {
  status: string;
  event: string;
}

export interface MetricsSources {
  workers(): { tenant: string; jobs: number }[];
  workersMax(): number;
  capacity(): { model: { size: number; used: number; waiting: number }; sandbox: { size: number; used: number; waiting: number } };
  draining(): boolean;
}

const LIVE = new Set(["queued", "fetching", "waiting_ci", "reviewing"]);

export class Metrics {
  readonly registry = new Registry();
  /** Whether series carry a `tenant` label (COREV_METRICS_TENANTS=1). */
  readonly tenantLabels: boolean;
  /** Reviews in flight, by "tenant/id": their latest state. */
  private live = new Map<string, { tenant: string; state: string }>();
  private sources: MetricsSources | null = null;

  readonly reviews: Counter;
  readonly duration: Histogram;
  readonly tokens: Counter;
  readonly cost: Counter;
  readonly workerStarts: Counter;
  readonly workerCrashes: Counter;
  readonly http: Counter;
  readonly alerts: Counter;

  constructor(o: { tenantLabels?: boolean } = {}) {
    this.tenantLabels = o.tenantLabels ?? process.env.COREV_METRICS_TENANTS === "1";
    const r = this.registry;
    const started = Date.now() / 1000;
    r.add(new Gauge("corev_build_info", "The running corev's version and edition.", () => [[{ version: VERSION, edition: EDITION }, 1]]));
    r.add(new Gauge("process_start_time_seconds", "When the main process started, in seconds since the epoch.", () => [[{}, Math.round(started)]]));
    r.add(new Gauge("process_resident_memory_bytes", "Resident memory of the main process.", () => [[{}, process.memoryUsage().rss]]));
    this.reviews = r.add(new Counter("corev_reviews_total", "Reviews that ended, by final state (done, error, cancelled)."));
    r.add(
      new Gauge("corev_reviews", "Reviews in flight, by state (queued, fetching, waiting_ci, reviewing).", () => {
        const n = new Map<string, number>();
        if (!this.tenantLabels) for (const s of LIVE) n.set(key({ state: s }), 0);
        for (const j of this.live.values()) {
          const k = key(this.labels(j.tenant, { state: j.state }));
          n.set(k, (n.get(k) ?? 0) + 1);
        }
        return [...n].map(([k, v]) => [parseKey(k), v]);
      }),
    );
    r.add(
      new Gauge("corev_queue_depth", "Reviews queued for a review slot. Scale workers on this.", () => {
        let n = 0;
        for (const j of this.live.values()) if (j.state === "queued") n++;
        return [[{}, n]];
      }),
    );
    this.duration = r.add(new Histogram("corev_review_duration_seconds", "How long reviews took from start to end, by final state.", [5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600]));
    this.tokens = r.add(new Counter("corev_model_tokens_total", "Model tokens used by reviews, by model and kind (input, output, cache_read, cache_write)."));
    this.cost = r.add(new Counter("corev_model_cost_usd_total", "Model cost of reviews in US dollars, by model, from the configured prices. Unpriced models aren't counted."));
    r.add(new Gauge("corev_workers", "Tenant worker processes alive.", () => [[{}, this.sources?.workers().length ?? 0]]));
    r.add(new Gauge("corev_workers_max", "The most tenant worker processes allowed at once (capacity).", () => [[{}, this.sources?.workersMax() ?? 0]]));
    r.add(new Gauge("corev_worker_jobs", "Reviews held by live workers (queued or running).", () => [[{}, (this.sources?.workers() ?? []).reduce((n, w) => n + w.jobs, 0)]]));
    this.workerStarts = r.add(new Counter("corev_worker_starts_total", "Tenant worker processes started."));
    this.workerCrashes = r.add(new Counter("corev_worker_restarts_total", "Tenant workers that exited without being asked to; the next call starts them again."));
    r.add(
      new Gauge("corev_capacity_in_use", "Instance-wide slots in use, by kind (model, sandbox).", () => {
        const c = this.sources?.capacity();
        return c ? [[{ kind: "model" }, c.model.used], [{ kind: "sandbox" }, c.sandbox.used]] : [];
      }),
    );
    r.add(
      new Gauge("corev_capacity_limit", "Instance-wide slots, by kind (model, sandbox).", () => {
        const c = this.sources?.capacity();
        return c ? [[{ kind: "model" }, c.model.size], [{ kind: "sandbox" }, c.sandbox.size]] : [];
      }),
    );
    r.add(
      new Gauge("corev_capacity_waiting", "Calls waiting for an instance-wide slot, by kind (model, sandbox).", () => {
        const c = this.sources?.capacity();
        return c ? [[{ kind: "model" }, c.model.waiting], [{ kind: "sandbox" }, c.sandbox.waiting]] : [];
      }),
    );
    r.add(new Gauge("corev_draining", "1 while corev is draining: no new reviews start, running ones finish.", () => [[{}, this.sources?.draining() ? 1 : 0]]));
    this.http = r.add(new Counter("corev_http_requests_total", "HTTP requests, by method, route pattern and status."));
    this.alerts = r.add(new Counter("corev_alert_deliveries_total", "Alert delivery attempts, by status (sent, retrying, failed) and event type."));
  }

  attach(s: MetricsSources) {
    this.sources = s;
  }

  private labels(tenant: string | null, l: Labels): Labels {
    return this.tenantLabels && tenant ? { ...l, tenant } : l;
  }

  /** A worker event (src/worker/supervisor.ts): keeps the in-flight review gauge current. */
  onEvent(tenant: string, name: string, data: unknown): void {
    if (name === "worker.exited") {
      for (const [k, j] of this.live) if (j.tenant === tenant) this.live.delete(k);
      return;
    }
    // Someone's private review counts as any other: only its state is used here.
    if (name === "private") return this.onEvent(tenant, (data as { name: string }).name, (data as { data: unknown }).data);
    if (name !== "review") return;
    const d = data as { id?: unknown; state?: unknown } | null;
    if (typeof d?.id !== "string" || typeof d.state !== "string") return;
    const k = `${tenant}/${d.id}`;
    if (LIVE.has(d.state)) this.live.set(k, { tenant, state: d.state });
    else this.live.delete(k);
  }

  onReview(tenant: string, m: ReviewMetric) {
    const state = ["done", "error", "cancelled"].includes(m.state) ? m.state : "error";
    this.reviews.inc(this.labels(tenant, { state }));
    this.duration.observe(Math.max(0, Number(m.seconds) || 0), { state });
    for (const u of Array.isArray(m.models) ? m.models : []) {
      const model = String(u.model || "unknown").slice(0, 120);
      for (const kind of ["input", "output", "cache_read", "cache_write"] as const) {
        const n = Number(u[kind]) || 0;
        if (n > 0) this.tokens.inc(this.labels(tenant, { model, kind }), n);
      }
      if (typeof u.cost_usd === "number" && u.cost_usd > 0) this.cost.inc(this.labels(tenant, { model }), u.cost_usd);
    }
  }

  onAlert(tenant: string, m: AlertMetric) {
    this.alerts.inc(this.labels(tenant, { status: String(m.status).slice(0, 20), event: String(m.event).slice(0, 60) }));
  }

  onHttp(method: string, route: string, status: number) {
    this.http.inc({ method, route: route || "unmatched", status: String(status) });
  }

  render() {
    return this.registry.render();
  }
}

function parseKey(k: string): Labels {
  const out: Labels = {};
  for (const m of k.matchAll(/(\w+)="((?:[^"\\]|\\.)*)"/g)) out[m[1]!] = m[2]!.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  return out;
}

// ---------------------------------------------------------------- who may read /metrics

export interface MetricsAccess {
  enabled: boolean;
  token: string | null;
  allow: string[];
}

/** From the environment: COREV_METRICS=1 turns /metrics on; a token and/or an allowlist guard it. */
export function metricsAccess(env: Record<string, string | undefined> = process.env): MetricsAccess {
  return {
    enabled: env.COREV_METRICS === "1" || env.COREV_METRICS === "true",
    token: env.COREV_METRICS_TOKEN?.trim() || null,
    allow: (env.COREV_METRICS_ALLOW ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

const LOOPBACK = (ip: string | null) => !!ip && (ip === "::1" || ip.startsWith("127."));

/**
 * Whether a scrape may read /metrics. Without a token or an allowlist only this machine may
 * (Personal); Enterprise refuses until one is set. Returns null when allowed, else the status
 * and reason.
 */
export function checkMetricsAccess(
  a: MetricsAccess,
  req: { authorization?: string; ip: string | null },
  o: { enterprise: boolean; ipAllowed: (ip: string | null, list: string[]) => boolean },
): { status: 401 | 403 | 404; error: string } | null {
  if (!a.enabled) return { status: 404, error: "metrics are off: start corev with COREV_METRICS=1" };
  if (!a.token && !a.allow.length) {
    if (o.enterprise) return { status: 403, error: "set COREV_METRICS_TOKEN or COREV_METRICS_ALLOW to read metrics" };
    return LOOPBACK(req.ip) ? null : { status: 403, error: "only this machine may read metrics: set COREV_METRICS_TOKEN or COREV_METRICS_ALLOW" };
  }
  if (a.allow.length && !o.ipAllowed(req.ip, a.allow)) return { status: 403, error: "this address may not read metrics" };
  if (a.token) {
    const got = req.authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
    if (!timingSafeEqual(got, a.token)) return { status: 401, error: "a bearer token is needed to read metrics" };
  }
  return null;
}

function timingSafeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}
