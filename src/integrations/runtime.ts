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

export function contextFor(r: IntegrationRecord): IntegrationContext {
  const s = integrations();
  return {
    record: r,
    secret: (f) => s.secret(r.id, f),
    setStatus: (st: Omit<IntegrationStatus, "at">) => s.setStatus(r.id, st),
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
  const want = new Map(integrations().list().filter((r) => r.enabled && driverOf(r.kind)?.start).map((r) => [r.id, r]));
  for (const id of [...running.keys()]) {
    const r = want.get(id);
    if (!r || r.updated_at !== running.get(id)!.updated_at) await stop(id);
  }
  for (const r of want.values()) {
    if (running.has(r.id)) continue;
    const ctx = contextFor(r);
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
  for (const r of integrations().list()) if (!r.enabled && r.status.state !== "off") integrations().setStatus(r.id, { state: "off" });
}

/** For tests: stop every connection. */
export async function stopAllIntegrations() {
  for (const id of [...running.keys()]) await stop(id);
}
