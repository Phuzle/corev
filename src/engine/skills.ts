/**
 * Review skills in the Agent Skills format: a folder with SKILL.md (YAML
 * frontmatter + markdown) and optional files such as `references/*.md`.
 *
 * Skills come from three sources: built-in (embedded in the binary), the
 * tenant library, and the repo under review (`.corev/skills/**`,
 * `.claude/skills/**`, read from the base branch only). Files inside a skill
 * are text to read; nothing in a skill is ever executed.
 *
 * Loading is progressive: agents see a short index (name + description) and
 * call `read_skill` for the full body or a reference file.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { builtinSkillFiles } from "../skills/builtin.gen";
import { DEFAULT_PUBLISHER, skillRef } from "../skills/market";
import { detectLanguage, isLanguageId, LANGUAGES, languagesOf, type FileRef, type LanguageId } from "./languages";

export const SKILL_KINDS = ["review", "language"] as const;
export const SKILL_DEFAULTS = ["on", "off", "auto"] as const;
export type SkillKind = (typeof SKILL_KINDS)[number];
export type SkillDefault = (typeof SKILL_DEFAULTS)[number];
export type SkillSource = "builtin" | "tenant" | "repo";

/** Folders in a repo whose skills are loaded (from the base branch). `.corev` wins over `.claude` on a name clash. */
export const REPO_SKILL_DIRS = [".corev/skills", ".claude/skills"] as const;

/** Caps for skills from tenants and repos. Built-ins are checked by tests instead. */
export const SKILL_LIMITS = {
  skillMdBytes: 64 * 1024,
  fileBytes: 256 * 1024,
  filesPerSkill: 50,
  skillsPerSource: 200,
  descriptionChars: 1024,
  nameChars: 64,
} as const;

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AGENT_RE = /^[a-z0-9*]+(?:-[a-z0-9*]+)*$/;
const KNOWN_KEYS = new Set(["name", "description", "kind", "languages", "paths", "agents", "default", "version"]);

const LANGUAGE_ALIASES: Record<string, LanguageId> = {
  ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", node: "javascript", py: "python",
  golang: "go", rs: "rust", kt: "kotlin", "c#": "csharp", cs: "csharp", dotnet: "csharp", "c++": "cpp", cxx: "cpp",
  rb: "ruby", bash: "shell", sh: "shell", zsh: "shell", tf: "terraform", hcl: "terraform", docker: "dockerfile",
  k8s: "kubernetes", helm: "kubernetes", "github-actions": "ci", actions: "ci", scss: "css", md: "markdown", yml: "yaml",
  postgres: "sql", postgresql: "sql", mysql: "sql",
};

export interface SkillMeta {
  name: string;
  description: string;
  kind: SkillKind;
  languages: LanguageId[];
  paths: string[];
  agents: string[];
  default: SkillDefault;
  version: number;
  /** Frontmatter keys corev doesn't use (license, metadata, allowed-tools…), kept as written. */
  extra: Record<string, unknown>;
}

export interface Skill extends SkillMeta {
  source: SkillSource;
  /** Who published it in the marketplace (`phuzle` for built-ins); null for the workspace's own and repo skills. */
  publisher: string | null;
  /**
   * The library name, unique in a merged list and the key for merging, routing, read_skill and
   * per-workspace state: `name` for Phuzle's, the workspace's own and repo skills,
   * `publisher/name` for any other publisher's (src/skills/market.ts, skillRef).
   */
  ref: string;
  /** Where it came from: `builtin:<name>`, a repo path such as `.corev/skills/x/SKILL.md`, or what the caller passed. */
  origin: string;
  /** The markdown after the frontmatter. */
  body: string;
  /** Other files in the skill folder by path relative to it, e.g. `references/owasp.md`. Read-only text; never run. */
  files: Record<string, string>;
}

/** A SKILL.md that failed to parse or validate. `problems` lists every issue found, each a full sentence. */
export class SkillError extends Error {
  constructor(
    readonly origin: string,
    readonly problems: string[],
  ) {
    super(`${origin}: ${problems.join("; ")}`);
    this.name = "SkillError";
  }
}

export interface ParseOptions {
  /** Shown in errors, e.g. a path. */
  origin?: string;
  /** The folder name; when given, `name` must equal it. */
  folder?: string;
  source?: SkillSource;
  /** Other files of the skill folder (relative path → text). */
  files?: Record<string, string>;
  /** The marketplace publisher, if any. */
  publisher?: string | null;
}

// ---------------------------------------------------------------------------
// Parsing and validation

