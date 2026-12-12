/**
 * Memory (plan §5d): short markdown notes that reviews in their scope start
 * with. Entries are tenant data. A PR can never write them: people write them,
 * repo files are read from the base branch, and corev only proposes them from
 * reviewer actions, for someone with `memory.approve` to accept.
 */
import { HttpError } from "../exec";
import { isLanguageId, type LanguageId } from "../engine/languages";
import { globToRegExp } from "../engine/skills";

export const MEMORY_SOURCES = [
  "person",
  "repo_file",
  "proposed:rejected_findings",
  "proposed:accepted_findings",
  "proposed:stack",
  "proposed:cori",
  /** An agent through corev's MCP server (`propose_memory`). */
  "proposed:mcp",
] as const;
export type MemorySource = (typeof MEMORY_SOURCES)[number];
export type ProposalSource = Extract<MemorySource, `proposed:${string}`>;
export const PROPOSAL_SOURCES = MEMORY_SOURCES.filter((s): s is ProposalSource => s.startsWith("proposed:"));
export type ProposalState = "pending" | "approved" | "dismissed";

/** `tenant`, `team:<id>` or `repo:<key>`. */
export type MemoryScope = string;
export type ScopeKind = "tenant" | "team" | "repo";

export interface MemoryTab {
  id: string;
  scope: MemoryScope;
  name: string;
  position: number;
}

export interface MemoryEntry {
  id: string;
  tab: string;
  /** The tab's name, for labels: `memory:<id> (<tab_name>)`. */
  tab_name: string;
  scope: MemoryScope;
  body: string;
  /** Globs; empty matches every path. */
  paths: string[];
  /** Empty matches every language. */
  languages: LanguageId[];
  tags: string[];
  author: string | null;
  source: MemorySource;
  created: number;
  updated: number;
  last_used: number | null;
  use_count: number;
  review_by: number | null;
}

export interface Evidence {
  text: string;
  /** Finding ids, review ids or URLs. */
  links: string[];
}

export interface MemoryProposal {
  id: string;
  scope: MemoryScope;
  /** Suggested tab name; the approver can pick another tab. */
  tab_name: string;
  body: string;
  paths: string[];
  languages: LanguageId[];
  tags: string[];
  source: ProposalSource;
  evidence: Evidence;
  proposer: string;
  /** Same key, same idea: a key already pending, approved or dismissed in the scope isn't proposed again. */
  key: string | null;
  state: ProposalState;
  created: number;
  decided: number | null;
  decided_by: string | null;
  /** The entry an approval created. */
  entry: string | null;
}

export type MemoryAction =
  | "memory.tab.create"
  | "memory.tab.update"
  | "memory.tab.delete"
  | "memory.tab.reorder"
  | "memory.entry.create"
  | "memory.entry.update"
  | "memory.entry.delete"
  | "memory.proposal.create"
  | "memory.proposal.approve"
  | "memory.proposal.dismiss"
  | "memory.import";

/** One per change. `detail` never holds a body, only ids, field names, sizes and redaction kinds. */
export interface MemoryAuditEvent {
  action: MemoryAction;
  actor: string;
  scope: MemoryScope;
  target: string;
  detail?: Record<string, unknown>;
}

export interface MemoryLimits {
  /** Characters in one body. */
  entryChars: number;
  /** UTF-8 bytes of all bodies in one scope, by scope kind. */
  scopeBytes: Record<ScopeKind, number>;
  tabsPerScope: number;
  tabNameChars: number;
  globsPerEntry: number;
  tagsPerEntry: number;
  tagChars: number;
  pendingPerScope: number;
  evidenceChars: number;
  evidenceLinks: number;
}

export const MEMORY_LIMITS: MemoryLimits = {
  entryChars: 4_000,
  scopeBytes: { tenant: 256 * 1024, team: 128 * 1024, repo: 128 * 1024 },
  tabsPerScope: 30,
  tabNameChars: 64,
  globsPerEntry: 20,
  tagsPerEntry: 20,
  tagChars: 40,
  pendingPerScope: 200,
  evidenceChars: 2_000,
  evidenceLinks: 50,
};

/** An HttpError, so a route can pass it straight to the client. */
export class MemoryError extends HttpError {
  constructor(status: 400 | 404 | 409 | 413, message: string) {
    super(status, message);
    this.name = "MemoryError";
  }
}

