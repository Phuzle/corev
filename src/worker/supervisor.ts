import { hostMembers } from "../auth/members";
import { enterprise } from "../edition-ext";
import { chatMainHandlers } from "../integrations/chat/main";
import type { Subprocess } from "bun";
import { EventEmitter } from "node:events";
import type { Capacity } from "../capacity";
import type { AlertMetric, Metrics, ReviewMetric } from "../metrics";
import { HttpError } from "../exec";
import { paths, safeId } from "../paths";
import type { Layer } from "../policy/resolve";
import { PriceSource } from "../prices/source";
import { selfBinaryGuard, selfCommand, userHome } from "../self";
import type { DbConfig } from "../store/config";
import type { ControlStore } from "../store/control";
import { workerDbConfig } from "../store/roles";
import type { Vault } from "../vault";
import { Endpoint, type Msg } from "./rpc";
import { sandboxEnv, tenantHome } from "./sandbox";

// The main process's side of tenant isolation. One worker process per tenant,
// started on demand, stopped when idle, capped at `capacity.workers` alive at
// once (idle ones make room first; otherwise callers wait their turn).

interface WorkerHandle {
  tenant: string;
  proc: Subprocess;
  /** Background duties the worker reported; while any, it isn't stopped for being idle. */
  background: string[];
  ep: Endpoint;
  ready: Promise<void>;
  jobs: number;
  lastUsed: number;
  /** Calls so far. */
  calls: number;
  held: { model: number; sandbox: number };
  dead: boolean;
  startedAt: number;
}

export interface SupervisorOptions {
  control: ControlStore;
  vault: Vault;
  capacity: Capacity;
  idleMs?: number;
  /** Overrides how workers start (tests). */
  command?: string[];
  /** Prometheus metrics (src/metrics.ts): worker starts, restarts and what workers report. */
  metrics?: Metrics;
  /** One of several replicas (src/cluster/), which decides what runs here. */
  replica?: {
    /** Longest a worker runs without a renewal. */
    leaseMs: number;
    /** Draining is for all replicas: read when asked. */
    draining(): Promise<boolean>;
  };
}

export interface Replica {
  id: string;
  role: string;
  url: string;
  version: string;
  started_at: number;
  silent_ms: number;
  draining: boolean;
  workers: number;
  jobs: number;
}

/** What the rest of corev uses: this process's workers (Supervisor), or all replicas' (Cluster in src/cluster/). */
export interface Workers extends Pick<Supervisor, "events" | "call" | "visit" | "status" | "useMetrics" | "drain" | "jobs" | "busy" | "restart" | "stop" | "stopAll" | "close"> {
  setDrain(on: boolean, by: string): Promise<DrainState | null> | DrainState | null;
  /** This process's own workers (status() has every replica's). */
  own(): ReturnType<Supervisor["status"]>;
  /** The servers corev runs on, when there are several. */
  replicas(): Replica[];
  /** Should this process do a job that must run once, however many replicas there are? */
  sole(job: string): Promise<boolean>;
}

/** Draining: no new reviews start in any workspace; running and queued ones finish. */
export interface DrainState {
  since: number;
  by: string;
}

/** Longest a worker's start waits for its database: a big migration goes on without it, and a later start finds it done. */
const DB_READY_MS = 120_000;

export class Supervisor implements Workers {
  readonly events = new EventEmitter();
  private workers = new Map<string, WorkerHandle>();
  private starting = new Map<string, Promise<WorkerHandle>>();
  private waiters: (() => void)[] = [];
  private sweep: ReturnType<typeof setInterval>;
  private idleMs: number;
  private drainState: DrainState | null = null;
  /** Workers to stop once their reviews finish (a graceful restart; the next call starts them again). */
  private restartWhenIdle = new Set<string>();
  private checkBinary: (() => void) | null;

  private prices: PriceSource;

  constructor(private o: SupervisorOptions) {
    this.prices = new PriceSource(o.control);
    this.checkBinary = o.command ? null : selfBinaryGuard();
    this.idleMs = o.idleMs ?? 15 * 60_000;
    this.sweep = setInterval(() => this.stopIdle(), Math.min(60_000, this.idleMs)).unref();
    // After a restart: start the workers that have background duties (polling, chat bots).
    this.reviveSoon = setTimeout(() => void this.revive(), 3_000).unref();
    if (o.replica) this.leaseEnds = performance.now() + o.replica.leaseMs;
    this.events.setMaxListeners(1000);
    o.capacity.onChange(() => this.wake());
  }

