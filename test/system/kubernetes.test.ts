import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createApp } from "../../src/server";
import type { KubernetesState } from "../../src/shared/kubernetes";
import { Kube, parseKubeConfig, quantity } from "../../src/system/kubernetes";
import { HOST, tempHome, testInstance } from "../helpers";
import { fakeHpa, FakeKubernetes, KUBE_CONFIG } from "./fake-kubernetes";

type On = Extract<KubernetesState, { state: "on" }>;

const home = tempHome();
let k: FakeKubernetes;
let inst: Awaited<ReturnType<typeof testInstance>>;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  inst = await testInstance({ workers: 1 });
});
afterAll(async () => {
  await inst.close();
  home.done();
});
beforeEach(() => {
  k = new FakeKubernetes();
  const kube = new Kube(KUBE_CONFIG, { api: "http://cluster.test", dir: k.account(join(home.dir, "account")), fetch: ((u: string, i: RequestInit) => k.handle(new Request(u, i))) as typeof fetch });
  app = createApp({ port: 4985, publicPort: 4985, extraHosts: [] }, { ...inst, kube });
});

const get = async () => (await (await app.request("/api/instance/kubernetes", { headers: HOST })).json()) as On;
const post = async (what: string, body: unknown) => {
  const r = await app.request(`/api/instance/kubernetes/${what}`, { method: "POST", headers: { ...HOST, "x-corev": "1", "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};
const writes = () => k.calls.filter((c) => c.method !== "GET");

describe("System → Kubernetes", () => {
  test("shows this release's Deployments and pods, and no others", async () => {
    k.pods[4]!.waiting = "CrashLoopBackOff";
    k.pods[4]!.restarts = 6;
    k.pods[3]!.stopping = true;
    const s = await get();
    expect(s).toMatchObject({ state: "on", namespace: "corev", release: "demo", chart: "corev-0.0.0", metrics_server: true });
    expect(s.deployments).toEqual([
      expect.objectContaining({ name: "demo-corev-web", role: "web", replicas: 2, ready: 2, min: 1, max: 10, autoscale: null }),
      expect.objectContaining({ name: "demo-corev-worker", role: "worker", replicas: 3, ready: 1, min: 1, max: 20 }),
    ]);
    expect(s.pods.map((p) => [p.role, p.status, p.tone, p.restarts])).toEqual([["web", "Running", "ok", 0], ["web", "Running", "ok", 0], ["worker", "Running", "ok", 0], ["worker", "Draining", "busy", 0], ["worker", "CrashLoopBackOff", "bad", 6]]);
    expect(s.pods[0]).toMatchObject({ cpu_millis: 120, memory_bytes: 310 * 1024 ** 2, memory_limit_bytes: 1024 ** 3, self: false });
    expect(JSON.stringify(s)).not.toContain(k.token);
  });

  test("works without metrics-server, and without the right to see autoscalers", async () => {
    k.metrics = false;
    k.forbidden = ["horizontalpodautoscalers"];
    const s = await get();
    expect(s.metrics_server).toBe(false);
    expect(s.pods[0]).toMatchObject({ cpu_millis: null, memory_bytes: null });
    // But it doesn't scale what an autoscaler may own.
    expect((await post("scale", { role: "worker", replicas: 5 })).status).toBe(502);
    expect(writes()).toEqual([]);
  });

  test("scales within the chart's limits, and writes it down", async () => {
    expect(await post("scale", { role: "worker", replicas: 5 })).toEqual({ status: 200, body: { name: "demo-corev-worker", from: 3, to: 5 } });
    expect(writes()).toEqual([expect.objectContaining({ method: "PATCH", path: "/apis/apps/v1/namespaces/corev/deployments/demo-corev-worker/scale", query: "?fieldManager=corev", body: { metadata: { resourceVersion: "7" }, spec: { replicas: 5 } } })]);
    expect((await inst.control.auditLog(5))[0]).toMatchObject({ action: "system.kubernetes.scale", target: "demo-corev-worker" });
    expect((await get()).pods.filter((p) => p.status === "Starting" || p.status === "Waiting for a node")).toHaveLength(2);
    for (const b of [{ role: "worker", replicas: 0 }, { role: "worker", replicas: 21 }, { role: "web", replicas: 2.5 }, { role: "db", replicas: 2 }, {}]) expect((await post("scale", b)).status).toBe(400);
    expect(writes()).toHaveLength(1);
  });

  test("an autoscaler's Deployment isn't scaled by hand", async () => {
    k.hpa["demo-corev-worker"] = fakeHpa(2, 10, 3);
    expect((await get()).deployments[1]!.autoscale).toEqual({ min: 2, max: 10, desired: 3, metrics: [{ label: "CPU", now: "41%", target: "70%" }, { label: "Waiting reviews per pod", now: "1.7", target: "4" }], problem: null });
    // One without a reading, in a cluster without metrics-server say, reports 0.
    k.hpa["demo-corev-worker"].status.desiredReplicas = 0;
    expect((await get()).deployments[1]!.autoscale!.desired).toBeNull();
    expect(await post("scale", { role: "worker", replicas: 5 })).toMatchObject({ status: 409, body: { error: expect.stringContaining("autoscaler") } });
    expect(writes()).toEqual([]);
  });

  test("drain gives a worker its time; restart doesn't wait", async () => {
    const [web, , worker, other] = (await get()).pods;
    expect((await post("drain", { pod: worker!.name, uid: worker!.uid })).status).toBe(200);
    expect(writes()[0]!.body).toEqual({ apiVersion: "v1", kind: "DeleteOptions", preconditions: { uid: worker!.uid } });
    expect((await get()).pods.find((p) => p.name === worker!.name)?.status).toBe("Draining");
    expect((await post("drain", { pod: worker!.name, uid: worker!.uid })).status).toBe(409);
    // One that takes too long can still be cut short.
    expect((await post("restart", { pod: worker!.name, uid: worker!.uid })).status).toBe(200);
    expect((await post("restart", { pod: other!.name, uid: other!.uid })).status).toBe(200);
    expect(writes().at(-1)!.body.gracePeriodSeconds).toBe(10);
    expect((await post("drain", { pod: web!.name, uid: web!.uid })).status).toBe(400);
  });

  test("never touches a pod that isn't corev's, or one that took its name", async () => {
    const pod = (await get()).pods[2]!;
    for (const b of [{ pod: "postgres-0", uid: "u-postgres" }, { pod: pod.name, uid: "u-other" }]) expect((await post("restart", b)).status).toBe(404);
    for (const b of [{ pod: "../deployments/x", uid: "u" }, {}]) expect((await post("restart", b)).status).toBe(400);
    expect(writes()).toEqual([]);
  });

  test("says why when Kubernetes refuses", async () => {
    k.forbidden = ["/pods"];
    const r = await app.request("/api/instance/kubernetes", { headers: HOST });
    expect(r.status).toBe(502);
    expect(((await r.json()) as any).error).toMatch(/Kubernetes refused it: cannot GET/);
  });

  test("off without the chart's setting", async () => {
    const none = createApp({ port: 4985, publicPort: 4985, extraHosts: [] }, { ...inst, kube: null });
    expect(await (await none.request("/api/instance/kubernetes", { headers: HOST })).json()).toEqual({ state: "off" });
    expect(Kube.detect({ KUBERNETES_SERVICE_HOST: "10.0.0.1" })).toBeNull();
    expect(Kube.detect({ KUBERNETES_SERVICE_HOST: "10.0.0.1", COREV_KUBERNETES: JSON.stringify(KUBE_CONFIG) })).toBeInstanceOf(Kube);
    for (const bad of ["{", "{}", JSON.stringify({ ...KUBE_CONFIG, web: { name: "a/../b", min: 1, max: 2 } }), JSON.stringify({ ...KUBE_CONFIG, worker: { name: "w", min: 0, max: 2 } })]) expect(() => parseKubeConfig(bad)).toThrow(/Helm chart/);
  });

  test("quantities", () => {
    expect(["250m", "1", "1500000n", "512Mi", "1.5Gi", "2G", "", "x"].map(quantity)).toEqual([0.25, 1, 0.0015, 512 * 1024 ** 2, 1.5 * 1024 ** 3, 2e9, null, null]);
  });
});
