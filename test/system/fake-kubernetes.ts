// A small Kubernetes API with one corev release in it, for tests and for looking at the System page:
//   bun test/system/fake-kubernetes.ts   (prints what to set)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RELEASE = "demo";
export const KUBE_CONFIG = { release: RELEASE, web: { name: "demo-corev-web", min: 1, max: 10 }, worker: { name: "demo-corev-worker", min: 1, max: 20 } };

interface FakePod {
  name: string;
  uid: string;
  component: string;
  instance: string;
  created: number;
  stopping?: boolean;
  waiting?: string;
  restarts?: number;
}

export class FakeKubernetes {
  token = ["fake", "token", "1"].join("-");
  calls: { method: string; path: string; query: string; body: any; type: string | null }[] = [];
  replicas: Record<string, number> = { "demo-corev-web": 2, "demo-corev-worker": 3 };
  hpa: Record<string, any> = {};
  metrics = true;
  /** Paths (by a part of them) the account isn't allowed. */
  forbidden: string[] = [];
  pods: FakePod[] = [];
  private n = 0;

  constructor() {
    for (const [name, count] of Object.entries(this.replicas)) for (let i = 0; i < count; i++) this.add(name);
    this.pods.push({ name: "postgres-0", uid: "u-postgres", component: "db", instance: "other", created: Date.now() });
  }

  add(deployment: string): FakePod {
    const id = (++this.n).toString().padStart(2, "0");
    const p = { name: `${deployment}-7d9f-x${id}`, uid: `u-${id}`, component: deployment.split("-").pop()!, instance: RELEASE, created: Date.now() - 3_600_000 * this.n };
    this.pods.push(p);
    return p;
  }

  /** The files Kubernetes mounts in a pod. */
  account(dir: string) {
    mkdirSync(dir, { recursive: true });
    for (const [f, t] of [["token", this.token], ["namespace", "corev"], ["ca.crt", "none"]]) writeFileSync(join(dir, f!), `${t}\n`);
    return dir;
  }

