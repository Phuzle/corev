import { isLanguageId } from "../../engine/languages";
import { loadSkillsFromFiles, type LoadProblem, type Skill, SKILL_LIMITS } from "../../engine/skills";
import { SKILL_CATEGORIES } from "../../shared/skill-publish";
import { type MarketEntry, parseMarketIndex, skillChecksum } from "../market";

// Finding skills in a repo or an archive, as a flat map of path → text. Looked for, in order:
// skills/*/SKILL.md, .claude/skills/*/SKILL.md, .corev/skills/*/SKILL.md, a SKILL.md at the
// root, and the skills of each plugin a Claude Code marketplace (.claude-plugin/marketplace.json)
// lists from this same repo. Plugins hosted elsewhere are left out: they'd be another source.
// A repo laid out like corev-skills (index.json at the root, skills/<publisher>/<name>/SKILL.md)
// offers what its index lists. Its publishers are only shown: a skill is still named after the source.
// From a git source, a listed skill's files must match the index's checksum, as they must on a private server.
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
  /** The publisher an index.json files it under. Shown, never part of the skill's name. */
  publisher: string | null;
  /** From SKILL.md, else index.json. Missing on a copy main stored before they were read. */
  category?: string | null;
  languages?: string[];
  /** Set when index.json calls it deprecated. */
  deprecated?: { reason: string | null };
}

/** A skill an index.json revoked, as the index describes it: none of its files are read. */
export interface Revoked {
  name: string;
  path: string;
  description: string;
  licence: string | null;
  author: string | null;
  publisher: string;
  checksum: string;
  version: number | null;
  category: string | null;
  languages: string[];
  reason: string | null;
}

export interface Discovered {
  skills: Found[];
  revoked: Revoked[];
  errors: LoadProblem[];
}

const ROOTS = ["skills", ".claude/skills", ".corev/skills"];

/** Why a file isn't taken in. */
export type LeftOut = "large" | "binary";
export const LEFT_OUT: Record<LeftOut, string> = { large: `larger than ${SKILL_LIMITS.fileBytes / 1024} KB, so it was left out`, binary: "not a text file, so it was left out" };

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

/** What index.json files a skill under; also how an installed skill's path tells its publisher. */
const PUBLISHED = /^skills\/([^/]+)\/([^/]+)$/;
export const publisherOfPath = (path: string): string | null => PUBLISHED.exec(path)?.[1] ?? null;

/**
 * Names more than one entry of an index uses. A skill is named after its source, not its
 * publisher, so these would share one name, and one publisher could replace another's skill.
 */
export function sharedNames(entries: Pick<MarketEntry, "publisher" | "name">[]): Map<string, string> {
  const by = new Map<string, string[]>();
  for (const e of entries) by.set(e.name, [...(by.get(e.name) ?? []), e.publisher]);
  return new Map([...by].filter(([, p]) => p.length > 1).map(([name, p]) => [name, `index.json lists "${name}" more than once (${p.join(", ")}): under one source they'd share a name, so none is offered`]));
}

/** A line of text from an index or a frontmatter: one line, capped, null when it isn't text. */
const line = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null);

/** A category as written, in corev-skills' own spelling when it is one of those. Never guessed. */
function category(v: unknown): string | null {
  const c = line(v, 40);
  return SKILL_CATEGORIES.find((k) => k.toLowerCase() === c?.toLowerCase()) ?? c;
}

/** metadata.category of a skill's SKILL.md, where corev puts it when it publishes one. */
export function categoryOf(skill: Pick<Skill, "extra">): string | null {
  const meta = skill.extra.metadata as Record<string, unknown> | undefined;
  return category(meta && typeof meta === "object" ? meta.category : undefined);
}

/** What index.json says of a skill beyond what corev needs from it. Any of it can be missing or malformed. */
function listed(e: MarketEntry): { category: string | null; languages: string[]; reason: string | null } {
  const langs = Array.isArray(e.languages) ? e.languages.filter((l): l is string => typeof l === "string" && isLanguageId(l)) : [];
  return { category: category((e as { category?: unknown }).category), languages: [...new Set(langs)], reason: line(e.reason, 500) };
}

/** Category, languages and deprecation of a found skill: SKILL.md first, then its index entry. */
export function tagsOf(skill: Skill, entry?: MarketEntry): Pick<Found, "category" | "languages" | "deprecated"> {
  const l = entry && listed(entry);
  return {
    category: categoryOf(skill) ?? l?.category ?? null,
    languages: skill.languages.length ? [...skill.languages] : (l?.languages ?? []),
    ...(entry?.status === "deprecated" ? { deprecated: { reason: l!.reason } } : {}),
  };
}

