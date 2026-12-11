import type { ToolDef, ToolHandlers } from "../connectors";
import { type Anchors, type AnnotatedDiff, findAnchor, type Side } from "../diff";
import { neverSend } from "../policy/never-send";
import { type RedactOptions, redactText } from "../policy/redact";
import type { Change } from "../providers/types";
import { detectLanguage } from "./languages";
import { globToRegExp, READ_SKILL_TOOL, type RoutedSkill, readSkill } from "./skills";
import { CATEGORIES, type Finding, SEVERITIES, type ToolName } from "./types";

// The read-only tools agents get, and the report_finding tool that records
// what they find. Nothing here writes, runs a process or reaches the network
// beyond reading files of the change being reviewed. Every file goes through
// never-send and redaction first, so tools can't be used to read around them.

/** One change as the engine sees it after guardrails ran on it. */
export interface PreparedChange {
  index: number;
  change: Change;
  annotated: AnnotatedDiff;
  /** Annotated diff text per file path. */
  fileDiffs: Map<string, string>;
  /** Paths left out by never-send, with the rule. */
  leftOut: Map<string, string>;
}

export interface ToolEnv {
  changes: PreparedChange[];
  /** The files this agent copy is responsible for, per change index. */
  assigned: Map<number, Set<string>>;
  neverSend: readonly string[];
  redact: RedactOptions;
  skills: RoutedSkill[];
  /** Reads are cached per run so fan-out copies don't fetch the same file twice. */
  cache: Map<string, Promise<string | null>>;
  /** Where report_finding puts what it accepts. */
  report(f: Omit<Finding, "id" | "agents">): void;
  /** Redaction hits from tool output, for the audit log. */
  onRedacted(n: number): void;
}

/** Splits corev's annotated diff into one block per file, keyed by the file's new path. */
export function splitAnnotated(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const blocks = text.split(/\n(?=diff --git )/);
  for (const block of blocks) {
    if (!block.startsWith("diff --git ")) continue;
    const plus = /^\+\+\+ (?:b\/)?(.+)$/m.exec(block);
    const minus = /^--- (?:a\/)?(.+)$/m.exec(block);
    const head = /^diff --git a\/(.+) b\/(.+)$/m.exec(block);
    const path = plus && plus[1] !== "/dev/null" ? plus[1] : minus && minus[1] !== "/dev/null" ? minus[1] : head?.[2];
    if (path) out.set(path.trim(), block);
  }
  return out;
}

const MAX_READ_LINES = 1_500;
const MAX_SEARCH_HITS = 60;

const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDef => ({
  name,
  description,
  input_schema: { type: "object", properties, required, additionalProperties: false },
});

const changeProp = { change: { type: "integer", description: "Change number from the change list (1-based). Default 1." } };

export const TOOL_DEFS: Record<ToolName | "report_finding", ToolDef> = {
  list_changed_files: tool("list_changed_files", "List the files changed in the review, with status, size of the change and language. Files marked yours are the ones you are responsible for.", {}),
  get_diff: tool("get_diff", "The annotated diff of one changed file. New-side lines are labelled R<n>, removed lines L<n>; cite these numbers in findings.", { path: { type: "string" }, ...changeProp }, ["path"]),
  read_file: tool(
    "read_file",
    "Read a file of the repository, after the change (ref head) or before it (ref base), with line numbers. Use it to check how changed code is called or what it relies on.",
    {
      path: { type: "string" },
      ref: { type: "string", enum: ["head", "base"] },
      start_line: { type: "integer", minimum: 1 },
      end_line: { type: "integer", minimum: 1 },
      ...changeProp,
    },
    ["path"],
  ),
  search: tool(
    "search",
    "Search the changed files (after the change) for a regular expression. Returns path:line: text for each match.",
    { pattern: { type: "string" }, path_glob: { type: "string", description: "Optional glob to narrow the files, e.g. src/**/*.ts" } },
    ["pattern"],
  ),
  read_skill: READ_SKILL_TOOL as unknown as ToolDef,
  report_finding: tool(
    "report_finding",
    "Report one problem. Anchor it to a line of the annotated diff: side RIGHT with an R<n> number, or LEFT with an L<n> number. Call once per problem. A rejected call explains how to fix the anchor.",
    {
      ...changeProp,
      path: { type: "string" },
      side: { type: "string", enum: ["RIGHT", "LEFT"] },
      line: { type: "integer", minimum: 1 },
      start_line: { type: "integer", minimum: 0, description: "First line for a multi-line finding (same side and hunk), or 0." },
      severity: { type: "string", enum: [...SEVERITIES] },
      category: { type: "string", enum: [...CATEGORIES] },
      title: { type: "string", description: "One line naming the problem." },
      body: { type: "string", description: "What is wrong, when it goes wrong (a concrete input or sequence), and how to fix it. A few sentences of GitHub markdown." },
      suggestion: { type: "string", description: "Only for a small, certain drop-in fix on the RIGHT side: the full replacement for lines start_line..line, original indentation, no fences. Otherwise empty." },
      memory: { type: "array", items: { type: "string" }, description: "Ids of memory entries (memory:<id>) this finding relies on, if any." },
    },
    ["path", "side", "line", "severity", "category", "title", "body"],
  ),
};

