import { loadSkillsFromFiles, type LoadProblem, type Skill, SKILL_LIMITS } from "../../engine/skills";
import { skillChecksum } from "../market";

// Finding skills in a repo or an archive, as a flat map of path → text. Looked for, in order:
// skills/*/SKILL.md, .claude/skills/*/SKILL.md, .corev/skills/*/SKILL.md, a SKILL.md at the
// root, and the skills of each plugin a Claude Code marketplace (.claude-plugin/marketplace.json)
// lists from this same repo. Plugins hosted elsewhere are left out: they'd be another source.
// Nothing found is run or followed; skill text is data.

export interface Found {
  skill: Skill;
  /** The skill's folder in the source ("" for a root SKILL.md). */
  path: string;
  /** Every file of the skill, SKILL.md included, as stored. */
  files: Record<string, string>;
  checksum: string;
  licence: string | null;
  author: string | null;
}

export interface Discovered {
  skills: Found[];
  errors: LoadProblem[];
}

const ROOTS = ["skills", ".claude/skills", ".corev/skills"];

/** Text files only: a file with a NUL byte or that isn't UTF-8 is left out. */
export function textFiles(bytes: Map<string, Uint8Array>): Record<string, string> {
  const dec = new TextDecoder("utf-8", { fatal: true });
  const out: Record<string, string> = {};
  for (const [p, b] of bytes) {
    if (b.includes(0)) continue;
    try {
      out[p] = dec.decode(b);
    } catch {}
  }
  return out;
}

/** Drops a single top folder every path shares (GitHub and GitLab archives have `repo-sha/`). */
export function stripTopFolder<T>(files: Map<string, T>): Map<string, T> {
  const tops = new Set([...files.keys()].map((p) => (p.includes("/") ? p.split("/")[0] : "")));
  if (tops.size !== 1 || tops.has("")) return files;
  const [top] = tops;
  return new Map([...files].map(([p, v]) => [p.slice(top.length + 1), v]));
}

/** Plugin folders a marketplace.json lists from this repo (relative `source` paths only). */
function pluginRoots(files: Record<string, string>, problems: LoadProblem[]): string[] {
  const text = files[".claude-plugin/marketplace.json"];
  if (text === undefined) return [];
  let data: { plugins?: { name?: unknown; source?: unknown; skills?: unknown }[] };
  try {
    data = JSON.parse(text);
  } catch {
    problems.push({ origin: ".claude-plugin/marketplace.json", message: "not valid JSON; its plugins were skipped" });
    return [];
  }
  const roots: string[] = [];
  for (const p of Array.isArray(data?.plugins) ? data.plugins : []) {
    if (typeof p?.source !== "string") continue; // a plugin from another repo or registry
    const base = normPath(p.source);
    if (base === null) {
      problems.push({ origin: ".claude-plugin/marketplace.json", message: `plugin ${JSON.stringify(p?.name ?? "")}: its source ${JSON.stringify(p.source)} isn't a folder in this repo` });
      continue;
    }
    // A plugin's skills live in <plugin>/skills/<name>/SKILL.md; `skills` may list other folders.
    roots.push(base ? `${base}/skills` : "skills");
    for (const extra of Array.isArray(p.skills) ? p.skills : []) {
      const d = typeof extra === "string" ? normPath(base ? `${base}/${extra}` : extra) : null;
      if (d) roots.push(d.replace(/\/SKILL\.md$/, "").replace(/\/[^/]+$/, "") || "");
    }
  }
  return roots;
}

/** A relative folder inside the repo, or null for anything that leaves it. */
function normPath(p: string): string | null {
  const parts: string[] = [];
  for (const part of p.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") return null;
    parts.push(part);
  }
  if (p.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(p)) return null;
  return parts.join("/");
}

/** Licence from the frontmatter (license or licence), else a LICENSE file in the skill, else the repo's. */
function licenceOf(skill: Skill, folderFiles: Record<string, string>, repoLicence: string | null): string | null {
  for (const k of ["license", "licence"]) {
    const v = skill.extra[k];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 100);
  }
  const own = Object.entries(folderFiles).find(([p]) => /^(LICEN[CS]E|COPYING)(\.[a-z]+)?$/i.test(p));
  if (own) return guessLicence(own[1]) ?? "see LICENSE";
  return repoLicence;
}

function authorOf(skill: Skill): string | null {
  const meta = skill.extra.metadata as Record<string, unknown> | undefined;
  const v = skill.extra.author ?? (meta && typeof meta === "object" ? meta.author : undefined);
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : null;
}