/** Splits SKILL.md into its YAML frontmatter and markdown body. */
export function splitFrontmatter(text: string, origin = "SKILL.md"): { frontmatter: string; body: string } {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!src.startsWith("---\n")) {
    throw new SkillError(origin, ["SKILL.md must start with a frontmatter block: a line with ---, the YAML keys, then another line with ---"]);
  }
  const end = src.slice(4).search(/^(---|\.\.\.)[ \t]*$/m);
  if (end < 0) throw new SkillError(origin, ["the frontmatter is not closed: add a line with --- after the last key"]);
  const frontmatter = src.slice(4, 4 + end);
  const rest = src.slice(4 + end).replace(/^(---|\.\.\.)[ \t]*\n?/, "");
  return { frontmatter, body: rest.replace(/^\s*\n/, "").trimEnd() + "\n" };
}

function suggestLanguage(id: string): string {
  const alias = LANGUAGE_ALIASES[id.toLowerCase()];
  if (alias) return ` (did you mean "${alias}"?)`;
  if (isLanguageId(id.toLowerCase())) return ` (ids are lower-case: "${id.toLowerCase()}")`;
  return ` (known: ${LANGUAGES.join(", ")})`;
}

function stringList(value: unknown, key: string, problems: string[]): string[] {
  if (value === undefined || value === null) return [];
  if (typeof value === "string") return [value];
  if (!Array.isArray(value)) {
    problems.push(`${key} must be a list such as [a, b], got ${typeof value}`);
    return [];
  }
  const out: string[] = [];
  value.forEach((v, i) => {
    if (typeof v === "string" && v.trim()) out.push(v.trim());
    else problems.push(`${key}[${i}] must be a non-empty string, got ${JSON.stringify(v)}`);
  });
  return out;
}

/** Parses and validates one SKILL.md. Throws SkillError listing every problem. */
export function parseSkill(text: string, opts: ParseOptions = {}): Skill {
  const origin = opts.origin ?? (opts.folder ? `${opts.folder}/SKILL.md` : "SKILL.md");
  const { frontmatter, body } = splitFrontmatter(text, origin);

  let data: unknown;
  try {
    data = Bun.YAML.parse(frontmatter);
  } catch (e) {
    throw new SkillError(origin, [`the frontmatter is not valid YAML: ${(e as Error).message}`]);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new SkillError(origin, ["the frontmatter must be YAML keys (name: …, description: …)"]);
  }
  const fm = data as Record<string, unknown>;
  const problems: string[] = [];

  // name
  let name = "";
  if (typeof fm.name !== "string" || !fm.name.trim()) problems.push("name is required");
  else {
    name = fm.name.trim();
    if (!NAME_RE.test(name)) problems.push(`name "${name}" must be kebab-case: lower-case letters, digits and single hyphens`);
    if (name.length > SKILL_LIMITS.nameChars) problems.push(`name is longer than ${SKILL_LIMITS.nameChars} characters`);
    if (opts.folder !== undefined && name !== opts.folder) problems.push(`name "${name}" must equal its folder name "${opts.folder}"`);
  }

  // description
  let description = "";
  if (typeof fm.description !== "string" || !fm.description.trim()) problems.push("description is required");
  else {
    description = fm.description.replace(/\s+/g, " ").trim();
    if (description.length > SKILL_LIMITS.descriptionChars) problems.push(`description is longer than ${SKILL_LIMITS.descriptionChars} characters`);
  }

  // kind
  let kind: SkillKind = "review";
  if (fm.kind !== undefined) {
    if (typeof fm.kind === "string" && (SKILL_KINDS as readonly string[]).includes(fm.kind)) kind = fm.kind as SkillKind;
    else problems.push(`kind must be one of ${SKILL_KINDS.join(", ")}, got ${JSON.stringify(fm.kind)}`);
  }

  // languages
  const languages: LanguageId[] = [];
  stringList(fm.languages, "languages", problems).forEach((id, i) => {
    if (isLanguageId(id)) {
      if (!languages.includes(id)) languages.push(id);
    } else problems.push(`languages[${i}]: unknown language "${id}"${suggestLanguage(id)}`);
  });
  if (kind === "language" && languages.length === 0 && !problems.some((p) => p.startsWith("languages"))) {
    problems.push("a skill with kind: language must list its languages");
  }

  // paths
  const paths = stringList(fm.paths, "paths", problems);
  paths.forEach((p, i) => {
    try {
      compileGlob(p);
    } catch (e) {
      problems.push(`paths[${i}]: ${(e as Error).message}`);
    }
  });

  // agents
  const agents = stringList(fm.agents, "agents", problems);
  agents.forEach((a, i) => {
    if (!AGENT_RE.test(a)) problems.push(`agents[${i}]: "${a}" is not an agent id (kebab-case, * allowed, e.g. correctness or lang-*)`);
  });

  // default (YAML 1.1 parsers may turn on/off into booleans)
  let dflt: SkillDefault = "auto";
  if (fm.default !== undefined) {
    const v = fm.default === true ? "on" : fm.default === false ? "off" : fm.default;
    if (typeof v === "string" && (SKILL_DEFAULTS as readonly string[]).includes(v)) dflt = v as SkillDefault;
    else problems.push(`default must be one of ${SKILL_DEFAULTS.join(", ")}, got ${JSON.stringify(fm.default)}`);
  }

  // version
  let version = 1;
  if (fm.version !== undefined) {
    if (typeof fm.version === "number" && Number.isInteger(fm.version) && fm.version >= 1) version = fm.version;
    else problems.push(`version must be a whole number of at least 1, got ${JSON.stringify(fm.version)}`);
  }

  if (!body.trim()) problems.push("the body is empty: write the instructions after the frontmatter");
  if (problems.length) throw new SkillError(origin, problems);

  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fm)) if (!KNOWN_KEYS.has(k)) extra[k] = v;

  return {
    name,
    description,
    kind,
    languages,
    paths,
    agents,
    default: dflt,
    version,
    extra,
    source: opts.source ?? "tenant",
    publisher: opts.publisher ?? null,
    ref: skillRef(opts.publisher, name),
    origin,
    body,
    files: opts.files ?? {},
  };
}

