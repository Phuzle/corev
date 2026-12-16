import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Capacity } from "../src/capacity";
import { createApp } from "../src/server";
import { ControlStore } from "../src/store/control";
import { Vault } from "../src/vault";
import { Supervisor } from "../src/worker/supervisor";

/**
 * A throwaway COREV_HOME. Every store, worker and path made after this call uses
 * it, so call it in beforeAll (not in a describe body, which runs at collection).
 */
export function tempHome(prefix = "corev-test-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  process.env.COREV_HOME = dir;
  // Windows can hold a file a moment after its last handle closes; the OS cleans temp anyway.
  return { dir, done: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) };
}

export const MAIN = join(import.meta.dir, "..", "src", "main.ts");
export const HOST = { host: "corev.localhost:4985" };
export const W = { ...HOST, "x-corev": "1", "content-type": "application/json" };

/** A full corev (stores, vault, workers) on a temp home, with an in-process app. */
export async function testInstance(opts: { workers?: number; idleMs?: number } = {}) {
  const control = await ControlStore.open();
  const vault = await Vault.open(control);
  const capacity = await Capacity.open(control, { workers: opts.workers ?? 4 });
  const sup = new Supervisor({ control, vault, capacity, idleMs: opts.idleMs, command: [process.execPath, MAIN] });
  const app = createApp({ port: 4985, publicPort: 4985, extraHosts: [] }, { control, vault, sup, capacity });
  return {
    control, vault, capacity, sup, app,
    async close() {
      await sup.close();
      control.close();
    },
  };
}
