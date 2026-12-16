import { holdBackground } from "../worker/background";
import { tenant } from "../worker/context";
import { driverOf } from "./registry";
import { IntegrationStore } from "./store";
import type { IntegrationContext, IntegrationHandle, IntegrationRecord, IntegrationStatus } from "./types";

// Long-lived connections (chat sockets) in the tenant worker: one per enabled record whose
// driver has `start`. `sync()` runs when the worker starts and after every change, and
// restarts a connection whose record changed. While any runs, the worker keeps running.

const running = new Map<string, { updated_at: number; handle: Promise<IntegrationHandle | null> }>();

export const integrations = () => new IntegrationStore(tenant().store);

// Status writes of one record, in the order drivers report them (sockets report from events).
const statusChains = new Map<string, Promise<void>>();

/** A driver's view of a record: its secrets read once here, status writes queued in order. */
export async function contextFor(r: IntegrationRecord): Promise<IntegrationContext> {
  const s = integrations();
  const secrets = new Map<string, string>();
  for (const f of r.secrets) {
    const v = await s.secret(r.id, f);
    if (v !== undefined) secrets.set(f, v);
  }
  return {
    record: r,
    secret: (f) => secrets.get(f),
    setStatus: (st: Omit<IntegrationStatus, "at">) => {
      const next = (statusChains.get(r.id) ?? Promise.resolve())
        .then(() => s.setStatus(r.id, st))
        .catch((e) => console.error(`[integrations] ${r.id}: saving status:`, (e as Error).message));
      statusChains.set(r.id, next);
      void next.then(() => {
        if (statusChains.get(r.id) === next) statusChains.delete(r.id);
      });
    },
  };
}

async function stop(id: string) {
  const cur = running.get(id);
  running.delete(id);
  holdBackground(`integration:${id}`, false);
  const h = await cur?.handle.catch(() => null);
  await Promise.resolve(h?.stop()).catch((e) => console.error(`[integrations] stopping ${id}:`, (e as Error).message));
}

export async function syncIntegrations(): Promise<void> {
  const want = new Map((await integrations().list()).filter((r) => r.enabled && driverOf(r.kind)?.start).map((r) => [r.id, r]));
  for (const id of [...running.keys()]) {
    const r = want.get(id);
    if (!r || r.updated_at !== running.get(id)!.updated_at) await stop(id);
  }
  for (const r of want.values()) {
    if (running.has(r.id)) continue;
    const ctx = await contextFor(r);
    holdBackground(`integration:${r.id}`, true);
    ctx.setStatus({ state: "connecting" });
    const handle = Promise.resolve()
      .then(() => driverOf(r.kind)!.start!(ctx))
      .catch((e) => {
        ctx.setStatus({ state: "error", detail: (e as Error).message });
        return null;
      });
    running.set(r.id, { updated_at: r.updated_at, handle });
  }
  // Records that are off (or have no connection) show as off unless a test said otherwise.
  for (const r of await integrations().list()) if (!r.enabled && r.status.state !== "off") await integrations().setStatus(r.id, { state: "off" });
}

/** For tests: stop every connection. */
export async function stopAllIntegrations() {
  for (const id of [...running.keys()]) await stop(id);
}
