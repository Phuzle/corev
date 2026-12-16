import type { Context } from "hono";
import { actorOf, type ApiArea, str } from "../../api/types";
import type { MethodRule } from "../../auth/methods-types";
import { currentWho } from "../../auth/worker";
import { HttpError } from "../../exec";
import { getJob } from "../../review";
import type { IssueTracker } from "../../shared/issues";
import { inWorker, tenant } from "../../worker/context";
import { contextFor, integrations } from "../runtime";
import { fileIssues, linksFor, previewIssues, recentLinks } from "./file";
import { hostConnected } from "./githosts";
import { issueDriver } from "./index";
import { matchRules, wireIssueRules } from "./rules";

// Worker methods and /api routes of the issue trackers. Setting a tracker up uses the
// shared integration items API (src/integrations/api.ts); these add filing, the links
// on a review, the setup form's pickers and a dry run of the rules.

const body = async (c: Context) => (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;
/** The address the person sees corev at, for the link back from an issue. */
const origin = (c: Context) => c.req.header("origin") ?? new URL(c.req.url).origin;

/** Who an issue's footer names: a member, never the Personal edition's placeholder. */
const byName = () => {
  const w = currentWho();
  return !w || w.kind === "personal" || w.kind === "system" ? "" : w.name;
};

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : []);
const mode = (v: unknown) => (v === "one" ? ("one" as const) : ("each" as const));

async function issueRecord(id: string) {
  const rec = await integrations().require(id);
  const driver = issueDriver(rec.kind);
  if (!driver) throw new HttpError(400, `${rec.name} isn't an issue tracker`);
  return { rec, driver };
}

export const issuesArea: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/issues/trackers", async (c) => c.json(await call(c, "issues.trackers", {})));
    app.get("/api/w/:ws/reviews/:id/issues", async (c) => c.json(await call(c, "issues.links", { id: c.req.param("id") })));
    app.post("/api/w/:ws/reviews/:id/issues/preview", async (c) => c.json(await call(c, "issues.preview", { ...(await body(c)), id: c.req.param("id"), origin: origin(c) }, 60_000)));
    app.post("/api/w/:ws/reviews/:id/issues", async (c) => c.json(await call(c, "issues.file", { ...(await body(c)), id: c.req.param("id"), origin: origin(c) }, 180_000)));
    app.get("/api/w/:ws/integrations/issues/hosts", async (c) => c.json(await call(c, "issues.hosts", {})));
    app.get("/api/w/:ws/integrations/issues/:id/options", async (c) => c.json(await call(c, "issues.options", { id: c.req.param("id"), what: c.req.query("what"), arg: c.req.query("arg") }, 60_000)));
    app.get("/api/w/:ws/integrations/issues/:id/recent", async (c) => c.json(await call(c, "issues.recent", { id: c.req.param("id") })));
    app.post("/api/w/:ws/integrations/issues/:id/rules/try", async (c) => c.json(await call(c, "issues.rules.try", { ...(await body(c)), id: c.req.param("id") })));
  },
  handlers: () => {
    if (inWorker()) wireIssueRules();
    return {
      /** Trackers people can file in (no secrets, no rules): the review page's menu. */
      "issues.trackers": async (): Promise<IssueTracker[]> =>
        (await integrations().list())
          .filter((r) => r.enabled && issueDriver(r.kind))
          .map((r) => ({ id: r.id, kind: r.kind as IssueTracker["kind"], name: r.name, target: issueDriver(r.kind)!.describe(r), status: r.status.state })),

      "issues.links": async (p) => {
        const job = await getJob(tenant().id, str(p.id));
        return await linksFor(job.id);
      },

      "issues.preview": (p) => previewIssues({ review: str(p.id), integration: str(p.integration), findings: ids(p.findings), mode: mode(p.mode), ...(typeof p.target === "string" && p.target.trim() ? { target: p.target.trim() } : {}), by: byName(), actor: actorOf(p), baseUrl: str(p.origin) }),

      "issues.file": (p) => fileIssues({ review: str(p.id), integration: str(p.integration), findings: ids(p.findings), mode: mode(p.mode), ...(typeof p.target === "string" && p.target.trim() ? { target: p.target.trim() } : {}), by: byName(), actor: actorOf(p), baseUrl: str(p.origin) }),

      /** Whether the workspace's GitHub and GitLab hosts are connected (then GitHub/GitLab Issues need no token). */
      "issues.hosts": async () => ({ github: await hostConnected("github"), gitlab: await hostConnected("gitlab") }),

      "issues.options": async (p) => {
        const { rec, driver } = await issueRecord(str(p.id));
        if (!driver.options) return [];
        return driver.options(await contextFor(rec), str(p.what), str(p.arg) || undefined);
      },

      "issues.recent": async (p) => recentLinks((await issueRecord(str(p.id))).rec.id),

      /** Which findings of a review this tracker's rules would file (nothing is filed). */
      "issues.rules.try": async (p) => {
        const { rec } = await issueRecord(str(p.id));
        const job = await getJob(tenant().id, str(p.review));
        const linked = new Set((await linksFor(job.id, rec.id)).map((l) => l.finding_id));
        return (await matchRules(job, rec.id)).map(({ rule, findings }) => ({
          rule: rule.id,
          name: rule.name,
          findings: findings.map((f) => ({ id: f.id, title: f.title, severity: f.severity, category: f.category, filed: linked.has(f.id) })),
        }));
      },
    };
  },
};

/** What calling each issues method takes (merged into src/auth/methods.ts). */
export const ISSUES_PERMS: Record<string, MethodRule> = {
  "issues.trackers": "member",
  "issues.links": "review.view",
  "issues.preview": "review.post",
  "issues.file": "review.post",
  "issues.hosts": "integrations.manage",
  "issues.options": "integrations.manage",
  "issues.recent": "integrations.manage",
  "issues.rules.try": "integrations.manage",
};