  /** Calls `method` in the tenant's worker, starting it if needed. */
  async call<T = unknown>(tenant: string, method: string, params: unknown = {}, timeoutMs?: number): Promise<T> {
    if (!await this.o.control.tenant(tenant)) throw new HttpError(404, `no workspace "${tenant}"`);
    const w = await this.get(tenant);
    w.lastUsed = Date.now();
    w.calls++;
    try {
      return await w.ep.call<T>(method, params, timeoutMs);
    } finally {
      w.lastUsed = Date.now();
      if (this.isIdle(w)) this.idleNow(w);
    }
  }

  /** A call from corev itself, not a person: a worker started just for it stops again instead of holding a slot. */
  async visit<T = unknown>(tenant: string, method: string, params: unknown, timeoutMs: number): Promise<T> {
    const was = this.workers.has(tenant) || this.starting.has(tenant);
    const r = await this.call<T>(tenant, method, params, timeoutMs);
    const w = this.workers.get(tenant);
    // Someone else called it meanwhile: it may still be posting what their review found. The idle timer stops it later.
    if (!was && w?.calls === 1 && this.isIdle(w) && !w.background.length) await this.stop(tenant);
    return r;
  }

  status() {
    return [...this.workers.values()].map((w) => ({
      tenant: w.tenant, pid: w.proc.pid, jobs: w.jobs, inflight: w.ep.inflight, held: w.held,
      started: w.startedAt, last_used: w.lastUsed, background: w.background, restart_pending: this.restartWhenIdle.has(w.tenant),
    }));
  }

  /** Where worker starts, restarts and reports go (src/metrics.ts); set by createApp. */
  useMetrics(m: Metrics) {
    this.o.metrics = m;
  }

  /** Draining (System → Maintenance): new reviews are refused until it's turned off or corev restarts. */
  get drain(): DrainState | null {
    return this.drainState;
  }

  setDrain(on: boolean, by: string) {
    this.drainState = on ? (this.drainState ?? { since: Date.now(), by }) : null;
    return this.drainState;
  }

  /** Reviews the live workers hold (queued or running). */
  get jobs() {
    return [...this.workers.values()].reduce((n, w) => n + w.jobs, 0);
  }

  /**
   * Restarts workers without cutting reviews short: idle ones stop now, busy ones once their
   * reviews finish. Each starts again on its next call (or by itself when it has background duties).
   */
  async restart(tenants?: string[]) {
    const pick = [...this.workers.values()].filter((w) => !tenants || tenants.includes(w.tenant));
    const stopped: string[] = [];
    const waiting: string[] = [];
    await Promise.all(
      pick.map(async (w) => {
        if (this.isIdle(w)) {
          stopped.push(w.tenant);
          await this.stop(w.tenant);
        } else {
          waiting.push(w.tenant);
          this.restartWhenIdle.add(w.tenant);
        }
      }),
    );
    if (stopped.length) setTimeout(() => void this.revive(), 1000).unref();
    return { stopped, waiting };
  }

  /** A worker just went idle: stop it if a restart waits on it, and let waiting callers in. */
  private idleNow(w: WorkerHandle) {
    if (this.restartWhenIdle.has(w.tenant) && !w.dead) {
      this.restartWhenIdle.delete(w.tenant);
      void this.stop(w.tenant).then(() => this.revive());
    }
    this.wake();
  }

  /** Stops a tenant's worker (after a settings change that needs a fresh environment, or a delete). */
  async stop(tenant: string) {
    // Still preparing its database: let it get to a worker that can be stopped.
    const pending = this.starting.get(tenant);
    if (pending && !this.workers.has(tenant)) await Promise.race([pending.catch(() => {}), Bun.sleep(10_000)]);
    const w = this.workers.get(tenant);
    if (!w) return;
    this.workers.delete(tenant);
    this.restartWhenIdle.delete(tenant);
    w.dead = true;
    this.end(w.proc);
    await Promise.race([w.proc.exited, Bun.sleep(5000)]);
    this.cleanup(w, "stopped");
  }

