/**
 * Stack recognition (plan §5c): what a repo is built with, read from its base
 * branch without a model, and the review setup that fits it.
 *
 * detectStack reads paths plus a capped number of manifests and config files.
 * The rule table in stack/rules.ts turns dependencies and file names into
 * frameworks, tools, infra and databases; proposeSetup, diffProfiles and
 * applyProposal (stack/propose.ts) turn a profile into settings.
 */
import { detectLanguage, LANGUAGES, type LanguageId } from "./languages";
import { globToRegExp } from "./skills";
import { neverSend, ruleMatches } from "../policy/never-send";
import { parseFile, type Dep, type Parsed } from "./stack/manifests";
import { CONFIG_FILES, IGNORED_DIRS, MANIFESTS, MIGRATION_DIRS, RULE_FILES, SENSITIVE, SNIFF_CODE, SNIFF_YAML_DIRS, TECH_RULES, type TechRule } from "./stack/rules";
import type { LanguageShare, MonorepoKind, PackageProfile, RuleFile, StackInput, StackProfile, Tech } from "./stack/types";

export * from "./stack/types";
export { RULE_FILES, SENSITIVE, TECH_RULES } from "./stack/rules";
export { applyProposal, diffProfiles, proposeSetup } from "./stack/propose";

/** Caps on what detection reads. */
export const STACK_LIMITS = {
  /** Manifests and config files read. */
  reads: 150,
  /** YAML files read to spot Kubernetes manifests, and source files read for `code` rules. */
  sniffYaml: 20,
  sniffCode: 20,
  /** Container files (Dockerfiles, compose) read for image names. */
  containerFiles: 10,
  fileBytes: 256 * 1024,
  totalBytes: 8 * 1024 * 1024,
  packages: 200,
  /** Paths considered at all; a larger tree is cut, shallowest paths kept. */
  files: 200_000,
  evidence: 5,
  concurrency: 8,
} as const;

function normalize(path: string): string {
  return path.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/^\/+/, "");
}

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

function baseOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function depth(path: string): number {
  return path ? path.split("/").length : 0;
}

function isIgnored(path: string): boolean {
  const segments = path.split("/");
  for (let i = 0; i < segments.length - 1; i++) if (IGNORED_DIRS.has(segments[i]!)) return true;
  return false;
}

/** The package folder a file belongs to: its nearest ancestor with a manifest. */
function packageOf(path: string, packages: Set<string>): string {
  for (let dir = dirOf(path); dir; dir = dirOf(dir)) if (packages.has(dir)) return dir;
  return "";
}

/** The caller's size for a path, if it gave one. */
function sizeOf(sizes: StackInput["sizes"], path: string): number | undefined {
  const n = sizes && Object.hasOwn(sizes, path) ? sizes[path] : undefined;
  return typeof n === "number" ? n : undefined;
}

interface ReadJob {
  path: string;
  kind: string;
  /** The package its dependencies belong to. */
  pkg: string;
}

const PYTHON_REQUIREMENTS_DIR = /(^|\/)requirements\/[^/]+\.(txt|in)$/;

// ---------------------------------------------------------------------------
// Rule matching

const depMatchers = new Map<string, (dep: string) => boolean>();

function depMatcher(pattern: string): (dep: string) => boolean {
  let m = depMatchers.get(pattern);
  if (!m) {
    const lower = pattern.toLowerCase();
    m = lower.endsWith("*") ? (d) => d.startsWith(lower.slice(0, -1)) : (d) => d === lower;
    depMatchers.set(pattern, m);
  }
  return m;
}