function pick(env: ToolEnv, change?: number): PreparedChange {
  const c = env.changes[(change ?? 1) - 1];
  if (!c) throw new Error(`no change ${change}; there ${env.changes.length === 1 ? "is 1 change" : `are ${env.changes.length} changes`}`);
  return c;
}

function guardPath(env: ToolEnv, c: PreparedChange, path: string): string {
  const clean = path.replace(/\\/g, "/").replace(/^\.?\/+/, "");
  if (!clean || clean.split("/").includes("..")) throw new Error("use a repository-relative path without ..");
  const rule = c.leftOut.get(clean) ?? neverSend(clean, env.neverSend);
  if (rule) throw new Error(`${clean} is excluded by the never-send rule ${rule}; it can't be read or reviewed`);
  return clean;
}

function readCached(env: ToolEnv, c: PreparedChange, path: string, ref: "head" | "base"): Promise<string | null> {
  const key = `${c.index}:${ref}:${path}`;
  let p = env.cache.get(key);
  if (!p) {
    p = (ref === "head" ? c.change.readHead(path) : c.change.readBase(path)).catch(() => null);
    env.cache.set(key, p);
  }
  return p;
}

function redacted(env: ToolEnv, text: string, path: string): string {
  const r = redactText(text, { ...env.redact, path });
  if (r.hits.length) env.onRedacted(r.hits.length);
  return r.text;
}