  async stopAll() {
    await Promise.all([...new Set([...this.workers.keys(), ...this.starting.keys()])].map((t) => this.stop(t)));
  }

  async sole() {
    return true;
  }

  own() {
    return this.status();
  }

  replicas() {
    return [];
  }

  // ---- as one of several replicas (src/cluster/)

  private leaseEnds = 0;
  private handingOver = false;

  /** Workspaces with a worker here, or one on its way. */
  tenants(): string[] {
    return [...new Set([...this.workers.keys(), ...this.starting.keys()])];
  }

  has(tenant: string) {
    return this.workers.has(tenant) || this.starting.has(tenant);
  }

  idle(): string[] {
    return [...this.workers.values()].filter((w) => this.isIdle(w)).map((w) => w.tenant);
  }

  /** Workspaces whose worker has no reviews, though calls may be under way. */
  resting(): string[] {
    return [...this.workers.values()].filter((w) => w.jobs === 0).map((w) => w.tenant);
  }

  /** Every worker may go on for `ms` more. */
  renew(ms: number) {
    this.leaseEnds = performance.now() + ms;
    for (const w of this.workers.values()) if (!w.dead) this.tell(w, { t: "lease", ms });
  }

  /** Workers finish the reviews they run and begin no other. */
  handOver() {
    this.handingOver = true;
    for (const w of this.workers.values()) if (!w.dead) this.tell(w, { t: "handover" });
  }

  /** At once, without waiting for what it does: its workspace may be running elsewhere. */
  async kill(tenant: string) {
    this.workers.get(tenant)?.proc.kill("SIGKILL");
    await this.stop(tenant);
  }

  /** One of several replicas' workers ignores SIGTERM (src/worker/main.ts). */
  private end(proc: { kill(signal?: NodeJS.Signals): void }) {
    proc.kill(this.o.replica ? "SIGKILL" : undefined);
  }

  private tell(w: WorkerHandle, m: Msg) {
    try {
      w.proc.send(m);
    } catch {} // it just exited
  }

  get busy() {
    return [...this.workers.values()].some((w) => !this.isIdle(w));
  }

  async close() {
    this.closed = true;
    clearInterval(this.sweep);
    clearTimeout(this.reviveSoon);
    await this.stopAll();
  }

  private isIdle(w: WorkerHandle) {
    return w.jobs === 0 && w.ep.inflight === 0;
  }

  /**
   * Starts the workers of tenants that had background duties (polling, chat bots) and
   * aren't running: after a restart of corev, or after an eviction at the worker cap.
   * Skipped while the vault is locked, and never past the cap.
   */
  async revive() {
    if (this.reviving || this.closed || this.o.replica) return;
    this.reviving = true;
    try {
      for (const t of await this.o.control.tenants()) {
        if (this.workers.has(t.id) || this.starting.has(t.id)) continue;
        const want = await this.o.control.getSetting<string[]>(`background.${t.id}`);
        if (!want?.length) continue;
        if (this.workers.size + this.starting.size >= this.o.capacity.get("workers").value) return;
        try {
          await this.call(t.id, "worker.ping", { actor: "system" }, 30_000);
        } catch {
          // Locked vault (423) or a worker that fails to start: try again on the next sweep.
          return;
        }
      }
    } catch (e) {
      // A closed control database (shutdown) or similar: nothing to revive now.
      if (!this.closed) console.error("[supervisor] revive:", (e as Error).message);
    } finally {
      this.reviving = false;
    }
  }
  private reviving = false;
  private closed = false;
  private reviveSoon: ReturnType<typeof setTimeout>;

  /** In order: an older list written last would hide a waiting review from the other replicas. */
  private saveBackground(tenant: string, reasons: string[]): Promise<void> {
    const p = (this.saving.get(tenant) ?? Promise.resolve()).catch(() => {}).then(() => this.o.control.setSetting(`background.${tenant}`, reasons));
    this.saving.set(tenant, p);
    void p.catch(() => {}).then(() => {
      if (this.saving.get(tenant) === p) this.saving.delete(tenant);
    });
    return p;
  }
  private saving = new Map<string, Promise<void>>();

  private wake() {
    const ws = this.waiters.splice(0);
    for (const f of ws) f();
  }

