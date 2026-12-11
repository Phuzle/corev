// Data hooks and constants shared by the agents and groups pages.
import type { AgentStatsResponse } from "@shared/engine";
import { useParams } from "@tanstack/react-router";
import { FileText, ListTree, type LucideIcon, ScanSearch, ShieldCheck, Split, Stethoscope } from "lucide-react";
import { type AgentDef, type AgentsResponse, api, type Category, type ConnectorItem, type Effort, type GroupDef, type GroupNode, type Task, type ToolName, useWsMutation, useWsQuery, wsPath } from "@/lib/client";

export const useWs = () => useParams({ from: "/w/$ws" }).ws;

export const useAgents = (ws: string) => useWsQuery<AgentsResponse>(ws, "/agents", { key: ["agents", "list"] });
export const useAgentStats = (ws: string, days = 30) => useWsQuery<AgentStatsResponse>(ws, `/agents/stats?days=${days}`, { key: ["agents", "stats", days] });
export const useConnectors = (ws: string) => useWsQuery<{ connectors: ConnectorItem[] }>(ws, "/connectors", { key: ["connectors"], staleTime: 60_000 });

/** Saving or resetting an agent or group changes the list, the stats' `edited` and the estimate. */
const AREA = [["agents"]];

export function useSaveAgent(ws: string, success?: string) {
  return useWsMutation(ws, (a: AgentDef) => api(wsPath(ws, `/agents/${encodeURIComponent(a.id)}`), { method: "PUT", body: a }), { invalidate: AREA, success });
}

export function useDeleteAgent(ws: string, success?: string) {
  return useWsMutation(ws, (id: string) => api(wsPath(ws, `/agents/${encodeURIComponent(id)}`), { method: "DELETE" }), { invalidate: AREA, success });
}

export function useSaveGroup(ws: string, opts?: { success?: string; silentError?: boolean }) {
  return useWsMutation(ws, (g: GroupDef) => api(wsPath(ws, `/groups/${encodeURIComponent(g.id)}`), { method: "PUT", body: g }), { invalidate: AREA, ...opts });
}

export function useDeleteGroup(ws: string, success?: string) {
  return useWsMutation(ws, (id: string) => api(wsPath(ws, `/groups/${encodeURIComponent(id)}`), { method: "DELETE" }), { invalidate: AREA, success });
}

export const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];
export const effortHint: Record<Effort, string> = {
  low: "Fastest and cheapest. Reads only what it must.",
  medium: "Balanced. A good default for most agents.",
  high: "Reads more context and double-checks its findings.",
  xhigh: "Slower and costlier. For risky code paths.",
  max: "Everything the model can give. Use sparingly.",
};

export const CATEGORIES: Category[] = ["bug", "security", "performance", "reliability", "maintainability", "tests", "docs", "style"];

export const TOOLS: { id: ToolName; hint: string }[] = [
  { id: "list_changed_files", hint: "Lists the files in the change." },
  { id: "get_diff", hint: "Reads the diff of one file." },
  { id: "read_file", hint: "Reads a file at the head commit." },
  { id: "search", hint: "Searches the repository's text." },
  { id: "read_skill", hint: "Loads a skill's full text or a reference file." },
];

/** Language ids, as in src/engine/languages.ts. */
export const LANGUAGES = [
  "typescript", "javascript", "python", "go", "rust", "java", "kotlin", "csharp", "c", "cpp", "ruby", "php", "swift",
  "sql", "shell", "terraform", "dockerfile", "kubernetes", "ci", "css", "html", "markdown", "json", "yaml",
] as const;

const LANGUAGE_NAMES: Record<string, string> = {
  typescript: "TypeScript", javascript: "JavaScript", python: "Python", go: "Go", rust: "Rust", java: "Java", kotlin: "Kotlin", csharp: "C#",
  c: "C", cpp: "C++", ruby: "Ruby", php: "PHP", swift: "Swift", sql: "SQL", shell: "Shell", terraform: "Terraform", dockerfile: "Dockerfile",
  kubernetes: "Kubernetes", ci: "CI", css: "CSS", html: "HTML", markdown: "Markdown", json: "JSON", yaml: "YAML",
};
export const languageName = (id: string) => LANGUAGE_NAMES[id] ?? id;

