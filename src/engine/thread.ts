import { annotateDiff } from "../diff";
import { type Carried, carryOver, changedSince, dedupeAcrossRuns, followupMemory, type Interdiff, suppressRejected } from "./followup";
import type { Finding } from "./types";

// A PR's review thread (plan §5a): what a new run learns from the last finished
// run of the same PR, and how its findings join the earlier ones.

export interface PreviousRun {
  id: string;
  head_sha: string;
  base_sha: string;
  /** safeDiff of the PR at that head. */
  diff: string;
  summary: string;
  findings: Finding[];
  /** Findings people rejected, kept even after they leave `findings`. */
  rejected: Finding[];
}

export interface FollowupPlan {
  interdiff: Interdiff;
  /** Files to review this run; undefined means all of them. */
  include?: string[];
  carried: Carried<Finding>[];
  /** The block agents get (followupMemory). */
  memory: string;
}

export interface FollowupResult {
  findings: Finding[];
  /** Earlier findings no longer in the code. */
  resolved: { finding: Finding; status: "fixed" | "outdated"; why: string }[];
  /** New findings dropped because a person rejected the same one before. */
  suppressed: { finding: Finding; reason: string }[];
  duplicates: number;
}

/**
 * Plan a run on top of the previous one. Same head: a rerun, so the whole PR
 * is in scope (the run's own options narrow it). New commits: only the files
 * that changed since, unless `mode` is "full" or the branch was rewritten.
 */
export function planFollowup(prev: PreviousRun, now: { head_sha: string; base_sha: string; diff: string }, opts: { mode: "incremental" | "full"; notes?: string; budgetTokens?: number }): FollowupPlan {
  const sameHead = prev.head_sha === now.head_sha;
  const interdiff: Interdiff = sameHead
    ? { mode: "full", reason: "same commit as the last run" }
    : opts.mode === "full"
      ? { mode: "full", reason: "policy review.followup is full" }
      : changedSince({ oldDiff: prev.diff, newDiff: now.diff, rewritten: prev.base_sha !== now.base_sha });
  const carried = carryOver(prev.findings, annotateDiff(now.diff));
  const include = interdiff.mode === "incremental" ? Object.keys(interdiff.files) : undefined;
  const memory = followupMemory({
    summary: prev.summary,
    findings: [...carried.map((c) => ({ finding: c.finding, status: c.status })), ...prev.rejected.map((f) => ({ finding: f }))],
    notes: opts.notes,
    head: prev.head_sha.slice(0, 12),
    budgetTokens: opts.budgetTokens ?? 2_000,
  });
  return { interdiff, include, carried, memory };
}

/** Earlier findings still in the code, then this run's new ones, minus repeats and rejected ones. */
export function mergeFollowup(prev: PreviousRun, plan: FollowupPlan, fresh: Finding[]): FollowupResult {
  const open = plan.carried
    .filter((c) => c.status === "still_present" || c.status === "unknown")
    .map((c) => ({ ...c.finding, carried: { from: prev.id, status: c.status as "still_present" | "unknown" } }));
  const resolved = plan.carried
    .filter((c) => c.status === "fixed" || c.status === "outdated")
    .map((c) => ({ finding: c.finding, status: c.status as "fixed" | "outdated", why: c.why }));
  // This run numbers its findings from f1 again; renumber any that clash with ids kept from earlier runs.
  const taken = new Set([...open, ...resolved.map((r) => r.finding), ...prev.rejected].map((f) => f.id));
  let n = Math.max(0, ...[...taken, ...fresh.map((f) => f.id)].map((id) => Number(/^f(\d+)$/.exec(id)?.[1] ?? 0)));
  const renumbered = fresh.map((f) => (taken.has(f.id) ? { ...f, id: `f${++n}` } : f));
  const { kept, dropped } = suppressRejected(renumbered, prev.rejected);
  const { merged, duplicates } = dedupeAcrossRuns(open, kept.map((d) => d.finding));
  return { findings: merged, resolved, suppressed: dropped.map((d) => ({ finding: d.finding, reason: d.reason })), duplicates: duplicates.length };
}