function hasWildcard(glob: string): boolean {
  return /[*?[{]/.test(glob);
}

interface FileIndex {
  /** Lower-cased base name → paths. */
  byName: Map<string, string[]>;
  /** Lower-cased path → path. */
  byPath: Map<string, string>;
  all: string[];
}

function indexFiles(files: string[]): FileIndex {
  const byName = new Map<string, string[]>();
  const byPath = new Map<string, string>();
  for (const f of files) {
    const name = baseOf(f).toLowerCase();
    const list = byName.get(name);
    if (list) list.push(f);
    else byName.set(name, [f]);
    byPath.set(f.toLowerCase(), f);
  }
  return { byName, byPath, all: files };
}

/** Paths matching one rule glob. Exact names and paths use the index; wildcards scan. */
function globHits(glob: string, index: FileIndex): string[] {
  if (!hasWildcard(glob)) {
    if (!glob.includes("/")) return index.byName.get(glob.toLowerCase()) ?? [];
    const exact = index.byPath.get(glob.toLowerCase());
    // A path glob like `config/application.rb` also matches under a package folder.
    const nested = (index.byName.get(baseOf(glob).toLowerCase()) ?? []).filter((p) => p.toLowerCase().endsWith(`/${glob.toLowerCase()}`));
    return exact ? [exact, ...nested] : nested;
  }
  const re = globToRegExp(glob);
  return index.all.filter((p) => re.test(p));
}

// ---------------------------------------------------------------------------

/** Reads the files, STACK_LIMITS.concurrency at a time, within the size caps. */
async function readAll(input: StackInput, jobs: string[], budget: { bytes: number }, skipped: StackProfile["read"]["skipped"]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const path = jobs[next++]!;
      if ((sizeOf(input.sizes, path) ?? 0) > STACK_LIMITS.fileBytes) {
        skipped.push({ path, why: "too large" });
        continue;
      }
      const text = await input.read(path);
      if (text === null) continue;
      if (text.length > STACK_LIMITS.fileBytes) {
        skipped.push({ path, why: "too large" });
        continue;
      }
      if (budget.bytes + text.length > STACK_LIMITS.totalBytes) {
        skipped.push({ path, why: "read budget spent" });
        continue;
      }
      budget.bytes += text.length;
      out.set(path, text);
    }
  };
  await Promise.all(Array.from({ length: Math.min(STACK_LIMITS.concurrency, jobs.length) }, worker));
  return out;
}

function languageShares(paths: string[], sniffed: Map<string, string>, sizes: StackInput["sizes"]): LanguageShare[] {
  const counts = new Map<LanguageId, { files: number; bytes: number }>();
  let total = 0;
  let totalBytes = 0;
  for (const p of paths) {
    const id = detectLanguage(p, sniffed.get(p));
    if (!id) continue;
    const c = counts.get(id) ?? { files: 0, bytes: 0 };
    c.files++;
    c.bytes += sizeOf(sizes, p) ?? 0;
    counts.set(id, c);
    total++;
    totalBytes += sizeOf(sizes, p) ?? 0;
  }
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return LANGUAGES.filter((id) => counts.has(id))
    .map((id) => {
      const c = counts.get(id)!;
      const share: LanguageShare = { id, files: c.files, share: round(c.files / total) };
      if (sizes) {
        share.bytes = c.bytes;
        share.byteShare = totalBytes ? round(c.bytes / totalBytes) : 0;
      }
      return share;
    })
    .sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0) || b.files - a.files);
}

function migrationDirs(paths: string[]): string[] {
  const dirs = new Set<string>();
  for (const p of paths) {
    const segments = p.split("/");
    for (let i = 0; i < segments.length - 1; i++) {
      const name = segments[i]!.toLowerCase();
      // `migrate` alone is often a command (cmd/migrate); Rails keeps migrations in db/migrate.
      if (MIGRATION_DIRS.has(name) || (name === "migrate" && segments[i - 1] === "db")) {
        dirs.add(segments.slice(0, i + 1).join("/"));
        break;
      }
    }
    const drizzle = /^(.*?)\/meta\/_journal\.json$/.exec(p);
    if (drizzle) dirs.add(drizzle[1]!);
  }
  return [...dirs].sort().slice(0, 50);
}

/**
 * Detects languages, frameworks, tools, infra, databases, package folders and
 * rule files from a base-branch file list. Reads at most STACK_LIMITS of files.
 */