export type AgentKind = "lead" | "specialist" | "language" | "verify" | "custom";

export function kindOf(a: AgentDef): AgentKind {
  if (!a.builtin) return "custom";
  if (a.id.startsWith("lang-")) return "language";
  if (a.id === "verifier") return "verify";
  if (a.id === "lead" || a.id === "general") return "lead";
  return "specialist";
}

export const kindLabel: Record<AgentKind, string> = { lead: "Lead", specialist: "Specialist", language: "Language", verify: "Verify", custom: "Custom" };

export const taskMeta: Record<Task, { label: string; hint: string; icon: LucideIcon; className: string }> = {
  plan: { label: "Plan", hint: "Split into chunks, pick specialists", icon: ListTree, className: "bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  review: { label: "Review", hint: "Produce findings", icon: ScanSearch, className: "bg-sky-500/15 text-sky-700 dark:text-sky-400" },
  router: { label: "Language router", hint: "One language agent per language present", icon: Split, className: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  verify: { label: "Verify", hint: "Drop false positives, merge duplicates, fix anchors", icon: ShieldCheck, className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  summarize: { label: "Summarize", hint: "Write the summary", icon: FileText, className: "bg-muted text-muted-foreground" },
  ci: { label: "CI doctor", hint: "Suggest fixes for failed CI checks, in their own thread", icon: Stethoscope, className: "bg-rose-500/15 text-rose-700 dark:text-rose-400" },
};
export const TASKS = Object.keys(taskMeta) as Task[];

export const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : many}`;

/** A copy's id: `<base>-copy`, then `-copy-2`… until it's free. Ids are lowercase, dashes, up to 48. */
export function freeId(base: string, taken: Set<string>) {
  const stem = base.replace(/-copy(-\d+)?$/, "").slice(0, 38);
  let id = `${stem}-copy`;
  for (let i = 2; taken.has(id); i++) id = `${stem}-copy-${i}`;
  return id;
}

export function slugify(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Stage of each node: the longest path to it from a root (a node with no `after`).
 * Nodes on a cycle, or waiting for a node that isn't there, get stage 0 and are listed in `broken`.
 */
export function stagesOf(nodes: GroupNode[]): { stage: Map<string, number>; broken: Set<string> } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const stage = new Map<string, number>();
  const broken = new Set<string>();
  const visit = (id: string, path: Set<string>): number => {
    const known = stage.get(id);
    if (known !== undefined) return known;
    const n = byId.get(id);
    if (!n) return -1;
    if (path.has(id)) {
      for (const p of path) broken.add(p);
      return 0;
    }
    path.add(id);
    let s = 0;
    for (const dep of n.after) {
      if (!byId.has(dep)) broken.add(id);
      else s = Math.max(s, visit(dep, path) + 1);
    }
    path.delete(id);
    stage.set(id, s);
    return s;
  };
  for (const n of nodes) visit(n.id, new Set());
  return { stage, broken };
}

/** Ids of every node that waits, directly or not, for `id`. */
export function downstreamOf(nodes: GroupNode[], id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const n of nodes) if (n.after.includes(cur) && !out.has(n.id)) {
      out.add(n.id);
      stack.push(n.id);
    }
  }
  return out;
}

/** A free node id from a base such as an agent id. */
export function freeNodeId(base: string, nodes: GroupNode[]) {
  const ids = new Set(nodes.map((n) => n.id));
  const stem = base.replace(/[^a-z0-9-]/g, "-").replace(/^-+/, "") || "node";
  if (!ids.has(stem)) return stem;
  let i = 2;
  while (ids.has(`${stem}-${i}`)) i++;
  return `${stem}-${i}`;
}
