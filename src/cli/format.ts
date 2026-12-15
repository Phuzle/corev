import { createHash } from "node:crypto";
import type { Category, Finding, Review, Severity } from "../shared/api";
import { SITE_URL } from "../edition";

// What `corev review` prints and writes: plain text for the log, JSON for scripts, SARIF
// for GitHub code scanning (Markdown comes from the server's own /markdown route). Pure
// functions of a finished review, so tests can check each format without a server.

/** The policy that lets (true) or stops (false) CI failing a job on findings. */
export const FAIL_POLICY_KEY = "ci.fail_jobs";

export const SEVERITY_ORDER: Severity[] = ["critical", "major", "minor", "nit"];
export type FailLevel = Severity | "none";

/** `--fail-on` value to a level: corev's own severities, plus the usual high/medium/low. */
export function failLevel(v: string): FailLevel | undefined {
  const s = v.trim().toLowerCase();
  const alias: Record<string, FailLevel> = { high: "major", medium: "minor", low: "nit", off: "none", never: "none" };
  if (s === "none" || (SEVERITY_ORDER as string[]).includes(s)) return s as FailLevel;
  return alias[s];
}

/** `ci.cli.check`: who is calling and what they may do here. */
export interface CiCheck {
  workspace: string;
  edition: "personal" | "enterprise";
  actor: string;
  kind: string;
  can: { run: boolean; post: boolean; view: boolean };
}

/** `ci.cli.gate`: the level this review may fail a job at, after the org's policy. */
export interface CiGate {
  fail_on: FailLevel;
  allowed: boolean;
  reason: string | null;
}

export type Counts = Record<Severity, number> & { total: number };

/** Findings that count: everything but those a person rejected. */
export const liveFindings = (r: Pick<Review, "findings">) => r.findings.filter((f) => f.state !== "rejected");

export function countFindings(r: Pick<Review, "findings">): Counts {
  const c: Counts = { critical: 0, major: 0, minor: 0, nit: 0, total: 0 };
  for (const f of liveFindings(r)) {
    c[f.severity] = (c[f.severity] ?? 0) + 1;
    c.total++;
  }
  return c;
}

