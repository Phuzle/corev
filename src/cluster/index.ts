import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { networkInterfaces } from "node:os";
import type { Capacity } from "../capacity";
import { VERSION } from "../edition";
import { HttpError } from "../exec";
import type { Metrics } from "../metrics";
import type { ControlStore } from "../store/control";
import type { Vault } from "../vault";
import type { DrainState, Supervisor, Workers } from "../worker/supervisor";
import { type NodeRow, Nodes, type Role } from "./nodes";
import { HEAD, NotSent, post, Refused } from "./transport";
import { openReply, type Reply, type Request, Requests, sealReply, sealRequest } from "./wire";

// corev on several replicas (`corev serve --role=web|worker`, PostgreSQL only).
//
// Web replicas serve people; worker replicas run the workspaces' worker processes. A workspace runs on one
// worker replica at a time, the one that holds its lease in the database, so its limits, chat connections,
// polling and daily work stay in one place, as on a single server. Web replicas send each call to that
// replica, and pick the least busy one for a workspace nobody runs.
//
// Replicas call each other directly instead of through the database: LISTEN/NOTIFY carries at most 8 kB and
// doesn't work behind PgBouncer's transaction mode, and polling would delay every click.
//
// A replica that dies stops renewing: its leases end after LEASE_MS, another replica takes its workspaces and
// starts their unfinished reviews again (src/review.ts resumeReviews). One that only lost the database stops
// its own workers after FENCE_MS, before anyone else may start them; each worker process watches that too.

export interface ClusterTimes {
  /** How often a replica says it's alive and renews its leases. */
  beat: number;
  lease: number;
  /** Without a successful renewal for this long, a replica stops its workers. Below `lease`, with room for a slow stop. */
  fence: number;
  /** A replica silent for this long isn't sent calls. */
  silent: number;
  /** How long a call waits for a workspace to move to another replica. */
  wait: number;
}
const TIMES: ClusterTimes = { beat: 5_000, lease: 30_000, fence: 20_000, silent: 15_000, wait: 45_000 };
/** While leaving: how long a worker without reviews may go on answering calls, so a post under way ends. */
const REST_MS = 30_000;

export const REPLICA_PATH = "/internal/replica";
const DRAIN = "cluster.drain";
const lease = (tenant: string) => `tenant:${tenant}`;

export interface ClusterOptions {
  control: ControlStore;
  vault: Vault;
  capacity: Capacity;
  role: Exclude<Role, "all">;
  /** Where other replicas reach this one, e.g. http://10.1.2.3:4985. */
  url: string;
  /** A worker replica's own workers. */
  local?: Supervisor;
  times?: Partial<ClusterTimes>;
}

export class Cluster implements Workers {
  readonly id = randomBytes(8).toString("hex");
  readonly events = new EventEmitter();
  private nodes: Nodes;
  private key: Buffer;
  private requests: Requests;
  private times: ClusterTimes;
  private started = Date.now();
  private live: NodeRow[] = [];
  /** Worker replica: the workspaces it holds, and how many calls each has under way here. */
  private held = new Map<string, number>();
  private lanes = new Map<string, Promise<unknown>>();
  private jobs_ = new Set<string>();
  private drainState: DrainState | null = null;
  private leaving = false;
  private closed = false;
  private renewed = performance.now();
  private timers: ReturnType<typeof setInterval>[] = [];
  /** Requests on their way to a replica: given up when it goes silent. */
  private out = new Map<AbortController, string>();
  private streams = new Map<string, AbortController>();
  private adopting: Promise<void> | null = null;
  /** When this replica took each lease it holds. */
  private taken = new Map<string, number>();
  /** While leaving: workspaces that ended here. */
  private handed = new Set<string>();
  /** The last time it complained about a refused request. */
  private refused = 0;
  private ticking: Promise<void> | null = null;
  /** Resolves once the server that ran at this address before is out of the database. */
  private replaced = Promise.withResolvers<void>();
  private joined = false;