  private stopIdle() {
    const now = Date.now();
    for (const w of this.workers.values()) if (this.isIdle(w) && !w.background.length && now - w.lastUsed > this.idleMs) void this.stop(w.tenant);
    void this.revive();
  }

  private async get(tenant: string): Promise<WorkerHandle> {
    for (;;) {
      const live = this.workers.get(tenant);
      if (live && !live.dead) {
        await live.ready;
        return live;
      }
      const pending = this.starting.get(tenant);
      if (pending) return pending;
      if (this.workers.size + this.starting.size < this.o.capacity.get("workers").value) break;
      // At the cap: stop the least recently used idle worker, or wait for one to free up.
      // Workers with background duties go last; revive() brings them back when there's room.
      const idle = [...this.workers.values()].filter((w) => this.isIdle(w)).sort((a, b) => Number(a.background.length > 0) - Number(b.background.length > 0) || a.lastUsed - b.lastUsed)[0];
      if (idle) {
        await this.stop(idle.tenant);
        continue;
      }
      await new Promise<void>((r) => {
        this.waiters.push(r);
        setTimeout(r, 2000); // re-check: a worker may finish its jobs without a call ending
      });
    }
    const p = this.spawn(tenant).finally(() => this.starting.delete(tenant));
    this.starting.set(tenant, p);
    return p;
  }

  private async spawn(tenant: string): Promise<WorkerHandle> {
    safeId(tenant);
    const t = await this.o.control.tenant(tenant);
    if (!t) throw new HttpError(404, `no such workspace "${tenant}"`);
    const key = await this.o.vault.tenantKey(tenant); // throws 423 while locked
    this.checkBinary?.();
    let db: DbConfig | null;
    try {
      // A copy of the key: past the deadline the work goes on without anyone waiting for it.
      const dek = Buffer.from(key);
      const work = workerDbConfig(this.o.control, tenant, dek).finally(() => dek.fill(0));
      db = await Promise.race([work, Bun.sleep(DB_READY_MS).then(() => Promise.reject(new Error(`not ready after ${DB_READY_MS / 1000} seconds`)))]);
      if (this.closed) throw new Error("corev is stopping");
    } catch (e) {
      key.fill(0);
      // The message can name the database server: it's for the log, not for whoever made the request.
      console.error(`[supervisor] ${tenant}: preparing its database:`, (e as Error).message);
      throw new HttpError(503, "corev can't open this workspace's database; its log says why");
    }
    const env = sandboxEnv(tenant, { hostCredentials: t.host_credentials });
    env.COREV_USER_HOME = userHome();
    let w!: WorkerHandle;
    let onReady!: () => void;
    let onFail!: (e: Error) => void;
    const ready = new Promise<void>((res, rej) => {
      onReady = res;
      onFail = rej;
    });
    const proc = Bun.spawn([...(this.o.command ?? selfCommand()), "worker", `--tenant=${tenant}`], {
      env,
      cwd: tenantHome(tenant),
      stdio: ["ignore", "inherit", "inherit"],
      ipc: (m: Msg) => {
        if (m.t === "ready") onReady();
        else if (m.t === "busy") {
          w.jobs = m.jobs;
          if (this.isIdle(w)) this.idleNow(w);
        } else if (m.t === "bg") {
          w.background = m.reasons;
          // Remembered so the worker comes back after a restart; a lost write only means it waits for its first request.
          this.saveBackground(tenant, m.reasons).catch((e) => console.error(`[supervisor] ${tenant}: saving background duties:`, (e as Error).message));
        } else if (m.t === "evt") {
          this.o.metrics?.onEvent(tenant, m.name, m.data);
          this.events.emit("event", { tenant, name: m.name, data: m.data });
        } else if (m.t === "metric") {
          if (m.kind === "review") this.o.metrics?.onReview(tenant, m.data as ReviewMetric);
          else if (m.kind === "alert") this.o.metrics?.onAlert(tenant, m.data as AlertMetric);
        } else void w.ep.receive(m);
      },
    });
    w = {
      tenant, proc, ready, jobs: 0, background: [], lastUsed: Date.now(), calls: 0, startedAt: Date.now(), held: { model: 0, sandbox: 0 }, dead: false,
      ep: new Endpoint((m) => proc.send(m), tenant, this.mainHandlers(() => w), (req) => {
        if (req.tenant !== tenant) throw new HttpError(403, "a worker may only speak for its own tenant");
      }),
    };
    this.workers.set(tenant, w);
    void proc.exited.then(async (code) => {
      if (this.workers.get(tenant) === w) this.workers.delete(tenant);
      if (!w.dead) {
        w.dead = true;
        this.o.metrics?.workerCrashes.inc();
        this.o.control.audit({ tenant, actor: "system", action: "worker.exited", detail: { code } }).catch((e) => console.error("[supervisor] audit:", (e as Error).message));
        this.events.emit("event", { tenant, name: "worker.exited", data: { code } });
      }
      onFail(new HttpError(503, `the ${tenant} worker exited (${code})`));
      this.cleanup(w, `the ${tenant} worker exited`);
    });
    this.o.metrics?.workerStarts.inc();
    proc.send({ t: "init", tenant, dir: paths.tenant(tenant), key: key.toString("base64"), host_credentials: t.host_credentials, db, ...(this.o.replica ? { lease: Math.max(1, this.leaseEnds - performance.now()), leaving: this.handingOver } : {}) } satisfies Msg);
    key.fill(0);
    const timer = setTimeout(() => onFail(new HttpError(503, `the ${tenant} worker didn't start`)), 20_000);
    try {
      await ready;
    } catch (e) {
      w.dead = true;
      this.end(proc);
      this.workers.delete(tenant);
      throw e;
    } finally {
      clearTimeout(timer);
    }
    return w;
  }

