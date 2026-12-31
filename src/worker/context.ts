import { Semaphore } from "../capacity";
import { HttpError } from "../exec";
import { gates } from "../gates";
import { type Layer, resolve } from "../policy/resolve";
import type { TenantStore } from "../store/tenant";
import type { Endpoint } from "./rpc";
import { currentWho } from "../auth/worker";

// The one tenant this worker process serves. Code that needs tenant data asks
// for it here; in the main process (or any other) there is none, so tenant
// code can't run there by mistake.

export interface TenantContext {
  id: string;
  store: TenantStore;
  hostCredentials: boolean;
  main: Endpoint;
  emit(name: string, data: unknown): void;
  setBusy(jobs: number): void;
  /** corev runs on several replicas (src/cluster/): unfinished reviews are stored, so another one can take them over. */
  replicated?: boolean;
  /** Throws once this worker's time is up: another replica may be running the workspace. */
  current?(): void;
  /** One of several replicas: ends this worker, so the next one resumes its reviews from what is stored. */
  giveUp?(why: string): void;
  /** Reports a metric to main (src/metrics.ts). Optional so tests can build a context without it. */
  metric?(kind: "review" | "alert", data: unknown): void;
}

let ctx: TenantContext | null = null;

export function tenant(): TenantContext {
  if (!ctx) throw new HttpError(500, "tenant data is only available inside a tenant worker");
  return ctx;
}

export const inWorker = () => !!ctx;

/** Tests: forget the tenant setTenant installed, so later suites in the same process aren't "in a worker". */
export function clearTenant() {
  ctx = null;
}

/** Throws unless `id` is this worker's tenant. A second check behind main's routing. */
export function assertTenant(id: string) {
  if (tenant().id !== id) {
    // Refused at once; the audit row follows.
    ctx!.store.audit({ actor: "system", action: "isolation.rejected", target: id }).catch((e) => console.error("[audit]", (e as Error).message));
    throw new HttpError(404, `no workspace "${id}"`);
  }
}

/**
 * Policy layers from the instance (asked of main), this tenant, the acting member's teams
 * (Enterprise, in the order main gives them) and the repo.
 */
export async function policyLayers(repo?: string, run: Layer["entries"] = {}): Promise<Layer[]> {
  const c = tenant();
  const upper = await c.main.call<Layer[]>("policy.upper", {});
  const layers: Layer[] = [...upper, { name: "tenant", entries: await c.store.policyLayer("tenant") }];
  for (const team of teamLayers()) layers.push({ name: "team", scope: team, entries: await c.store.policyLayer("team", team) });
  if (repo) layers.push({ name: "repo", scope: repo, entries: await c.store.policyLayer("repo", repo) });
  layers.push({ name: "run", entries: run });
  return layers;
}

/** The acting member's team ids (a token's "tenant:<id>" marker isn't a team). */
const teamLayers = () => (currentWho()?.teams ?? []).filter((t) => !t.startsWith("tenant:"));

export async function policy<T>(key: string, repo?: string): Promise<T> {
  return resolve<T>(await policyLayers(repo), key).value;
}

/**
 * Installs this worker's tenant and its capacity gates: each subprocess and model
 * call takes a per-tenant slot here, then an instance-wide slot from main.
 */
export function setTenant(c: TenantContext) {
  ctx = c;
  const local = { model: new Semaphore(8), sandbox: new Semaphore(4) };
  const refreshLimits = async () => {
    try {
      const layers = await policyLayers();
      local.model.resize(resolve<number>(layers, "limits.concurrent_model_calls").value);
      local.sandbox.resize(resolve<number>(layers, "limits.concurrent_sandboxes").value);
    } catch {}
  };
  void refreshLimits();
  setInterval(refreshLimits, 60_000).unref();

  const gate = (kind: "model" | "sandbox") => async <T>(fn: () => Promise<T>): Promise<T> => {
    await local[kind].acquire();
    try {
      await c.main.call("slot.acquire", { kind }, 30 * 60_000);
      try {
        return await fn();
      } finally {
        c.main.call("slot.release", { kind }).catch(() => {});
      }
    } finally {
      local[kind].release();
    }
  };
  gates.model = gate("model");
  gates.sandbox = gate("sandbox");
}
