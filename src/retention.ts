import { resolve } from "./policy/resolve";
import type { ControlStore } from "./store/control";
import type { Vault } from "./vault";
import { cutoffOf, type Pruned, pruneAudit } from "./worker/retention";
import type { Workers } from "./worker/supervisor";

// Once a day, main has every workspace's worker apply data.retention_days and
// data.audit_retention_days to its own database, and prunes the instance audit log itself.
// It runs from main because a quiet workspace has no worker running to remember it.

/** When each workspace last had a whole pass; "" is the instance's own log. */
const LAST = "retention.last";
const DAY = 86_400_000;
/** Longest to wait for one workspace. The first pass over years of reviews may take longer: what it deleted stays deleted, and the next hour goes on. */
const PASS_MS = 60 * 60_000;

export interface RetentionDeps {
  control: ControlStore;
  vault: Pick<Vault, "locked">;
  sup: Pick<Workers, "visit"> & Partial<Pick<Workers, "sole">>;
}

async function pruneInstance(control: ControlStore, now: number) {
  const { value } = resolve<number | null>([{ name: "instance", entries: await control.policyLayer("instance") }], "data.audit_retention_days");
  const before = cutoffOf(value, now);
  if (before === null) return;
  const audit = await pruneAudit(control.orm, control.orm.t.audit, before);
  if (audit) await control.audit({ actor: "system", action: "data.pruned", detail: { audit, audit_before: new Date(before).toISOString() } });
}

/** Passes over the instance and every workspace that hasn't had one for a day. One that fails is logged and is due again the next hour. */
export async function retentionPass({ control, vault, sup }: RetentionDeps, now = Date.now(), passMs = PASS_MS): Promise<void> {
  const last = (await control.getSetting<Record<string, number>>(LAST)) ?? {};
  const tenants = (await control.tenants()).map((t) => t.id);
  // A time in the future is from a clock that was wrong: due.
  const due = (id: string) => !(last[id]! <= now && now - last[id]! < DAY);
  const done: Record<string, number> = {};
  for (const id of ["", ...tenants]) {
    if (!due(id)) {
      done[id] = last[id]!;
      continue;
    }
    if (vault.locked && id) continue;
    try {
      if (!id) await pruneInstance(control, now);
      else {
        const timeout = Bun.sleep(passMs).then(() => Promise.reject(new Error("not finished yet")));
        const r = await Promise.race([sup.visit<Pruned>(id, "system.retention", { actor: "system" }, passMs), timeout]);
        if (r.reviews || r.audit) console.log(`corev: retention removed ${r.reviews} reviews and ${r.audit} audit entries in ${id}`);
      }
      done[id] = now;
    } catch (e) {
      console.error(`[retention] ${id || "instance"}:`, (e as Error).message);
    }
  }
  if (JSON.stringify(done) !== JSON.stringify(last)) await control.setSetting(LAST, done);
}

/** Checks every hour who is due, so a restart neither skips a pass nor repeats it. */
export function startRetention(d: RetentionDeps, everyMs = 60 * 60_000): () => void {
  let busy = false;
  const tick = async () => {
    // Locked with a passphrase: the workspaces can't be opened. The next hour tries again.
    if (busy || d.vault.locked) return;
    busy = true;
    try {
      if ((await d.sup.sole?.("retention")) === false) return;
      await retentionPass(d);
    } catch (e) {
      console.error("[retention]", (e as Error).message);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
