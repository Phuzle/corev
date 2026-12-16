import { count, desc, gte, lte, sql } from "drizzle-orm";
import type { ApiArea } from "../../api/types";
import { actorOf, str } from "../../api/types";
import type { MethodRule } from "../../auth/methods-types";
import { refRepoKey } from "../../auth/repo";
import { allowed, currentWho, requireOn } from "../../auth/worker";
import { getWorkspace } from "../../config";
import { repoState } from "../../engine/setup";
import { redactFromPolicy } from "../../engine/run";
import { SEVERITIES } from "../../engine/types";
import { HttpError } from "../../exec";
import { checkWrite, resolve, resolveAll } from "../../policy/resolve";
import { getJob, type Job, listJobs } from "../../review";
import { MCP_SWITCH_POLICY, type McpCall, type McpCallLog, type McpSettings, type McpStatus, type McpSwitch } from "../../shared/mcp";
import { policyLayers, tenant } from "../../worker/context";

// Worker methods behind corev's MCP server (the tools that existing methods don't cover),
// its settings (the posting switches, policies mcp.post_review and mcp.apply_description) and its call log. The MCP server itself runs in the
// main process (http.ts) and calls these as the member behind the token.

/** Where the switches lived before they were policies: moved to the org's policy layer on first read. */
const OLD_SETTINGS_KEY = "mcp.settings";
const SWITCHES = Object.keys(MCP_SWITCH_POLICY) as McpSwitch[];
const KEEP_CALLS = 5000;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strs = (v: unknown, max = 50) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, max) : typeof v === "string" && v ? [v] : []);

async function moveOldSettings() {
  const store = tenant().store;
  const old = await store.get<Partial<Record<McpSwitch, unknown>> & { updated_by?: string }>(OLD_SETTINGS_KEY);
  if (!old) return;
  const org = await store.policyLayer("tenant");
  for (const k of SWITCHES) {
    const key = MCP_SWITCH_POLICY[k];
    if (typeof old[k] === "boolean" && !org[key]) await store.setPolicy("tenant", "", key, { value: old[k] }, old.updated_by);
  }
  await store.delete(OLD_SETTINGS_KEY);
}

/** The posting switches for the current member: instance, org and their teams' policies. */
export async function mcpSettings(): Promise<McpSettings> {
  await moveOldSettings();
  const layers = await policyLayers();
  const out: McpSettings = { post_review: false, apply_description: false, source: {}, locked: {} };
  for (const k of SWITCHES) {
    const r = resolve<boolean>(layers, MCP_SWITCH_POLICY[k]);
    out[k] = r.value === true;
    out.source![k] = r.source;
    if (r.locked_by) out.locked![k] = r.locked_by;
  }
  return out;
}

const startOfDay = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** MCP calls since `at`: how many, and how many failed. */
async function callsSince(at: number): Promise<{ n: number; f: number }> {
  const { db, t } = tenant().store.orm;
  const c = t.mcp_calls;
  const [r] = await db
    .select({ n: count(), f: sql<number>`coalesce(sum(case when ${c.ok} = 0 then 1 else 0 end), 0)`.mapWith(Number) })
    .from(c)
    .where(gte(c.at, at));
  return { n: r?.n ?? 0, f: r?.f ?? 0 };
}

async function memoryStore() {
  const values = Object.fromEntries(Object.entries(resolveAll(await policyLayers())).map(([k, v]) => [k, v.value]));
  return tenant().store.memory(redactFromPolicy(values));
}

/** May the current actor read memory of this scope? tenant: anyone with memory.view; team: its members; repo: in their teams' repos. */
function scopeVisible(scope: string): boolean {
  if (!allowed("memory.view")) return false;
  if (scope === "tenant") return true;
  const who = currentWho();
  if (scope.startsWith("team:")) return !who || who.kind === "personal" || !who.repos ? true : (who.teams ?? []).includes(scope.slice(5));
  if (scope.startsWith("repo:")) return allowed("memory.view", scope.slice(5));
  return false;
}

const RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, i])) as Record<string, number>;

/** A finding as tools return it: where it is, what it says, and its state. */
function findingOut(job: Job, f: Job["findings"][number], full: boolean) {
  const c = job.changes[f.change];
  return {
    review_id: job.id,
    id: f.id,
    severity: f.severity,
    category: f.category,
    title: f.title,
    path: f.path,
    line: f.line,
    start_line: f.start_line,
    side: f.side,
    state: f.state ?? "open",
    ...(f.reason ? { reason: f.reason } : {}),
    body: f.body,
    ...(f.suggestion ? { suggestion: f.suggestion } : {}),
    change: { index: f.change, ref: c?.ref ?? null, repo: c?.repo ?? null, url: c?.url ?? null, title: c?.title ?? null },
    ...(full
      ? {
          agents: f.agents,
          ...(f.verified ? { verified: f.verified } : {}),
          ...(f.carried ? { carried: f.carried } : {}),
          snippet: f.snippet,
        }
      : {}),
  };
}

