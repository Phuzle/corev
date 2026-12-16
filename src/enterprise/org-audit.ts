import type { Hono } from "hono";
import { tenantActor } from "../auth/request";
import type { OrgAuditRow } from "../shared/orgs";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import type { EnterpriseDeps } from "./routes";

// One org's audit log for its Audit page: the main process's rows for that org (sign-ins,
// members, teams, invites, tokens, settings) merged with the org's own log in its tenant.db
// (connectors, agents, runs, posts, guardrails), newest first. Filters: actor, action
// (prefix, e.g. "member."), time range, free text. `?format=csv` downloads it.

const MAX = 5000;

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  // Quote everything; neutralise spreadsheet formulas.
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export function toCsv(rows: OrgAuditRow[]): string {
  const head = ["time_utc", "actor", "action", "target", "ip", "source", "detail"];
  const lines = rows.map((r) => [new Date(r.at).toISOString(), r.actor, r.action, r.target, r.ip, r.source, r.detail].map(csvCell).join(","));
  return `${head.join(",")}\r\n${lines.join("\r\n")}${lines.length ? "\r\n" : ""}`;
}

export function auditRoutes(app: Hono, d: EnterpriseDeps) {
  const { control, sup, need } = d;

  app.get("/api/w/:ws/org/audit", async (c) => {
    await need(c, "audit.view");
    const ws = c.req.param("ws");
    const q = c.req.query();
    const limit = Math.min(Math.max(Number(q.limit) || 1000, 1), MAX);
    const since = Number(q.since) || 0;
    const until = Number(q.until) || Number.MAX_SAFE_INTEGER;

    const a = control.orm.t.audit;
    const own = (await control.orm.db.select().from(a).where(and(eq(a.tenant, ws), gte(a.at, since), lte(a.at, until))).orderBy(desc(a.id)).limit(MAX)).map(
      (r): OrgAuditRow => ({ id: `org:${r.id}`, at: r.at, actor: r.actor, action: r.action, target: r.target, detail: r.detail ? safeJson(r.detail) : null, ip: r.ip, source: "org" }),
    );
    const who = tenantActor(c)!;
    let engine: OrgAuditRow[] = [];
    try {
      const rows = await sup.call<any[]>(ws, "audit.list", { limit: 1000, actor: who.name, who });
      engine = rows
        .filter((r) => r.at >= since && r.at <= until)
        .map((r) => ({ id: `engine:${r.id}`, at: r.at, actor: r.actor, action: r.action, target: r.target ?? null, detail: r.detail ?? null, ip: r.ip ?? null, source: "engine" as const }));
    } catch {
      // The org's worker couldn't start (locked, capacity): show what the main process has.
    }

    const actor = q.actor?.trim();
    const action = q.action?.trim();
    const text = q.q?.trim().toLowerCase();
    const rows = [...own, ...engine]
      .filter((r) => !actor || r.actor === actor)
      .filter((r) => !action || r.action === action || r.action.startsWith(action.endsWith(".") ? action : `${action}.`))
      .filter((r) => !text || [r.actor, r.action, r.target, r.ip, r.detail ? JSON.stringify(r.detail) : ""].some((x) => String(x ?? "").toLowerCase().includes(text)))
      .sort((a, b) => b.at - a.at)
      .slice(0, limit);

    if (q.format === "csv") {
      c.header("Content-Disposition", `attachment; filename="audit-${ws}-${new Date().toISOString().slice(0, 10)}.csv"`);
      return c.body(toCsv(rows), 200, { "Content-Type": "text/csv; charset=utf-8" });
    }
    return c.json(rows);
  });
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
