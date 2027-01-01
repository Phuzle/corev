import { and, asc, desc, eq } from "drizzle-orm";
import { requireOn } from "../../auth/worker";
import { DEFAULT_PORT } from "../../config";
import { redactFromPolicy } from "../../engine/run";
import { repoKey } from "../../engine/setup";
import { HttpError } from "../../exec";
import { resolveAll } from "../../policy/resolve";
import { type Finding, getJob, type Job, type JobChange, onlyPublic } from "../../review";
import type { IssueFileResult, IssueKind, IssueLink } from "../../shared/issues";
import { policyLayers, tenant } from "../../worker/context";
import { using } from "../../worker/in-use";
import { contextFor, integrations } from "../runtime";
import type { IntegrationRecord } from "../types";
import { type DraftEnv, draftMany, draftOne, type IssueDraft, toMarkdown } from "./body";
import { issueDriver } from "./index";

// Filing findings as issues. One issue per finding and tracker (`issue_links` is unique on
// review, finding and integration): filing again returns the link it already has. Several
// findings can go into one issue (a checklist); each then links to it. Filing for one
// review and tracker runs one at a time, so a rule and a click can't both file a finding.

export interface FileRequest {
  review: string;
  integration: string;
  findings: string[];
  /** "each": an issue per finding; "one": one issue per reviewed change, as a checklist. */
  mode?: "each" | "one";
  /** Where to file instead of the integration's default. */
  target?: string;
  /** Set when a rule files (runs as corev). */
  rule?: string;
  /** Who it's for, as the issue's footer names them (empty: nobody named). */
  by: string;
  /** Who the audit log names: the caller, or "corev" for rules. */
  actor: string;
  /** corev's address as the person sees it, for the link back. */
  baseUrl?: string;
}

const BASE_KEY = "issues.base_url";

/** Where links back to corev point: the last address a person filed from, else the one alerts use. */
export async function baseUrl(given?: string): Promise<string> {
  const store = tenant().store;
  if (given && /^https?:\/\/[^/\s]+$/.test(given)) {
    if ((await store.get<string>(BASE_KEY)) !== given) await store.set(BASE_KEY, given);
    return given;
  }
  return (await store.get<string>(BASE_KEY)) ?? (await store.get<string>("alerts.base_url")) ?? `http://corev.localhost:${DEFAULT_PORT}`;
}

// ---------------------------------------------------------------- links

type LinkRow = { review_id: string; finding_id: string; integration: string; key: string; url: string; created_at: number; created_by: string | null; data: string };

function toLink(r: LinkRow, kinds: Map<string, IssueKind>): IssueLink {
  const d = JSON.parse(r.data || "{}") as { rule?: string; grouped?: boolean };
  return { review_id: r.review_id, finding_id: r.finding_id, integration: r.integration, kind: kinds.get(r.integration) ?? null, key: r.key, url: r.url, created_at: r.created_at, created_by: r.created_by, ...(d.rule ? { rule: d.rule } : {}), ...(d.grouped ? { grouped: true } : {}) };
}

const kindsById = async () => new Map((await integrations().list()).map((r) => [r.id, r.kind as IssueKind]));

export async function linksFor(review: string, integration?: string): Promise<IssueLink[]> {
  const { db, t } = tenant().store.orm;
  const l = t.issue_links;
  const rows = await db
    .select()
    .from(l)
    .where(integration ? and(eq(l.review_id, review), eq(l.integration, integration)) : eq(l.review_id, review))
    .orderBy(asc(l.id));
  const kinds = await kindsById();
  return rows.map((r) => toLink(r, kinds));
}

export async function recentLinks(integration: string, limit = 50): Promise<IssueLink[]> {
  const { db, t } = tenant().store.orm;
  const rows = await db.select().from(t.issue_links).where(eq(t.issue_links.integration, integration)).orderBy(desc(t.issue_links.id)).limit(limit);
  const kinds = await kindsById();
  return rows.map((r) => toLink(r, kinds));
}

async function saveLinks(review: string, integration: string, findings: string[], key: string, url: string, by: string, data: Record<string, unknown>) {
  if (!findings.length) return;
  const { db, t } = tenant().store.orm;
  const now = Date.now();
  const rows = findings.map((f) => ({ review_id: review, finding_id: f, integration, key, url, created_at: now, created_by: by, data: JSON.stringify(data) }));
  // One statement, so all the findings are linked or none; one already linked keeps its first issue.
  await db.insert(t.issue_links).values(rows).onConflictDoNothing();
}

// ---------------------------------------------------------------- one at a time

const lanes = new Map<string, Promise<unknown>>();

function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = lanes.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  lanes.set(key, next);
  void next.catch(() => {}).finally(() => lanes.get(key) === next && lanes.delete(key));
  return next;
}

// ---------------------------------------------------------------- planning

export interface Planned {
  change: JobChange;
  draft: IssueDraft;
  target: string;
}

async function trackerOf(id: string): Promise<{ rec: IntegrationRecord; driver: NonNullable<ReturnType<typeof issueDriver>> }> {
  const rec = await integrations().require(id);
  const driver = issueDriver(rec.kind);
  if (!driver) throw new HttpError(400, `${rec.name} isn't an issue tracker`);
  if (!rec.enabled) throw new HttpError(409, `${rec.name} is turned off`);
  return { rec, driver };
}

async function policyValues(repo: string): Promise<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(resolveAll(await policyLayers(repo))).map(([k, v]) => [k, v.value]));
}

