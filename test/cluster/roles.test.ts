import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { type DbConfig, dbConfigFromEnv } from "../../src/store/config";
import { connectPg, quoteIdent } from "../../src/store/pg";
import { dirtyRepo } from "../cli/helpers";
import { MAIN, tempHome } from "../helpers";
import { fakeGitea } from "./gitea";
import { slowModel } from "./slow-model";

// corev on several replicas: real `corev serve --role=…` processes that share only the database and the master key.

const URL_ = process.env.COREV_TEST_DATABASE_URL;
const prefix = `cvc${Math.random().toString(36).slice(2, 8)}`;
const key = Buffer.alloc(32, 7).toString("base64");

const free = () => {
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = s;
  s.stop(true);
  return port!;
};
const until = async <T>(what: string, fn: () => Promise<T | undefined | false | null>, ms = 30_000): Promise<T> => {
  for (const end = Date.now() + ms; ; ) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`gave up waiting for ${what}`);
    await Bun.sleep(100);
  }
};

interface Server {
  proc: Subprocess;
  port: number;
  log: () => string;
  stop(signal?: NodeJS.Signals): Promise<number>;
}

// One test at a time: each starts up to four servers, and PostgreSQL takes 100 connections by default.
describe.if(!!URL_)("corev on several replicas", () => {
  let home: ReturnType<typeof tempHome>;
  let repo: string;
  let running: Server[] = [];
  let n = 0;
  const model = slowModel();

  async function serve(role: "web" | "worker" | "all", more: Record<string, string> = {}, wait = true, port = free()): Promise<Server> {
    const dir = join(home.dir, `node-${++n}`);
    mkdirSync(dir, { recursive: true });
    const proc = Bun.spawn([process.execPath, MAIN, "serve", `--role=${role}`, `--port=${port}`], {
      env: { PATH: process.env.PATH!, HOME: process.env.HOME!, COREV_HOME: dir, COREV_DATABASE_URL: URL_!, COREV_DATABASE_PREFIX: prefix, COREV_MASTER_KEY: key, COREV_DEV: "1", COREV_METRICS: "1", COREV_UPDATE_URL: "off", COREV_PRICES_URL: "off", ...more },
      stdout: "pipe",
      stderr: "pipe",
    });
    let log = "";
    for (const s of [proc.stdout, proc.stderr]) void (async () => {
      const d = new TextDecoder();
      for await (const c of s as unknown as AsyncIterable<Uint8Array>) log += d.decode(c);
    })().catch(() => {});
    const server: Server = {
      proc, port, log: () => log,
      async stop(signal = "SIGKILL") {
        proc.kill(signal);
        return await proc.exited;
      },
    };
    running.push(server);
    if (wait) await until(`${role} to start: ${log}`, async () => (await fetch(`http://127.0.0.1:${port}/readyz`)).ok).catch((e) => {
      throw new Error(`${e.message}\n${log}`);
    });
    return server;
  }
  const api = async (s: Server, method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${s.port}${path}`, { method, headers: { "x-corev": "1", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const ok = async (s: Server, method: string, path: string, body?: unknown) => {
    const r = await api(s, method, path, body);
    if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}\n${running.map((x) => x.log()).join("\n---\n")}`);
    return r.body;
  };
  const sql = async <T>(q: string) => {
    const c = await connectPg(dbConfigFromEnv({ COREV_DATABASE_URL: URL_ }) as DbConfig, "public", 1);
    try {
      return (await c.unsafe(q)) as T[];
    } finally {
      await c.close();
    }
  };
  const workspace = async (web: Server, name: string) => {
    const { id } = await ok(web, "POST", "/api/workspaces", { name });
    await ok(web, "PUT", `/api/w/${id}/connectors/slow`, { type: "openai-compatible", name: "Slow", base_url: model.url });
    await ok(web, "PUT", `/api/w/${id}/policy`, { layer: "tenant", key: "models.default", value: "slow/m" });
    await ok(web, "POST", `/api/w/${id}/local`, { path: repo });
    return id as string;
  };
  const start = async (web: Server, ws: string, ref = `local:${repo}::uncommitted`) => (await ok(web, "POST", `/api/w/${ws}/reviews`, { refs: [ref], options: { group: "quick" } })).id as string;
  const review = async (web: Server, ws: string, id: string) => (await api(web, "GET", `/api/w/${ws}/reviews/${id}`)).body;
  const state = (web: Server, ws: string, id: string, ...want: string[]) => until(`${id} to be ${want}`, async () => {
    const j = await review(web, ws, id);
    return want.includes(j.state) && j;
  }, 60_000);
  /** The worker replica that runs a workspace, by its port. */
  const owner = async (ws: string) => (await sql<{ url: string }>(`SELECT n.url FROM ${prefix}_control.leases l JOIN ${prefix}_control.nodes n ON n.id = l.node WHERE l.name = 'tenant:${ws}'`))[0]?.url.match(/\d+$/)?.[0];

  beforeAll(async () => {
    home = tempHome("corev-cluster-");
    repo = await dirtyRepo(home.dir);
  });
  afterEach(async () => {
    model.go();
    await Promise.all(running.map((s) => s.stop()));
    running = [];
    await sql(`DELETE FROM ${prefix}_control.leases`).catch(() => {});
    await sql(`DELETE FROM ${prefix}_control.nodes`).catch(() => {});
  }, 20_000);
  afterAll(async () => {
    model.stop();
    for (const s of await sql<{ nspname: string }>(`SELECT nspname FROM pg_namespace WHERE nspname LIKE '${prefix}%'`)) await sql(`DROP SCHEMA ${quoteIdent(s.nspname)} CASCADE`);
    for (const r of await sql<{ rolname: string }>(`SELECT rolname FROM pg_roles WHERE rolname LIKE '${prefix}%'`)) await sql(`DROP ROLE ${quoteIdent(r.rolname)}`).catch(() => {});
    home.done();
  }, 30_000);

  test("two web and two worker replicas: one worker per workspace, every web replica sees and cancels every review", async () => {
    const web1 = await serve("web");
    const [web2, w1, w2] = await Promise.all([serve("web"), serve("worker"), serve("worker")]);
    const [a, b] = [await workspace(web1, "Acme"), await workspace(web1, "Beta")];
    const owners = [await owner(a), await owner(b)];
    // Spread over both, and each in one place whoever asks.
    expect(owners.sort()).toEqual([String(w1!.port), String(w2!.port)].sort());
    await Promise.all(Array.from({ length: 12 }, (_, i) => ok(i % 2 ? web1 : web2!, "GET", `/api/w/${a}`)));
    expect((await sql(`SELECT 1 FROM ${prefix}_control.leases WHERE name = 'tenant:${a}'`)).length).toBe(1);

    model.hold();
    // Started on one web replica, followed on the other.
    const events: string[] = [];
    const stop = new AbortController();
    const stream = await fetch(`http://127.0.0.1:${web2!.port}/api/w/${a}/events`, { signal: stop.signal });
    void (async () => {
      const d = new TextDecoder();
      for await (const c of stream.body as unknown as AsyncIterable<Uint8Array>) events.push(d.decode(c));
    })().catch(() => {});
    const id = await start(web1, a);
    await state(web2!, a, id, "reviewing");
    await until("a live event on the other web replica", async () => events.join("").includes(id));
    stop.abort();
    expect((await sql(`SELECT 1 FROM ${prefix}_control.settings WHERE key = 'background.${a}' AND value LIKE '%reviews%'`)).length).toBe(1);

    // Cancelled from the web replica that didn't start it.
    await ok(web2!, "POST", `/api/w/${a}/reviews/${id}/cancel`);
    await state(web1, a, id, "cancelled");
    model.go();

    // Workers have no pages and no API; a call without the replicas' key is refused.
    expect((await fetch(`http://127.0.0.1:${w1!.port}/api/meta`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${w1!.port}/internal/replica`, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${web1.port}/internal/replica`, { method: "POST", body: "{}" })).status).toBe(404);
    expect(await (await fetch(`http://127.0.0.1:${w1!.port}/metrics`)).text()).toContain("corev_");

    // Draining is for all, whichever web replica turns it on.
    await ok(web1, "POST", "/api/instance/system/drain", { on: true });
    expect((await api(web2!, "POST", `/api/w/${b}/reviews`, { refs: [`local:${repo}::uncommitted`] })).status).toBe(503);
    await ok(web1, "POST", "/api/instance/system/drain", { on: false });
  }, 90_000);

  test("a killed worker's review is finished by the other replica, once", async () => {
    const web = await serve("web");
    const [w1, w2] = await Promise.all([serve("worker"), serve("worker")]);
    const ws = await workspace(web, "Crash");
    model.hold();
    const id = await start(web, ws);
    await state(web, ws, id, "reviewing");
    const at = await owner(ws);
    const [dies, lives] = at === String(w1!.port) ? [w1!, w2!] : [w2!, w1!];
    await dies.stop("SIGKILL");
    model.go();
    // Nobody calls: the other one finds it by itself, once the lease ends.
    await until("the other replica to take it", async () => (await owner(ws)) === String(lives.port), 60_000);
    const j = await state(web, ws, id, "done");
    expect(j.notes.join(" ")).toContain("Started again from the beginning");
    const list = await ok(web, "GET", `/api/w/${ws}/reviews`);
    expect(list.map((x: any) => x.id)).toEqual([id]);
    await until("the queue to empty", async () => (await sql(`SELECT 1 FROM ${prefix}_t_${ws.replaceAll("-", "_")}.review_queue`)).length === 0);
  }, 120_000);

  test("a worker replica that crashes and starts again at the same address: calls wait for it", async () => {
    const web = await serve("web");
    const w = await serve("worker");
    const ws = await workspace(web, "Again");
    await w.stop("SIGKILL");
    await serve("worker", {}, true, w.port);
    // The web replica still has the old one in its list, and its lease has half a minute to go.
    expect((await api(web, "GET", `/api/w/${ws}`)).status).toBe(200);
  }, 90_000);

  test("SIGTERM: a worker finishes the running review, hands over the waiting one and exits", async () => {
    const web = await serve("web");
    const w1 = await serve("worker");
    const ws = await workspace(web, "Drain");
    await ok(web, "PUT", `/api/w/${ws}/policy`, { layer: "tenant", key: "limits.concurrent_reviews", value: 1 });
    model.hold();
    const runs = await start(web, ws);
    await state(web, ws, runs, "reviewing");
    const w2 = await serve("worker");
    const second = await dirtyRepo(join(home.dir, "second"));
    await ok(web, "POST", `/api/w/${ws}/local`, { path: second });
    const waits = await start(web, ws, `local:${second}::uncommitted`);
    // Fetched to look at its CI, then back in the queue: only one may run at a time.
    await state(web, ws, waits, "queued");
    const third = await dirtyRepo(join(home.dir, "third"));
    await ok(web, "POST", `/api/w/${ws}/local`, { path: third });
    const dropped = await start(web, ws, `local:${third}::uncommitted`);
    await state(web, ws, dropped, "queued");
    // Like systemd or Ctrl-C: the signal goes to its worker processes too.
    const children = (await Bun.$`pgrep -P ${w1.proc.pid}`.text()).trim().split("\n").map(Number);
    expect(children.length).toBeGreaterThan(0);
    for (const pid of children) process.kill(pid, "SIGTERM");
    const gone = w1.stop("SIGTERM");
    await until("it to leave", async () => (await fetch(`http://127.0.0.1:${w1.port}/readyz`)).status === 503);
    // Still there for the workspace it runs, and the page still works.
    expect((await review(web, ws, waits)).state).toBe("queued");
    expect((await review(web, ws, runs)).state).toBe("reviewing");
    // Cancelled while its server leaves: the next one doesn't run it.
    await ok(web, "POST", `/api/w/${ws}/reviews/${dropped}/cancel`);
    await state(web, ws, dropped, "cancelled");
    model.go();
    expect(await gone).toBe(0);
    const first = await state(web, ws, runs, "done");
    expect(first.notes.join(" ")).not.toContain("Started again");
    const then = await state(web, ws, waits, "done");
    expect(then.notes.join(" ")).not.toContain("Started again");
    expect(await owner(ws)).toBe(String(w2.port));
    expect((await review(web, ws, dropped)).state).toBe("cancelled");
  }, 120_000);

  test("a workspace that takes long to start doesn't stop the others", async () => {
    const web = await serve("web");
    const w1 = await serve("worker");
    const [a, slow] = [await workspace(web, "Quick"), await workspace(web, "Slow")];
    await ok(web, "POST", `/api/w/${slow}/reviews`, { refs: [`local:${repo}::uncommitted`], options: { group: "quick" } });
    await until("its review to end", async () => (await ok(web, "GET", `/api/w/${slow}/reviews`))[0]?.state === "done");
    model.hold();
    const id = await start(web, a);
    await state(web, a, id, "reviewing");
    const c = await connectPg(dbConfigFromEnv({ COREV_DATABASE_URL: URL_ }) as DbConfig, "public", 1);
    try {
      // Its worker stopped, it has work of its own, and its table is locked: it can't start for a while.
      await sql(`UPDATE ${prefix}_control.settings SET value = '["triggers.poll"]' WHERE key = 'background.${slow}'`);
      await c.unsafe("BEGIN");
      await c.unsafe(`LOCK TABLE ${prefix}_t_${slow.replaceAll("-", "_")}.review_queue IN ACCESS EXCLUSIVE MODE`);
      const worker = async () => Number((await Bun.$`pgrep -P ${w1.proc.pid} -f ${`tenant=${slow}`}`.nothrow().text()).trim());
      const was = await worker();
      expect(was).toBeGreaterThan(0);
      process.kill(was, "SIGKILL");
      await until("it to be started again", async () => (await worker()) > 0 && (await worker()) !== was);
      // Longer than a replica may go without renewing (20 seconds).
      await Bun.sleep(23_000);
      expect((await api(web, "GET", `/api/w/${a}/reviews/${id}`)).body.state).toBe("reviewing");
    } finally {
      await c.unsafe("ROLLBACK").catch(() => {});
      await c.close();
    }
    expect(w1.log()).not.toContain("can't reach the database");
    expect(w1.log()).not.toContain("not renewed in time");
    model.go();
    expect((await state(web, a, id, "done")).notes.join(" ")).not.toContain("Started again");
  }, 120_000);

  test("SIGTERM ends every kind of server though the database is silent", async () => {
    const up = new URL(URL_!);
    // Between corev and PostgreSQL: once `silent`, nothing passes and nothing is closed.
    let silent = false;
    const peers = new Map<unknown, { write(d: Uint8Array): unknown; end(): unknown }>();
    const proxy = Bun.listen<undefined>({
      hostname: "127.0.0.1", port: 0,
      socket: {
        async open(s) {
          const early: Uint8Array[] = [];
          peers.set(s, { write: (d) => early.push(d), end: () => {} });
          const db = await Bun.connect({ hostname: up.hostname, port: Number(up.port || 5432), socket: { data: (_, d) => void (silent || s.write(d)), close: () => void (silent || s.end()) } });
          for (const d of early) db.write(d);
          peers.set(s, db);
        },
        data: (s, d) => void (silent || peers.get(s)?.write(new Uint8Array(d))),
        close: (s) => void peers.get(s)?.end(),
      },
    });
    const through = new URL(URL_!);
    through.port = String(proxy.port);
    try {
      const env = { COREV_DATABASE_URL: through.href, COREV_DRAIN_SECONDS: "2" };
      const both = await Promise.all([serve("web", env), serve("worker", env)]);
      await workspace(both[0]!, "Silent");
      silent = true;
      const t = performance.now();
      await Promise.all(both.map((s) => s.stop("SIGTERM")));
      expect(performance.now() - t).toBeLessThan(40_000);
    } finally {
      silent = true;
      proxy.stop(true);
    }
  }, 90_000);

  test("a worker killed while it posts: nobody posts again by itself", async () => {
    const web = await serve("web");
    const w1 = await serve("worker");
    const ws = await workspace(web, "Post");
    const gitea = fakeGitea();
    try {
      await ok(web, "POST", `/api/w/${ws}/hosts`, { kind: "gitea", host: `http://${gitea.host}/`, api_base: `http://${gitea.host}`, label: "Gitea", auth: "token", secret: ["tok", "for", "tests"].join("-") });
      const id = await start(web, ws, gitea.ref);
      await state(web, ws, id, "done");
      gitea.hang(true);
      const sent = gitea.posted();
      const post = { change: 0, summary: "Looks fine.", findings: [] };
      const cut = api(web, "POST", `/api/w/${ws}/reviews/${id}/post`, post);
      await sent;
      await w1.stop("SIGKILL");
      expect((await cut).status).toBe(503);
      gitea.hang(false);
      await serve("worker");
      // The first try only says to look; a person who did may post.
      const again = await api(web, "POST", `/api/w/${ws}/reviews/${id}/post`, post);
      expect({ status: again.status, posts: gitea.posts.length }).toEqual({ status: 409, posts: 1 });
      expect(again.body.error).toContain("stopped while it was posting");
      await ok(web, "POST", `/api/w/${ws}/reviews/${id}/post`, post);
      expect(gitea.posts.length).toBe(2);
      expect((await api(web, "POST", `/api/w/${ws}/reviews/${id}/post`, post)).body.error).toContain("already posted");
    } finally {
      gitea.stop();
    }
  }, 120_000);

  test("refuses what can't work", async () => {
    const all = await serve("all");
    const second = await serve("all", {}, false);
    expect(await second.proc.exited).toBe(1);
    expect(second.log()).toContain("another corev server uses this database already");
    // Gone after a clean stop, so a server with a role may start at once.
    expect(await all.stop("SIGTERM")).toBe(0);
    await serve("web");
    const lite = await serve("worker", { COREV_DATABASE_URL: "" }, false);
    expect(await lite.proc.exited).toBe(1);
    expect(lite.log()).toContain("needs PostgreSQL");
    const keyless = await serve("web", { COREV_MASTER_KEY: "" }, false);
    expect(await keyless.proc.exited).toBe(1);
    expect(keyless.log()).toContain("COREV_MASTER_KEY");
  }, 90_000);
});