  constructor(private o: ClusterOptions) {
    this.nodes = new Nodes(o.control);
    this.key = o.vault.replicaKey();
    this.requests = new Requests(this.key, this.id);
    this.times = { ...TIMES, ...o.times };
    this.events.setMaxListeners(1000);
    // A worker replica's own events, for anyone listening in this process. Web replicas get them over a stream.
    o.local?.events.on("event", (e) => this.events.emit("event", e));
  }

  /** Joins the other replicas. Throws when the database refuses. */
  async start() {
    await this.nodes.replace(this.id, this.o.url);
    this.replaced.resolve();
    await this.beat();
    this.joined = true;
    this.timers.push(setInterval(() => void this.tick(), this.times.beat));
    if (this.o.local) this.timers.push(setInterval(() => this.fence(), Math.min(1000, this.times.fence / 4)));
  }

  // ---------------------------------------------------------------- staying alive

  private tick(): Promise<void> {
    // A query on a dead connection may never end: the next beat tries another one.
    this.ticking ??= within(this.beat(), this.times.lease / 3, "the database doesn't answer")
      .catch((e) => {
        if (!this.closed) console.error("[replicas]", (e as Error).message);
      })
      .finally(() => (this.ticking = null));
    return this.ticking;
  }

  private async beat() {
    if (this.closed) return;
    const { local, control, capacity } = this.o;
    const at = performance.now();
    const mine = await this.nodes.renew(this.id, this.times.lease);
    // A later beat overtook this one.
    if (at < this.renewed) return;
    this.renewed = at;
    if (local) {
      // Lost (this replica was silent too long): someone else may run it now. One taken since the renewal began isn't in `mine` yet.
      const gone = (t: string) => !mine.has(lease(t)) && (this.taken.get(t) ?? 0) < at;
      for (const t of local.tenants()) if (gone(t)) void this.lost(t);
      for (const t of this.held.keys()) if (gone(t) && !this.lanes.has(t)) this.held.delete(t);
      // The workers' time counts from the renewal, not from its answer.
      local.renew(this.times.fence - (performance.now() - at));
      for (const name of mine) if (name.startsWith("tenant:")) void this.letGo(name.slice(7)).catch((e) => console.error("[replicas]", (e as Error).message));
    }
    this.jobs_ = new Set([...mine].filter((n) => n.startsWith("job:")));
    await this.nodes.beat({ id: this.id, role: this.o.role, url: this.o.url, version: VERSION, started_at: this.started, draining: this.leaving, data: local ? { workers: local.status() } : {} });
    await this.look();
    this.drainState = (await control.getSetting<DrainState>(DRAIN)) ?? null;
    // Model calls are counted across the instance: each worker replica gets an equal part.
    await capacity.apply(Math.max(1, this.live.filter((n) => n.role === "worker").length));
    // On its own: starting a worker can take minutes (a long migration), and the beat keeps the others alive.
    if (local && !this.leaving)
      this.adopting ??= this.adopt()
        .catch((e) => {
          if (!this.closed) console.error("[replicas]", (e as Error).message);
        })
        .finally(() => (this.adopting = null));
  }

  /** Reads who is alive, gives up on calls to replicas that aren't, and listens to the workers' events. */
  private async look() {
    this.live = await this.nodes.list(this.times.silent);
    const alive = new Set(this.live.map((n) => n.id));
    for (const [abort, node] of this.out) if (!alive.has(node)) abort.abort();
    for (const [node, abort] of this.streams) if (!alive.has(node)) abort.abort();
    if (this.o.role !== "web" || this.closed) return;
    for (const n of this.live) if (n.role === "worker" && !this.streams.has(n.id)) this.listen(n);
  }

