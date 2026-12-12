import type { JobChange } from "../../review";
import type { IssueKind, IssueOption, IssueRule, IssueSeverity } from "../../shared/issues";
import { DEFAULT_SEVERITY_MAP, ISSUE_SEVERITIES } from "../../shared/issues";
import type { IntegrationContext, IntegrationDriver, IntegrationRecord } from "../types";
import type { IssueDraft } from "./body";

export interface CreateInput {
  draft: IssueDraft;
  /** Where to file: a Jira project key, a Linear team id, "owner/repo", "group/project". */
  target: string;
  /** The reviewed change (for "file in the reviewed repo"). */
  change: JobChange;
}

export interface Created {
  /** "SEC-12", "ENG-341", "acme/orders#88", "group/proj#5". */
  key: string;
  url: string;
}

/** A tracker: the framework's driver plus filing. */
export interface IssueDriver extends IntegrationDriver {
  kind: IssueKind;
  /** Where an issue for `change` goes: the rule's target, else the integration's default. Throws when there's nowhere. */
  targetFor(r: IntegrationRecord, change: JobChange | null, override?: string): string;
  /** "Jira SEC", "the reviewed repo" — for menus. */
  describe(r: IntegrationRecord): string;
  create(ctx: IntegrationContext, input: CreateInput): Promise<Created>;
  /** Choices for the setup form, read with the saved credentials (projects, issue types, teams…). */
  options?(ctx: IntegrationContext, what: string, arg?: string): Promise<IssueOption[]>;
}

// ---------------------------------------------------------------- config helpers

export const strOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : typeof v === "string" ? v.split(",").map((x) => x.trim()).filter(Boolean) : []);

/** The severity → priority (or label) map: the integration's own, else the tracker's default. An explicit "" turns one off. */
export function severityValue(r: IntegrationRecord, kind: IssueKind, s: IssueSeverity): string | number | undefined {
  const own = r.config.severity_map as Record<string, unknown> | undefined;
  const v = own && Object.hasOwn(own, s) ? own[s] : DEFAULT_SEVERITY_MAP[kind][s];
  return v === "" || v === null || v === undefined ? undefined : (v as string | number);
}

/** Problems shared by every tracker's config: labels, the severity map, rules. */
export function commonProblems(config: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (config.labels !== undefined && !Array.isArray(config.labels)) out.push("labels must be a list");
  if (listOf(config.labels).some((l) => l.length > 100)) out.push("a label is longer than 100 characters");
  const m = config.severity_map;
  if (m !== undefined && (typeof m !== "object" || m === null || Array.isArray(m))) out.push("severity_map must map severities to values");
  else if (m) for (const k of Object.keys(m)) if (!(ISSUE_SEVERITIES as readonly string[]).includes(k)) out.push(`severity_map: "${k}" isn't a severity`);
  if (config.rules !== undefined) {
    if (!Array.isArray(config.rules)) out.push("rules must be a list");
    else (config.rules as unknown[]).forEach((r, i) => out.push(...ruleProblems(r, i)));
  }
  return out;
}

function ruleProblems(v: unknown, i: number): string[] {
  const r = v as Partial<IssueRule>;
  const at = `rule ${i + 1}`;
  if (!r || typeof r !== "object") return [`${at} isn't an object`];
  const out: string[] = [];
  if (typeof r.id !== "string" || !/^[\w-]{1,40}$/.test(r.id)) out.push(`${at}: id must be 1-40 letters, digits, - or _`);
  if (!(ISSUE_SEVERITIES as readonly string[]).includes(String(r.min_severity))) out.push(`${at}: min_severity must be one of ${ISSUE_SEVERITIES.join(", ")}`);
  if (r.mode !== "each" && r.mode !== "one") out.push(`${at}: mode must be "each" or "one"`);
  if (r.categories !== undefined && !Array.isArray(r.categories)) out.push(`${at}: categories must be a list`);
  if (r.repos !== undefined && !Array.isArray(r.repos)) out.push(`${at}: repos must be a list`);
  if (r.target !== undefined && typeof r.target !== "string") out.push(`${at}: target must be text`);
  return out;
}

/** Labels for an issue: the integration's, plus the severity's when the map gives a label (GitHub, GitLab). */
export function labelsFor(r: IntegrationRecord, severityLabel?: string | number): string[] {
  const out = listOf(r.config.labels);
  if (typeof severityLabel === "string" && severityLabel && !out.includes(severityLabel)) out.push(severityLabel);
  return out;
}
