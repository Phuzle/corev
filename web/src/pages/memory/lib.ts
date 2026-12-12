// Types, constants and helpers for the memory page (no components, so fast refresh keeps working).
import { BookOpen, FileText, type LucideIcon, Plug, ScanSearch, Sparkles, ThumbsDown, ThumbsUp, UserRound } from "lucide-react";
import { toast } from "sonner";
import type { HostId } from "@/components/kit";
import { type MemoryEntry, type MemoryProposal, type MemoryTab, useWsMutation } from "@/lib/client";
import { hostOf } from "@/lib/refs";

// ── Payloads the shared types don't cover (src/memory/store.ts, src/memory/stale.ts) ──

export interface ScopeSize {
  scope: string;
  tabs: number;
  entries: number;
  bytes: number;
  limit: number;
  pending: number;
}

export type StaleReason = "paths_gone" | "unused" | "review_due";

export interface StaleEntry {
  id: string;
  reasons: StaleReason[];
  dead_paths: string[];
}

export interface MemoryList {
  tabs: MemoryTab[];
  entries: MemoryEntry[];
  sizes: ScopeSize[];
  stale: StaleEntry[];
  proposals: MemoryProposal[];
}

export interface MemoryExport {
  format: "corev.memory";
  version: 1;
  exported: number;
  tabs: MemoryTab[];
  entries: Omit<MemoryEntry, "tab_name">[];
}

export type ImportAction = "create" | "merge" | "unchanged" | "overwrite" | "conflict" | "invalid";

export interface ImportItem {
  kind: "tab" | "entry";
  id: string;
  scope: string | null;
  action: ImportAction;
  reason?: string;
  into?: string;
  masked?: { kind: string; line: number }[];
}

/** What redaction masked in a saved body. */
export type Masked = { kind: string; line: number }[];

// ── Limits (MEMORY_LIMITS in src/memory/types.ts) ──

export const ENTRY_CHARS = 4_000;
export const TAB_NAME_CHARS = 64;

// ── Languages (LANGUAGES in src/engine/languages.ts) ──

export const LANGUAGES = [
  "typescript",
  "javascript",
  "python",
  "go",
  "rust",
  "java",
  "kotlin",
  "csharp",
  "c",
  "cpp",
  "ruby",
  "php",
  "swift",
  "sql",
  "shell",
  "terraform",
  "dockerfile",
  "kubernetes",
  "ci",
  "css",
  "html",
  "markdown",
  "json",
  "yaml",
] as const;

const LANGUAGE_NAMES: Record<string, string> = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  python: "Python",
  go: "Go",
  rust: "Rust",
  java: "Java",
  kotlin: "Kotlin",
  csharp: "C#",
  c: "C",
  cpp: "C++",
  ruby: "Ruby",
  php: "PHP",
  swift: "Swift",
  sql: "SQL",
  shell: "Shell",
  terraform: "Terraform",
  dockerfile: "Dockerfile",
  kubernetes: "Kubernetes",
  ci: "CI",
  css: "CSS",
  html: "HTML",
  markdown: "Markdown",
  json: "JSON",
  yaml: "YAML",
};

export const languageName = (id: string) => LANGUAGE_NAMES[id] ?? id;

// ── Scopes: `tenant` or `repo:<provider>:<repo>` ──

export const TENANT = "tenant";

export const HOSTS: { id: Exclude<HostId, "local">; name: string }[] = [
  { id: "github", name: "GitHub" },
  { id: "gitlab", name: "GitLab" },
  { id: "gitea", name: "Gitea / Forgejo" },
  { id: "bitbucket", name: "Bitbucket" },
  { id: "azure", name: "Azure DevOps" },
];

/** The server's scope pattern for repos (SCOPE_RE in src/memory/types.ts). */
export const REPO_KEY_RE = /^[\w.:/@~+-]{1,300}$/;

export function parseScope(scope: string): { kind: "tenant" } | { kind: "repo"; host: HostId | undefined; repo: string } | { kind: "other" } {
  if (scope === TENANT) return { kind: "tenant" };
  const m = scope.match(/^repo:([^:]+):(.+)$/);
  if (m) return { kind: "repo", host: HOSTS.some((h) => h.id === m[1]) ? (m[1] as HostId) : undefined, repo: m[2] };
  return { kind: "other" };
}

export function scopeName(scope: string) {
  const p = parseScope(scope);
  if (p.kind === "tenant") return "Workspace";
  if (p.kind === "repo") return p.repo;
  return scope;
}

/** The scope a review of `ref` reads, as src/review.ts builds it. Undefined for local refs. */
export function scopeOfRef(ref: string): string | undefined {
  const host = hostOf(ref);
  if (host === "local") return undefined;
  const m = ref.replace(/^https?:\/\//, "").match(/^[^/]+\/(.+?)(?:#|!)\d+$/);
  return m ? `repo:${host}:${m[1]}` : undefined;
}

// ── Formatting ──

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0).replace(/\.0$/, "")} KB`);

const utf8 = new TextEncoder();
export const byteLength = (s: string) => utf8.encode(s).length;

/** Rough: about 4 characters per token. */
export const approxTokens = (s: string) => (s ? Math.max(1, Math.round(byteLength(s) / 4)) : 0);

export const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** ms → "yyyy-mm-dd" for <input type="date">, in local time. */
export function toDateInput(ms: number | null) {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "yyyy-mm-dd" → local midnight in ms, or null. */
export function fromDateInput(v: string) {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null;
}

/** The first non-empty line of a body without markdown marks, for names in dialogs and toasts. */
export function entryLabel(body: string, max = 60) {
  const line = (body.split("\n").find((l) => l.trim()) ?? "").replace(/^[#>\-*\s]+/, "").replace(/[`*_]/g, "").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line || "this entry";
}

/** The server records people as "user" in Personal. */
export const who = (author: string | null) => (!author || author === "user" ? "You" : author);

export const sourceMeta: Record<string, { icon: LucideIcon; label: string }> = {
  person: { icon: UserRound, label: "Written by a person" },
  repo_file: { icon: FileText, label: "From the repo" },
  "proposed:rejected_findings": { icon: ThumbsDown, label: "Rejected findings" },
  "proposed:accepted_findings": { icon: ThumbsUp, label: "Accepted findings" },
  "proposed:stack": { icon: ScanSearch, label: "Repo profile" },
  "proposed:cori": { icon: Sparkles, label: "Cori" },
  "proposed:mcp": { icon: Plug, label: "An agent (MCP)" },
};

export const sourceOf = (s: string) => sourceMeta[s] ?? { icon: BookOpen, label: s };

export const staleText: Record<StaleReason, string> = {
  paths_gone: "Paths match no file",
  unused: "Unused for 90 days",
  review_due: "Review due",
};

export function maskedNote(masked: Masked) {
  return masked.length ? `Redaction masked ${plural(masked.length, "secret")} before saving.` : undefined;
}

// ── Writes ──

/**
 * A memory write: refreshes every memory query in the workspace on success and
 * toasts "Couldn't <verb>" with the server's message on failure.
 */
export function useMemoryMutation<TVars, TOut = unknown>(ws: string, verb: string, fn: (vars: TVars) => Promise<TOut>) {
  return useWsMutation<TVars, TOut>(ws, fn, {
    invalidate: [["memory"]],
    silentError: true,
    onError: (e) => toast.error(`Couldn't ${verb}`, { description: e.message }),
  });
}
