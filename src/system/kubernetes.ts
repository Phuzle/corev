import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { Context, Hono } from "hono";
import { IS_DEV } from "../edition";
import { HttpError } from "../exec";
import type { KubeAutoscale, KubeDeployment, KubePod, KubernetesState, KubeRole } from "../shared/kubernetes";

// corev's own pods and Deployments, for System → Kubernetes. The Helm chart turns this on
// (system.kubernetes) and gives the web pods a ServiceAccount whose Role allows exactly what is
// called here: read and scale this release's two Deployments, list its pods, delete a pod.
// Deleting a worker pod is a drain: it finishes its reviews first (worker.drainSeconds).

const ACCOUNT = "/var/run/secrets/kubernetes.io/serviceaccount";
const ROLES: KubeRole[] = ["web", "worker"];
/** How long a pod that is restarted at once gets to close its connections. */
const RESTART_GRACE_S = 10;
const TIMEOUT_MS = 10_000;

/** COREV_KUBERNETES, written by the chart. */
export interface KubeConfig {
  release: string;
  web: { name: string; min: number; max: number };
  worker: { name: string; min: number; max: number };
}

const NAME = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

export function parseKubeConfig(text: string | undefined): KubeConfig | null {
  if (!text) return null;
  let v: any;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error("COREV_KUBERNETES isn't JSON: the Helm chart writes it");
  }
  const role = (r: any) => r && NAME.test(r.name) && Number.isInteger(r.min) && Number.isInteger(r.max) && r.min >= 1 && r.max >= r.min;
  if (!NAME.test(v?.release ?? "") || !role(v.web) || !role(v.worker)) throw new Error("COREV_KUBERNETES is incomplete: the Helm chart writes it");
  return v;
}

const UNITS: Record<string, number> = { n: 1e-9, u: 1e-6, m: 1e-3, "": 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4 };
/** A Kubernetes quantity ("250m", "512Mi") as a number, or null. */
export function quantity(s: unknown): number | null {
  const m = /^(\d+(?:\.\d+)?)([a-zA-Z]{0,2})$/.exec(String(s ?? ""));
  return m && m[2]! in UNITS ? Number(m[1]) * UNITS[m[2]!]! : null;
}

export class Kube {
  constructor(
    readonly config: KubeConfig,
    private at: { api: string; dir: string; fetch?: typeof fetch },
  ) {}

  /** The pod's own cluster, or null when the chart didn't turn this on. */
  static detect(env: Record<string, string | undefined> = process.env): Kube | null {
    const config = parseKubeConfig(env.COREV_KUBERNETES);
    if (!config) return null;
    // A source checkout may point at a fake API server.
    if (IS_DEV && env.COREV_KUBERNETES_API) return new Kube(config, { api: env.COREV_KUBERNETES_API, dir: env.COREV_KUBERNETES_ACCOUNT ?? ACCOUNT });
    const host = env.KUBERNETES_SERVICE_HOST;
    if (!host) return null;
    return new Kube(config, { api: `https://${host.includes(":") ? `[${host}]` : host}:${env.KUBERNETES_SERVICE_PORT ?? 443}`, dir: ACCOUNT });
  }

  /** Read every time: Kubernetes replaces the token about once an hour. */
  private file(name: string): string {
    try {
      return readFileSync(join(this.at.dir, name), "utf8").trim();
    } catch {
      throw new HttpError(503, `corev has no Kubernetes ${name} in this pod: check serviceAccount in the chart's values`);
    }
  }

  get namespace(): string {
    return this.file("namespace");
  }