/** Plain-text search over memory: every word must appear in the body, a tag, a path or the tab name. */
function matches(e: { body: string; tags: string[]; paths: string[]; tab_name: string }, words: string[]) {
  const hay = `${e.body}\n${e.tags.join(" ")}\n${e.paths.join(" ")}\n${e.tab_name}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export const mcpArea: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/mcp/status", async (c) => c.json(await call(c, "mcp.status")));
    app.get("/api/w/:ws/mcp/settings", async (c) => c.json(await call(c, "mcp.settings.get")));
    app.put("/api/w/:ws/mcp/settings", async (c) => c.json(await call(c, "mcp.settings.set", await c.req.json<Record<string, unknown>>().catch(() => ({})))));
    app.get("/api/w/:ws/mcp/calls", async (c) => c.json(await call(c, "mcp.calls", { limit: c.req.query("limit") })));
  },
  handlers: () => ({
    // ---- settings and the log

    "mcp.settings.get": () => mcpSettings(),
    /** Writes the org's policy layer, as the Policies page would; an instance lock refuses it (403). The org's own lock stays. */
    "mcp.settings.set": async (p) => {
      await moveOldSettings();
      const store = tenant().store;
      const instance = (await policyLayers()).filter((l) => l.name === "instance");
      const org = await store.policyLayer("tenant");
      const changed: Partial<Record<McpSwitch, boolean>> = {};
      for (const k of SWITCHES) {
        if (typeof p[k] !== "boolean") continue;
        const key = MCP_SWITCH_POLICY[k];
        await store.setPolicy("tenant", "", key, { value: checkWrite(instance, "tenant", key, p[k]), locked: !!org[key]?.locked }, actorOf(p));
        changed[k] = p[k];
      }
      await store.audit({ actor: actorOf(p), action: "mcp.settings", detail: changed });
      return mcpSettings();
    },
    /** Main writes one row per MCP request (never the arguments). */
    "mcp.log": async (p) => {
      const { db, t } = tenant().store.orm;
      const c = t.mcp_calls;
      const detail = obj(p.detail);
      const clean: Record<string, string> = {};
      if (typeof detail.error === "string") clean.error = detail.error.slice(0, 300);
      if (typeof detail.via === "string") clean.via = detail.via.slice(0, 10);
      const [r] = await db
        .insert(c)
        .values({ at: Date.now(), actor: actorOf(p).slice(0, 200), client: p.client ? str(p.client).slice(0, 100) : null, tool: str(p.tool).slice(0, 100), ok: p.ok ? 1 : 0, ms: Math.max(0, Math.round(Number(p.ms) || 0)), detail: Object.keys(clean).length ? JSON.stringify(clean) : null })
        .returning({ id: c.id });
      // Keep the newest rows only.
      const id = Number(r!.id);
      if (id % 100 === 0) await db.delete(c).where(lte(c.id, id - KEEP_CALLS));
      return { ok: true };
    },
    "mcp.calls": async (p): Promise<McpCallLog> => {
      const { db, t } = tenant().store.orm;
      const limit = Math.min(Math.max(Number(p.limit) || 100, 1), 500);
      const rows = await db.select().from(t.mcp_calls).orderBy(desc(t.mcp_calls.id)).limit(limit);
      const today = await callsSince(startOfDay());
      const calls: McpCall[] = rows.map((r) => ({ ...r, ok: !!r.ok, detail: r.detail ? JSON.parse(r.detail) : null }));
      return { calls, today: today.n, failed_today: today.f };
    },
    "mcp.status": async (): Promise<McpStatus> => {
      const { db, t } = tenant().store.orm;
      const c = t.mcp_calls;
      const today = await callsSince(startOfDay());
      const [last] = await db.select({ at: c.at, client: c.client, tool: c.tool, ok: c.ok }).from(c).orderBy(desc(c.id)).limit(1);
      return { settings: await mcpSettings(), calls_today: today.n, failed_today: today.f, last: last ? { ...last, ok: !!last.ok } : null };
    },

    // ---- findings across reviews (list_findings, get_finding, explain_finding)

    "mcp.findings": async (p) => {
      const ws = tenant().id;
      const reviewId = str(p.review_id);
      const findingId = str(p.finding_id);
      const explain = p.explain === true;
      const jobs = reviewId ? [await getJob(ws, reviewId)] : await Promise.all((await listJobs(ws)).filter((j) => j.state === "done").slice(0, Math.min(Number(p.reviews) || 10, 50)).map((j) => getJob(ws, j.id)));
      const min = typeof p.min_severity === "string" && p.min_severity in RANK ? RANK[p.min_severity]! : SEVERITIES.length - 1;
      const cats = strs(p.category);
      const states = strs(p.state);
      const path = str(p.path).toLowerCase();
      const repo = str(p.repo).toLowerCase();
      const limit = Math.min(Math.max(Number(p.limit) || 50, 1), 200);
      const out: ReturnType<typeof findingOut>[] = [];
      let total = 0;
      for (const job of jobs) {
        for (const f of job.findings ?? []) {
          if (findingId && f.id !== findingId) continue;
          if ((RANK[f.severity] ?? 99) > min) continue;
          if (cats.length && !cats.includes(f.category)) continue;
          if (states.length && !states.includes(f.state ?? "open")) continue;
          if (path && !f.path.toLowerCase().includes(path)) continue;
          if (repo && !(job.changes[f.change]?.repo ?? "").toLowerCase().includes(repo)) continue;
          total++;
          if (out.length < limit) out.push(findingOut(job, f, !!findingId));
        }
      }
      if (findingId && !out.length) throw new HttpError(404, "no such finding");
      if (findingId && explain) {
        const job = jobs[0]!;
        const f = job.findings.find((x) => x.id === findingId)!;
        const c = job.changes[f.change];
        const m = await memoryStore();
        const memory = (await Promise.all((f.memory ?? []).map((id) => m.entry(id.replace(/^memory:/, "").split(" ")[0]!))))
          .filter((e): e is NonNullable<typeof e> => !!e && scopeVisible(e.scope))
          .map((e) => ({ id: e.id, scope: e.scope, tab: e.tab_name, body: e.body }));
        const siblings = job.findings.filter((x) => x.id !== f.id && x.path === f.path).map((x) => ({ id: x.id, line: x.line, severity: x.severity, title: x.title }));
        return {
          finding: out[0],
          review: { id: job.id, title: job.title, model: job.model, summary: c?.summary || job.summary },
          memory_used: memory,
          same_file: siblings.slice(0, 20),
          rejected_before: (job.rejected ?? []).filter((x) => x.path === f.path).slice(0, 10).map((x) => ({ title: x.title, reason: x.reason ?? null })),
        };
      }
      return { findings: out, total, truncated: total > out.length, reviews: jobs.map((j) => j.id) };
    },

    // ---- knowledge

    "mcp.memory.search": async (p) => {
      const m = await memoryStore();
      const words = str(p.query).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10);
      const scope = str(p.scope);
      const tags = strs(p.tags).map((t) => t.toLowerCase());
      const limit = Math.min(Math.max(Number(p.limit) || 20, 1), 100);
      if (scope && !scopeVisible(scope)) throw new HttpError(403, `you can't read memory of ${scope}`);
      const entries = (await m.entries(scope ? { scope } : {})).filter((e) => scopeVisible(e.scope));
      const hits = entries.filter((e) => matches(e, words) && (!tags.length || tags.every((t) => e.tags.map((x) => x.toLowerCase()).includes(t))));
      return {
        entries: hits.slice(0, limit).map((e) => ({ id: e.id, scope: e.scope, tab: e.tab_name, body: e.body, paths: e.paths, languages: e.languages, tags: e.tags, source: e.source, updated: e.updated })),
        total: hits.length,
      };
    },
    "mcp.memory.propose": async (p) => {
      const scope = str(p.scope) || "tenant";
      if (!scopeVisible(scope)) throw new HttpError(403, `you can't propose memory for ${scope}`);
      const m = await memoryStore();
      const r = await m.propose(`mcp:${actorOf(p)}`, {
        scope,
        tab_name: str(p.tab_name).trim() || "From agents",
        body: str(p.body),
        paths: strs(p.paths),
        tags: strs(p.tags),
        // MEMORY_SOURCES has no MCP source yet (see the handover): agents' proposals go with Cori's.
        source: "proposed:mcp",
        evidence: { text: str(p.evidence).slice(0, 2000), links: strs(p.links, 20) },
        key: null,
      });
      await tenant().store.audit({ actor: actorOf(p), action: "memory.proposed", target: r.proposal.id, detail: { via: "mcp", scope } });
      return { proposal: { id: r.proposal.id, scope: r.proposal.scope, tab_name: r.proposal.tab_name, state: r.proposal.state }, created: r.created, masked: r.masked.length };
    },
    /** A repo's detected stack and setup as corev last saw it, read-only (no detection run). */
    "mcp.repo_setup": async (p) => {
      const ref = str(p.ref).trim();
      if (!ref) throw new HttpError(400, "name a repo, PR or local path");
      // A repo key ("github:acme/web"), owner/repo (GitHub), or anything a review takes (a PR link, a path).
      const key = /^(github|gitlab|gitea|forgejo|bitbucket|azure|local):/.test(ref) ? ref : /^[\w.-]+\/[\w.-]+$/.test(ref) ? `github:${ref}` : refRepoKey(await getWorkspace(tenant().id), ref);
      requireOn("review.view", key);
      const s = await repoState(tenant().store, key);
      if (!s) return { repo: key, setup: null, note: "corev hasn't set this repo up yet: review one of its PRs, or open Repos → Setup in corev." };
      return { repo: key, detected_at: s.detected_at, profile: s.profile, setup: s.setup, edited: s.edited, pending: s.pending.length };
    },
  }),
};

/** What calling each MCP method takes (merged into src/auth/methods.ts). */
export const MCP_PERMS: Record<string, MethodRule> = {
  "mcp.settings.get": "member",
  "mcp.settings.set": "policy.manage",
  "mcp.status": "member",
  "mcp.calls": "integrations.manage",
  "mcp.log": "webhook",
  "mcp.findings": "review.view",
  "mcp.memory.search": "memory.view",
  "mcp.memory.propose": "memory.view",
  "mcp.repo_setup": "review.view",
};

