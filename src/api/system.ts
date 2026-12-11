import { existsSync, readdirSync, statSync, statfsSync } from "node:fs";
import { arch, platform, totalmem } from "node:os";
import { join } from "node:path";
import { EDITION, VERSION } from "../edition";
import { paths } from "../paths";
import type { InstanceInfo } from "../shared/connections";
import type { ApiArea } from "./types";

// system: read-only facts about this corev process for the System page. Instance-level
// (no workspace in the URL), so the routes sit on `app` directly. No secrets, no env values.

const STARTED_AT = Date.now();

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

function dataFolder(): InstanceInfo["data"] {
  const dir = paths.dir;
  const db = ["control.db", "control.db-wal", "control.db-shm"].reduce((n, f) => n + sizeOf(join(dir, f)), 0);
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

export const system: ApiArea = {
  routes(app) {
    app.get("/api/instance/info", (c) => {
      const info: InstanceInfo = {
        version: VERSION,
        edition: EDITION,
        started_at: STARTED_AT,
        uptime_s: Math.round((Date.now() - STARTED_AT) / 1000),
        pid: process.pid,
        platform: platform(),
        arch: arch(),
        runtime: `Bun ${Bun.version}`,
        rss_bytes: process.memoryUsage().rss,
        total_memory_bytes: totalmem(),
        data: dataFolder(),
      };
      return c.json(info);
    });
  },
  handlers: () => ({}),
};