/** The SPDX id of a well-known licence text, from its first lines. */
export function guessLicence(text: string): string | null {
  const head = text.slice(0, 600).toLowerCase();
  if (head.includes("mit license") || head.startsWith("mit")) return "MIT";
  if (head.includes("apache license") && head.includes("2.0")) return "Apache-2.0";
  if (head.includes("bsd 3-clause") || head.includes("redistributions of source code") && head.includes("neither the name")) return "BSD-3-Clause";
  if (head.includes("bsd 2-clause")) return "BSD-2-Clause";
  if (head.includes("mozilla public license") && head.includes("2.0")) return "MPL-2.0";
  if (head.includes("gnu general public license") && head.includes("version 3")) return "GPL-3.0";
  if (head.includes("gnu affero")) return "AGPL-3.0";
  if (head.includes("isc license")) return "ISC";
  if (head.includes("creative commons") && head.includes("attribution 4.0")) return "CC-BY-4.0";
  if (head.includes("functional source license")) return "FSL-1.1";
  if (head.includes("unlicense")) return "Unlicense";
  return null;
}

/**
 * Finds the skills in `files` (paths relative to the repo or archive root), under `subfolder`
 * when one is given. `publisher` is the source's name: every skill is named publisher/name.
 */
export function discoverSkills(all: Record<string, string>, opts: { publisher: string; subfolder?: string | null; topLevel?: boolean }): Discovered {
  const errors: LoadProblem[] = [];
  let files = all;
  const sub = opts.subfolder ? normPath(opts.subfolder) : "";
  if (sub === null) return { skills: [], errors: [{ origin: opts.subfolder!, message: "the folder must be inside the repo" }] };
  if (sub) {
    files = {};
    for (const [p, t] of Object.entries(all)) if (p.startsWith(`${sub}/`)) files[p.slice(sub.length + 1)] = t;
  }
  const rootLicenceFile = Object.entries(all).find(([p]) => /^(LICEN[CS]E|COPYING)(\.[a-z]+)?$/i.test(p));
  const repoLicence = rootLicenceFile ? (guessLicence(rootLicenceFile[1]) ?? "see the repo's LICENSE") : null;

  // topLevel (imports): a folder whose own subfolders are skills, <name>/SKILL.md.
  const roots = new Set([...ROOTS, ...pluginRoots(files, errors), ...(opts.topLevel ? [""] : [])]);
  const found: Found[] = [];
  const seen = new Map<string, string>();
  const take = (folderMap: Record<string, string>, base: string) => {
    const r = loadSkillsFromFiles(folderMap, { source: "tenant", publisher: opts.publisher, originOf: (dir) => (base ? `${base}/${dir}` : dir) || "SKILL.md" });
    for (const e of r.errors) errors.push({ origin: base ? `${base}/${e.origin}` : e.origin, message: e.message });
    for (const skill of r.skills) {
      const path = skill.origin === "SKILL.md" ? "" : skill.origin;
      const dup = seen.get(skill.ref);
      if (dup !== undefined) {
        errors.push({ origin: path || "SKILL.md", message: `"${skill.name}" is also at ${dup || "the root"}, which wins` });
        continue;
      }
      if (found.length >= SKILL_LIMITS.skillsPerSource) {
        errors.push({ origin: path, message: `more than ${SKILL_LIMITS.skillsPerSource} skills in one source; the rest were skipped` });
        return;
      }
      seen.set(skill.ref, path);
      const rel = base ? path.slice(base.length + 1) : path;
      const stored = { "SKILL.md": folderMap[rel ? `${rel}/SKILL.md` : "SKILL.md"], ...skill.files };
      found.push({ skill, path, files: stored, checksum: skillChecksum(stored), licence: licenceOf(skill, skill.files, repoLicence), author: authorOf(skill) });
    }
  };

  for (const root of roots) {
    // Only one level: <root>/<name>/... Deeper SKILL.md files belong to their skill as references.
    const inRoot: Record<string, string> = {};
    const prefix = root ? `${root}/` : "";
    for (const [p, t] of Object.entries(files)) if (p.startsWith(prefix) && p.slice(prefix.length).includes("/")) inRoot[p.slice(prefix.length)] = t;
    const names = new Set(Object.keys(inRoot).filter((p) => /^[^/]+\/SKILL\.md$/.test(p)).map((p) => p.split("/")[0]));
    const picked: Record<string, string> = {};
    for (const [p, t] of Object.entries(inRoot)) if (names.has(p.split("/")[0])) picked[p] = t;
    if (names.size) take(picked, root);
  }
  // A SKILL.md at the root is a one-skill repo: SKILL.md, its usual folders and the licence.
  if (files["SKILL.md"] !== undefined && !found.length) {
    const own: Record<string, string> = {};
    for (const [p, t] of Object.entries(files)) if (p === "SKILL.md" || /^(references|scripts|assets|examples)\//.test(p) || /^(LICEN[CS]E|COPYING)(\.[a-z]+)?$/i.test(p)) own[p] = t;
    take(own, "");
  }
  return { skills: found, errors };
}
