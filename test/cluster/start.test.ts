import { afterEach, expect, test } from "bun:test";
import { Cluster, REPLICA_PATH } from "../../src/cluster";
import { Nodes } from "../../src/cluster/nodes";
import { MAIN, tempHome, testInstance } from "../helpers";

// A worker replica that crashed and starts again at its address, step by step, without a database server.

let end: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const f of end.reverse()) await f();
  end = [];
});

test("a call that arrives before a restarted replica has joined waits for it", async () => {
  const home = tempHome();
  end.push(async () => home.done());
  const inst = await testInstance({ workers: 1 });
  end.push(() => inst.close());
  const { control, vault, capacity } = inst;
  const r = await inst.app.request("/api/workspaces", { method: "POST", headers: { host: "localhost:4985", "x-corev": "1", "content-type": "application/json" }, body: JSON.stringify({ name: "Again" }) });
  const { id } = (await r.json()) as { id: string };
  await inst.sup.close();

  let worker: Cluster | null = null;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req, s) => (await worker?.handle(req, s)) ?? new Response(null, { status: 404 }) });
  end.push(() => server.stop(true));
  const url = `http://127.0.0.1:${server.port}`;

  // The one that crashed: still listed, and it holds the workspace for a moment more.
  const nodes = new Nodes(control);
  await nodes.beat({ id: "crashed", role: "worker", url, version: "0", started_at: Date.now(), draining: false, data: {} });
  await nodes.take(`tenant:${id}`, "crashed", 700);
  const web = new Cluster({ control, vault, capacity, role: "web", url: "http://127.0.0.1:1" });
  await web.start();
  end.push(() => web.close());

  const local = { events: { on() {}, off() {} }, status: () => [], tenants: () => [], renew() {}, call: async (_t: string, method: string) => `did ${method}`, stop: async () => {}, close: async () => {} };
  const fresh = new Cluster({ control, vault, capacity, role: "worker", url, local: local as never });
  end.push(() => fresh.close());
  worker = fresh;
  const call = web.call(id, "some.method").then((v) => v, (e: Error) => e);
  // Its port answers, the database doesn't know it yet.
  const early = fetch(url + REPLICA_PATH, { method: "POST" }).then((x) => x.status);
  expect(await Promise.race([call, early, Bun.sleep(200).then(() => "waiting")])).toBe("waiting");
  expect(fresh.ready).toBe(false);
  await fresh.start();
  expect(fresh.ready).toBe(true);
  expect(await early).toBe(401);
  expect(await call).toBe("did some.method");
}, 20_000);

// Kubernetes may stop a pod the moment it starts. The first process in a container misses a signal it has no handler for.
test.if(process.platform !== "win32")("SIGTERM while the database has yet to answer: it stops", async () => {
  const home = tempHome();
  end.push(async () => home.done());
  const asked = Promise.withResolvers<void>();
  const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open: () => asked.resolve(), data() {} } });
  end.push(async () => silent.stop(true));
  const proc = Bun.spawn([process.execPath, MAIN, "serve", "--role=worker", "--port=1"], {
    env: { PATH: process.env.PATH!, HOME: home.dir, COREV_HOME: home.dir, COREV_DATABASE_URL: `postgres://corev@127.0.0.1:${silent.port}/corev?sslmode=disable`, COREV_MASTER_KEY: Buffer.alloc(32, 7).toString("base64") },
    stdout: "ignore",
    stderr: "ignore",
  });
  end.push(async () => proc.kill("SIGKILL"));
  await asked.promise;
  proc.kill("SIGTERM");
  // Without a handler the signal itself ends it here, and does nothing to a container's first process.
  expect({ code: await proc.exited, signal: proc.signalCode }).toEqual({ code: 0, signal: null });
}, 20_000);
