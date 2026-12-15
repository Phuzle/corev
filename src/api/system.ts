import { existsSync, readdirSync, readFileSync, statSync, statfsSync } from "node:fs";
import { arch, hostname, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import type { Context, Hono } from "hono";
import { requestActor } from "../auth/request";
import { EDITION, VERSION } from "../edition";
import { HttpError } from "../exec";
import { metricsAccess, type Metrics } from "../metrics";
import { paths } from "../paths";
import type { InstanceDatabase, InstanceInfo, MaintenanceResult, TenantDbCheck } from "../shared/connections";
import type { ControlStore } from "../store/control";
import { schemaVersion } from "../store/sqlite";
import { tenantDbFile } from "../store/tenant";
import { CiHistory } from "../ci/history";
import { tenant } from "../worker/context";
import type { Supervisor } from "../worker/supervisor";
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

/** A SQLite file with its -wal and -shm. */
const dbBytes = (file: string) => ["", "-wal", "-shm"].reduce((n, x) => n + sizeOf(file + x), 0);

function dataFolder(): InstanceInfo["data"] {
  const dir = paths.dir;
  const db = dbBytes(paths.control);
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

/** Where corev runs, detected once at startup. Kubernetes details come with the Helm chart (T-04). */
export function detectDeploy(env: Record<string, string | undefined> = process.env): InstanceInfo["deploy"] {
  if (env.KUBERNETES_SERVICE_HOST) return { kind: "kubernetes", container: process.platform === "linux" ? containerLimits() : null };
  if (env.COREV_IN_CONTAINER === "1" || existsSync("/.dockerenv") || existsSync("/run/.containerenv")) return { kind: "docker", container: process.platform === "linux" ? containerLimits() : null };
  return { kind: "binary", container: null };
}

const DEPLOY = detectDeploy();

export interface SystemDeps {
  control: ControlStore;
  sup: Supervisor;
  metrics: Metrics;
  audit: (c: Context, action: string, target?: string, detail?: unknown, tenant?: string) => void;
}

/** Instance routes for the System page. Registered from src/server.ts. */
export function systemRoutes(app: Hono, d: SystemDeps) {
  const { control, sup } = d;

  app.get("/api/instance/info", (c) => {
    const m = metricsAccess();
    const restarts = control
      .auditLog(500)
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
      restarts,
    };
    return c.json(info);
  });

  app.get("/api/instance/database", (c) => {
    const db = control.db;
    const version = (db.query("SELECT sqlite_version() AS v").get() as { v: string }).v;
    const journal = (db.query("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode;
    const last = db.query("SELECT version, applied_at FROM _migrations ORDER BY version DESC LIMIT 1").get() as { version: number; applied_at: number } | null;
    const out: InstanceDatabase = {
      backend: "sqlite",
      version: `SQLite ${version}`,
      journal_mode: journal,
      control: { path: paths.control, bytes: dbBytes(paths.control), schema: schemaVersion(db), migrated_at: last?.applied_at ?? null },
      tenants: control.tenants().map((t) => ({ id: t.id, name: t.name, path: tenantDbFile(t.id), bytes: dbBytes(tenantDbFile(t.id)) })),
    };
    return c.json(out);
  });

  /** The workspaces a maintenance request names (`tenants`), or all of them. */
  const picked = (b: { tenants?: unknown }) => (Array.isArray(b.tenants) ? new Set(b.tenants.map(String)) : null);
  const body = (c: Context) => c.req.json<{ tenants?: unknown; days?: number; on?: boolean }>().catch(() => ({}) as { tenants?: unknown; days?: number; on?: boolean });

  /** Runs a system.* method in each workspace's worker, one at a time; a failure is reported, not thrown. */
  const eachTenant = async <T>(method: string, params: Record<string, unknown> = {}, only: Set<string> | null = null) => {
    const out: { tenant: string; name: string; result?: T; error?: string }[] = [];
    for (const t of control.tenants()) {
      if (only && !only.has(t.id)) continue;
      try {
        out.push({ tenant: t.id, name: t.name, result: await sup.call<T>(t.id, method, { ...params, actor: "system" }, 10 * 60_000) });
      } catch (e) {
        out.push({ tenant: t.id, name: t.name, error: (e as Error).message });
      }
    }
    return out;
  };

  app.post("/api/instance/system/check", async (c) => {
    const only = picked(await body(c));
    const control_check = (control.db.query("PRAGMA quick_check").all() as { quick_check: string }[]).map((r) => r.quick_check);
    const tenants = await eachTenant<TenantDbCheck>("system.check", {}, only);
    const ok = control_check.join() === "ok" && tenants.every((t) => t.result?.ok);
    d.audit(c, "system.check", undefined, { ok });
    return c.json({ ok, control: control_check, tenants });
  });

  app.post("/api/instance/system/vacuum", async (c) => {
    const only = picked(await body(c));
    const before = dbBytes(paths.control);
    control.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    control.db.exec("VACUUM");
    const controlResult = { before, after: dbBytes(paths.control) };
    const tenants = await eachTenant<{ before: number; after: number }>("system.vacuum", {}, only);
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
    const s = sup.setDrain(b.on, actor);
    d.audit(c, "system.drain", undefined, { on: b.on });
    return c.json({ drain: s ? { ...s, jobs: sup.jobs } : null });
  });
}

// ---------------------------------------------------------------- worker side

const changes = (r: { changes: number }) => r.changes;

export const system: ApiArea = {
  routes() {},
  handlers: () => ({
    /** quick_check, schema version and size of this tenant's database. */
    "system.check": (): TenantDbCheck => {
      const db = tenant().store.db;
      const rows = (db.query("PRAGMA quick_check").all() as { quick_check: string }[]).map((r) => r.quick_check);
      return { ok: rows.join() === "ok", messages: rows.slice(0, 5), schema: schemaVersion(db), bytes: dbBytes(tenantDbFile(tenant().id)) };
    },
    /** Folds the write-ahead log back in and rebuilds the file, returning its size before and after. */
    "system.vacuum": () => {
      const file = tenantDbFile(tenant().id);
      const before = dbBytes(file);
      const db = tenant().store.db;
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      db.exec("VACUUM");
      return { before, after: dbBytes(file) };
    },
    /**
     * Deletes log rows older than `days`: trigger history, webhook ids seen, CI check history,
     * alert delivery log and MCP call log. Reviews, findings, memory and audit logs stay.
     */
    "system.prune": (p: { days?: number }) => {
      const days = Math.min(3650, Math.max(1, Math.floor(Number(p?.days) || 30)));
      const before = Date.now() - days * DAY;
      const db = tenant().store.db;
      const has = (t: string) => !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
      let rows = 0;
      db.transaction(() => {
        if (has("trigger_events")) rows += changes(db.query("DELETE FROM trigger_events WHERE at < ?").run(before));
        if (has("webhook_seen")) rows += changes(db.query("DELETE FROM webhook_seen WHERE at < ?").run(before));
        if (has("ci_history")) {
          const n = (db.query("SELECT COUNT(*) AS n FROM ci_history WHERE at < ?").get(before) as { n: number }).n;
          new CiHistory(db).prune(days);
          rows += n;
        }
        if (has("alert_delivery_log")) rows += changes(db.query("DELETE FROM alert_delivery_log WHERE at < ?").run(new Date(before).toISOString()));
        if (has("alert_deliveries")) rows += changes(db.query("DELETE FROM alert_deliveries WHERE status != 'pending' AND updated_at < ?").run(before));
        if (has("mcp_calls")) rows += changes(db.query("DELETE FROM mcp_calls WHERE at < ?").run(before));
      })();
      if (rows) tenant().store.audit({ actor: "system", action: "system.prune", detail: { days, rows } });
      return { rows };
    },
  }),
};