  /** No renewal for too long: stop everything before the leases end and another replica starts the same workspaces. */
  private fence() {
    if (performance.now() - this.renewed < this.times.fence || !this.o.local?.tenants().length) return;
    console.error("[replicas] can't reach the database: stopping this replica's workers so another one can take over");
    for (const t of this.o.local.tenants()) void this.lost(t);
  }

  private async lost(tenant: string) {
    this.held.delete(tenant);
    await this.o.local!.kill(tenant);
  }

  /** Takes a workspace that has work of its own and that nobody runs: one per beat, and only when no replica has fewer. */
  private async adopt() {
    const local = this.o.local!;
    if (local.tenants().length >= this.o.capacity.get("workers").value) return;
    const peers = this.live.filter((n) => n.role === "worker" && !n.draining).map((n) => n.id);
    const counts = await this.nodes.held(peers);
    let mine = counts.get(this.id) ?? 0;
    for (const t of await this.nodes.waiting(20)) {
      if (peers.some((p) => p !== this.id && (counts.get(p) ?? 0) < mine)) return;
      if (local.tenants().length >= this.o.capacity.get("workers").value) return;
      const r = await this.here(t, { op: "call", method: "worker.ping", params: { actor: "system" }, timeoutMs: 30_000 }).catch((e) => ({ ok: false as const, status: 500, message: (e as Error).message }));
      if ("ok" in r && !r.ok) console.error(`[replicas] ${t}: couldn't start its worker:`, r.message);
      if (!("moved" in r)) mine++;
    }
  }

  // ---------------------------------------------------------------- a worker replica's side

  /** One change of a workspace's lease at a time. */
  private lane<T>(tenant: string, fn: () => Promise<T>): Promise<T> {
    const p = (this.lanes.get(tenant) ?? Promise.resolve()).catch(() => {}).then(fn);
    this.lanes.set(tenant, p);
    void p.catch(() => {}).then(() => {
      if (this.lanes.get(tenant) === p) this.lanes.delete(tenant);
    });
    return p;
  }

  /** Runs a request for a workspace this replica holds, or can take. */
  private async here(tenant: string, r: Request): Promise<Reply> {
    const local = this.o.local!;
    const got = await this.lane(tenant, async () => {
      if (this.handed.has(tenant)) return false;
      if (!this.held.has(tenant)) {
        if (this.leaving || this.closed || !(await this.nodes.take(lease(tenant), this.id, this.times.lease))) return false;
        this.held.set(tenant, 0);
        this.taken.set(tenant, performance.now());
      }
      this.held.set(tenant, this.held.get(tenant)! + 1);
      return true;
    });
    if (!got) return { moved: true };
    try {
      if (r.op === "stop") {
        await local.stop(tenant);
        return { ok: true, result: null };
      }
      return { ok: true, result: await local[r.op as "call" | "visit"](tenant, r.method!, r.params, r.timeoutMs!) };
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      return { ok: false, status: e instanceof HttpError ? e.status : 500, message: (e as Error).message };
    } finally {
      const n = this.held.get(tenant);
      if (n) this.held.set(tenant, n - 1);
      if (r.op === "stop") await this.letGo(tenant);
    }
  }

  /** Gives a workspace's lease back once its worker stopped and nothing calls it. */
  private letGo(tenant: string): Promise<void> {
    if (this.o.local!.has(tenant) || (this.held.get(tenant) ?? 0) > 0) return Promise.resolve();
    return this.lane(tenant, async () => {
      if (this.o.local!.has(tenant) || (this.held.get(tenant) ?? 0) > 0) return;
      this.held.delete(tenant);
      this.taken.delete(tenant);
      await this.nodes.release(lease(tenant), this.id);
    });
  }