export async function detectStack(input: StackInput): Promise<StackProfile> {
  const all = [...new Set(input.files.map(normalize).filter(Boolean))];
  const files = all
    .filter((p) => !isIgnored(p))
    .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
    .slice(0, STACK_LIMITS.files);
  const skipped: StackProfile["read"]["skipped"] = [];

  // Package folders: every folder with a manifest, shallowest first.
  const manifestJobs: ReadJob[] = [];
  for (const p of files) {
    const name = baseOf(p);
    const m = MANIFESTS.find((x) => x.match(name));
    if (m) manifestJobs.push({ path: p, kind: m.kind, pkg: dirOf(p) });
    else if (PYTHON_REQUIREMENTS_DIR.test(p)) manifestJobs.push({ path: p, kind: "requirements", pkg: dirOf(dirOf(p)) });
  }
  const packageDirs = new Set<string>();
  for (const j of manifestJobs) {
    if (packageDirs.size >= STACK_LIMITS.packages && !packageDirs.has(j.pkg)) continue;
    packageDirs.add(j.pkg);
  }
  packageDirs.delete("");
  const pkgOf = (p: string) => packageOf(p, packageDirs);

  const configJobs: ReadJob[] = [];
  let containerFiles = 0;
  for (const p of files) {
    const c = CONFIG_FILES.find((x) => x.match(p));
    if (!c) continue;
    if (c.kind === "dockerfile" || c.kind === "compose") {
      if (containerFiles >= STACK_LIMITS.containerFiles) continue;
      containerFiles++;
    }
    const pkg = c.kind === "gradle-catalog" ? pkgOf(dirOf(p)) : pkgOf(p);
    configJobs.push({ path: p, kind: c.kind, pkg });
  }

  const jobs = [...manifestJobs.filter((j) => j.pkg === "" || packageDirs.has(j.pkg)), ...configJobs];
  for (const j of jobs.slice(STACK_LIMITS.reads)) skipped.push({ path: j.path, why: "read limit reached" });
  const readJobs = jobs.slice(0, STACK_LIMITS.reads);

  const sniffYaml = files.filter((p) => SNIFF_YAML_DIRS.test(p) && detectLanguage(p) === "yaml").slice(0, STACK_LIMITS.sniffYaml);
  const sniffCode = files
    .filter((p) => SNIFF_CODE.test(p) && !/(^|[/._-])(test|spec)s?([/._-]|$)/i.test(p))
    .filter((p) => ["typescript", "javascript", "python"].includes(detectLanguage(p) ?? ""))
    .slice(0, STACK_LIMITS.sniffCode);

  const budget = { bytes: 0 };
  const texts = await readAll(input, [...readJobs.map((j) => j.path), ...sniffYaml, ...sniffCode], budget, skipped);

  // Dependencies per package.
  const deps = new Map<string, Map<string, { version?: string; from: string }>>();
  const names = new Map<string, string>();
  const manifests = new Map<string, string[]>();
  const monorepoKinds = new Set<MonorepoKind>();
  const addDeps = (pkg: string, from: string, list: Dep[]) => {
    const map = deps.get(pkg) ?? new Map();
    deps.set(pkg, map);
    for (const d of list) {
      const key = `${d.eco}:${d.name}`.toLowerCase();
      if (!map.has(key)) map.set(key, { version: d.version, from });
    }
  };
  for (const job of readJobs) {
    const text = texts.get(job.path);
    if (text === undefined) continue;
    let parsed: Parsed;
    try {
      parsed = parseFile(job.kind, text);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      skipped.push({ path: job.path, why: "does not parse" });
      continue;
    }
    addDeps(job.pkg, job.path, parsed.deps);
    if (MANIFESTS.some((m) => m.kind === job.kind)) {
      manifests.set(job.pkg, [...(manifests.get(job.pkg) ?? []), job.path]);
      if (parsed.name && !names.has(job.pkg)) names.set(job.pkg, parsed.name);
    }
    if (parsed.monorepo && parsed.members?.length) monorepoKinds.add(parsed.monorepo);
  }

  // Files per package, and rule hits by file name, language and sniffed code.
  const sniffed = new Map([...sniffYaml, ...sniffCode].filter((p) => texts.has(p)).map((p) => [p, texts.get(p)!]));
  const filesByPkg = new Map<string, string[]>([["", []]]);
  for (const d of packageDirs) filesByPkg.set(d, []);
  for (const p of files) filesByPkg.get(pkgOf(p))!.push(p);
  const index = indexFiles(files);
  const langOf = new Map<string, LanguageId | null>();
  const lang = (p: string) => {
    if (!langOf.has(p)) langOf.set(p, detectLanguage(p, sniffed.get(p)));
    return langOf.get(p)!;
  };

  const techByPkg = new Map<string, Map<string, Tech>>();
  const credit = (pkg: string, rule: TechRule, evidence: string, version?: string) => {
    const list = techByPkg.get(pkg) ?? new Map<string, Tech>();
    techByPkg.set(pkg, list);
    let t = list.get(rule.id);
    if (!t) {
      t = { id: rule.id, label: rule.label, kind: rule.kind, tags: [...(rule.tags ?? [])], evidence: [] };
      if (rule.brand) t.brand = rule.brand;
      list.set(rule.id, t);
    }
    if (version && !t.version) t.version = version;
    if (t.evidence.length < STACK_LIMITS.evidence && !t.evidence.includes(evidence)) t.evidence.push(evidence);
  };

  for (const rule of TECH_RULES) {
    for (const [pkg, map] of deps) {
      for (const pattern of rule.deps ?? []) {
        const match = depMatcher(pattern);
        for (const [dep, info] of map) if (match(dep)) credit(pkg, rule, info.from, info.version);
      }
    }
    for (const glob of rule.files ?? []) for (const p of globHits(glob, index)) credit(pkgOf(p), rule, p);
    if (rule.langs) for (const p of files) if (rule.langs.includes(lang(p) as LanguageId)) credit(pkgOf(p), rule, p);
    if (rule.code) for (const [p, text] of sniffed) if (rule.code.some((re) => re.test(text))) credit(pkgOf(p), rule, p);
  }

  const packages: PackageProfile[] = files.length === 0 ? [] : ["", ...[...packageDirs].sort()].map((dir) => {
    const own = filesByPkg.get(dir)!;
    const pkg: PackageProfile = {
      path: dir,
      manifests: manifests.get(dir) ?? [],
      files: own.length,
      languages: languageShares(own, sniffed, input.sizes),
      tech: sortTech([...(techByPkg.get(dir)?.values() ?? [])]),
    };
    const name = names.get(dir);
    if (name) pkg.name = name;
    return pkg;
  });

  // Repo-level tech: one entry per id, with the packages it was found in.
  const merged = new Map<string, Tech>();
  for (const pkg of packages) {
    for (const t of pkg.tech) {
      const m = merged.get(t.id);
      if (!m) {
        merged.set(t.id, { ...t, tags: [...t.tags], evidence: [...t.evidence], packages: [pkg.path] });
        continue;
      }
      m.packages!.push(pkg.path);
      m.version ??= t.version;
      for (const e of t.evidence) if (m.evidence.length < STACK_LIMITS.evidence && !m.evidence.includes(e)) m.evidence.push(e);
    }
  }

  if (packages.length > 1) {
    if (files.some((p) => /^settings\.gradle(\.kts)?$/.test(p)) && [...manifests.values()].flat().filter((m) => /build\.gradle/.test(m)).length > 1) monorepoKinds.add("gradle-multi");
    if (monorepoKinds.size === 0) monorepoKinds.add("multi-manifest");
  }

  const ruleFiles: RuleFile[] = [];
  for (const p of files) {
    const r = RULE_FILES.find((x) => x.match(p));
    if (r) ruleFiles.push({ path: p, kind: r.kind });
  }

  // Checked on every path, fixtures included: a fixture still reaches the model in a diff.
  const sensitive: StackProfile["sensitive"] = [];
  const everything = all.slice(0, STACK_LIMITS.files);
  for (const { pattern } of SENSITIVE) {
    const hits = everything.filter((p) => ruleMatches(pattern, p) && !neverSend(p)).slice(0, 3);
    if (hits.length) sensitive.push({ pattern, paths: hits });
  }

  const dependencies = [...new Set([...deps.values()].flatMap((m) => [...m.keys()]))]
    .filter((d) => !/^(run|tool|engine|pm|image):/.test(d))
    .sort()
    .slice(0, 5000);

  const profile: StackProfile = {
    version: 1,
    files: files.length,
    languages: languageShares(files, sniffed, input.sizes),
    tech: sortTech([...merged.values()]),
    packages,
    migrations: migrationDirs(files),
    ruleFiles: ruleFiles.sort((a, b) => a.path.localeCompare(b.path)),
    sensitive,
    dependencies,
    read: { files: [...texts.keys()].sort(), skipped },
  };
  if (input.sizes) profile.bytes = files.reduce((n, p) => n + (sizeOf(input.sizes, p) ?? 0), 0);
  if (packages.length > 1) profile.monorepo = { kinds: [...monorepoKinds].sort() };
  return profile;
}

const RULE_ORDER = new Map(TECH_RULES.map((r, i) => [r.id, i]));

/** Rule-table order: runtimes and package managers first, CI last. */
function sortTech(list: Tech[]): Tech[] {
  return list.sort((a, b) => RULE_ORDER.get(a.id)! - RULE_ORDER.get(b.id)!);
}