// ---------------------------------------------------------------- validation

const SCOPE_RE = /^(?:tenant|team:[\w.-]{1,64}|repo:[\w.:/@~+-]{1,300})$/;
export const ID_RE = /^[\w-]{1,64}$/;

export function scopeKind(scope: string): ScopeKind {
  if (!SCOPE_RE.test(scope)) throw new MemoryError(400, `scope must be tenant, team:<id> or repo:<key>, got ${JSON.stringify(scope.slice(0, 80))}`);
  return scope === "tenant" ? "tenant" : scope.startsWith("team:") ? "team" : "repo";
}

export function checkId(id: unknown, what: string): string {
  if (typeof id !== "string" || !ID_RE.test(id)) throw new MemoryError(400, `${what} id must be 1–64 letters, digits, _ or -`);
  return id;
}

export function checkTabName(name: unknown, limits: MemoryLimits): string {
  const n = typeof name === "string" ? name.trim() : "";
  if (!n) throw new MemoryError(400, "tab name is empty");
  if (n.length > limits.tabNameChars) throw new MemoryError(400, `tab name is over ${limits.tabNameChars} characters`);
  if (/[\u0000-\u001f<>"]/.test(n)) throw new MemoryError(400, "tab name can't hold control characters, <, > or \"");
  return n;
}

export function checkBody(body: unknown, limits: MemoryLimits): string {
  if (typeof body !== "string") throw new MemoryError(400, "body must be text");
  const b = body.replace(/\r\n?/g, "\n").trim();
  if (!b) throw new MemoryError(400, "body is empty");
  if (b.length > limits.entryChars) throw new MemoryError(413, `body is ${b.length} characters; the limit is ${limits.entryChars}. Split it into smaller entries.`);
  return b;
}

function list(value: unknown, key: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new MemoryError(400, `${key} must be a list`);
  return value.map((v, i) => {
    if (typeof v !== "string" || !v.trim()) throw new MemoryError(400, `${key}[${i}] must be non-empty text`);
    return v.trim();
  });
}

export function checkPaths(value: unknown, limits: MemoryLimits): string[] {
  const globs = [...new Set(list(value, "paths"))];
  if (globs.length > limits.globsPerEntry) throw new MemoryError(400, `at most ${limits.globsPerEntry} path globs per entry`);
  for (const g of globs) {
    if (g.length > 300) throw new MemoryError(400, "a path glob is over 300 characters");
    try {
      globToRegExp(g);
    } catch (e) {
      throw new MemoryError(400, `path glob ${JSON.stringify(g)} is not valid: ${(e as Error).message}`);
    }
  }
  return globs;
}

export function checkLanguages(value: unknown): LanguageId[] {
  const ids = [...new Set(list(value, "languages").map((l) => l.toLowerCase()))];
  for (const l of ids) if (!isLanguageId(l)) throw new MemoryError(400, `unknown language ${JSON.stringify(l)}`);
  return ids as LanguageId[];
}

export function checkTags(value: unknown, limits: MemoryLimits): string[] {
  const tags = [...new Set(list(value, "tags"))];
  if (tags.length > limits.tagsPerEntry) throw new MemoryError(400, `at most ${limits.tagsPerEntry} tags per entry`);
  for (const t of tags) if (t.length > limits.tagChars || /[\u0000-\u001f]/.test(t)) throw new MemoryError(400, `tag ${JSON.stringify(t.slice(0, 50))} is over ${limits.tagChars} characters or holds control characters`);
  return tags;
}

export function checkEvidence(value: unknown, limits: MemoryLimits): Evidence {
  const e = (value ?? {}) as Partial<Evidence>;
  if (typeof e !== "object") throw new MemoryError(400, "evidence must be { text, links }");
  const text = typeof e.text === "string" ? e.text.trim() : "";
  if (text.length > limits.evidenceChars) throw new MemoryError(413, `evidence text is over ${limits.evidenceChars} characters`);
  const links = list(e.links, "evidence.links");
  if (links.length > limits.evidenceLinks) throw new MemoryError(400, `at most ${limits.evidenceLinks} evidence links`);
  if (links.some((l) => l.length > 500)) throw new MemoryError(400, "an evidence link is over 500 characters");
  return { text, links };
}

export function checkTime(value: unknown, key: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new MemoryError(400, `${key} must be a time in milliseconds`);
  return value;
}