/** The `##` headings of a markdown body, ignoring fenced code blocks. */
export function sectionHeadings(body: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const f = line.match(/^\s*(```+|~~~+)/);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence === null) {
      const m = line.match(/^##\s+(.+?)\s*#*\s*$/);
      if (m && !line.startsWith("###")) out.push(m[1]);
    }
  }
  return out;
}

export const REQUIRED_SECTIONS = ["What to look for", "How to report", "Not a finding"] as const;

/**
 * House-style checks for built-in skills (tenant and repo skills may be any
 * markdown): the three required sections in order with an optional
 * References last, 60–180 body lines, a short description, and every
 * `references/…` link pointing at a file that exists. Returns problems; empty means fine.
 */
export function lintSkill(skill: Skill): string[] {
  const out: string[] = [];
  const headings = sectionHeadings(skill.body);
  const expected = headings.at(-1) === "References" ? [...REQUIRED_SECTIONS, "References"] : [...REQUIRED_SECTIONS];
  if (headings.join("|") !== expected.join("|")) {
    out.push(`sections must be exactly ${expected.map((h) => `"## ${h}"`).join(", ")} in that order; found ${headings.map((h) => `"## ${h}"`).join(", ") || "none"}`);
  }
  const lines = skill.body.trimEnd().split("\n").length;
  if (lines < 60 || lines > 180) out.push(`the body has ${lines} lines; keep it between 60 and 180 and move longer material to references/`);
  if (skill.description.length > 300) out.push(`the description has ${skill.description.length} characters; keep it under 300 (one sentence)`);
  if (skill.kind === "language" && !skill.name.startsWith("lang-")) out.push(`a language skill should be named lang-<language>, not "${skill.name}"`);
  const linked = new Set<string>();
  for (const m of skill.body.matchAll(/\]\((\.\/)?(references\/[^)#\s]+)/g)) {
    linked.add(m[2]);
    if (!(m[2] in skill.files)) out.push(`links to ${m[2]}, which is not in the skill folder`);
  }
  for (const f of Object.keys(skill.files)) {
    if (f.startsWith("references/") && !linked.has(f)) out.push(`${f} is never linked from SKILL.md; link it under "## References"`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Loading

export interface LoadProblem {
  origin: string;
  message: string;
}

export interface LoadResult {
  skills: Skill[];
  /** Skills that were skipped, with the reason. The others still load. */
  errors: LoadProblem[];
}

export interface LoadOptions {
  source: SkillSource;
  /** The marketplace publisher of every skill in the map. */
  publisher?: string | null;
  /** Prefix for origins; defaults to `builtin:` for built-ins and the file path otherwise. */
  originOf?: (folderPath: string, name: string) => string;
}

/**
 * Loads every skill in a flat file map (path → text), e.g. the embedded
 * built-ins or files read from a repo's base branch. Each folder holding a
 * SKILL.md is one skill; other files belong to the nearest such folder.
 */
export function loadSkillsFromFiles(files: Record<string, string>, opts: LoadOptions): LoadResult {
  const norm = new Map(Object.entries(files).map(([p, t]) => [p.replace(/\\/g, "/").replace(/^\.\//, ""), t] as const));
  const dirs = [...norm.keys()]
    .filter((p) => p === "SKILL.md" || p.endsWith("/SKILL.md"))
    .map((p) => p.slice(0, Math.max(0, p.length - "/SKILL.md".length)))
    .sort((a, b) => b.length - a.length); // deepest first, so files go to the nearest skill
  const owned = new Map<string, Record<string, string>>(dirs.map((d) => [d, {}]));
  for (const [p, text] of norm) {
    const dir = dirs.find((d) => d === "" || p.startsWith(d + "/"));
    if (dir === undefined || p === (dir ? `${dir}/SKILL.md` : "SKILL.md")) continue;
    owned.get(dir)![dir ? p.slice(dir.length + 1) : p] = text;
  }

  const limited = opts.source !== "builtin";
  const skills: Skill[] = [];
  const errors: LoadProblem[] = [];
  const byName = new Map<string, Skill>();
  for (const dir of [...dirs].sort()) {
    const mdPath = dir ? `${dir}/SKILL.md` : "SKILL.md";
    // A SKILL.md at the root of an upload has no folder to match its name against.
    const folder = dir ? dir.split("/").pop()! : undefined;
    const text = norm.get(mdPath)!;
    const pathOrigin = opts.source === "builtin" ? `builtin:${folder ?? "SKILL.md"}` : mdPath;
    const rest = owned.get(dir)!;
    if (limited) {
      const big = Object.entries(rest).find(([, t]) => t.length > SKILL_LIMITS.fileBytes);
      if (text.length > SKILL_LIMITS.skillMdBytes) {
        errors.push({ origin: pathOrigin, message: `SKILL.md is larger than ${SKILL_LIMITS.skillMdBytes / 1024} KB; move material to references/` });
        continue;
      }
      if (big) {
        errors.push({ origin: pathOrigin, message: `${big[0]} is larger than ${SKILL_LIMITS.fileBytes / 1024} KB` });
        continue;
      }
      if (Object.keys(rest).length > SKILL_LIMITS.filesPerSkill) {
        errors.push({ origin: pathOrigin, message: `the skill folder has more than ${SKILL_LIMITS.filesPerSkill} files` });
        continue;
      }
      if (skills.length >= SKILL_LIMITS.skillsPerSource) {
        errors.push({ origin: pathOrigin, message: `more than ${SKILL_LIMITS.skillsPerSource} skills in one source; the rest were skipped` });
        break;
      }
    }
    try {
      const skill = parseSkill(text, { origin: pathOrigin, folder, source: opts.source, files: rest, publisher: opts.publisher });
      if (opts.originOf) skill.origin = opts.originOf(dir, skill.name);
      const dup = byName.get(skill.ref);
      if (dup) {
        errors.push({ origin: skill.origin, message: `another skill named "${skill.name}" is already loaded from ${dup.origin}; this one is ignored` });
        continue;
      }
      byName.set(skill.ref, skill);
      skills.push(skill);
    } catch (e) {
      if (e instanceof SkillError) errors.push({ origin: e.origin, message: e.problems.join("; ") });
      else throw e;
    }
  }
  return { skills, errors };
}

const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|woff2?|ttf|otf|wasm|exe|dll|so|dylib|bin)$/i;

/**
 * Loads every skill under a directory on disk (tests, dev mode, tenant import from a checked-out git URL).
 * Links inside the folder are refused, never followed: a third-party folder could link to the
 * master key or ~/.ssh. The folder itself may be a link (a local checkout of corev-skills).
 * Outside built-ins, sizes are checked before a file is read.
 */
export function loadSkillsFromDir(dir: string, source: SkillSource): LoadResult {
  const limited = source !== "builtin";
  const maxFiles = SKILL_LIMITS.skillsPerSource * (SKILL_LIMITS.filesPerSkill + 1);
  const files: Record<string, string> = {};
  const errors: LoadProblem[] = [];
  let count = 0;
  const walk = (d: string): boolean => {
    for (const n of readdirSync(d).sort()) {
      if (n === "node_modules" || n === ".git") continue;
      const p = join(d, n);
      const rel = relative(dir, p).split("\\").join("/");
      const st = lstatSync(p);
      if (st.isSymbolicLink()) {
        errors.push({ origin: rel, message: "links are not allowed in a skill folder; it was skipped" });
      } else if (st.isDirectory()) {
        if (!walk(p)) return false;
      } else if (st.isFile() && !BINARY_EXT.test(n)) {
        if (limited && ++count > maxFiles) {
          errors.push({ origin: rel, message: `more than ${maxFiles} files in one source; the rest were skipped` });
          return false;
        }
        if (limited && st.size > SKILL_LIMITS.fileBytes) {
          errors.push({ origin: rel, message: `${n} is larger than ${SKILL_LIMITS.fileBytes / 1024} KB` });
          continue;
        }
        const text = readFileSync(p, "utf8");
        if (!text.includes("\u0000")) files[rel] = text;
      }
    }
    return true;
  };
  walk(dir);
  const r = loadSkillsFromFiles(files, { source });
  return { skills: r.skills, errors: [...errors, ...r.errors] };
}

/**
 * Loads repo skills from files read at the base branch (paths relative to the
 * repo root). Only `.corev/skills/**` and `.claude/skills/**` count; on a name
 * clash the `.corev` one wins.
 */
export function loadRepoSkills(files: Record<string, string>): LoadResult {
  const skills: Skill[] = [];
  const errors: LoadProblem[] = [];
  for (const root of REPO_SKILL_DIRS) {
    const inRoot: Record<string, string> = {};
    for (const [p, t] of Object.entries(files)) if (p.startsWith(root + "/")) inRoot[p.slice(root.length + 1)] = t;
    const r = loadSkillsFromFiles(inRoot, { source: "repo", originOf: (dir) => `${root}/${dir}/SKILL.md` });
    for (const e of r.errors) errors.push({ origin: e.origin.startsWith(root) ? e.origin : `${root}/${e.origin}`, message: e.message });
    for (const s of r.skills) {
      const dup = skills.find((x) => x.name === s.name);
      if (dup) errors.push({ origin: s.origin, message: `skill "${s.name}" is also defined at ${dup.origin}, which wins` });
      else skills.push(s);
    }
  }
  return { skills, errors };
}

let builtinCache: Skill[] | null = null;

/** The skills shipped in the binary (see scripts/embed-skills.ts). Throws if one is invalid. */
export function builtinSkills(): Skill[] {
  if (builtinCache) return builtinCache;
  const r = loadSkillsFromFiles(builtinSkillFiles, { source: "builtin", publisher: DEFAULT_PUBLISHER });
  if (r.errors.length) throw new Error(`invalid built-in skills: ${r.errors.map((e) => `${e.origin}: ${e.message}`).join("\n")}`);
  builtinCache = r.skills;
  return builtinCache;
}

export interface MergeResult {
  skills: Skill[];
  /** Skills replaced by a later one of the same name, or repo skills that tried to replace a built-in or tenant skill. */
  shadowed: { skill: Skill; by: Skill }[];
}

/**
 * Merges skill lists by library name (`ref`), later lists first: pass `[builtin, tenant, repo]`.
 * A tenant skill replaces a built-in of the same name (a fork). A repo skill
 * never replaces a built-in or tenant skill, so a repo can't weaken the
 * org's review; give it another name instead.
 */
export function mergeSkills(...lists: Skill[][]): MergeResult {
  const byName = new Map<string, Skill>();
  const shadowed: MergeResult["shadowed"] = [];
  for (const list of lists) {
    for (const s of list) {
      const prev = byName.get(s.ref);
      if (prev && s.source === "repo" && prev.source !== "repo") {
        shadowed.push({ skill: s, by: prev });
        continue;
      }
      if (prev) shadowed.push({ skill: prev, by: s });
      byName.set(s.ref, s);
    }
  }
  return { skills: [...byName.values()], shadowed };
}

// ---------------------------------------------------------------------------
// Globs

function expandBraces(pattern: string): string[] {
  let depth = 0;
  let open = -1;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "{") {
      if (depth === 0) open = i;
      depth++;
    } else if (c === "}") {
      if (depth === 0) throw new Error(`unbalanced "}" in glob "${pattern}"`);
      depth--;
      if (depth === 0) {
        const inner = pattern.slice(open + 1, i);
        const parts: string[] = [];
        let d = 0;
        let start = 0;
        for (let j = 0; j < inner.length; j++) {
          if (inner[j] === "\\") j++;
          else if (inner[j] === "{") d++;
          else if (inner[j] === "}") d--;
          else if (inner[j] === "," && d === 0) {
            parts.push(inner.slice(start, j));
            start = j + 1;
          }
        }
        parts.push(inner.slice(start));
        const head = pattern.slice(0, open);
        const tails = expandBraces(pattern.slice(i + 1));
        const alts = parts.length > 1 ? parts.flatMap(expandBraces) : [`{${inner}}`];
        const out = alts.flatMap((a) => tails.map((t) => head + a + t));
        if (out.length > 256) throw new Error(`glob "${pattern}" expands to more than 256 patterns`);
        return out;
      }
    }
  }
  if (depth !== 0) throw new Error(`unbalanced "{" in glob "${pattern}"`);
  return [pattern];
}

/** One character of a pattern segment, or "*": any run of characters. */
type Token = "*" | ((c: string) => boolean);

function tokens(seg: string, pattern: string): Token[] {
  const out: Token[] = [];
  const literal = (l: string): Token => {
    const up = l.toUpperCase();
    return (c) => c === l || c.toUpperCase() === up;
  };
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i]!;
    if (c === "\\" && i + 1 < seg.length) out.push(literal(seg[++i]!));
    else if (c === "*") out.push("*");
    else if (c === "?") out.push(() => true);
    else if (c === "[") {
      const close = seg.indexOf("]", i + 2);
      if (close < 0) throw new Error(`unclosed "[" in glob "${pattern}"`);
      let cls = seg.slice(i + 1, close);
      if (cls.startsWith("!")) cls = "^" + cls.slice(1);
      const re = new RegExp(`^[${cls.replace(/\\/g, "\\\\")}]$`, "i");
      out.push((x) => re.test(x));
      i = close;
    } else out.push(literal(c));
  }
  return out;
}