  private async call(method: string, path: string, body?: unknown, type = "application/json"): Promise<any> {
    const https = this.at.api.startsWith("https:");
    let res: Response;
    try {
      res = await (this.at.fetch ?? fetch)(this.at.api + path, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${this.file("token")}`, accept: "application/json", ...(body ? { "content-type": type } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        ...(https ? { tls: { ca: this.file("ca.crt") } } : {}),
      } as RequestInit);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, `couldn't reach the Kubernetes API: ${(e as Error).message}`);
    }
    const out: any = await res.json().catch(() => null);
    if (res.ok) return out;
    const why = typeof out?.message === "string" ? out.message.slice(0, 300) : `status ${res.status}`;
    if (res.status === 401 || res.status === 403) throw new HttpError(502, `Kubernetes refused it: ${why}`);
    throw new HttpError(res.status === 404 || res.status === 409 ? res.status : 502, `Kubernetes: ${why}`);
  }

  /** Null when there is none, or, with `any`, when the cluster doesn't say. */
  private maybe = (path: string, any = false) =>
    this.call("GET", path).catch((e) => {
      if (e instanceof HttpError && (e.status === 404 || (any && e.status === 502))) return null;
      throw e;
    });

  private ns = (api: string) => `${api}/namespaces/${encodeURIComponent(this.namespace)}`;
  private get selector() {
    return `labelSelector=${encodeURIComponent(`app.kubernetes.io/name=corev,app.kubernetes.io/instance=${this.config.release}`)}`;
  }

  async state(): Promise<KubernetesState> {
    const [deployments, scalers, pods, usage] = await Promise.all([
      Promise.all(ROLES.map((r) => this.call("GET", `${this.ns("/apis/apps/v1")}/deployments/${this.config[r].name}`))),
      Promise.all(ROLES.map((r) => this.maybe(`${this.ns("/apis/autoscaling/v2")}/horizontalpodautoscalers/${this.config[r].name}`, true))),
      this.call("GET", `${this.ns("/api/v1")}/pods?${this.selector}`),
      // Not every cluster has metrics-server.
      this.maybe(`${this.ns("/apis/metrics.k8s.io/v1beta1")}/pods?${this.selector}`, true),
    ]);
    const used = new Map<string, { cpu: number; memory: number }>();
    for (const p of usage?.items ?? []) {
      const sum = (k: string) => (p.containers ?? []).reduce((n: number, c: any) => n + (quantity(c.usage?.[k]) ?? 0), 0);
      used.set(p.metadata?.name, { cpu: sum("cpu"), memory: sum("memory") });
    }
    return {
      state: "on",
      namespace: this.namespace,
      release: this.config.release,
      chart: deployments[0]?.metadata?.labels?.["helm.sh/chart"] ?? null,
      metrics_server: !!usage,
      deployments: ROLES.map((r, i) => this.deployment(r, deployments[i], scalers[i])),
      pods: (pods.items ?? [])
        .filter((p: any) => ROLES.includes(p.metadata?.labels?.["app.kubernetes.io/component"]))
        .map((p: any) => pod(p, used.get(p.metadata.name)))
        .sort((a: KubePod, b: KubePod) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name)),
    };
  }

  private deployment(role: KubeRole, d: any, hpa: any): KubeDeployment {
    const { name, min, max } = this.config[role];
    return { name, role, image: d.spec?.template?.spec?.containers?.[0]?.image ?? "", replicas: d.spec?.replicas ?? 1, ready: d.status?.readyReplicas ?? 0, min, max, autoscale: hpa ? autoscale(hpa) : null };
  }

  /** Sets how many pods a role has. Returns the number before. */
  async scale(role: KubeRole, replicas: number): Promise<{ name: string; from: number }> {
    const { name, min, max } = this.config[role];
    if (!Number.isInteger(replicas) || replicas < min || replicas > max) throw new HttpError(400, `${role} pods: between ${min} and ${max}, the limits in the chart's values`);
    if (await this.maybe(`${this.ns("/apis/autoscaling/v2")}/horizontalpodautoscalers/${name}`)) throw new HttpError(409, `an autoscaler sets the number of ${role} pods: change ${role}.autoscaling in the chart's values`);
    const path = `${this.ns("/apis/apps/v1")}/deployments/${name}/scale`;
    const was = await this.call("GET", path);
    // Helm names whoever set a field it wants to change: without this it would say "Bun".
    await this.call("PATCH", `${path}?fieldManager=corev`, { metadata: { resourceVersion: was.metadata?.resourceVersion }, spec: { replicas } }, "application/merge-patch+json");
    return { name, from: was.spec?.replicas ?? 0 };
  }

  /**
   * Stops one of corev's pods; its Deployment starts another. `drain`: with the time the chart
   * gives it, so a worker finishes its reviews. Otherwise within seconds.
   */
  async stop(name: string, uid: string, drain: boolean): Promise<{ role: KubeRole }> {
    if (!NAME.test(name)) throw new HttpError(400, "that isn't a pod's name");
    // The Role can't tell corev's pods from others in the namespace, so this does.
    const pods = await this.call("GET", `${this.ns("/api/v1")}/pods?${this.selector}`);
    const p = (pods.items ?? []).find((x: any) => x.metadata?.name === name && x.metadata?.uid === uid);
    const role = p?.metadata?.labels?.["app.kubernetes.io/component"];
    if (!p || !ROLES.includes(role)) throw new HttpError(404, `${name} isn't one of corev's pods any more`);
    if (drain && role !== "worker") throw new HttpError(400, "only worker pods are drained");
    if (drain && p.metadata.deletionTimestamp) throw new HttpError(409, `${name} is stopping already`);
    await this.call("DELETE", `${this.ns("/api/v1")}/pods/${name}`, { apiVersion: "v1", kind: "DeleteOptions", preconditions: { uid }, ...(drain ? {} : { gracePeriodSeconds: RESTART_GRACE_S }) });
    return { role };
  }
}

