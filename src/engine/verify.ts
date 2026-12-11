import { type Anchors, findAnchor } from "../diff";
import { dropForbidden } from "../policy/guardrails";
import { type Finding, SEVERITIES } from "./types";

// The deterministic half of verification: re-check anchors, merge duplicates
// reported by several agents, combine independent verifiers, and remove
// forbidden suggestions. The model half (VERIFY_SYSTEM) runs in the executor.

const rank = (s: Finding["severity"]) => SEVERITIES.indexOf(s); // 0 is most severe

const words = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? []);

function similar(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

const range = (f: Finding) => [f.start_line || f.line, f.line] as const;

/**
 * Same problem: overlapping lines and the same category or a similar title, or
 * nearby lines (within 2: agents anchor a few lines apart) with a similar
 * title. Different problems on neighbouring lines stay apart.
 */
export function isDuplicate(a: Finding, b: Finding): boolean {
  if (a.change !== b.change || a.path !== b.path || a.side !== b.side) return false;
  const [a0, a1] = range(a);
  const [b0, b1] = range(b);
  if (a0 > b1 + 2 || b0 > a1 + 2) return false;
  const overlap = a0 <= b1 && b0 <= a1;
  const titles = similar(a.title, b.title);
  return overlap ? a.category === b.category || titles >= 0.4 : titles >= 0.6;
}

/** Merges duplicates: the more severe one wins, and the agents that found it add up. */
export function dedupe(findings: Finding[]): Finding[] {
  const out: Finding[] = [];
  for (const f of findings) {
    const i = out.findIndex((o) => isDuplicate(o, f));
    if (i < 0) {
      out.push({ ...f, agents: [...f.agents] });
      continue;
    }
    const o = out[i];
    const winner = rank(f.severity) < rank(o.severity) || (rank(f.severity) === rank(o.severity) && !o.suggestion && !!f.suggestion) ? f : o;
    out[i] = { ...winner, id: o.id, agents: [...new Set([...o.agents, ...f.agents])], memory: [...new Set([...(o.memory ?? []), ...(f.memory ?? [])])] };
  }
  return out;
}

/** Findings whose anchor no longer fits the diff become summary-only instead of being dropped. */
export function reanchor(findings: Finding[], anchors: Anchors[]): Finding[] {
  return findings.map((f) => {
    const a = findAnchor(anchors[f.change] ?? {}, f.path, f.side, f.line, f.start_line);
    return { ...f, start_line: a.start_line, inline: a.ok, snippet: a.snippet, line_pair: a.line_pair };
  });
}

export interface Decision {
  id: string;
  verdict: "keep" | "drop";
  reason: string;
  severity: "" | Finding["severity"];
  body: string;
}

/** Applies one verifier's decisions. Findings it said nothing about are kept unchanged. */
export function applyDecisions(findings: Finding[], decisions: Decision[], verifier: string): { kept: Finding[]; dropped: { finding: Finding; reason: string }[] } {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const kept: Finding[] = [];
  const dropped: { finding: Finding; reason: string }[] = [];
  for (const f of findings) {
    const d = byId.get(f.id);
    if (!d) {
      kept.push(f);
      continue;
    }
    if (d.verdict === "drop") {
      dropped.push({ finding: f, reason: d.reason });
      continue;
    }
    const body = d.body.trim();
    kept.push({
      ...f,
      severity: d.severity || f.severity,
      body: body && body.length < f.body.length * 1.2 ? body : f.body,
      verified: { by: [...(f.verified?.by ?? []), verifier], note: d.reason || f.verified?.note },
    });
  }
  return { kept, dropped };
}

/** With several independent verifiers, a finding survives only if every one kept it. */
export function agree(results: Finding[][]): Finding[] {
  if (results.length === 0) return [];
  if (results.length === 1) return results[0];
  const [first, ...rest] = results;
  return first
    .filter((f) => rest.every((r) => r.some((g) => g.id === f.id)))
    .map((f) => {
      const others = rest.map((r) => r.find((g) => g.id === f.id)!);
      // The most cautious severity among verifiers that kept it.
      const sev = [f, ...others].reduce((s, g) => (rank(g.severity) > rank(s) ? g.severity : s), f.severity);
      return { ...f, severity: sev, verified: { by: [...new Set([f, ...others].flatMap((g) => g.verified?.by ?? []))], note: f.verified?.note } };
    });
}

/** Last deterministic step before findings are stored: forbidden suggestions lose the suggestion, not the finding. */
export function stripForbidden(findings: Finding[], patterns: readonly string[]): { findings: Finding[]; stripped: number } {
  if (!patterns.length) return { findings, stripped: 0 };
  const { dropped } = dropForbidden(findings.map((f) => ({ id: f.id, severity: f.severity, suggestion: f.suggestion })), patterns);
  const ids = new Set(dropped.map((d) => d.id));
  return { findings: findings.map((f) => (ids.has(f.id) ? { ...f, suggestion: "" } : f)), stripped: ids.size };
}

/** Most severe first, then by change, path and line. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => rank(a.severity) - rank(b.severity) || a.change - b.change || a.path.localeCompare(b.path) || a.line - b.line);
}