  /** Answers another replica. Null when the request isn't for this. */
  async handle(req: globalThis.Request, server: { timeout(req: globalThis.Request, s: number): void }): Promise<Response | null> {
    if (new URL(req.url).pathname !== REPLICA_PATH) return null;
    // Web replicas face the public and are never asked anything.
    if (req.method !== "POST" || !this.o.local) return new Response(null, { status: 404 });
    // The port answers before the database knows this server. A call meant for the one before it waits:
    // refused now, its sender would still find that one listed and give up instead of trying again.
    await this.replaced.promise;
    let id: string;
    let r: Request;
    try {
      const head = this.requests.head(req.headers.get(HEAD) ?? "");
      if (Number(req.headers.get("content-length")) !== head.size) throw new Error("it isn't as long as it says");
      id = head.id;
      r = this.requests.body(id, await req.text());
    } catch (e) {
      if (Date.now() - this.refused > 10_000) console.error(`[replicas] refused a request between replicas (${(e as Error).message}). It was for a server that ran here before, or not every replica has the same COREV_MASTER_KEY`);
      this.refused = Date.now();
      return new Response(null, { status: 401 });
    }
    server.timeout(req, 0);
    if (r.op === "events") return this.stream(id, req.signal);
    const reply: Reply = r.op === "restart" ? { ok: true, result: await this.o.local.restart(r.tenants) } : await this.here(String(r.tenant), r);
    return new Response(sealReply(this.key, id, reply));
  }

  /** This replica's events, one sealed line each, for a web replica. */
  private stream(id: string, gone: AbortSignal): Response {
    const { events } = this.o.local!;
    const text = new TextEncoder();
    let n = 0;
    let stop = () => {};
    return new Response(
      new ReadableStream({
        start: (out) => {
          const send = (m: unknown) => {
            try {
              out.enqueue(text.encode(`${sealReply(this.key, id, m, n++)}\n`));
            } catch {
              stop();
            }
          };
          const onEvent = (e: unknown) => send(e);
          const ping = setInterval(() => send(null), this.times.beat);
          stop = () => {
            clearInterval(ping);
            events.off("event", onEvent);
            try {
              out.close();
            } catch {}
          };
          events.on("event", onEvent);
          gone.addEventListener("abort", () => stop());
          send(null);
        },
        cancel: () => stop(),
      }),
    );
  }

  // ---------------------------------------------------------------- calling another replica

  private async send(node: NodeRow, r: Request, o: { timeoutMs: number; onLine?: (m: unknown) => void; abort?: AbortController }): Promise<Reply> {
    const { id, ...message } = sealRequest(this.key, node.id, r);
    const abort = o.abort ?? new AbortController();
    const timer = Number.isFinite(o.timeoutMs) ? setTimeout(() => abort.abort(), o.timeoutMs) : undefined;
    this.out.set(abort, node.id);
    let n = 0;
    try {
      const text = await post(`${node.url}${REPLICA_PATH}`, message, { signal: abort.signal, onLine: o.onLine && ((l) => o.onLine!(openReply<unknown>(this.key, id, l, n++))) });
      return o.onLine ? { ok: true, result: null } : openReply(this.key, id, text);
    } finally {
      clearTimeout(timer);
      this.out.delete(abort);
    }
  }

  /** The replica that runs a workspace, or the one to start it on. Null: none now, or its replica just died and its lease has yet to end. */
  private async place(tenant: string): Promise<NodeRow | null> {
    const holder = await this.nodes.holder(lease(tenant));
    if (holder) {
      const find = () => this.live.find((n) => n.id === holder) ?? null;
      const n = find();
      if (n) return n;
      await this.look();
      return find();
    }
    const free = () => this.live.filter((n) => n.role === "worker" && !n.draining);
    if (!free().length) await this.look();
    const pick = free();
    const counts = await this.nodes.held(pick.map((n) => n.id));
    return pick.sort((a, b) => counts.get(a.id)! - counts.get(b.id)!)[0] ?? null;
  }