function autoscale(h: any): KubeAutoscale {
  const now = (m: any, i: number) => {
    const c = h.status?.currentMetrics?.[i];
    const v = m.type === "Resource" ? c?.resource?.current : c?.pods?.current;
    // An average is a quantity: 667m is two waiting reviews over three pods.
    const avg = quantity(v?.averageValue);
    return v?.averageUtilization !== undefined ? `${v.averageUtilization}%` : avg !== null ? String(Math.round(avg * 10) / 10) : null;
  };
  const stuck = (h.status?.conditions ?? []).find((c: any) => ["AbleToScale", "ScalingActive"].includes(c.type) && c.status === "False");
  return {
    min: h.spec?.minReplicas ?? 1,
    max: h.spec?.maxReplicas ?? 1,
    // 0 while it has no reading: it never wants fewer than minReplicas.
    desired: h.status?.desiredReplicas || null,
    metrics: (h.spec?.metrics ?? []).map((m: any, i: number) => ({
      label: m.type === "Resource" ? (m.resource?.name === "cpu" ? "CPU" : String(m.resource?.name)) : m.pods?.metric?.name === "corev_queue_depth" ? "Waiting reviews per pod" : String(m.pods?.metric?.name ?? m.type),
      now: now(m, i),
      target: m.type === "Resource" ? `${m.resource?.target?.averageUtilization}%` : String(m.pods?.target?.averageValue ?? ""),
    })),
    problem: stuck ? String(stuck.message ?? stuck.reason).slice(0, 300) : null,
  };
}

function pod(p: any, used: { cpu: number; memory: number } | undefined): KubePod {
  const role = p.metadata.labels["app.kubernetes.io/component"] as KubeRole;
  const cs: any[] = p.status?.containerStatuses ?? [];
  const waiting = cs.find((c) => c.state?.waiting)?.state.waiting.reason as string | undefined;
  const ready = (p.status?.conditions ?? []).some((c: any) => c.type === "Ready" && c.status === "True");
  const phase = p.status?.phase ?? "Unknown";
  const [status, tone]: [string, KubePod["tone"]] = p.metadata.deletionTimestamp
    ? [role === "worker" ? "Draining" : "Stopping", "busy"]
    : waiting && !["ContainerCreating", "PodInitializing"].includes(waiting)
      ? [waiting, "bad"]
      : phase === "Running" && ready
        ? ["Running", "ok"]
        : phase === "Running" || waiting
          ? ["Starting", "busy"]
          : [phase === "Pending" ? "Waiting for a node" : phase, phase === "Pending" ? "busy" : "bad"];
  const started = Date.parse(p.status?.startTime ?? "");
  return {
    name: p.metadata.name,
    uid: p.metadata.uid,
    role,
    node: p.spec?.nodeName ?? null,
    status,
    tone,
    restarts: cs.reduce((n, c) => n + (c.restartCount ?? 0), 0),
    started_at: Number.isNaN(started) ? null : started,
    cpu_millis: used ? Math.round(used.cpu * 1000) : null,
    memory_bytes: used ? Math.round(used.memory) : null,
    memory_limit_bytes: quantity(p.spec?.containers?.[0]?.resources?.limits?.memory),
    self: p.metadata.name === hostname(),
  };
}

/** Under /api/instance/, which Enterprise keeps to instance admins (src/server.ts). */
export function kubernetesRoutes(app: Hono, d: { kube: Kube | null; audit: (c: Context, action: string, target?: string, detail?: unknown) => void }) {
  const kube = () => {
    if (!d.kube) throw new HttpError(409, "corev has no access to Kubernetes: set system.kubernetes in the chart's values");
    return d.kube;
  };
  const role = (v: unknown): KubeRole => {
    if (!ROLES.includes(v as KubeRole)) throw new HttpError(400, "role: web or worker");
    return v as KubeRole;
  };

  app.get("/api/instance/kubernetes", async (c) => c.json(d.kube ? await d.kube.state() : ({ state: "off" } satisfies KubernetesState)));

  app.post("/api/instance/kubernetes/scale", async (c) => {
    const b = await c.req.json<{ role?: unknown; replicas?: unknown }>().catch(() => ({}) as Record<string, unknown>);
    const r = role(b.role);
    const to = Number(b.replicas);
    const { name, from } = await kube().scale(r, to);
    d.audit(c, "system.kubernetes.scale", name, { from, to });
    return c.json({ name, from, to });
  });

  for (const how of ["drain", "restart"] as const) {
    app.post(`/api/instance/kubernetes/${how}`, async (c) => {
      const b = await c.req.json<{ pod?: unknown; uid?: unknown }>().catch(() => ({}) as Record<string, unknown>);
      const name = String(b.pod ?? "");
      const r = await kube().stop(name, String(b.uid ?? ""), how === "drain");
      d.audit(c, `system.kubernetes.${how}`, name, r);
      return c.json({ pod: name });
    });
  }
}