export function revokedOf(e: MarketEntry): Revoked {
  const version = Number.isSafeInteger(e.version) && e.version > 0 ? e.version : null;
  return {
    name: e.name,
    path: `skills/${e.publisher}/${e.name}`,
    description: line(e.description, SKILL_LIMITS.descriptionChars) ?? "",
    licence: line(e.licence, 100),
    author: line(e.author, 100),
    publisher: e.publisher,
    checksum: e.checksum,
    version,
    ...listed(e),
  };
}

interface Published {
  /** The skills index.json offers, by folder. */
  offered: Map<string, MarketEntry>;
  /** Folders left out, already reported. */
  left: Set<string>;
  revoked: Revoked[];
}

/** The corev-skills layout: index.json at the root and at least one folder it lists. Null for any other repo. */
function published(files: Record<string, string>, problems: LoadProblem[]): Published | null {
  const text = files["index.json"];
  if (text === undefined || !Object.keys(files).some((p) => /^skills\/[^/]+\/[^/]+\/SKILL\.md$/.test(p))) return null;
  // Many repos have an index.json of their own: only one with these three fields is ours.
  try {
    const raw = JSON.parse(text);
    if (typeof raw?.schema !== "number" || !raw.publishers || !Array.isArray(raw.skills)) return null;
  } catch {
    return null;
  }
  let entries: MarketEntry[];
  try {
    entries = parseMarketIndex(text).skills;
  } catch (e) {
    problems.push({ origin: "index.json", message: (e as Error).message.slice(0, 500) });
    return null;
  }
  const folder = (e: MarketEntry) => `skills/${e.publisher}/${e.name}`;
  if (!entries.some((e) => files[`${folder(e)}/SKILL.md`] !== undefined)) return null;
  const offered = new Map<string, MarketEntry>();
  const left = new Set<string>();
  const revoked: Revoked[] = [];
  const shared = sharedNames(entries);
  for (const message of shared.values()) problems.push({ origin: "index.json", message });
  for (const e of entries) {
    const path = folder(e);
    if (shared.has(e.name)) left.add(path);
    else if (e.status === "revoked") {
      left.add(path);
      if (revoked.length < SKILL_LIMITS.skillsPerSource) revoked.push(revokedOf(e));
      problems.push({ origin: path, message: `revoked in index.json${e.reason ? `: ${e.reason}` : ""}` });
    } else if (files[`${path}/SKILL.md`] === undefined) problems.push({ origin: path, message: "index.json lists it, but it has no SKILL.md" });
    else offered.set(path, e);
  }
  return { offered, left, revoked };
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

/** What a one-skill repo (SKILL.md at the root) takes besides SKILL.md: the usual folders and the licence. */
const AT_ROOT = /^(references|scripts|assets|examples)\/|^(LICEN[CS]E|COPYING)(\.[a-z]+)?$/i;

export interface DiscoverOptions {
  publisher: string;
  subfolder?: string | null;
  topLevel?: boolean;
  /** Every file as bytes, binary ones too: with it, skills listed in an index.json must match its checksums. */
  raw?: Map<string, Uint8Array>;
  /** Files that aren't in `files`, and why. Those that belong to a skill are reported. */
  skipped?: { path: string; why: string }[];
}

/**
 * Finds the skills in `files` (paths relative to the repo or archive root), under `subfolder`
 * when one is given. `publisher` is the source's name: every skill is named publisher/name.
 */
export function discoverSkills(all: Record<string, string>, opts: DiscoverOptions): Discovered {
  const errors: LoadProblem[] = [];
  let files = all;
  const sub = opts.subfolder ? normPath(opts.subfolder) : "";
  if (sub === null) return { skills: [], revoked: [], errors: [{ origin: opts.subfolder!, message: "the folder must be inside the repo" }] };
  if (sub) {
    files = {};
    for (const [p, t] of Object.entries(all)) if (p.startsWith(`${sub}/`)) files[p.slice(sub.length + 1)] = t;
  }
  const inSub = (p: string) => (!sub ? p : p.startsWith(`${sub}/`) ? p.slice(sub.length + 1) : null);
  const skipped = (opts.skipped ?? []).flatMap((s) => ((p) => (p === null ? [] : [{ path: p, why: s.why }]))(inSub(s.path)));
  /** Why a listed skill's files aren't what index.json says, or null when they are. */
  const mismatch = (path: string, entry: MarketEntry): string | null => {
    if (!opts.raw) return null;
    const own: Record<string, Uint8Array> = {};
    for (const [p, b] of opts.raw) {
      const rel = inSub(p);
      if (rel?.startsWith(`${path}/`)) own[rel.slice(path.length + 1)] = b;
    }
    if (skillChecksum(own) === entry.checksum) return null;
    // Binary files are still in `raw`; links and large files aren't.
    const gone = skipped.find((s) => s.path.startsWith(`${path}/`) && !Object.hasOwn(own, s.path.slice(path.length + 1)));
    return gone ? `its checksum in index.json can't be checked, so it isn't offered (${gone.path.slice(path.length + 1)}: ${gone.why})` : "its files don't match the checksum in index.json, so it isn't offered";
  };
  const rootLicenceFile = Object.entries(all).find(([p]) => /^(LICEN[CS]E|COPYING)(\.[a-z]+)?$/i.test(p));
  const repoLicence = rootLicenceFile ? (guessLicence(rootLicenceFile[1]) ?? "see the repo's LICENSE") : null;

  // topLevel (imports): a folder whose own subfolders are skills, <name>/SKILL.md.
  const index = published(files, errors);
  const roots = new Set([...(index ? ROOTS.filter((r) => r !== "skills") : ROOTS), ...pluginRoots(files, errors), ...(opts.topLevel ? [""] : [])]);
  const found: Found[] = [];
  const seen = new Map<string, string>();
  const take = (folderMap: Record<string, string>, base: string, offered?: Published["offered"]) => {
    const r = loadSkillsFromFiles(folderMap, { source: "tenant", publisher: opts.publisher, originOf: (dir) => (base ? `${base}/${dir}` : dir) || "SKILL.md" });
    for (const e of r.errors) errors.push({ origin: base ? `${base}/${e.origin}` : e.origin, message: e.message });
    for (const skill of r.skills) {
      const path = skill.origin === "SKILL.md" ? "" : skill.origin;
      const entry = offered?.get(path);
      if (offered && !entry) {
        errors.push({ origin: path, message: "not listed in index.json, so it isn't offered" });
        continue;
      }
      const wrong = entry && mismatch(path, entry);
      if (wrong) {
        errors.push({ origin: path, message: wrong });
        continue;
      }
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
      found.push({ skill, path, files: stored, checksum: skillChecksum(stored), licence: licenceOf(skill, skill.files, entry?.licence || repoLicence), author: authorOf(skill) ?? (entry?.author || null), publisher: entry?.publisher ?? null, ...tagsOf(skill, entry) });
    }
  };

  /** The skill folders right under `root`: <root>/<name>/... Deeper SKILL.md files belong to their skill as references. */
  const under = (root: string, skip?: Set<string>) => {
    const inRoot: Record<string, string> = {};
    const prefix = root ? `${root}/` : "";
    for (const [p, t] of Object.entries(files)) if (p.startsWith(prefix) && p.slice(prefix.length).includes("/")) inRoot[p.slice(prefix.length)] = t;
    const names = new Set(Object.keys(inRoot).filter((p) => /^[^/]+\/SKILL\.md$/.test(p)).map((p) => p.split("/")[0]));
    const picked: Record<string, string> = {};
    for (const [p, t] of Object.entries(inRoot)) if (names.has(p.split("/")[0]) && !skip?.has(prefix + p.split("/")[0])) picked[p] = t;
    return picked;
  };
  if (index) {
    // Every publisher's folder, listed or not, so one the index leaves out is reported.
    const publishers = new Set(Object.keys(files).filter((p) => /^skills\/[^/]+\/[^/]+\/SKILL\.md$/.test(p)).map((p) => p.split("/")[1]));
    for (const p of publishers) take(under(`skills/${p}`, index.left), `skills/${p}`, index.offered);
  }
  for (const root of roots) {
    // A plugin may point at skills/ too: with an index, only its entries count there.
    if (index && (root === "skills" || root.startsWith("skills/"))) continue;
    const picked = under(root);
    if (Object.keys(picked).length) take(picked, root);
  }
  // A SKILL.md at the root is a one-skill repo: SKILL.md, its usual folders and the licence.
  if (files["SKILL.md"] !== undefined && !found.length) {
    const own: Record<string, string> = {};
    for (const [p, t] of Object.entries(files)) if (p === "SKILL.md" || AT_ROOT.test(p)) own[p] = t;
    take(own, "");
  }
  // Files left out of a skill that was found, or a SKILL.md that made one go missing: not the rest of the repo.
  for (const s of skipped) {
    if (/(^|\/)SKILL\.md$/.test(s.path) || found.some((f) => (f.path ? s.path.startsWith(`${f.path}/`) : AT_ROOT.test(s.path)))) errors.push({ origin: s.path, message: s.why });
  }
  // The same name in another folder of the repo is offered: that one is what "source/name" means.
  const revoked = (index?.revoked ?? []).filter((r) => !found.some((f) => f.skill.name === r.name));
  return { skills: found, revoked, errors };
}