/** The finished review, the findings asked for, and the person's right to file for each repo. */
async function loadFindings(review: string, ids: string[], rule: boolean): Promise<{ job: Job; picked: Finding[] }> {
  const job = await getJob(tenant().id, review);
  onlyPublic(job);
  if (job.state !== "done") throw new HttpError(409, "this review isn't finished");
  const wanted = [...new Set(ids.map(String))];
  if (!wanted.length) throw new HttpError(400, "pick at least one finding");
  if (wanted.length > 100) throw new HttpError(400, "at most 100 findings at a time");
  const picked: Finding[] = [];
  for (const id of wanted) {
    const f = job.findings.find((x) => x.id === id);
    if (!f) throw new HttpError(400, `no finding "${id}" in this review`);
    if (f.state === "rejected") {
      if (rule) continue;
      throw new HttpError(400, `"${f.title}" was rejected as a false positive; restore it to file an issue`);
    }
    picked.push(f);
  }
  for (const c of new Set(picked.map((f) => f.change))) requireOn("review.post", repoKey(job.changes[c]!));
  return { job, picked };
}

/** Drafts for the findings not filed yet in this tracker, grouped per change for "one". */
async function plan(req: FileRequest, job: Job, todo: Finding[], rec: IntegrationRecord, driver: NonNullable<ReturnType<typeof issueDriver>>): Promise<Planned[]> {
  const byChange = new Map<number, Finding[]>();
  for (const f of todo) byChange.set(f.change, [...(byChange.get(f.change) ?? []), f]);
  const out: Planned[] = [];
  const base = await baseUrl(req.baseUrl);
  for (const [i, fs] of byChange) {
    const change = job.changes[i]!;
    const values = await policyValues(change.repo);
    const env: DraftEnv = {
      ws: tenant().id,
      reviewId: job.id,
      baseUrl: base,
      change,
      by: req.by,
      redact: redactFromPolicy(values),
      neverSend: (values["guardrails.never_send_paths"] as string[] | undefined) ?? [],
      includeSnippet: rec.config.include_snippet !== false && values["data.store_code"] !== false,
      ...(req.rule ? { rule: req.rule } : {}),
    };
    const target = driver.targetFor(rec, change, req.target);
    if (req.mode === "one") out.push({ change, target, draft: draftMany(fs, env) });
    else for (const f of fs) out.push({ change, target, draft: draftOne(f, env) });
  }
  return out;
}

// ---------------------------------------------------------------- the API

/** What filing would send, without sending it. */
export async function previewIssues(req: FileRequest) {
  const { rec, driver } = await trackerOf(req.integration);
  const { job, picked } = await loadFindings(req.review, req.findings, !!req.rule);
  const existing = (await linksFor(job.id, rec.id)).filter((l) => picked.some((f) => f.id === l.finding_id));
  const todo = picked.filter((f) => !existing.some((l) => l.finding_id === f.id));
  const planned = todo.length ? await plan(req, job, todo, rec, driver) : [];
  return {
    tracker: { id: rec.id, kind: rec.kind, name: rec.name },
    issues: planned.map((p) => ({ title: p.draft.title, body: toMarkdown(p.draft.doc), target: p.target, findings: p.draft.findings })),
    existing,
  };
}

/** Files issues for findings; ones that already have an issue in this tracker get their link back. */
export function fileIssues(req: FileRequest): Promise<IssueFileResult> {
  return serial(`${req.review}|${req.integration}`, () => using(req.review, async () => {
    const { rec, driver } = await trackerOf(req.integration);
    const { job, picked } = await loadFindings(req.review, req.findings, !!req.rule);
    const linked = await linksFor(job.id, rec.id);
    const existing = linked.filter((l) => picked.some((f) => f.id === l.finding_id));
    const todo = picked.filter((f) => !existing.some((l) => l.finding_id === f.id));
    const result: IssueFileResult = { filed: [], existing, failed: [] };
    if (!todo.length) return result;
    const ctx = await contextFor(rec);
    const actor = req.actor;
    for (const p of await plan(req, job, todo, rec, driver)) {
      try {
        const made = await driver.create(ctx, { draft: p.draft, target: p.target, change: p.change });
        const grouped = p.draft.findings.length > 1;
        await saveLinks(job.id, rec.id, p.draft.findings, made.key, made.url, actor, { target: p.target, ...(req.rule ? { rule: req.rule } : {}), ...(grouped ? { grouped: true } : {}) });
        result.filed.push({ key: made.key, url: made.url, findings: p.draft.findings });
        await tenant().store.audit({ actor, action: "issue.filed", target: job.id, detail: { integration: rec.id, kind: rec.kind, key: made.key, findings: p.draft.findings, ...(req.rule ? { rule: req.rule } : {}) } });
      } catch (e) {
        const error = (e as Error).message;
        result.failed.push({ findings: p.draft.findings, error });
        await tenant().store.audit({ actor, action: "issue.failed", target: job.id, detail: { integration: rec.id, kind: rec.kind, findings: p.draft.findings, error, ...(req.rule ? { rule: req.rule } : {}) } });
      }
    }
    if (rec.status.state !== "connected" && result.filed.length) await integrations().setStatus(rec.id, { state: "connected", detail: `filed ${result.filed.at(-1)!.key}` });
    if (result.failed.length && !result.filed.length) await integrations().setStatus(rec.id, { state: "error", detail: result.failed[0]!.error });
    return result;
  }));
}

/** Adds lines to a finished review's notes (rules say what they filed there). */
export async function noteOnReview(id: string, lines: string[]) {
  if (!lines.length) return;
  const store = tenant().store;
  await using(id, async () => {
    const job = await store.review<Job>(id);
    if (!job) return;
    job.notes = [...job.notes, ...lines];
    await store.updateReview(job);
  });
}
