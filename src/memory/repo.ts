import { splitFrontmatter } from "../engine/skills";
import { redactText, type RedactOptions } from "../policy/redact";
import { checkBody, checkLanguages, checkPaths, checkTabName, checkTags, MEMORY_LIMITS, MemoryError, scopeKind, type MemoryEntry, type MemoryLimits } from "./types";

export const REPO_MEMORY_DIR = ".corev/memory";
export const REPO_MEMORY_TAB = "Repo";
const MAX_FILES = 100;
const FILE_RE = /^\.corev\/memory\/([\w.-]+)\.md$/;
const KEYS = new Set(["paths", "languages", "tags", "tab"]);

export interface RepoMemory {
  entries: MemoryEntry[];
  problems: { path: string; message: string }[];
  /** Files where redaction masked something, with the kinds masked. */
  masked: { path: string; kinds: string[] }[];
}

/**
 * Reads `.corev/memory/*.md` into read-only entries with source `repo_file`.
 * Pass files from the base branch only, so a PR can't add notes to its own
 * review. Frontmatter is optional (paths, languages, tags, tab). An entry's id
 * is `file:<name>`, so findings cite it as `memory:file:<name>`.
 */
export function parseRepoMemory(
  files: Record<string, string>,
  scope: string,
  opts: { limits?: MemoryLimits; redact?: RedactOptions; now?: number } = {},
): RepoMemory {
  scopeKind(scope);
  const limits = opts.limits ?? MEMORY_LIMITS;
  const at = opts.now ?? Date.now();
  const out: RepoMemory = { entries: [], problems: [], masked: [] };
  const paths = Object.keys(files)
    .map((p) => p.replace(/\\/g, "/").replace(/^\.\//, ""))
    .filter((p) => FILE_RE.test(p))
    .sort();
  const original = new Map(Object.keys(files).map((k) => [k.replace(/\\/g, "/").replace(/^\.\//, ""), k]));
  for (const [i, path] of paths.entries()) {
    if (i >= MAX_FILES) {
      out.problems.push({ path, message: `only the first ${MAX_FILES} memory files are read` });
      continue;
    }
    try {
      const text = files[original.get(path)!].replace(/^﻿/, "").replace(/\r\n?/g, "\n");
      let meta: Record<string, unknown> = {};
      let body = text;
      if (text.startsWith("---\n")) {
        const split = splitFrontmatter(text, path);
        const data = Bun.YAML.parse(split.frontmatter);
        if (data !== null && (typeof data !== "object" || Array.isArray(data))) throw new MemoryError(400, "the frontmatter must be YAML keys");
        meta = (data ?? {}) as Record<string, unknown>;
        body = split.body;
        const unknown = Object.keys(meta).filter((k) => !KEYS.has(k));
        if (unknown.length) out.problems.push({ path, message: `ignored unknown keys: ${unknown.join(", ")} (known: ${[...KEYS].join(", ")})` });
      }
      const list = (v: unknown) => (typeof v === "string" ? [v] : v);
      const { text: redacted, hits } = redactText(checkBody(body, limits), opts.redact);
      if (hits.length) out.masked.push({ path, kinds: [...new Set(hits.map((h) => h.kind))] });
      out.entries.push({
        id: `file:${FILE_RE.exec(path)![1]}`,
        tab: REPO_MEMORY_DIR,
        tab_name: meta.tab === undefined ? REPO_MEMORY_TAB : checkTabName(meta.tab, limits),
        scope,
        body: checkBody(redacted, limits),
        paths: checkPaths(list(meta.paths), limits),
        languages: checkLanguages(list(meta.languages)),
        tags: checkTags(list(meta.tags), limits),
        author: null,
        source: "repo_file",
        created: at,
        updated: at,
        last_used: null,
        use_count: 0,
        review_by: null,
      });
    } catch (e) {
      out.problems.push({ path, message: (e as Error).message });
    }
  }
  return out;
}
