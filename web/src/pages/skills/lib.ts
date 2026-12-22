// Skill helpers shared by the library, the skill page and the import dialog.
import type { SkillDefaultMode, SkillDetail, SkillItem, SkillKindId, SkillOrigin } from "@shared/engine";
import { useParams } from "@tanstack/react-router";
import { GitFork, type LucideIcon, Package, User } from "lucide-react";
import type { BrandId } from "@/components/brand-icon";
import { api, ApiError, wsPath } from "@/lib/client";

export const useWs = () => useParams({ from: "/w/$ws" }).ws;

/** Language ids, from src/engine/languages.ts (LANGUAGES). */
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

/** Agent ids reviews use. Language agents are lang-<language id>; `*` works as a wildcard (lang-*). */
export const AGENT_IDS = ["lead", "correctness", "security", "performance", "tests", "api", "docs", "data", "infra", "style", "verifier", "general", "lang-*", ...LANGUAGES.map((l) => `lang-${l}`)];

export const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const KINDS: { id: SkillKindId; label: string; hint: string }[] = [
  { id: "review", label: "Review", hint: "A checklist for one concern, such as security or migrations." },
  { id: "language", label: "Language pack", hint: "Idioms and pitfalls of one language. Needs at least one language." },
];

export const DEFAULTS: { id: SkillDefaultMode; label: string; hint: string }[] = [
  { id: "auto", label: "Auto", hint: "Attaches when a changed file matches its languages or paths." },
  { id: "on", label: "Always on", hint: "Attaches to every review." },
  { id: "off", label: "Off unless picked", hint: "Attaches only when picked by hand for a review." },
];

/** Where a skill in the library comes from, for the Source filter. */
export type SkillSourceId = "builtin" | "edited" | "yours";
export const SOURCES: { id: SkillSourceId; label: string; icon: LucideIcon }[] = [
  { id: "builtin", label: "Built-in", icon: Package },
  { id: "edited", label: "Edited built-in", icon: GitFork },
  { id: "yours", label: "Yours", icon: User },
];
export const sourceOf = (s: Pick<SkillItem, "source" | "forks_builtin">): SkillSourceId => (s.source === "builtin" ? "builtin" : s.forks_builtin ? "edited" : "yours");

/** What a skill was imported from, with the product's mark where there is one. */
export const ORIGINS: Record<SkillOrigin, { label: string; brand?: BrandId }> = {
  editor: { label: "Written here" },
  skill: { label: "SKILL.md" },
  cursor: { label: "Cursor rule", brand: "cursor" },
  agents: { label: "AGENTS.md" },
  claude: { label: "CLAUDE.md", brand: "claude" },
  rules: { label: "Rules file" },
};

/** One line on when the skill attaches, from its frontmatter. */
export function triggerText(s: Pick<SkillItem, "default" | "languages" | "paths">) {
  if (s.default === "on") return "Attaches to every review";
  if (s.default === "off") return "Attaches only when picked by hand";
  if (s.languages.length === 0 && s.paths.length === 0) return "No languages or paths, so it attaches to every review";
  return "Attaches when a changed file matches";
}

export const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

/** The fields the editor manages. Other frontmatter keys travel in `extra`. */
export interface Draft {
  name: string;
  description: string;
  kind: SkillKindId;
  default: SkillDefaultMode;
  languages: string[];
  paths: string[];
  agents: string[];
  version: number;
  body: string;
}

export const draftOf = (d: SkillDetail): Draft => ({
  name: d.name,
  description: d.description,
  kind: d.kind,
  default: d.default,
  languages: d.languages,
  paths: d.paths,
  agents: d.agents,
  version: d.version,
  body: d.body,
});

export const blankDraft: Draft = {
  name: "",
  description: "",
  kind: "review",
  default: "auto",
  languages: [],
  paths: [],
  agents: [],
  version: 1,
  body: "## What to look for\n\n1. \n\n## How to report\n\n\n## Not a finding\n\n",
};

const yamlKey = (k: string) => (/^[A-Za-z_][\w-]*$/.test(k) ? k : JSON.stringify(k));

/**
 * Writes the SKILL.md. Values are JSON, which YAML reads as flow scalars and
 * sequences, so quotes, colons and globs need no special casing.
 */
export function toSkillMd(d: Draft, extra: Record<string, unknown> = {}) {
  const lines = [`name: ${d.name}`, `description: ${JSON.stringify(d.description)}`, `kind: ${d.kind}`];
  if (d.languages.length) lines.push(`languages: ${JSON.stringify(d.languages)}`);
  if (d.paths.length) lines.push(`paths: ${JSON.stringify(d.paths)}`);
  if (d.agents.length) lines.push(`agents: ${JSON.stringify(d.agents)}`);
  lines.push(`default: ${d.default}`, `version: ${d.version}`);
  for (const [k, v] of Object.entries(extra)) lines.push(`${yamlKey(k)}: ${JSON.stringify(v)}`);
  const body = d.body.replace(/^\s*\n/, "");
  return `---\n${lines.join("\n")}\n---\n${body.endsWith("\n") ? body : `${body}\n`}`;
}

/** The server joins frontmatter problems with "; ". */
export const problemsOf = (e: unknown) => (e instanceof ApiError && (e.status === 400 || e.status === 409) ? e.message.split("; ") : null);

/** Downloads the skill's SKILL.md as <name>.md. */
export async function exportSkill(ws: string, name: string, text?: string) {
  const md = text ?? (await api<SkillDetail>(wsPath(ws, `/skills/${encodeURIComponent(name)}`))).text;
  const url = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.split("/").at(-1)}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const skillPath = (name: string) => `/skills/${encodeURIComponent(name)}`;
