// Helpers shared by the reviews pages: counts, states, the live run feed.
import { BookText, Bug, FlaskConical, Gauge, type LucideIcon, Paintbrush, ServerCrash, ShieldAlert, Wrench } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { hostOf } from "@/lib/refs";
import type { Identity } from "@shared/reviews";
import { type AgentRun, type AgentsResponse, type Category, type ConnectorItem, type Finding, type NodeState, type ReviewState, type ReviewSummary, type RunEvent, type Severity, type Task, shortRef, useWsQuery } from "@/lib/client";
import { useServerEvent } from "@/lib/events";

export const SEVERITIES: Severity[] = ["critical", "major", "minor", "nit"];
export const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString("en")} ${n === 1 ? word : many}`;

export const categoryIcon: Record<Category, LucideIcon> = {
  bug: Bug,
  security: ShieldAlert,
  performance: Gauge,
  reliability: ServerCrash,
  maintainability: Wrench,
  tests: FlaskConical,
  docs: BookText,
  style: Paintbrush,
};

// ───────────────────────── files ─────────────────────────

const EXT: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  py: "Python", go: "Go", rs: "Rust", java: "Java", kt: "Kotlin", cs: "C#", c: "C", h: "C", cpp: "C++", cc: "C++", hpp: "C++", rb: "Ruby", php: "PHP",
  swift: "Swift", sql: "SQL", sh: "Shell", bash: "Shell", zsh: "Shell", tf: "Terraform", css: "CSS", scss: "Sass", html: "HTML", md: "Markdown", mdx: "MDX",
  json: "JSON", yml: "YAML", yaml: "YAML", toml: "TOML", vue: "Vue", svelte: "Svelte", dart: "Dart", scala: "Scala", ex: "Elixir", exs: "Elixir",
};

/** "src/pay.ts" → "TypeScript"; "" when unknown. */
export function languageOf(path: string) {
  const name = path.split("/").pop() ?? "";
  if (/^dockerfile/i.test(name)) return "Docker";
  return EXT[name.split(".").pop()?.toLowerCase() ?? ""] ?? "";
}

/** The language's mark, or a lucide icon for SQL and files left out of the review. */
// ───────────────────────── run and review states ─────────────────────────

export const taskLabel: Record<Task, string> = { plan: "Plan", review: "Review", router: "Router", verify: "Verify", summarize: "Summary", ci: "CI doctor" };

const RUNNING: ReviewState[] = ["queued", "fetching", "waiting_ci", "reviewing"];
export const reviewRunning = (s: ReviewState) => RUNNING.includes(s);

export type Outcome = "running" | "posted" | "ready to post" | "review only" | "failed" | "cancelled";

/** `signedIn` is the hosts corev can post to; a change on any other host is "review only", as on the review page. */
export function outcomeOf(r: Pick<ReviewSummary, "state" | "posted" | "refs">, signedIn: { github?: unknown; gitlab?: unknown } = {}): Outcome {
  if (reviewRunning(r.state)) return "running";
  if (r.state === "error") return "failed";
  if (r.state === "cancelled") return "cancelled";
  if (r.posted > 0) return "posted";
  return r.refs.some((x) => { const h = hostOf(x); return (h === "github" || h === "gitlab") && !!signedIn[h]; }) ? "ready to post" : "review only";
}

export const runTokens = (r: Pick<AgentRun, "usage">) => r.usage.input_tokens + r.usage.output_tokens;

/** Agent id → display name, from the workspace's agents. */
export function useAgentNames(ws: string) {
  const q = useWsQuery<AgentsResponse>(ws, "/agents", { staleTime: 60_000 });
  return (id: string) => q.data?.agents.find((a) => a.id === id)?.name ?? id;
}

// ───────────────────────── live run feed ─────────────────────────
// `review.run` events carry agent runs as they change, tool calls and spend.
// They are kept per review in module scope, so switching pages or tabs keeps
// what was seen; the review payload stays the source of truth once fetched.

export interface ToolEvent {
  at: number;
  node: string;
  tool: string;
  input: string;
  ms?: number;
  error?: boolean;
}

interface Feed {
  runs: Record<string, AgentRun>;
  tools: ToolEvent[];
  tokens?: number;
  budget?: number | null;
}

const feeds = new Map<string, Feed>();
const listeners = new Set<() => void>();
let version = 0;
const MAX_TOOLS = 300;

function apply(e: RunEvent) {
  const f: Feed = { ...(feeds.get(e.review) ?? { runs: {}, tools: [] }) };
  if (e.type === "node") f.runs = { ...f.runs, [e.run.node]: e.run };
  else if (e.type === "tool") f.tools = [...f.tools, { at: Date.now(), node: e.node, tool: e.tool, input: e.input, ms: e.ms, error: e.error }].slice(-MAX_TOOLS);
  else {
    f.tokens = e.tokens;
    f.budget = e.budget;
  }
  feeds.set(e.review, f);
  version++;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Mount once per page: records `review.run` events. */
export function useRunFeedRecorder() {
  useServerEvent("review.run", apply);
}

/** The live feed for one review (re-renders on every event). */
export function useRunFeed(id: string | undefined): Feed | undefined {
  useSyncExternalStore(subscribe, () => version);
  return id ? feeds.get(id) : undefined;
}

const FINAL: NodeState[] = ["done", "failed", "skipped"];

/** The review's runs, with live events laid over runs the payload hasn't caught up with. */
export function mergeRuns(payload: AgentRun[] | undefined, feed: Feed | undefined): AgentRun[] {
  const out = (payload ?? []).map((r) => {
    const live = feed?.runs[r.node];
    return live && !FINAL.includes(r.state) ? live : r;
  });
  for (const r of Object.values(feed?.runs ?? {})) if (!out.some((x) => x.node === r.node)) out.push(r);
  return out;
}

/** What a run is doing now: its last tool call, or its state. */
export function lastActivity(run: AgentRun, tools: ToolEvent[] | undefined) {
  const t = tools?.findLast((x) => x.node === run.node);
  if (run.state === "running" && t) return `${t.tool}(${t.input})`;
  if (run.error) return run.error;
  if (run.note) return run.note;
  if (run.state === "done") return run.task === "review" ? plural(run.findings, "finding") : "done";
  return run.state;
}


/** What the first-run checklist needs: a model, a git host (or local repo), a first review. */
export function useSetup(ws: string) {
  const connectors = useWsQuery<{ connectors: ConnectorItem[] }>(ws, "/connectors", { staleTime: 30_000 });
  const identity = useWsQuery<Identity>(ws, "/identity", { staleTime: 60_000 });
  const workspace = useWsQuery<{ local_repos: string[] }>(ws, "", { key: ["workspace"], staleTime: 30_000 });
  const reviews = useWsQuery<ReviewSummary[]>(ws, "/reviews");
  const loading = connectors.isPending || identity.isPending || workspace.isPending || reviews.isPending;
  const model = (connectors.data?.connectors.length ?? 0) > 0;
  const signedIn = [identity.data?.github && "GitHub", identity.data?.gitlab && "GitLab"].filter(Boolean) as string[];
  const localRepos = workspace.data?.local_repos.length ?? 0;
  const ran = (reviews.data?.length ?? 0) > 0;
  return { loading, model, signedIn, localRepos, ran };
}

/** What gets posted for a finding: whether it's included, and its (possibly edited) text. */
export interface Draft {
  on: boolean;
  body: string;
  suggestion: string;
}

/** Accepted findings and everything above a nit start ticked; rejected and posted ones don't. */
export const defaultDraft = (f: Finding): Draft => ({ on: f.state === "accepted" || (f.state !== "rejected" && f.state !== "posted" && f.severity !== "nit"), body: f.body, suggestion: f.suggestion });

export type DiffRow =
  | { kind: "hunk"; text: string }
  | { kind: "meta"; text: string }
  | { kind: "add" | "del" | "ctx"; old: number | null; new: number | null; text: string };

export interface DiffFile {
  path: string;
  rows: DiffRow[];
  /** Set when a never-send rule left the file out. */
  leftOut?: string;
  binary?: boolean;
}

/** Splits a unified diff (as git prints it) into files and numbered rows. */
export function parseDiff(diff: string): Map<string, DiffFile> {
  const files = new Map<string, DiffFile>();
  let cur: DiffFile | null = null;
  let oldN = 0;
  let newN = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      cur = { path: m?.[2] ?? line.slice(11), rows: [] };
      files.set(cur.path, cur);
      inHunk = false;
      continue;
    }
    if (!cur) continue;
    if (line.startsWith("@@")) {
      const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      oldN = Number(m?.[1] ?? 0);
      newN = Number(m?.[2] ?? 0);
      inHunk = true;
      cur.rows.push({ kind: "hunk", text: line });
      continue;
    }
    if (!inHunk) {
      const left = line.match(/^# corev: left out by never-send rule (.+)$/);
      if (left) cur.leftOut = left[1];
      else if (line.startsWith("+++ b/")) {
        const p = line.slice(6);
        if (p !== cur.path) {
          files.delete(cur.path);
          cur.path = p;
          files.set(p, cur);
        }
      } else if (/^Binary files /.test(line)) cur.binary = true;
      continue;
    }
    if (line.startsWith("+")) cur.rows.push({ kind: "add", old: null, new: newN++, text: line.slice(1) });
    else if (line.startsWith("-")) cur.rows.push({ kind: "del", old: oldN++, new: null, text: line.slice(1) });
    else if (line.startsWith(" ")) cur.rows.push({ kind: "ctx", old: oldN++, new: newN++, text: line.slice(1) });
    else if (line.startsWith("\\")) cur.rows.push({ kind: "meta", text: line.slice(2) });
  }
  return files;
}

// ───────────────────────── text diff (PR description) ─────────────────────────

type Op = "same" | "del" | "add";
export interface TextDiffRow {
  kind: Op;
  text: string;
  /** Word-level detail when the line pairs with a similar line on the other side. */
  words?: { text: string; changed: boolean }[];
}

/** Longest-common-subsequence diff of two token lists. */
function diffSeq(a: string[], b: string[]): { kind: Op; value: string }[] {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: { kind: Op; value: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", value: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ kind: "del", value: a[i++]! });
    else out.push({ kind: "add", value: b[j++]! });
  }
  while (i < n) out.push({ kind: "del", value: a[i++]! });
  while (j < m) out.push({ kind: "add", value: b[j++]! });
  return out;
}

function wordDiff(before: string, after: string) {
  const tok = (s: string) => s.split(/(\s+)/).filter(Boolean);
  const seq = diffSeq(tok(before), tok(after));
  const same = seq.filter((s) => s.kind === "same" && s.value.trim()).length;
  const words = Math.max(tok(before).filter((t) => t.trim()).length, tok(after).filter((t) => t.trim()).length, 1);
  if (same / words < 0.35) return null;
  return {
    score: same / words,
    del: seq.filter((s) => s.kind !== "add").map((s) => ({ text: s.value, changed: s.kind === "del" && !!s.value.trim() })),
    add: seq.filter((s) => s.kind !== "del").map((s) => ({ text: s.value, changed: s.kind === "add" && !!s.value.trim() })),
  };
}

/** Line diff of two texts; removed lines pair with similar added lines for word highlights. Capped to keep the LCS table small. */
export function lineDiff(before: string, after: string): TextDiffRow[] {
  const a = before.split("\n").slice(0, 400);
  const b = after.split("\n").slice(0, 400);
  const rows: TextDiffRow[] = diffSeq(a, b).map((s) => ({ kind: s.kind, text: s.value }));
  for (let i = 0; i < rows.length; ) {
    if (rows[i]!.kind !== "del") {
      i++;
      continue;
    }
    let d = i;
    while (d < rows.length && rows[d]!.kind === "del") d++;
    let e = d;
    while (e < rows.length && rows[e]!.kind === "add") e++;
    const used = new Set<number>();
    for (let k = i; k < d; k++) {
      let best: { j: number; w: NonNullable<ReturnType<typeof wordDiff>> } | undefined;
      for (let j = d; j < e; j++) {
        if (used.has(j)) continue;
        const w = wordDiff(rows[k]!.text, rows[j]!.text);
        if (w && (!best || w.score > best.w.score)) best = { j, w };
      }
      if (best) {
        used.add(best.j);
        rows[k]!.words = best.w.del;
        rows[best.j]!.words = best.w.add;
      }
    }
    i = e;
  }
  return rows;
}

/** The time now, ticking every second while `on`; frozen otherwise. */
export function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const tick = () => setNow(Date.now());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** A review's title, or a short ref while the title is still the raw link or path (before fetching ends). */
export function reviewTitle(title: string, refs: string[]) {
  if (!refs.includes(title) && !/^(local:|https?:\/\/)/.test(title)) return title;
  return refs.length > 1 ? `Bundle of ${refs.length} changes` : shortRef(refs[0] ?? title);
}

/** An agent run's lane label: the agent's name, plus "part n" when Lead split its files across several runs. */
export function laneName(names: (id: string) => string, run: Pick<AgentRun, "agent" | "node">) {
  const part = /#(\d+)$/.exec(run.node)?.[1];
  return part ? `${names(run.agent)} · part ${part}` : names(run.agent);
}