  private async route<T>(tenant: string, r: Request): Promise<T> {
    if (this.o.vault.locked) throw new HttpError(423, "corev is locked");
    if (!(await this.o.control.tenant(tenant))) throw new HttpError(404, `no workspace "${tenant}"`);
    const timeoutMs = r.timeoutMs ?? 180_000;
    const until = Date.now() + Math.min(timeoutMs, this.times.wait);
    for (let i = 0; ; i++) {
      const node = await this.place(tenant);
      if (node) {
        let reply: Reply;
        try {
          reply = node.id === this.id ? await this.here(tenant, r) : await this.send(node, { ...r, tenant, timeoutMs }, { timeoutMs: timeoutMs + 10_000 });
        } catch (e) {
          // Another server started at that address: the database says so too, and it did nothing.
          const replaced = e instanceof Refused && (await this.look(), !this.live.some((n) => n.id === node.id));
          if (!(e instanceof NotSent) && !replaced) {
            console.error(`[replicas] ${node.url}:`, (e as Error).message);
            throw new HttpError(503, "the server that runs this workspace stopped answering: try again in a minute");
          }
          reply = { moved: true };
        }
        if (!("moved" in reply)) {
          if (reply.ok) return reply.result as T;
          throw new HttpError(reply.status, reply.message);
        }
      }
      if (Date.now() > until || this.closed) throw new HttpError(503, "no worker is free to run this workspace: try again in a minute");
      await Bun.sleep(Math.min(100 * 2 ** i, 1000));
    }
  }

  /** Keeps a web replica's stream of a worker replica's events open while that one lives. */
  private listen(node: NodeRow) {
    const abort = new AbortController();
    this.streams.set(node.id, abort);
    // Silent (no ping): the connection is dead though nobody closed it.
    let quiet = setTimeout(() => abort.abort(), this.times.silent);
    this.send(node, { op: "events" }, {
      timeoutMs: Infinity,
      abort,
      onLine: (m) => {
        clearTimeout(quiet);
        quiet = setTimeout(() => abort.abort(), this.times.silent);
        if (m) this.events.emit("event", m);
      },
    })
      .catch((e) => {
        if (!this.closed && !abort.signal.aborted && !(e instanceof NotSent)) console.error(`[replicas] events of ${node.url}:`, (e as Error).message);
      })
      .finally(() => {
        clearTimeout(quiet);
        // The next beat connects again if it's still there.
        this.streams.delete(node.id);
      });
  }

  // ---------------------------------------------------------------- what the rest of corev calls

  call<T = unknown>(tenant: string, method: string, params: unknown = {}, timeoutMs?: number): Promise<T> {
    return this.route<T>(tenant, { op: "call", method, params, timeoutMs });
  }

  visit<T = unknown>(tenant: string, method: string, params: unknown, timeoutMs: number): Promise<T> {
    return this.route<T>(tenant, { op: "visit", method, params, timeoutMs });
  }

  async stop(tenant: string) {
    const holder = await this.nodes.holder(lease(tenant));
    if (holder) await this.route(tenant, { op: "stop", timeoutMs: 30_000 });
  }

  /** On every worker replica. One that doesn't answer keeps its workers as they are. */
  async restart(tenants?: string[]) {
    await this.look();
    const all = await Promise.all(
      this.live.filter((n) => n.role === "worker").map(async (n) => {
        if (n.id === this.id) return this.o.local!.restart(tenants);
        const r = await this.send(n, { op: "restart", tenants }, { timeoutMs: 30_000 }).catch((e) => console.error(`[replicas] ${n.url}:`, (e as Error).message));
        return r && "ok" in r && r.ok ? (r.result as { stopped: string[]; waiting: string[] }) : null;
      }),
    );
    return { stopped: all.flatMap((r) => r?.stopped ?? []), waiting: all.flatMap((r) => r?.waiting ?? []) };
  }

  /** As each replica last said, so up to a beat old. */
  status() {
    return this.live.flatMap((n) => (n.data.workers ?? []).map((w) => ({ ...w, node: n.id })));
  }

  /** This replica's own workers, now. */
  own() {
    return this.o.local?.status() ?? [];
  }