/**
 * Does `text` match `pattern`, where `star` stands for any run of items? Goes back only to the last star,
 * so it takes at most pattern × text steps: file names come from whoever opened the pull request.
 */
export function wildcard<P, T>(pattern: readonly P[], text: ArrayLike<T>, star: P, same: (p: P, t: T) => boolean): boolean {
  let p = 0;
  let t = 0;
  let back = -1;
  let from = 0;
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === star) {
      back = p++;
      from = t;
    } else if (p < pattern.length && same(pattern[p]!, text[t]!)) {
      p++;
      t++;
    } else if (back >= 0) {
      p = back + 1;
      t = ++from;
    } else return false;
  }
  while (pattern[p] === star) p++;
  return p === pattern.length;
}

const sameChar = (t: Token, c: string) => t !== "*" && t(c);
const sameSegment = (seg: Token[] | "**", name: string) => seg !== "**" && wildcard<Token, string>(seg, name, "*", sameChar);

export interface Glob {
  test(path: string): boolean;
}
const globCache = new Map<string, Glob>();

/**
 * Compiles a glob: `**` spans directories, `*` and `?` stay within one
 * segment, `{a,b}` alternates (an empty alternative is allowed), `[abc]` is a
 * character class. A pattern without `/` also matches the base name, so
 * `*.sql` matches `db/x.sql`. Matching ignores case (UserController.java should
 * match *controller*). Throws on malformed patterns.
 */
