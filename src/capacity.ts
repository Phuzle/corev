import { HttpError } from "./exec";
import { SETTINGS } from "./policy/registry";
import { coerce, type PolicyEntry } from "./policy/resolve";
import type { ControlStore } from "./store/control";

// Instance-wide capacity: how many tenant workers may be alive, how many model
// calls may be in flight, and how many sandboxed subprocesses may run at once.
// A flag or env var wins and locks the value; otherwise the dashboard sets it
// (stored as an instance policy) and changes apply live.

export type CapacityKind = "workers" | "concurrency" | "sandboxes";
export const CAPACITY_KINDS: CapacityKind[] = ["workers", "concurrency", "sandboxes"];
const ENV: Record<CapacityKind, string> = { workers: "COREV_WORKERS", concurrency: "COREV_CONCURRENCY", sandboxes: "COREV_SANDBOXES" };

/** A counting semaphore whose size can change while it's in use. */
export class Semaphore {
  private used = 0;
  private waiting: (() => void)[] = [];
  constructor(private size: number) {}

  get stats() {
    return { size: this.size, used: this.used, waiting: this.waiting.length };
  }

  resize(n: number) {
    this.size = n;
    this.drain();
  }

  acquire(): Promise<void> {
    if (this.used < this.size) {
      this.used++;
      return Promise.resolve();
    }
    return new Promise((r) => this.waiting.push(r));
  }

  release(n = 1) {
    this.used = Math.max(0, this.used - n);
    this.drain();
  }

  private drain() {
    while (this.used < this.size && this.waiting.length) {
      this.used++;
      this.waiting.shift()!();
    }
  }
}

export interface CapacityValue {
  value: number;
  /** "flag" and "env" lock the value in the dashboard. */
  source: "flag" | "env" | "dashboard" | "default";
}

export class Capacity {
  readonly model: Semaphore;
  readonly sandbox: Semaphore;
  private fixed: Partial<Record<CapacityKind, CapacityValue>> = {};
  private listeners: (() => void)[] = [];
  private replicas = 1;

  /** The instance policy layer as last read: get() and all() stay synchronous for the supervisor's hot paths. */
  private dashboard: Record<string, PolicyEntry> = {};

  /** Reads the dashboard's values from control.db, then builds the semaphores. */
  static async open(control: ControlStore, flags: Partial<Record<CapacityKind, number>> = {}): Promise<Capacity> {
    return new Capacity(control, flags, await control.policyLayer("instance"));
  }

  private constructor(
    private control: ControlStore,
    flags: Partial<Record<CapacityKind, number>>,
    dashboard: Record<string, PolicyEntry>,
  ) {
    this.dashboard = dashboard;
    for (const k of CAPACITY_KINDS) {
      if (flags[k] !== undefined) this.fixed[k] = { value: this.check(k, flags[k]), source: "flag" };
      else if (process.env[ENV[k]]) this.fixed[k] = { value: this.check(k, process.env[ENV[k]]), source: "env" };
    }
    this.model = new Semaphore(this.get("concurrency").value);
    this.sandbox = new Semaphore(this.get("sandboxes").value);
  }

  private check(k: CapacityKind, v: unknown): number {
    return coerce(SETTINGS[`capacity.${k}`], v) as number;
  }

  get(k: CapacityKind): CapacityValue {
    if (this.fixed[k]) return this.fixed[k]!;
    const e = this.dashboard[`capacity.${k}`];
    if (e) return { value: this.check(k, e.value), source: "dashboard" };
    return { value: SETTINGS[`capacity.${k}`].default as number, source: "default" };
  }

  all() {
    return Object.fromEntries(CAPACITY_KINDS.map((k) => [k, { ...this.get(k), locked_by: this.fixed[k] ? (this.fixed[k]!.source === "flag" ? `--${k}` : ENV[k]) : undefined }]));
  }

  /** From the dashboard. Refused when a flag or env var set it. */
  async set(k: CapacityKind, v: unknown, by: string) {
    if (this.fixed[k]) throw new HttpError(403, `${k} is set by ${this.fixed[k]!.source === "flag" ? `--${k}` : ENV[k]}; change it there`);
    const n = this.check(k, v);
    await this.control.setPolicy("instance", "", `capacity.${k}`, { value: n }, by);
    await this.apply();
  }

  /**
   * Re-reads values (after a change) and resizes the semaphores. `replicas` that run workers share the model
   * calls equally: with a single count they'd need the database for every call. Workers and sandboxes use a
   * replica's own memory and processor, so those are per replica.
   */
  async apply(replicas = this.replicas) {
    this.replicas = replicas;
    this.dashboard = await this.control.policyLayer("instance");
    this.model.resize(Math.max(1, Math.floor(this.get("concurrency").value / replicas)));
    this.sandbox.resize(this.get("sandboxes").value);
    for (const l of this.listeners) l();
  }

  onChange(fn: () => void) {
    this.listeners.push(fn);
  }

  stats() {
    return { model: this.model.stats, sandbox: this.sandbox.stats };
  }
}