  get jobs() {
    return this.status().reduce((n, w) => n + w.jobs, 0);
  }

  get busy() {
    return this.status().some((w) => w.jobs > 0 || w.inflight > 0);
  }

  /** The replicas heard from lately. */
  replicas() {
    return this.live.map(({ data, ...n }) => ({ ...n, workers: data.workers?.length ?? 0, jobs: (data.workers ?? []).reduce((a, w) => a + w.jobs, 0) }));
  }

  get drain() {
    return this.drainState;
  }

  /** For all replicas; kept in the database, so it lasts until someone turns it off. */
  async setDrain(on: boolean, by: string) {
    this.drainState = on ? (this.drainState ?? { since: Date.now(), by }) : null;
    await this.o.control.setSetting(DRAIN, this.drainState ?? undefined);
    return this.drainState;
  }

  /** Is this the replica that does a daily job? The first to ask keeps it for as long as it lives. */
  async sole(job: string): Promise<boolean> {
    const name = `job:${job}`;
    if (this.jobs_.has(name) && performance.now() - this.renewed < this.times.fence) return true;
    return this.nodes.take(name, this.id, this.times.lease);
  }

  useMetrics(m: Metrics) {
    this.o.local?.useMetrics(m);
  }

  /** Ready for traffic: it reached the database lately and isn't leaving. */
  get ready() {
    return this.joined && !this.leaving && !this.closed && performance.now() - this.renewed < this.times.fence;
  }

  // ---------------------------------------------------------------- leaving

  /**
   * A worker replica's graceful end: it takes no more work, hands over each workspace once the reviews
   * running in it finish, and stops waiting after `limitMs`. Reviews that still wait, or are cut off,
   * start again on the replica that takes the workspace.
   */
  async handOver(limitMs: number) {
    const local = this.o.local;
    if (!local || this.leaving) return;
    this.leaving = true;
    const until = Date.now() + limitMs;
    local.handOver();
    await this.tick();
    // Quiet twice in a row: a chat message about the review that just ended may still be on its way. People who
    // keep a page open call all the time, so without reviews it goes after a while anyway.
    let quiet = new Set<string>();
    const rested = new Map<string, number>();
    for (;;) {
      const idle = local.idle();
      const rest = local.resting();
      for (const t of rested.keys()) if (!rest.includes(t)) rested.delete(t);
      for (const t of rest) rested.set(t, rested.get(t) ?? Date.now());
      const go = rest.filter((t) => (idle.includes(t) && quiet.has(t)) || Date.now() - rested.get(t)! > REST_MS);
      await Promise.all(go.map(async (t) => {
        // A call that comes now waits for the next replica instead of starting it here again.
        this.handed.add(t);
        await local.stop(t);
        await within(this.letGo(t), 5000, "the database doesn't answer").catch(() => {});
      }));
      quiet = new Set(idle);
      if (!local.tenants().length || Date.now() > until || this.closed) return;
      await Bun.sleep(1000);
    }
  }

  async stopAll() {
    await this.o.local?.stopAll();
  }

  async close() {
    this.closed = true;
    this.leaving = true;
    for (const t of this.timers) clearInterval(t);
    for (const a of this.streams.values()) a.abort();
    // What people asked a moment ago may still be answered.
    for (const end = Date.now() + 10_000; this.out.size && Date.now() < end; ) await Bun.sleep(50);
    for (const a of this.out.keys()) a.abort();
    await this.o.local?.close();
    await within(this.nodes.leave(this.id), 5000, "the database doesn't answer").catch((e) => console.error("[replicas] leaving:", (e as Error).message));
  }
}

/** Gives up waiting after `ms`; what it waited for goes on by itself. */
export function within<T>(p: Promise<T>, ms: number, why: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(why)), ms)))]).finally(() => clearTimeout(timer));
}

/** This machine's first address other machines can reach, else null. */
export function ownAddress(): string | null {
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) return a.address;
  return null;
}