  handle = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const path = url.pathname;
    const text = await req.text();
    const body = text ? JSON.parse(text) : null;
    this.calls.push({ method: req.method, path, query: url.search, body, type: req.headers.get("content-type") });
    const say = (status: number, message: string) => Response.json({ kind: "Status", status: "Failure", message, code: status }, { status });
    if (req.headers.get("authorization") !== `Bearer ${this.token}`) return say(401, "Unauthorized");
    if (this.forbidden.some((f) => path.includes(f))) return say(403, `cannot ${req.method} ${path}`);
    const labels = (p: FakePod) => ({ "app.kubernetes.io/name": p.instance === RELEASE ? "corev" : "postgres", "app.kubernetes.io/instance": p.instance, "app.kubernetes.io/component": p.component });
    const picked = () => {
      const want = (url.searchParams.get("labelSelector") ?? "").split(",").filter(Boolean).map((s) => s.split("="));
      return this.pods.filter((p) => want.every(([k, v]) => (labels(p) as Record<string, string>)[k!] === v));
    };
    let m = /^\/apis\/apps\/v1\/namespaces\/corev\/deployments\/([^/]+)(\/scale)?$/.exec(path);
    if (m) {
      const name = m[1]!;
      if (!(name in this.replicas)) return say(404, `deployments.apps "${name}" not found`);
      if (m[2]) {
        if (req.method === "PATCH") {
          if (req.headers.get("content-type") !== "application/merge-patch+json") return say(415, "unsupported media type");
          const live = this.pods.filter((p) => p.name.startsWith(name) && !p.stopping);
          const to = (this.replicas[name] = body.spec.replicas);
          for (let i = live.length; i < to; i++) this.add(name).waiting = "ContainerCreating";
          for (const p of live.slice(to)) p.stopping = true;
        }
        return Response.json({ kind: "Scale", metadata: { name, resourceVersion: "7" }, spec: { replicas: this.replicas[name] } });
      }
      const ready = this.pods.filter((p) => p.name.startsWith(name) && !p.stopping && !p.waiting).length;
      return Response.json({ metadata: { name, labels: { "helm.sh/chart": "corev-0.0.0" } }, spec: { replicas: this.replicas[name], template: { spec: { containers: [{ image: "registry.example.com/corev-enterprise:dev" }] } } }, status: { readyReplicas: ready } });
    }
    m = /^\/apis\/autoscaling\/v2\/namespaces\/corev\/horizontalpodautoscalers\/([^/]+)$/.exec(path);
    if (m) return this.hpa[m[1]!] ? Response.json(this.hpa[m[1]!]) : say(404, "not found");
    if (path === "/apis/metrics.k8s.io/v1beta1/namespaces/corev/pods") return this.metrics ? Response.json({ items: picked().filter((p) => !p.waiting).map((p, i) => ({ metadata: { name: p.name }, containers: [{ name: "corev", usage: { cpu: `${120 + i * 45}m`, memory: `${p.component === "web" ? 310 : 1900 + i * 400}Mi` } }] })) }) : say(404, "the server could not find the requested resource");
    if (path === "/api/v1/namespaces/corev/pods") {
      return Response.json({
        items: picked().map((p) => ({
          metadata: { name: p.name, uid: p.uid, labels: labels(p), ...(p.stopping ? { deletionTimestamp: new Date().toISOString() } : {}) },
          spec: { nodeName: p.waiting === "ContainerCreating" ? undefined : `node-${(p.uid.charCodeAt(3) % 3) + 1}`, containers: [{ resources: { limits: { memory: p.component === "web" ? "1Gi" : "4Gi" } } }] },
          status: {
            phase: p.waiting ? "Pending" : "Running",
            startTime: new Date(p.created).toISOString(),
            conditions: [{ type: "Ready", status: p.waiting || p.stopping ? "False" : "True" }],
            containerStatuses: [{ restartCount: p.restarts ?? 0, state: p.waiting ? { waiting: { reason: p.waiting } } : { running: {} } }],
          },
        })),
      });
    }
    m = /^\/api\/v1\/namespaces\/corev\/pods\/([^/]+)$/.exec(path);
    if (m && req.method === "DELETE") {
      const p = this.pods.find((x) => x.name === m![1]);
      if (!p) return say(404, `pods "${m[1]}" not found`);
      if (body?.preconditions?.uid && body.preconditions.uid !== p.uid) return say(409, "the UID in the precondition does not match");
      if (body?.gracePeriodSeconds !== undefined) this.pods = this.pods.filter((x) => x !== p);
      else p.stopping = true;
      this.add(p.name.replace(/-7d9f-x\d+$/, "")).waiting = "ContainerCreating";
      return Response.json({ kind: "Pod", metadata: { name: p.name } });
    }
    return say(404, `no such path ${path}`);
  };
}

/** An autoscaler as the chart makes it, with readings. */
export const fakeHpa = (min: number, max: number, desired: number) => ({
  spec: { minReplicas: min, maxReplicas: max, metrics: [{ type: "Resource", resource: { name: "cpu", target: { type: "Utilization", averageUtilization: 70 } } }, { type: "Pods", pods: { metric: { name: "corev_queue_depth" }, target: { type: "AverageValue", averageValue: "4" } } }] },
  status: { desiredReplicas: desired, currentMetrics: [{ type: "Resource", resource: { name: "cpu", current: { averageUtilization: 41 } } }, { type: "Pods", pods: { current: { averageValue: "1667m" } } }], conditions: [{ type: "AbleToScale", status: "True" }] },
});

if (import.meta.main) {
  const k = new FakeKubernetes();
  k.pods[4]!.restarts = 3;
  if (process.argv.includes("--autoscale")) k.hpa["demo-corev-worker"] = fakeHpa(2, 10, 3);
  const dir = k.account(join(process.argv[2] ?? ".dev-data", "fake-kubernetes"));
  const s = Bun.serve({ port: Number(process.env.PORT ?? 4920), hostname: "127.0.0.1", fetch: k.handle });
  console.log(`COREV_KUBERNETES_API=${s.url.origin} COREV_KUBERNETES_ACCOUNT=${dir} COREV_KUBERNETES='${JSON.stringify(KUBE_CONFIG)}'`);
}
