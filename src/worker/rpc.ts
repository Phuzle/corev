import { HttpError } from "../exec";
import type { DbConfig } from "../store/config";

// Messages between the main process and a tenant worker, over Bun's IPC channel.
// Both sides can call the other: main calls handlers in the worker; the worker
// asks main for capacity slots. Each side keeps its own request ids.

export type Msg =
  // dir: the tenant's own folder, the only path of corev's data a worker knows.
  // db: the tenant's PostgreSQL schema and login (src/store/roles.ts), or null for its SQLite file. Database
  // credentials come only this way, never in the worker's environment, which its git and gh inherit.
  // lease: one of several replicas; ms this worker may run before main renews it.
  | { t: "init"; tenant: string; dir: string; key: string; host_credentials: boolean; db?: DbConfig | null; lease?: number; leaving?: boolean }
  /** One of several replicas: the worker may go on for `ms` more, then it must stop. */
  | { t: "lease"; ms: number }
  /** Its replica is leaving: finish the reviews that run, begin no other. */
  | { t: "handover" }
  | { t: "ready"; pid: number }
  | { t: "req"; id: number; tenant: string; method: string; params: unknown }
  | { t: "res"; id: number; ok: true; result: unknown }
  | { t: "res"; id: number; ok: false; error: { status: number; message: string } }
  | { t: "evt"; name: string; data: unknown }
  | { t: "busy"; jobs: number }
  /** The worker's background duties (src/worker/background.ts); empty when it has none. */
  | { t: "bg"; reasons: string[] }
  /** Prometheus counters for main (src/metrics.ts): a review's end, an alert delivery attempt. */
  | { t: "metric"; kind: "review" | "alert"; data: unknown };

export type Handler = (params: any) => Promise<unknown> | unknown;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class Endpoint {
  private next = 1;
  private pending = new Map<number, Pending>();

  constructor(
    private send: (m: Msg) => void,
    private tenant: string,
    private handlers: Record<string, Handler> = {},
    private guard?: (m: Extract<Msg, { t: "req" }>) => void,
  ) {}

  setHandlers(h: Record<string, Handler>) {
    this.handlers = h;
  }

  get inflight() {
    return this.pending.size;
  }

  call<T = unknown>(method: string, params: unknown = {}, timeoutMs = 180_000): Promise<T> {
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HttpError(504, `${method} took longer than ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      try {
        this.send({ t: "req", id, tenant: this.tenant, method, params });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new HttpError(503, `worker unavailable: ${(e as Error).message}`));
      }
    });
  }

  /** Feeds an incoming message. Returns false for messages this endpoint doesn't handle. */
  async receive(m: Msg): Promise<boolean> {
    if (m.t === "res") {
      const p = this.pending.get(m.id);
      if (!p) return true;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.ok) p.resolve(m.result);
      else p.reject(new HttpError(m.error.status, m.error.message));
      return true;
    }
    if (m.t !== "req") return false;
    try {
      this.guard?.(m);
      const h = this.handlers[m.method];
      if (!h) throw new HttpError(404, `no method ${m.method}`);
      const result = await h(m.params);
      this.send({ t: "res", id: m.id, ok: true, result: result ?? null });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      const message = e instanceof HttpError ? e.message : `${(e as Error).name}: ${(e as Error).message}`;
      if (!(e instanceof HttpError)) console.error(e);
      try {
        this.send({ t: "res", id: m.id, ok: false, error: { status, message } });
      } catch {}
    }
    return true;
  }

  /** Rejects everything in flight (the other side went away). */
  failAll(why: string) {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new HttpError(503, why));
      this.pending.delete(id);
    }
  }
}