  private cleanup(w: WorkerHandle, why: string) {
    w.ep.failAll(why);
    this.o.metrics?.onEvent(w.tenant, "worker.exited", {});
    this.o.capacity.model.release(w.held.model);
    this.o.capacity.sandbox.release(w.held.sandbox);
    w.held = { model: 0, sandbox: 0 };
    this.wake();
  }

  /** What a worker may ask of main: capacity slots and the policy layers above it. */
  private mainHandlers(self: () => WorkerHandle) {
    const sem = (kind: unknown) => {
      if (kind === "model") return { s: this.o.capacity.model, k: "model" as const };
      if (kind === "sandbox") return { s: this.o.capacity.sandbox, k: "sandbox" as const };
      throw new HttpError(400, "unknown slot kind");
    };
    return {
      "slot.acquire": async (p: any) => {
        const { s, k } = sem(p.kind);
        await s.acquire();
        const w = self();
        if (w.dead) {
          s.release();
          throw new HttpError(503, "worker stopped");
        }
        w.held[k]++;
        return { ok: true };
      },
      "slot.release": (p: any) => {
        const { s, k } = sem(p.kind);
        const w = self();
        if (w.held[k] > 0) {
          w.held[k]--;
          s.release();
        }
        return { ok: true };
      },
      /** Asked before each review starts (src/review.ts startReview). */
      "system.draining": () => (this.o.replica ? this.o.replica.draining() : this.drainState !== null),
      /** Saved before a review's start is answered, so another replica finds it if this one dies (src/review.ts). */
      "background.save": async (p: any) => {
        const reasons = (Array.isArray(p.reasons) ? p.reasons : []).map(String);
        self().background = reasons;
        await this.saveBackground(self().tenant, reasons);
        return { ok: true };
      },
      /** OpenRouter's price list, one copy for the instance (src/prices/). */
      "prices.list": () => this.prices.get(),
      "prices.refresh": () => this.prices.refresh(),
      "policy.upper": async (): Promise<Layer[]> => [{ name: "instance", entries: await this.o.control.policyLayer("instance") }],
      /** Enterprise: the org's members by host login, for comment commands (src/auth/hosts.ts). */
      "members.hosts": () => hostMembers(this.o.control, self().tenant),
      // M7: chat users → members, chat account links (src/integrations/chat/main.ts).
      ...chatMainHandlers(this.o.control, () => self().tenant),
      // Enterprise: instance-wide skill sources (src/enterprise/instance/skill-sources.ts).
      ...(enterprise()?.mainHandlers(this.o.control, this.o.vault, () => self().tenant) ?? {}),
    };
  }
}
