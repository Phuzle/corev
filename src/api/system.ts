import { existsSync, readdirSync, readFileSync, statSync, statfsSync } from "node:fs";
import { arch, hostname, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import type { Context, Hono } from "hono";
import { requestActor } from "../auth/request";
import { EDITION, VERSION } from "../edition";
import { HttpError } from "../exec";
import { metricsAccess, type Metrics } from "../metrics";
import { type Kube, kubernetesRoutes } from "../system/kubernetes";
import { paths } from "../paths";
import type { InstanceDatabase, InstanceInfo, MaintenanceResult, TenantDbCheck } from "../shared/connections";
import type { ControlStore } from "../store/control";
import { dbConfig, schemaName } from "../store/config";
import { checkStore, migrationState, serverVersion, sqliteBytes, storeBytes, storeSchema, vacuumStore } from "../store/info";
import { vacuumTenantDb } from "../store/open";
import { tenantLogin } from "../store/roles";
import { tenantDbFile } from "../store/tenant";
import { and, lt, ne } from "drizzle-orm";
import { policy, tenant } from "../worker/context";
import { getWorkspace } from "../config";
import { canonicalRef } from "../prs/source";
import { type Pruned, pruneTenant } from "../worker/retention";
import { forgetPrivate, isRunning } from "../review";
import { disconnect, peopleWithAccounts } from "../accounts/github";
import type { Workers } from "../worker/supervisor";
import type { ApiArea } from "./types";

// System (Settings → System, plan §1a): facts about this corev process and the maintenance
// actions for it. Instance-level, so the routes sit under /api/instance/, which Enterprise
// keeps to instance admins (src/server.ts). Per-tenant work (vacuum, prune, check) goes to
// each tenant's worker through the system.* methods, which only main may call.

const STARTED_AT = Date.now();
const DAY = 86_400_000;

/** Bytes under a path (a file, or a folder walked to a fixed depth). Missing: 0. */
function sizeOf(p: string, depth = 12): number {
  try {
    const s = statSync(p);
    if (!s.isDirectory()) return s.size;
    if (depth <= 0) return 0;
    let n = 0;
    for (const e of readdirSync(p)) n += sizeOf(join(p, e), depth - 1);
    return n;
  } catch {
    return 0;
  }
}

/** The data folder's parts; control.db is one of them only on SQLite. */
function dataFolder(): InstanceInfo["data"] {
  const dir = paths.dir;
  const db = sqliteBytes(paths.control);
  const tenants = sizeOf(paths.tenants);
  const log = sizeOf(paths.log);
  const total = sizeOf(dir);
  const parts: InstanceInfo["data"]["parts"] = [
    { label: "Workspaces", path: "tenants/", bytes: tenants, note: "Reviews, settings, memory and sealed keys, one folder each" },
    { label: "Instance database", path: "control.db", bytes: db, note: "Workspaces, instance policy, audit log" },
  ];
  if (log) parts.push({ label: "Log", path: "corev.log", bytes: log });
  const rest = Math.max(0, total - tenants - db - log);
  if (rest) parts.push({ label: "Other", path: "", bytes: rest });
  let free: number | null = null;
  try {
    if (existsSync(dir)) {
      const s = statfsSync(dir);
      free = s.bavail * s.bsize;
    }
  } catch {}
  return { path: dir, total_bytes: total, free_bytes: free, parts };
}

const read = (f: string) => {
  try {
    return readFileSync(f, "utf8").trim();
  } catch {
    return null;
  }
};
const num = (s: string | null) => (s && /^\d+$/.test(s) ? Number(s) : null);

/** The container's limits from cgroup v2 (or v1), when Linux exposes them. */
function containerLimits(): NonNullable<InstanceInfo["deploy"]["container"]> {
  const v2 = existsSync("/sys/fs/cgroup/cgroup.controllers");
  let memLimit: number | null;
  let memUsed: number | null;
  let cpus: number | null = null;
  if (v2) {
    memLimit = num(read("/sys/fs/cgroup/memory.max"));
    memUsed = num(read("/sys/fs/cgroup/memory.current"));
    const [quota, period] = (read("/sys/fs/cgroup/cpu.max") ?? "").split(/\s+/);
    if (quota && quota !== "max" && Number(period)) cpus = Number(quota) / Number(period);
  } else {
    memLimit = num(read("/sys/fs/cgroup/memory/memory.limit_in_bytes"));
    memUsed = num(read("/sys/fs/cgroup/memory/memory.usage_in_bytes"));
    const q = Number(read("/sys/fs/cgroup/cpu/cpu.cfs_quota_us"));
    const p = Number(read("/sys/fs/cgroup/cpu/cpu.cfs_period_us"));
    if (q > 0 && p > 0) cpus = q / p;
  }
  // A "limit" near 2^63 means none.
  if (memLimit !== null && memLimit > 2 ** 60) memLimit = null;
  return { hostname: hostname(), memory_limit_bytes: memLimit, memory_used_bytes: memUsed, cpus };
}

/** Where corev runs, detected once at startup. Its pods: src/system/kubernetes.ts. */
export function detectDeploy(env: Record<string, string | undefined> = process.env): InstanceInfo["deploy"] {
  if (env.KUBERNETES_SERVICE_HOST) return { kind: "kubernetes", container: process.platform === "linux" ? containerLimits() : null };
  if (env.COREV_IN_CONTAINER === "1" || existsSync("/.dockerenv") || existsSync("/run/.containerenv")) return { kind: "docker", container: process.platform === "linux" ? containerLimits() : null };
  return { kind: "binary", container: null };
}

const DEPLOY = detectDeploy();

export interface SystemDeps {
  control: ControlStore;
  sup: Workers;
  metrics: Metrics;
  kube: Kube | null;
  audit: (c: Context, action: string, target?: string, detail?: unknown, tenant?: string) => void;
}

/** Instance routes for the System page. Registered from src/server.ts. */
export function systemRoutes(app: Hono, d: SystemDeps) {
  const { control, sup } = d;
  kubernetesRoutes(app, d);

  app.get("/api/instance/info", async (c) => {
    const m = metricsAccess();
    const restarts = (await control.auditLog(500))
      .filter((r) => ["worker.exited", "system.workers.restart", "system.drain"].includes(r.action))
      .slice(0, 8)
      .map((r) => ({ at: r.at, action: r.action, tenant: r.tenant ?? null, actor: r.actor, detail: r.detail }));
    const drain = sup.drain;
    const info: InstanceInfo = {
      version: VERSION,
      edition: EDITION,
      started_at: STARTED_AT,
      uptime_s: Math.round((Date.now() - STARTED_AT) / 1000),
      pid: process.pid,
      platform: platform(),
      os_release: release(),
      arch: arch(),
      runtime: `Bun ${Bun.version}`,
      rss_bytes: process.memoryUsage().rss,
      total_memory_bytes: totalmem(),
      data: dataFolder(),
      deploy: DEPLOY.kind === "binary" ? DEPLOY : { ...DEPLOY, container: process.platform === "linux" ? containerLimits() : null },
      drain: drain ? { ...drain, jobs: sup.jobs } : null,
      metrics: { enabled: m.enabled, token: !!m.token, allow: m.allow.length, tenant_labels: d.metrics.tenantLabels },
      replicas: sup.replicas(),
      restarts,
    };
    return c.json(info);
  });

  app.get("/api/instance/database", async (c) => {
    const o = control.orm;
    const cfg = dbConfig();
    // On PostgreSQL each store is a schema: its name is the "path", its tables' size the bytes.
    const tenantPath = (id: string) => (o.dialect === "postgres" && cfg ? schemaName(cfg, "tenant", id) : tenantDbFile(id));
    const tenants: InstanceDatabase["tenants"] = [];
    for (const t of await control.tenants()) {
      const path = tenantPath(t.id);
      tenants.push({ id: t.id, name: t.name, path, bytes: await storeBytes(o, path, path), login: o.dialect === "postgres" ? await tenantLogin(control, t.id) : null });
    }
    const out: InstanceDatabase = {
      backend: o.dialect,
      version: await serverVersion(o),
      journal_mode: o.dialect === "sqlite" ? control.db.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()!.journal_mode : "",
      control: { path: (await storeSchema(o)) ?? paths.control, bytes: await storeBytes(o, paths.control), ...(await migrationState(o)) },
      tenants,
    };
    return c.json(out);
  });

  /** The workspaces a maintenance request names (`tenants`), or all of them. */
  const picked = (b: { tenants?: unknown }) => (Array.isArray(b.tenants) ? new Set(b.tenants.map(String)) : null);
  const body = (c: Context) => c.req.json<{ tenants?: unknown; days?: number; on?: boolean }>().catch(() => ({}) as { tenants?: unknown; days?: number; on?: boolean });

  /** Runs a system.* method in each workspace's worker (or `run` here), one at a time; a failure is reported, not thrown. */
  const eachTenant = async <T>(method: string, params: Record<string, unknown> = {}, only: Set<string> | null = null, run?: (id: string) => Promise<T>) => {
    const out: { tenant: string; name: string; result?: T; error?: string }[] = [];
    for (const t of await control.tenants()) {
      if (only && !only.has(t.id)) continue;
      try {
        out.push({ tenant: t.id, name: t.name, result: await (run ? run(t.id) : sup.call<T>(t.id, method, { ...params, actor: "system" }, 10 * 60_000)) });
      } catch (e) {
        out.push({ tenant: t.id, name: t.name, error: (e as Error).message });
      }
    }
    return out;
  };

  app.post("/api/instance/system/check", async (c) => {
    const only = picked(await body(c));
    const control_check = await checkStore(control.orm);
    const tenants = await eachTenant<TenantDbCheck>("system.check", {}, only);
    const ok = control_check.join() === "ok" && tenants.every((t) => t.result?.ok);
    d.audit(c, "system.check", undefined, { ok });
    return c.json({ ok, control: control_check, tenants });
  });

  app.post("/api/instance/system/vacuum", async (c) => {
    const only = picked(await body(c));
    const before = await storeBytes(control.orm, paths.control);
    await vacuumStore(control.orm);
    const controlResult = { before, after: await storeBytes(control.orm, paths.control) };
    const tenants = await eachTenant<{ before: number; after: number }>("system.vacuum", {}, only, control.dialect === "postgres" ? vacuumTenantDb : undefined);
    const freed = [controlResult, ...tenants.map((t) => t.result).filter((r) => !!r)].reduce((n, r) => n + Math.max(0, r!.before - r!.after), 0);
    const result: MaintenanceResult = { freed_bytes: freed, control: controlResult, tenants };
    d.audit(c, "system.vacuum", undefined, { freed_bytes: freed, failed: tenants.filter((t) => t.error).length });
    return c.json(result);
  });

  app.post("/api/instance/system/prune", async (c) => {
    const b = await body(c);
    const days = Math.floor(Number(b.days ?? 30));
    if (!Number.isFinite(days) || days < 1 || days > 3650) throw new HttpError(400, "days must be between 1 and 3650");
    const tenants = await eachTenant<{ rows: number }>("system.prune", { days }, picked(b));
    const rows = tenants.reduce((n, t) => n + (t.result?.rows ?? 0), 0);
    d.audit(c, "system.prune", undefined, { days, rows });
    return c.json({ days, rows, tenants });
  });

  app.post("/api/instance/system/restart-workers", async (c) => {
    const b = await c.req.json<{ tenants?: string[] }>().catch(() => ({}) as { tenants?: string[] });
    const pick = Array.isArray(b.tenants) ? b.tenants.map(String) : undefined;
    const r = await sup.restart(pick);
    d.audit(c, "system.workers.restart", pick?.join(",") || "all", r);
    return c.json(r);
  });

  app.post("/api/instance/system/drain", async (c) => {
    const b = await c.req.json<{ on?: boolean }>().catch(() => ({}) as { on?: boolean });
    if (typeof b.on !== "boolean") throw new HttpError(400, "say on: true or on: false");
    const a = requestActor(c);
    const actor = a?.email ?? a?.name ?? "user";
    const s = await sup.setDrain(b.on, actor);
    d.audit(c, "system.drain", undefined, { on: b.on });
    return c.json({ drain: s ? { ...s, jobs: sup.jobs } : null });
  });
}

// ---------------------------------------------------------------- worker side

let retention: Promise<Pruned> | undefined;

/** People who left while this worker couldn't hear of it: what was only theirs goes too. */
async function forgetLeavers() {
  const { store, main } = tenant();
  const left = new Set([...(await peopleWithAccounts()), ...(await store.privateReviews()).map((r) => r.person)]);
  if (!left.size) return;
  for (const id of await main.call<string[]>("members.ids", {})) left.delete(id);
  for (const id of left) {
    await forgetPrivate(id);
    await disconnect({ id, name: "" }, "corev");
  }
}

async function retentionPass(): Promise<Pruned> {
  if (EDITION === "enterprise") await forgetLeavers().catch((e) => console.error("[accounts] people who left:", (e as Error).message));
  const w = await getWorkspace(tenant().id);
  const canon = (ref: string) => {
    try {
      return canonicalRef(w, ref).ref;
    } catch {
      return null;
    }
  };
  return pruneTenant(tenant().store, { reviews: await policy<number | null>("data.retention_days"), audit: await policy<number | null>("data.audit_retention_days") }, { isRunning, canon });
}

export const system: ApiArea = {
  routes() {},
  handlers: () => ({
    /** The health check, schema version and size of this tenant's database (its file, or its schema). */
    "system.check": async (): Promise<TenantDbCheck> => {
      const o = tenant().store.orm;
      const rows = await checkStore(o);
      return { ok: rows.join() === "ok", messages: rows.slice(0, 5), schema: (await migrationState(o)).schema, bytes: await storeBytes(o, tenantDbFile(tenant().id)) };
    },
    /** Compacts this tenant's SQLite file, returning its size before and after. On PostgreSQL main does it (vacuumTenantDb). */
    "system.vacuum": async () => {
      const o = tenant().store.orm;
      const file = tenantDbFile(tenant().id);
      const before = await storeBytes(o, file);
      await vacuumStore(o);
      return { before, after: await storeBytes(o, file) };
    },
    /** One pass of data.retention_days and data.audit_retention_days (src/retention.ts calls it daily). A second call joins a pass still going. */
    "system.retention": () => (retention ??= retentionPass().finally(() => (retention = undefined))),
    /**
     * Deletes log rows older than `days`: trigger history, webhook ids seen, CI check history,
     * alert delivery log and MCP call log. Reviews, findings, memory and audit logs stay.
     */
    "system.prune": async (p: { days?: number }) => {
      const days = Math.min(3650, Math.max(1, Math.floor(Number(p?.days) || 30)));
      const before = Date.now() - days * DAY;
      const o = tenant().store.orm;
      const t = o.t;
      const rows = await o.tx(async (db) => {
        let n = 0;
        n += (await db.delete(t.trigger_events).where(lt(t.trigger_events.at, before)).returning({ k: t.trigger_events.id })).length;
        n += (await db.delete(t.webhook_seen).where(lt(t.webhook_seen.at, before)).returning({ k: t.webhook_seen.id })).length;
        n += (await db.delete(t.ci_history).where(lt(t.ci_history.at, before)).returning({ k: t.ci_history.sha })).length;
        n += (await db.delete(t.alert_delivery_log).where(lt(t.alert_delivery_log.at, new Date(before).toISOString())).returning({ k: t.alert_delivery_log.id })).length;
        n += (await db
          .delete(t.alert_deliveries)
          .where(and(ne(t.alert_deliveries.status, "pending"), lt(t.alert_deliveries.updated_at, before)))
          .returning({ k: t.alert_deliveries.id })).length;
        n += (await db.delete(t.mcp_calls).where(lt(t.mcp_calls.at, before)).returning({ k: t.mcp_calls.id })).length;
        return n;
      });
      if (rows) await tenant().store.audit({ actor: "system", action: "system.prune", detail: { days, rows } });
      return { rows };
    },
  }),
};
