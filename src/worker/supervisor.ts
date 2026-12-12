import { hostMembers } from "../auth/members";
import type { Subprocess } from "bun";
import { EventEmitter } from "node:events";
import type { Capacity } from "../capacity";
import { HttpError } from "../exec";
import { safeId } from "../paths";
import type { Layer } from "../policy/resolve";
import { selfCommand, userHome } from "../self";
import type { ControlStore } from "../store/control";
import type { Vault } from "../vault";
import { Endpoint, type Msg } from "./rpc";
import { sandboxEnv, tenantHome } from "./sandbox";

// The main process's side of tenant isolation. One worker process per tenant,
// started on demand, stopped when idle, capped at `capacity.workers` alive at
// once (idle ones make room first; otherwise callers wait their turn).

interface WorkerHandle {
  tenant: string;
  proc: Subprocess;
  ep: Endpoint;
  ready: Promise<void>;
  jobs: number;
  lastUsed: number;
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
}

export class Supervisor {
  readonly events = new EventEmitter();
  private workers = new Map<string, WorkerHandle>();
  private starting = new Map<string, Promise<WorkerHandle>>();
  private waiters: (() => void)[] = [];
  private sweep: ReturnType<typeof setInterval>;
  private idleMs: number;

  constructor(private o: SupervisorOptions) {
    this.idleMs = o.idleMs ?? 15 * 60_000;
    this.sweep = setInterval(() => this.stopIdle(), Math.min(60_000, this.idleMs)).unref();
    this.events.setMaxListeners(1000);
    o.capacity.onChange(() => this.wake());
  }

  /** Calls `method` in the tenant's worker, starting it if needed. */
  async call<T = unknown>(tenant: string, method: string, params: unknown = {}, timeoutMs?: number): Promise<T> {
    if (!this.o.control.tenant(tenant)) throw new HttpError(404, `no workspace "${tenant}"`);
    const w = await this.get(tenant);
    w.lastUsed = Date.now();
    try {
      return await w.ep.call<T>(method, params, timeoutMs);
    } finally {
      w.lastUsed = Date.now();
      if (this.isIdle(w)) this.wake();
    }
  }

  status() {
    return [...this.workers.values()].map((w) => ({
      tenant: w.tenant, pid: w.proc.pid, jobs: w.jobs, inflight: w.ep.inflight, held: w.held,
      started: w.startedAt, last_used: w.lastUsed,
    }));
  }

  /** Stops a tenant's worker (after a settings change that needs a fresh environment, or a delete). */
  async stop(tenant: string) {
    const w = this.workers.get(tenant);
    if (!w) return;
    this.workers.delete(tenant);
    w.dead = true;
    w.proc.kill();
    await Promise.race([w.proc.exited, Bun.sleep(5000)]);
    this.cleanup(w, "stopped");
  }

  async stopAll() {
    await Promise.all([...this.workers.keys()].map((t) => this.stop(t)));
  }

  get busy() {
    return [...this.workers.values()].some((w) => !this.isIdle(w));
  }

  async close() {
    clearInterval(this.sweep);
    await this.stopAll();
  }

  private isIdle(w: WorkerHandle) {
    return w.jobs === 0 && w.ep.inflight === 0;
  }

  private wake() {
    const ws = this.waiters.splice(0);
    for (const f of ws) f();
  }

  private stopIdle() {
    const now = Date.now();
    for (const w of this.workers.values()) if (this.isIdle(w) && now - w.lastUsed > this.idleMs) void this.stop(w.tenant);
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
      const idle = [...this.workers.values()].filter((w) => this.isIdle(w)).sort((a, b) => a.lastUsed - b.lastUsed)[0];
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
    const t = this.o.control.tenant(tenant)!;
    const key = this.o.vault.tenantKey(tenant); // throws 423 while locked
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
          if (this.isIdle(w)) this.wake();
        } else if (m.t === "evt") this.events.emit("event", { tenant, name: m.name, data: m.data });
        else void w.ep.receive(m);
      },
    });
    w = {
      tenant, proc, ready, jobs: 0, lastUsed: Date.now(), startedAt: Date.now(), held: { model: 0, sandbox: 0 }, dead: false,
      ep: new Endpoint((m) => proc.send(m), tenant, this.mainHandlers(() => w), (req) => {
        if (req.tenant !== tenant) throw new HttpError(403, "a worker may only speak for its own tenant");
      }),
    };
    this.workers.set(tenant, w);
    void proc.exited.then((code) => {
      if (this.workers.get(tenant) === w) this.workers.delete(tenant);
      if (!w.dead) {
        w.dead = true;
        this.o.control.audit({ tenant, actor: "system", action: "worker.exited", detail: { code } });
        this.events.emit("event", { tenant, name: "worker.exited", data: { code } });
      }
      onFail(new HttpError(503, `the ${tenant} worker exited (${code})`));
      this.cleanup(w, `the ${tenant} worker exited`);
    });
    proc.send({ t: "init", tenant, key: key.toString("base64"), host_credentials: t.host_credentials } satisfies Msg);
    key.fill(0);
    const timer = setTimeout(() => onFail(new HttpError(503, `the ${tenant} worker didn't start`)), 20_000);
    try {
      await ready;
    } catch (e) {
      w.dead = true;
      proc.kill();
      this.workers.delete(tenant);
      throw e;
    } finally {
      clearTimeout(timer);
    }
    return w;
  }

  private cleanup(w: WorkerHandle, why: string) {
    w.ep.failAll(why);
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
      "policy.upper": (): Layer[] => [{ name: "instance", entries: this.o.control.policyLayer("instance") }],
      /** Enterprise: the org's members by host login, for comment commands (src/auth/hosts.ts). */
      "members.hosts": () => hostMembers(this.o.control, self().tenant),
    };
  }
}
