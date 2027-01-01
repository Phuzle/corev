import { repoMatches } from "../../auth/rbac";
import { runAs, SYSTEM_ACTOR } from "../../auth/worker";
import { repoKey } from "../../engine/setup";
import type { Finding, Job, JobChange } from "../../review";
import type { IssueRule } from "../../shared/issues";
import { inWorker, tenant } from "../../worker/context";
import { integrations } from "../runtime";
import type { IntegrationRecord } from "../types";
import { sevRank } from "./body";
import { fileIssues, noteOnReview } from "./file";
import { issueDriver } from "./index";

// Rules file issues by themselves when a review finishes, e.g. "critical security
// findings in acme/* → Jira SEC". They run as corev, are logged in the tenant audit log
// and in the review's notes, and never file a finding twice (issue_links is unique).

export function rulesOf(r: IntegrationRecord): IssueRule[] {
  return (Array.isArray(r.config.rules) ? (r.config.rules as IssueRule[]) : []).filter((x) => x && typeof x === "object");
}

/** "acme/*" matches the repo; "github:acme/*" matches the repo key. */
export function repoRuleMatches(patterns: string[], change: Pick<JobChange, "provider" | "repo" | "ref">): boolean {
  if (!patterns.length) return true;
  const key = repoKey(change);
  return patterns.some((p) => (p.includes(":") ? repoMatches(p, key) : repoMatches(p, change.repo)));
}

export function ruleMatches(rule: IssueRule, f: Finding, change: JobChange): boolean {
  if (!rule.enabled || f.state === "rejected") return false;
  if (sevRank(f.severity) < sevRank(rule.min_severity)) return false;
  if (rule.categories?.length && !rule.categories.includes(f.category)) return false;
  return repoRuleMatches(rule.repos ?? [], change);
}

/** Which findings each rule of each enabled tracker would file for a review. */
export async function matchRules(job: Job, only?: string): Promise<{ rec: IntegrationRecord; rule: IssueRule; findings: Finding[] }[]> {
  const out: { rec: IntegrationRecord; rule: IssueRule; findings: Finding[] }[] = [];
  for (const rec of await integrations().list()) {
    if (!rec.enabled || !issueDriver(rec.kind) || (only && rec.id !== only)) continue;
    for (const rule of rulesOf(rec)) {
      const findings = job.findings.filter((f) => job.changes[f.change] && ruleMatches(rule, f, job.changes[f.change]!));
      if (findings.length) out.push({ rec, rule, findings });
    }
  }
  return out;
}

/** Files what the rules match on a finished review, as corev. */
export async function runRules(id: string): Promise<void> {
  const job = await tenant().store.review<Job>(id);
  if (!job || job.private_to || job.was_private || job.state !== "done") return;
  const notes: string[] = [];
  for (const { rec, rule, findings } of await matchRules(job)) {
    const label = rule.name || rule.id;
    try {
      const r = await runAs(SYSTEM_ACTOR, () => fileIssues({ review: id, integration: rec.id, findings: findings.map((f) => f.id), mode: rule.mode, ...(rule.target ? { target: rule.target } : {}), rule: label, by: "", actor: "corev" }));
      for (const x of r.filed) notes.push(`Issue ${x.key} filed in ${rec.name} for ${x.findings.length === 1 ? `“${findings.find((f) => f.id === x.findings[0])?.title ?? x.findings[0]}”` : `${x.findings.length} findings`} (rule “${label}”).`);
      for (const x of r.failed) notes.push(`Rule “${label}” couldn't file ${x.findings.length === 1 ? "an issue" : `${x.findings.length} findings`} in ${rec.name}: ${x.error}`);
    } catch (e) {
      notes.push(`Rule “${label}” couldn't file in ${rec.name}: ${(e as Error).message}`);
      await tenant().store.audit({ actor: "corev", action: "issue.failed", target: id, detail: { integration: rec.id, kind: rec.kind, rule: label, error: (e as Error).message } });
    }
  }
  await noteOnReview(id, notes);
}

let wired = false;

/** Taps finished reviews, as src/triggers does. Called once per worker. */
export function wireIssueRules() {
  if (wired || !inWorker()) return;
  wired = true;
  const c = tenant();
  const done = new Set<string>();
  const emit = c.emit;
  c.emit = (name, data) => {
    emit(name, data);
    if (name !== "review") return;
    const r = data as { id: string; state: string };
    // A finished review is saved again when it's posted or edited: act on it once.
    if (r.state !== "done" || done.has(r.id)) return;
    done.add(r.id);
    if (done.size > 5000) done.delete(done.values().next().value!);
    setTimeout(() => void runRules(r.id).catch((e) => console.error("[issues] rules:", (e as Error).message)), 0);
  };
}

/** Tests: tap again after setTenant installs a fresh context. */
export const unwireIssueRules = () => {
  wired = false;
};