export function toolHandlers(env: ToolEnv, allowed: readonly ToolName[]): { defs: ToolDef[]; handlers: ToolHandlers } {
  const handlers: ToolHandlers = {
    list_changed_files: () =>
      env.changes
        .map((c) => {
          const mine = env.assigned.get(c.index);
          const rows = c.annotated.files.map((f) => {
            const lang = detectLanguage(f.path) ?? "other";
            const tags = [f.status, `+${f.additions} -${f.deletions}`, lang, mine?.has(f.path) ? "yours" : ""].filter(Boolean).join(", ");
            return `- ${f.path}${f.old_path !== f.path ? ` (from ${f.old_path})` : ""}: ${tags}`;
          });
          for (const [p, rule] of c.leftOut) rows.push(`- ${p}: left out by never-send rule ${rule}`);
          return `Change ${c.index + 1} (${c.change.repo}${c.change.number ? `#${c.change.number}` : ""}):\n${rows.join("\n")}`;
        })
        .join("\n\n"),

    get_diff: (input: { path: string; change?: number }) => {
      const c = pick(env, input.change);
      const path = guardPath(env, c, input.path);
      const d = c.fileDiffs.get(path);
      if (!d) throw new Error(`${path} isn't changed in change ${c.index + 1}; list_changed_files shows what is`);
      return d;
    },

    read_file: async (input: { path: string; ref?: "head" | "base"; start_line?: number; end_line?: number; change?: number }) => {
      const c = pick(env, input.change);
      const path = guardPath(env, c, input.path);
      const text = await readCached(env, c, path, input.ref ?? "head");
      if (text === null) throw new Error(`${path} doesn't exist at ${input.ref ?? "head"} (or can't be read)`);
      const lines = redacted(env, text, path).split("\n");
      const start = Math.max(1, input.start_line ?? 1);
      const end = Math.min(lines.length, input.end_line ?? start + MAX_READ_LINES - 1, start + MAX_READ_LINES - 1);
      const body = lines.slice(start - 1, end).map((l, i) => `${String(start + i).padStart(5)}  ${l}`).join("\n");
      const more = end < lines.length ? `\n[lines ${start}-${end} of ${lines.length}; ask for start_line ${end + 1} to read on]` : "";
      return `${path} (${input.ref ?? "head"})\n${body}${more}`;
    },

    search: async (input: { pattern: string; path_glob?: string }) => {
      let re: RegExp;
      try {
        re = new RegExp(input.pattern);
      } catch (e) {
        throw new Error(`invalid regular expression: ${(e as Error).message}`);
      }
      const glob = input.path_glob ? globToRegExp(input.path_glob) : null;
      const hits: string[] = [];
      for (const c of env.changes) {
        for (const f of c.annotated.files) {
          if (f.binary || f.status === "deleted" || (glob && !glob.test(f.path))) continue;
          let path: string;
          try {
            path = guardPath(env, c, f.path);
          } catch {
            continue;
          }
          const text = await readCached(env, c, path, "head");
          if (text === null) continue;
          const lines = redacted(env, text, path).split("\n");
          for (let i = 0; i < lines.length && hits.length < MAX_SEARCH_HITS; i++) if (re.test(lines[i])) hits.push(`${path}:${i + 1}: ${lines[i].slice(0, 240)}`);
        }
      }
      if (!hits.length) return "no matches in the changed files";
      return hits.join("\n") + (hits.length >= MAX_SEARCH_HITS ? `\n[stopped at ${MAX_SEARCH_HITS} matches; narrow the pattern]` : "");
    },

    read_skill: (input: { name: string; path?: string }) => {
      const r = readSkill(env.skills, input.name, input.path);
      if (!r.ok) throw new Error(r.text);
      return r.text;
    },

    report_finding: (input: {
      change?: number;
      path: string;
      side: Side;
      line: number;
      start_line?: number;
      severity: Finding["severity"];
      category: Finding["category"];
      title: string;
      body: string;
      suggestion?: string;
      memory?: string[];
    }) => {
      const c = pick(env, input.change);
      const path = input.path.replace(/^\.?\/+/, "");
      const anchors: Anchors = c.annotated.anchors;
      if (!anchors[path]) throw new Error(`${path} isn't in change ${c.index + 1}'s diff. Report against a changed file (list_changed_files).`);
      const a = findAnchor(anchors, path, input.side, input.line, input.start_line ?? 0);
      if (!a.ok) {
        const lines = anchors[path].hunks.flatMap((h) => h[input.side].map((l) => l.line));
        const near = lines.sort((x, y) => Math.abs(x - input.line) - Math.abs(y - input.line)).slice(0, 6).sort((x, y) => x - y);
        throw new Error(`${input.side === "RIGHT" ? "R" : "L"}${input.line} isn't a line of ${path}'s diff. Nearest ${input.side} lines: ${near.join(", ") || "none"}. Use get_diff and report again.`);
      }
      env.report({
        change: c.index,
        path,
        old_path: anchors[path].old_path,
        side: input.side,
        line: input.line,
        start_line: a.start_line,
        severity: input.severity,
        category: input.category,
        title: input.title.trim(),
        body: input.body.trim(),
        suggestion: input.side === "RIGHT" ? (input.suggestion ?? "") : "",
        inline: true,
        snippet: a.snippet,
        line_pair: a.line_pair,
        memory: input.memory?.filter((m) => /^memory:[\w-]+$/.test(m)),
      });
      return "recorded";
    },
  };
  const names = [...allowed.filter((t) => t !== "read_skill" || env.skills.length), "report_finding" as const];
  return {
    defs: names.map((t) => TOOL_DEFS[t]),
    handlers: Object.fromEntries(names.map((t) => [t, handlers[t]])),
  };
}
