import { HttpError } from "../exec";
import { setBackgroundSender } from "./background";
import { confineToTenant, safeId } from "../paths";
import { useDbConfig } from "../store/config";
import { loadHostAccounts } from "../hosts/accounts";
import { TenantStore } from "../store/tenant";
import { setTenant } from "./context";
import { withWho } from "../auth/worker";
import { handlers } from "./handlers";
import { Endpoint, type Msg } from "./rpc";

/**
 * `corev worker --tenant=<id>`: started by the main process, never by hand.
 * It waits for its tenant's data key over IPC, opens only that tenant's
 * database, and serves requests that name its tenant.
 */
export function runWorker(tenantId: string) {
  safeId(tenantId);
  if (!process.send) {
    console.error("corev worker is started by `corev serve`, not by hand");
    process.exit(2);
  }
  const send = (m: Msg) => {
    process.send!(m);
  };
  let ep: Endpoint | null = null;
  let started = false;

  /** Opens the tenant's store (its SQLite file, or its schema on PostgreSQL), then serves. */
  const start = async (m: Extract<Msg, { t: "init" }>) => {
    confineToTenant(tenantId, m.dir);
    useDbConfig(m.db ?? null);
    const store = await TenantStore.open(tenantId, Buffer.from(m.key, "base64"));
    ep = new Endpoint(send, tenantId, {}, (req) => {
      if (req.tenant !== tenantId) {
        // The guard is synchronous: refuse at once, and the audit row follows.
        store.audit({ actor: "system", action: "isolation.rejected", target: req.tenant, detail: { method: req.method } }).catch((e) => console.error("[audit]", (e as Error).message));
        throw new HttpError(403, "this worker serves another tenant");
      }
    });
    setTenant({
      id: tenantId,
      store,
      hostCredentials: m.host_credentials,
      main: ep,
      emit: (name, data) => send({ t: "evt", name, data }),
      setBusy: (jobs) => send({ t: "busy", jobs }),
      metric: (kind, data) => send({ t: "metric", kind, data }),
    });
    ep.setHandlers(withWho(handlers()));
    setBackgroundSender((reasons) => send({ t: "bg", reasons }));
    // Before ready, so it never marks a review this worker started, or one a retention pass is looking at.
    await (async () => {
      const n = await store.failUnfinished("interrupted by a restart");
      if (n) await store.audit({ actor: "system", action: "reviews.interrupted", detail: { count: n } });
    })().catch((e) => console.error("[worker] marking interrupted reviews:", (e as Error).message));
    // Git host accounts are parsed synchronously from a cache: fill it before saying ready.
    void loadHostAccounts(store)
      .catch((e) => console.error("[worker] reading git host accounts:", (e as Error).message))
      .finally(() => send({ t: "ready", pid: process.pid }));
  };

  process.on("message", (m: Msg) => {
    if (m.t === "init") {
      if (started || m.tenant !== tenantId) process.exit(3);
      started = true;
      start(m).catch((e) => {
        console.error(`[worker] ${tenantId}: can't open its database:`, (e as Error).message);
        process.exit(1);
      });
      return;
    }
    void ep?.receive(m);
  });

  // The main process went away: so does this worker.
  process.on("disconnect", () => process.exit(0));
}