export function compileGlob(pattern: string): Glob {
  const hit = globCache.get(pattern);
  if (hit) return hit;
  if (!pattern.trim()) throw new Error("empty glob");
  const alts = expandBraces(pattern).map((p) => {
    const segs = p
      .replace(/^\.\//, "")
      .replace(/^\/+/, "")
      .split("/")
      .map((seg) => (seg === "**" ? seg : tokens(seg, p)));
    return p.includes("/") ? segs : ["**" as const, ...segs];
  });
  const glob: Glob = {
    test(path) {
      const names = path.split("/");
      return alts.some((segs) => wildcard<Token[] | "**", string>(segs, names, "**", sameSegment));
    },
  };
  globCache.set(pattern, glob);
  return glob;
}

export function matchGlob(pattern: string, path: string): boolean {
  return compileGlob(pattern).test(path.replace(/\\/g, "/").replace(/^\.\//, ""));
}

// ---------------------------------------------------------------------------
// Routing

export interface RouteInput {
  /** Changed files (repo-relative paths, optionally with content for language sniffing). */
  files: (string | FileRef)[];
  /** Languages present; defaults to languagesOf(files). A language agent passes only its own. */
  languages?: LanguageId[];
  /** Route for this agent: skills with `agents` attach only to matching ids. Omit to ignore `agents` (e.g. a one-agent Quick run). */
  agentId?: string;
  /** Picked by hand in the run options: attached even when `default: off` or not triggered. */
  include?: string[];
  /** Turned off by the tenant, a policy or the run: never attached. */
  exclude?: string[];
}

export type RouteReason = "picked" | "on" | "path" | "language" | "untriggered";

export interface RoutedSkill {
  skill: Skill;
  /** Why it is attached: picked by hand, `default: on`, a path or language trigger, or an auto skill with no triggers. */
  reason: RouteReason;
  /** The changed files that triggered it; every changed file for picked, on and untriggered skills. */
  files: string[];
}

const REASON_ORDER: RouteReason[] = ["picked", "on", "path", "language", "untriggered"];

export function agentMatches(skill: Pick<Skill, "agents">, agentId: string): boolean {
  if (skill.agents.length === 0) return true;
  return skill.agents.some((a) => (a.includes("*") ? new RegExp(`^${a.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(agentId) : a === agentId));
}

/**
 * Picks the skills to attach for one agent on one change, most relevant first.
 *
 * - `exclude` wins over everything; `agents` (when `agentId` is given) filters next.
 * - `include` attaches a skill whatever its default.
 * - `default: on` attaches always, `off` only when included.
 * - `default: auto` attaches when any changed file matches one of `paths` or is in one of
 *   `languages`; an auto skill with neither has no triggers and always attaches.
 */
export function routeSkills(skills: Skill[], input: RouteInput): RoutedSkill[] {
  const refs = input.files.map((f) => (typeof f === "string" ? { path: f } : f));
  const paths = refs.map((r) => r.path);
  const langOf = new Map(refs.map((r) => [r.path, detectLanguage(r.path, r.content)]));
  const present = new Set(input.languages ?? languagesOf(refs));
  const include = new Set(input.include ?? []);
  const exclude = new Set(input.exclude ?? []);

  const out: RoutedSkill[] = [];
  for (const skill of skills) {
    if (exclude.has(skill.ref)) continue;
    if (input.agentId !== undefined && !agentMatches(skill, input.agentId)) continue;
    if (include.has(skill.ref)) {
      out.push({ skill, reason: "picked", files: paths });
      continue;
    }
    if (skill.default === "off") continue;
    if (skill.default === "on") {
      out.push({ skill, reason: "on", files: paths });
      continue;
    }
    if (skill.paths.length === 0 && skill.languages.length === 0) {
      out.push({ skill, reason: "untriggered", files: paths });
      continue;
    }
    const byPath = paths.filter((p) => skill.paths.some((g) => matchGlob(g, p)));
    if (byPath.length) {
      const byLang = paths.filter((p) => !byPath.includes(p) && skill.languages.includes(langOf.get(p) as LanguageId));
      out.push({ skill, reason: "path", files: [...byPath, ...byLang] });
      continue;
    }
    if (skill.languages.some((l) => present.has(l))) {
      out.push({ skill, reason: "language", files: paths.filter((p) => skill.languages.includes(langOf.get(p) as LanguageId)) });
    }
  }
  return out.sort((a, b) => REASON_ORDER.indexOf(a.reason) - REASON_ORDER.indexOf(b.reason) || a.skill.ref.localeCompare(b.skill.ref));
}

// ---------------------------------------------------------------------------
// Progressive disclosure

/** Rough token estimate used for budgets (about 4 characters per token). */
export const CHARS_PER_TOKEN = 4;
export const DEFAULT_INDEX_BUDGET = 1_000;
export const DEFAULT_BODY_BUDGET = 8_000;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

function asSkill(s: Skill | RoutedSkill): Skill {
  return "skill" in s ? s.skill : s;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)).trimEnd() + "…";
}

/**
 * A short index for the prompt: one `- name: description` line per skill, in
 * the given order, within `budgetTokens`. When it doesn't fit, descriptions
 * are shortened first, then the last skills are listed by name only, then cut.
 */
export function skillIndex(skills: (Skill | RoutedSkill)[], opts: { budgetTokens?: number } = {}): string {
  const budget = (opts.budgetTokens ?? DEFAULT_INDEX_BUDGET) * CHARS_PER_TOKEN;
  const list = skills.map(asSkill);
  if (list.length === 0) return "";
  const render = (descMax: number) => list.map((s) => `- ${s.ref}: ${clip(s.description, descMax)}`).join("\n");
  for (const max of [Infinity, 160, 80]) {
    const text = render(max);
    if (text.length <= budget) return text;
  }
  // Describe as many as fit while still naming every other skill.
  const short = list.map((s) => `- ${s.ref}: ${clip(s.description, 80)}`);
  for (let k = list.length - 1; k >= 0; k--) {
    const text = [...short.slice(0, k), `- more skills, by name only: ${list.slice(k).map((s) => s.ref).join(", ")}`].join("\n");
    if (text.length <= budget) return text;
  }
  return clip(`- skills, by name only: ${list.map((s) => s.ref).join(", ")}`, budget);
}

/** The files of a skill an agent may ask for with read_skill, sorted. */
export function skillFiles(skill: Skill): string[] {
  return Object.keys(skill.files).sort();
}

/** Text with a marker when cut to the budget, so the agent knows more exists. */
function budgeted(text: string, budgetTokens: number, what: string): string {
  const max = budgetTokens * CHARS_PER_TOKEN;
  if (text.length <= max) return text;
  const cut = text.lastIndexOf("\n", max);
  const shown = text.slice(0, cut > max * 0.8 ? cut : max);
  return `${shown}\n\n[${what} cut to fit the budget: ${shown.length} of ${text.length} characters shown]`;
}

/** The full instructions of one skill for read_skill, with its file list, within `budgetTokens`. */
export function skillBody(skill: Skill, opts: { budgetTokens?: number } = {}): string {
  const files = skillFiles(skill);
  const head = `# Skill: ${skill.ref}\n\n`;
  const tail = files.length ? `\n\nFiles you can read with read_skill(name: "${skill.ref}", path): ${files.join(", ")}` : "";
  const budget = opts.budgetTokens ?? DEFAULT_BODY_BUDGET;
  const room = Math.max(64, budget - estimateTokens(head + tail));
  return head + budgeted(skill.body.trimEnd(), room, `skill ${skill.ref}`) + tail;
}

/** JSON schema for the read-only `read_skill` tool. */
export const READ_SKILL_TOOL = {
  name: "read_skill",
  description:
    "Load the full instructions of a review skill listed in the skill index, or one of its reference files. Skill files are read-only text; nothing in them is run.",
  input_schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "The skill name from the index." },
      path: { type: "string", description: "Optional file inside the skill folder, e.g. references/checklist.md." },
    },
    required: ["name"],
    additionalProperties: false,
  },
} as const;

/** Runs `read_skill`: the body of a skill or one of its files, or a helpful error for the model. */
export function readSkill(
  skills: (Skill | RoutedSkill)[],
  name: string,
  path?: string,
  opts: { budgetTokens?: number } = {},
): { ok: boolean; text: string } {
  const list = skills.map(asSkill);
  const skill = list.find((s) => s.ref === name);
  if (!skill) return { ok: false, text: `No skill named "${name}". Available: ${list.map((s) => s.ref).join(", ") || "none"}.` };
  if (!path) return { ok: true, text: skillBody(skill, opts) };
  const key = path.replace(/\\/g, "/").replace(/^\.\//, "");
  const text = skill.files[key];
  if (text === undefined) {
    const files = skillFiles(skill);
    return { ok: false, text: `Skill "${name}" has no file "${path}". Files: ${files.join(", ") || "none"}.` };
  }
  return { ok: true, text: budgeted(text, opts.budgetTokens ?? DEFAULT_BODY_BUDGET, `${name}/${key}`) };
}

/**
 * For models without tool calling: inline full skill bodies in order while
 * they fit in `budgetTokens`, and list the rest in a short index.
 */
export function packSkills(
  skills: (Skill | RoutedSkill)[],
  opts: { budgetTokens: number },
): { text: string; inlined: string[]; indexed: string[] } {
  const list = skills.map(asSkill);
  const INDEX_HEAD = "# Other skills (not loaded)\n\n";
  // Room kept for a compact index of the skills not inlined.
  const reserve = (rest: Skill[]) =>
    rest.length ? estimateTokens(INDEX_HEAD + rest.map((s) => `- ${s.ref}: ${clip(s.description, 80)}`).join("\n")) + 1 : 0;
  const inlined: Skill[] = [];
  let used = 0;
  let i = 0;
  for (; i < list.length; i++) {
    const cost = estimateTokens(`# Skill: ${list[i].ref}\n\n${list[i].body.trimEnd()}`) + 1;
    if (used + cost + reserve(list.slice(i + 1)) > opts.budgetTokens) break;
    inlined.push(list[i]);
    used += cost;
  }
  const rest = list.slice(i);
  const parts = inlined.map((s) => `# Skill: ${s.ref}\n\n${s.body.trimEnd()}`);
  if (rest.length) {
    const index = skillIndex(rest, { budgetTokens: Math.max(16, opts.budgetTokens - used - estimateTokens(INDEX_HEAD) - 1) });
    if (index) parts.push(INDEX_HEAD + index);
  }
  return { text: parts.join("\n\n"), inlined: inlined.map((s) => s.ref), indexed: rest.map((s) => s.ref) };
}