/** Findings at or above `level` (none for "none"). */
export function failingFindings(r: Pick<Review, "findings">, level: FailLevel): Finding[] {
  if (level === "none") return [];
  const max = SEVERITY_ORDER.indexOf(level);
  return liveFindings(r).filter((f) => SEVERITY_ORDER.indexOf(f.severity) <= max);
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function countsLine(c: Counts) {
  const parts = SEVERITY_ORDER.filter((s) => c[s]).map((s) => `${c[s]} ${s}`);
  return `${plural(c.total, "finding")}${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

const sortFindings = (fs: Finding[]) => [...fs].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || a.path.localeCompare(b.path) || a.line - b.line);
const where = (f: Finding) => `${f.path}:${f.start_line && f.start_line !== f.line ? `${f.start_line}-` : ""}${f.line}`;

/** The log's view: one line per finding, worst first. */
export function renderText(r: Review, url: string | null): string {
  const lines = [`corev review ${r.id}: ${r.state} · ${countsLine(countFindings(r))}`];
  if (url) lines.push(url);
  if (r.error) lines.push(`error: ${r.error}`);
  const fs = sortFindings(liveFindings(r));
  if (fs.length) lines.push("");
  for (const f of fs) lines.push(`  ${f.severity.toUpperCase().padEnd(8)} ${f.category.padEnd(15)} ${where(f)}  ${f.title}`);
  return lines.join("\n");
}

export interface JsonReport {
  id: string;
  url: string | null;
  state: Review["state"];
  title: string;
  summary: string;
  counts: Counts;
  fail_on: FailLevel;
  failed: boolean;
  changes: { ref: string; repo: string; url: string | null; posted: string | null }[];
  findings: { id: string; severity: Severity; category: Category; path: string; line: number; start_line: number; title: string; body: string; suggestion: string; repo: string }[];
}

export function renderJson(r: Review, url: string | null, failOn: FailLevel): JsonReport {
  return {
    id: r.id,
    url,
    state: r.state,
    title: r.title,
    summary: r.summary,
    counts: countFindings(r),
    fail_on: failOn,
    failed: failingFindings(r, failOn).length > 0,
    changes: r.changes.map((c) => ({ ref: c.ref, repo: c.repo, url: c.url, posted: c.posted?.url ?? null })),
    findings: sortFindings(liveFindings(r)).map((f) => ({
      id: f.id, severity: f.severity, category: f.category, path: f.path, line: f.line, start_line: f.start_line || f.line,
      title: f.title, body: f.body, suggestion: f.suggestion, repo: r.changes[f.change]?.repo ?? "",
    })),
  };
}

// ---------------------------------------------------------------- SARIF 2.1.0

const CATEGORY_HELP: Record<Category, string> = {
  bug: "Code that does the wrong thing.",
  security: "A weakness an attacker could use, or a leaked secret.",
  performance: "Work that is slower or heavier than it needs to be.",
  reliability: "Code that fails under load, on bad input, or when something else fails.",
  maintainability: "Code that is hard to change safely.",
  tests: "Missing or wrong tests for the change.",
  docs: "Docs or comments that don't match the code.",
  style: "Style and naming.",
};

/** SARIF result levels: critical and major fail a code scanning check by default; minor warns. */
const LEVEL: Record<Severity, "error" | "warning" | "note"> = { critical: "error", major: "error", minor: "warning", nit: "note" };

export const sarifRuleId = (c: Category) => `corev/${c}`;

/**
 * A SARIF 2.1.0 log GitHub code scanning accepts (`github/codeql-action/upload-sarif`):
 * one rule per finding category, one result per finding, with the head-side line.
 */
export function toSarif(r: Review, opts: { version: string; url?: string | null }) {
  const fs = sortFindings(liveFindings(r));
  const cats = [...new Set(fs.map((f) => f.category))].sort();
  const rules = cats.map((c) => ({
    id: sarifRuleId(c),
    name: c[0]!.toUpperCase() + c.slice(1),
    shortDescription: { text: `corev: ${c}` },
    fullDescription: { text: CATEGORY_HELP[c] ?? c },
    helpUri: SITE_URL,
    defaultConfiguration: { level: "warning" },
    properties: { tags: ["corev", c, ...(c === "security" ? ["security"] : [])], precision: "medium" },
  }));
  const results = fs.map((f) => {
    // A finding on a removed line (LEFT) points at the old file; code scanning wants the head file.
    const line = f.side === "LEFT" ? (f.line_pair?.new ?? null) : f.line;
    const start = f.side === "LEFT" ? line : f.start_line || f.line;
    const region = line && line > 0 ? { region: { startLine: Math.max(1, Math.min(start ?? line, line)), endLine: line } } : {};
    const text = [f.title, f.body, f.suggestion && f.side === "RIGHT" ? `Suggested change:\n${f.suggestion}` : ""].filter(Boolean).join("\n\n");
    return {
      ruleId: sarifRuleId(f.category),
      ruleIndex: cats.indexOf(f.category),
      level: LEVEL[f.severity],
      message: { text },
      locations: [{ physicalLocation: { artifactLocation: { uri: encodeURI(f.path.replace(/^\/+/, "")), uriBaseId: "%SRCROOT%" }, ...region } }],
      partialFingerprints: { "corevFinding/v1": createHash("sha256").update(`${f.category}\0${f.path}\0${f.title}`).digest("hex").slice(0, 32) },
      properties: { severity: f.severity, finding: f.id, repo: r.changes[f.change]?.repo ?? "", ...(f.agents?.length ? { agents: f.agents } : {}) },
    };
  });
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0" as const,
    runs: [
      {
        tool: { driver: { name: "corev", version: opts.version, informationUri: SITE_URL, rules } },
        // A stable category, so code scanning closes alerts a later run no longer reports.
        automationDetails: { id: "corev/" },
        originalUriBaseIds: { "%SRCROOT%": { description: { text: "The repository root" } } },
        results,
        properties: { review: r.id, ...(opts.url ? { url: opts.url } : {}) },
      },
    ],
  };
}
