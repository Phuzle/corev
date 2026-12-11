import type { Effort } from "../../connectors/types";
import { isLanguageId, type LanguageId } from "../languages";
import { matchGlob } from "../skills";
import { IMPORTABLE_RULES, SENSITIVE } from "./rules";
import type { ApplyResult, Catalog, LanguageShare, PackageProfile, ProfileChange, Proposal, ProposalItem, RepoSetup, RuleFileKind, StackProfile, Tech, TechTag } from "./types";

// From a profile to settings: what to propose, what changed since the last
// detection, and how to apply a proposal without undoing a person's edits.

const LANGUAGE_NAMES: Record<LanguageId, string> = {
  typescript: "TypeScript", javascript: "JavaScript", python: "Python", go: "Go", rust: "Rust", java: "Java", kotlin: "Kotlin",
  csharp: "C#", c: "C", cpp: "C++", ruby: "Ruby", php: "PHP", swift: "Swift", sql: "SQL", shell: "Shell", terraform: "Terraform",
  dockerfile: "Dockerfile", kubernetes: "Kubernetes", ci: "CI config", css: "CSS", html: "HTML", markdown: "Markdown", json: "JSON", yaml: "YAML",
};

/** Languages that are application code: they get Correctness and Performance. */
const PROGRAM_LANGUAGES = new Set<LanguageId>(["typescript", "javascript", "python", "go", "rust", "java", "kotlin", "csharp", "c", "cpp", "ruby", "php", "swift", "sql", "shell"]);

/** Data formats: no language agent of their own (Docs covers Markdown). */
const DATA_LANGUAGES = new Set<LanguageId>(["markdown", "json", "yaml"]);

/** Built-in skills each tag turns on. */
const TAG_SKILLS: Record<TechTag, string[]> = {
  ui: ["ui", "accessibility"],
  api: ["api-design"],
  data: ["data-migrations"],
  infra: ["infra-ci"],
  money: ["i18n-time-money", "formal-verification"],
  auth: ["security"],
  statechart: ["statechart"],
  flags: ["feature-flags"],
  async: ["concurrency"],
  observability: ["observability"],
  tests: ["testing"],
};

/** Linters and formatters that make a separate style pass redundant. */
const STYLE_TOOLS = new Set(["eslint", "prettier", "biome", "oxlint", "stylelint", "ruff", "black", "flake8", "golangci-lint", "rubocop", "clippy", "rustfmt", "php-cs-fixer", "tflint"]);

const RULE_TOOLS: Record<RuleFileKind, string> = {
  agents: "coding agents", claude: "Claude", gemini: "Gemini", cursor: "Cursor", copilot: "Copilot", windsurf: "Windsurf", cline: "Cline", corev: "corev", codeowners: "owners",
};

/** A repo this big, or with this many packages, gets the Deep group. */
const DEEP_FILES = 3000;
const DEEP_PACKAGES = 10;

/**
 * Worth an agent or a skill: at least 3 files, or 2 that make up 5% of the repo.
 * One Dockerfile is Infra's job; a README and a changelog are not docs to review.
 */
function significant(l: LanguageShare): boolean {
  if (DATA_LANGUAGES.has(l.id)) return l.files >= 3;
  return l.files >= 3 || (l.files >= 2 && Math.max(l.share, l.byteShare ?? 0) >= 0.05);
}

/**
 * Skills whose `languages` list more than this are general (error handling,
 * privacy…): they attach to every review anyway, so only a tag proposes them.
 */
const SPECIFIC_SKILL_LANGUAGES = 4;

function percent(l: LanguageShare): string {
  const share = l.byteShare ?? l.share;
  return share >= 0.01 ? `${Math.round(share * 100)}%` : "under 1%";
}

function labels(tech: Tech[], max = 3): string {
  const names = tech.map((t) => t.label);
  return names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : names.join(", ");
}

function withTag(tech: Tech[], tag: TechTag): Tech[] {
  return tech.filter((t) => t.tags.includes(tag));
}

function where(t: Tech): string {
  const pkgs = (t.packages ?? []).filter(Boolean);
  return pkgs.length ? ` (${pkgs.slice(0, 2).join(", ")}${pkgs.length > 2 ? "…" : ""})` : "";
}

/**
 * Paths a catalog `paths` trigger is matched against: manifests and migration
 * folders. The profile has no full file list, and triggers written for changed
 * files (`*workflow*`) misfire on a sample of the repo.
 */
function knownPaths(profile: StackProfile): string[] {
  return [...profile.packages.flatMap((p) => p.manifests), ...profile.migrations.map((m) => `${m}/x`)];
}

/** `repo-` plus the path as a skill name: `apps/web/AGENTS.md` → `repo-apps-web-agents-md`. */
function ruleSkillName(path: string): string {
  const slug = path.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `repo-${slug}`.slice(0, 64).replace(/-+$/, "");
}

/** The folder a rule file applies to: `apps/web/AGENTS.md` → `apps/web`, `.cursor/rules/x.mdc` → "". */
function ruleScope(path: string): string {
  const segments = path.split("/");
  const dot = segments.findIndex((s) => [".cursor", ".clinerules", ".windsurf", ".github", ".cursorrules", ".windsurfrules"].includes(s));
  return (dot >= 0 ? segments.slice(0, dot) : segments.slice(0, -1)).join("/");
}

interface Signals {
  langs: LanguageShare[];
  code: LanguageShare[];
  tech: Tech[];
  hasTests: boolean;
}

function signals(langs: LanguageShare[], tech: Tech[]): Signals {
  const sig = langs.filter(significant);
  return {
    langs: sig,
    code: sig.filter((l) => PROGRAM_LANGUAGES.has(l.id)),
    tech,
    hasTests: tech.some((t) => t.kind === "test"),
  };
}

type AgentDecision = { enabled: boolean; reason: string } | null;

const BASE_AGENTS = new Set(["lead", "correctness", "security", "performance", "tests", "api", "docs", "data", "infra", "style"]);

function isBuiltinAgent(id: string): boolean {
  return BASE_AGENTS.has(id) || (id.startsWith("lang-") && isLanguageId(id.slice(5)));
}

function decideAgent(id: string, s: Signals, profile: StackProfile): AgentDecision {
  const iac = s.langs.filter((l) => ["terraform", "kubernetes", "dockerfile"].includes(l.id));
  const dataTech = s.tech.filter((t) => t.kind === "database" || t.kind === "orm");
  const infraTech = s.tech.filter((t) => t.kind === "infra" || t.kind === "ci");
  const apiTech = withTag(s.tech, "api");
  const authTech = withTag(s.tech, "auth");
  const markdown = profile.languages.find((l) => l.id === "markdown");
  const lint = s.tech.filter((t) => STYLE_TOOLS.has(t.id));
  const codeNames = s.code.map((l) => LANGUAGE_NAMES[l.id]).join(", ");

  switch (id) {
    case "lead":
      return { enabled: true, reason: "Plans each review and writes the summary." };
    case "security":
      return { enabled: true, reason: authTech.length ? `Auth code to guard: ${labels(authTech)}.` : "Checks every change for injection, missing authz and leaked secrets." };
    case "correctness":
      if (s.code.length) return { enabled: true, reason: `Application code in ${codeNames}.` };
      if (iac.length) return { enabled: true, reason: `${iac.map((l) => LANGUAGE_NAMES[l.id]).join(", ")} can be wrong in ways a linter won't catch.` };
      return { enabled: false, reason: "No code or infrastructure files." };
    case "performance":
      return s.code.length ? { enabled: true, reason: `Application code in ${codeNames}.` } : { enabled: false, reason: "No application code to profile." };
    case "tests":
      if (s.hasTests) return { enabled: true, reason: `Tests run with ${labels(s.tech.filter((t) => t.kind === "test"))}.` };
      return s.code.length ? { enabled: true, reason: "No test tool found: flags changes that ship without tests." } : { enabled: false, reason: "No application code to test." };
    case "api":
      return apiTech.length ? { enabled: true, reason: `Serves an API with ${labels(apiTech)}.` } : { enabled: false, reason: "No web or RPC framework found." };
    case "docs":
      return markdown && significant(markdown) ? { enabled: true, reason: `${markdown.files} Markdown files to keep in step with the code.` } : { enabled: false, reason: "Fewer than 3 Markdown files." };
    case "data":
      if (dataTech.length) return { enabled: true, reason: `Databases and ORMs: ${labels(dataTech)}.` };
      if (profile.migrations.length) return { enabled: true, reason: `Migrations in ${profile.migrations[0]}.` };
      if (s.langs.some((l) => l.id === "sql")) return { enabled: true, reason: "SQL files in the repo." };
      return { enabled: false, reason: "No database, ORM or migrations found." };
    case "infra":
      return infraTech.length ? { enabled: true, reason: `Infrastructure and CI: ${labels(infraTech)}.` } : { enabled: false, reason: "No Docker, Kubernetes, Terraform or CI config." };
    case "style":
      return lint.length ? { enabled: false, reason: `${labels(lint)} already ${lint.length > 1 ? "check" : "checks"} style.` } : { enabled: true, reason: "No linter or formatter config found." };
  }
  if (id.startsWith("lang-")) {
    const l = s.langs.find((x) => `lang-${x.id}` === id);
    if (l && !DATA_LANGUAGES.has(l.id)) return { enabled: true, reason: `${LANGUAGE_NAMES[l.id]}: ${percent(l)} of files.` };
  }
  return null;
}

/** Agents and skills outside the built-ins: on when one of their languages or paths is present. */
function decideByTriggers(entry: { languages?: string[]; paths?: string[] }, s: Signals, paths: string[]): AgentDecision {
  if (!entry.languages?.length && !entry.paths?.length) return null;
  const lang = s.langs.find((l) => entry.languages?.includes(l.id));
  if (lang) return { enabled: true, reason: `${LANGUAGE_NAMES[lang.id]} is ${percent(lang)} of files.` };
  const path = paths.find((p) => entry.paths?.some((g) => matchGlob(g, p)));
  if (path) return { enabled: true, reason: `${path} matches its paths.` };
  return { enabled: false, reason: "None of its languages or paths are in this repo." };
}

/** Skills a set of tech turns on, with the first reason found for each. */
function tagSkills(tech: Tech[], profile: StackProfile | null): Map<string, string> {
  const out = new Map<string, string>();
  const add = (skill: string, reason: string) => {
    if (!out.has(skill)) out.set(skill, reason);
  };
  for (const t of tech) for (const tag of t.tags) for (const skill of TAG_SKILLS[tag]) add(skill, `${t.label}${where(t)} is in the stack.`);
  const ci = tech.filter((t) => t.kind === "ci" || t.id === "docker" || t.id === "docker-compose");
  if (ci.length) add("infra-ci", `${labels(ci)} config in the repo.`);
  if (profile?.migrations.length) add("data-migrations", `Migrations in ${profile.migrations[0]}.`);
  return out;
}

/**
 * Proposes a review setup for a detected stack. Every item has a stable `key`
 * and a one-line `reason`; only ids in `catalog` are proposed.
 */
export function proposeSetup(profile: StackProfile, catalog: Catalog): Proposal {
  const items: ProposalItem[] = [];
  const s = signals(profile.languages, profile.tech);
  const agentIds = new Set(catalog.agents.map((a) => a.id));
  const skillNames = new Set(catalog.skills.map((k) => k.name));
  const paths = knownPaths(profile);

  // Group and effort.
  const deepWhy: string[] = [];
  if (profile.files >= DEEP_FILES) deepWhy.push(`${profile.files} files`);
  if (profile.packages.length > DEEP_PACKAGES) deepWhy.push(`${profile.packages.length} packages`);
  for (const tag of ["money", "auth", "infra"] as const) {
    const hits = withTag(profile.tech, tag);
    if (hits.length) deepWhy.push(`${tag === "money" ? "payments" : tag}: ${labels(hits, 2)}`);
  }
  const deep = deepWhy.length > 0 && catalog.groups.includes("deep");
  const group = deep ? "deep" : catalog.groups.includes("standard") ? "standard" : catalog.groups[0];
  if (group) {
    const reason = deep ? `Deep review for ${deepWhy.join("; ")}.` : profile.files === 0 ? "Empty repo: the default group until there is code." : "Standard review: nothing here calls for Deep.";
    items.push({ kind: "group", key: "group", group, reason });
  }
  const effort: Effort = deep ? "high" : "medium";
  items.push({ kind: "effort", key: "effort", effort, reason: deep ? "Deep reviews get more reasoning per agent." : "Medium effort suits a standard review." });
  if (profile.files === 0) return { items };

  // Agents.
  for (const agent of catalog.agents) {
    const d = isBuiltinAgent(agent.id) ? decideAgent(agent.id, s, profile) : decideByTriggers(agent, s, paths);
    if (d) items.push({ kind: "agent", key: `agent:${agent.id}`, agent: agent.id, enabled: d.enabled, reason: d.reason });
  }

  // Built-in skills: by tech first (the more specific reason), then by language and path triggers.
  const skills = tagSkills(profile.tech, profile);
  for (const k of catalog.skills) {
    if (skills.has(k.name) || (k.languages?.length ?? 0) > SPECIFIC_SKILL_LANGUAGES) continue;
    const d = decideByTriggers(k, s, paths);
    if (d?.enabled) skills.set(k.name, d.reason);
  }
  for (const k of catalog.skills) {
    const reason = skills.get(k.name);
    if (reason) items.push({ kind: "skill", key: `skill:${k.name}`, skill: k.name, reason });
  }

  // Marketplace skills that match a detected tool or dependency.
  const techById = new Map(profile.tech.map((t) => [t.id, t]));
  const deps = new Set(profile.dependencies);
  const bareDeps = new Map(profile.dependencies.map((d) => [d.slice(d.indexOf(":") + 1), d]));
  for (const m of catalog.marketplace ?? []) {
    for (const match of m.matches) {
      const key = match.toLowerCase();
      const t = techById.get(key);
      const dep = deps.has(key) ? key : bareDeps.get(key);
      if (!t && !dep) continue;
      const reason = t ? `${t.label} is used${where(t)}.` : `${dep!.slice(dep!.indexOf(":") + 1)} is a dependency.`;
      items.push({ kind: "marketplace", key: `marketplace:${m.name}`, skill: m.name, reason });
      break;
    }
  }

  // Per-folder routing in monorepos.
  if (profile.monorepo) {
    for (const pkg of profile.packages) {
      if (!pkg.path) continue;
      const route = routeFor(pkg, agentIds, skillNames);
      if (route.agents.length || route.skills.length) items.push({ kind: "route", key: `route:${pkg.path}`, folder: pkg.path, ...route });
    }
  }

  // Never-send additions.
  for (const { pattern, paths: hits } of profile.sensitive) {
    const why = SENSITIVE.find((x) => x.pattern === pattern)!.reason;
    items.push({ kind: "never-send", key: `never-send:${pattern}`, pattern, reason: `${why} Found ${hits[0]}.` });
  }

  // Rule files to import as skills.
  for (const r of profile.ruleFiles.filter((x) => IMPORTABLE_RULES.has(x.kind)).slice(0, 20)) {
    const scope = ruleScope(r.path);
    items.push({
      kind: "import-rules",
      key: `rules:${r.path}`,
      path: r.path,
      skill: ruleSkillName(r.path),
      paths: scope ? [`${scope}/**`] : [],
      reason: `The repo's instructions for ${RULE_TOOLS[r.kind]}${scope ? ` in ${scope}` : ""}; reviews check changes against them.`,
    });
  }

  return { items };
}

function routeFor(pkg: PackageProfile, agentIds: Set<string>, skillNames: Set<string>): { agents: string[]; skills: string[]; reason: string } {
  const s = signals(pkg.languages, pkg.tech);
  const agents: string[] = [];
  for (const l of s.langs) if (!DATA_LANGUAGES.has(l.id) && agentIds.has(`lang-${l.id}`)) agents.push(`lang-${l.id}`);
  const domain: [string, boolean][] = [
    ["api", withTag(pkg.tech, "api").length > 0],
    ["data", pkg.tech.some((t) => t.kind === "database" || t.kind === "orm")],
    ["infra", pkg.tech.some((t) => t.kind === "infra")],
    ["tests", s.hasTests],
  ];
  for (const [id, on] of domain) if (on && agentIds.has(id)) agents.push(id);
  const skills = [...tagSkills(pkg.tech, null).keys()].filter((k) => skillNames.has(k)).sort();
  const shown = pkg.tech.filter((t) => t.kind === "framework" || t.kind === "orm" || t.kind === "database");
  const what = shown.length ? labels(shown) : s.langs.map((l) => LANGUAGE_NAMES[l.id]).slice(0, 3).join(", ");
  return { agents, skills, reason: `${pkg.path}${what ? `: ${what}` : ""}.` };
}

/** What changed between two detections, as suggestions. Languages count only once they pass the agent threshold. */
export function diffProfiles(before: StackProfile, after: StackProfile): ProfileChange[] {
  const out: ProfileChange[] = [];
  const push = (change: ProfileChange["change"], what: ProfileChange["what"], id: string, reason: string) => out.push({ key: `${change}:${what}:${id}`, change, what, id, reason });

  const langsBefore = new Map(before.languages.filter(significant).map((l) => [l.id, l]));
  const langsAfter = new Map(after.languages.filter(significant).map((l) => [l.id, l]));
  for (const [id, l] of langsAfter) if (!langsBefore.has(id)) push("added", "language", id, `${LANGUAGE_NAMES[id]} is now ${percent(l)} of files.`);
  for (const id of langsBefore.keys()) if (!langsAfter.has(id)) push("removed", "language", id, `${LANGUAGE_NAMES[id]} is no longer a significant part of the repo.`);

  const techBefore = new Map(before.tech.map((t) => [t.id, t]));
  const techAfter = new Map(after.tech.map((t) => [t.id, t]));
  for (const [id, t] of techAfter) if (!techBefore.has(id)) push("added", "tech", id, `${t.label} added${t.evidence[0] ? ` (${t.evidence[0]})` : ""}.`);
  for (const [id, t] of techBefore) if (!techAfter.has(id)) push("removed", "tech", id, `${t.label} is no longer detected.`);

  const pkgsBefore = new Set(before.packages.map((p) => p.path));
  const pkgsAfter = new Set(after.packages.map((p) => p.path));
  for (const p of after.packages) {
    if (!p.path || pkgsBefore.has(p.path)) continue;
    const frameworks = p.tech.filter((t) => t.kind === "framework");
    push("added", "package", p.path, `New package folder ${p.path}${frameworks.length ? ` (${labels(frameworks)})` : ""}.`);
  }
  for (const p of pkgsBefore) if (p && !pkgsAfter.has(p)) push("removed", "package", p, `Package folder ${p} is gone.`);

  const rulesBefore = new Set(before.ruleFiles.map((r) => r.path));
  const rulesAfter = new Set(after.ruleFiles.map((r) => r.path));
  for (const r of rulesAfter) if (!rulesBefore.has(r)) push("added", "rule-file", r, `New rule file ${r}.`);
  for (const r of rulesBefore) if (!rulesAfter.has(r)) push("removed", "rule-file", r, `Rule file ${r} was removed.`);

  const migBefore = new Set(before.migrations);
  const migAfter = new Set(after.migrations);
  for (const m of migAfter) if (!migBefore.has(m)) push("added", "migrations", m, `New migrations folder ${m}.`);
  for (const m of migBefore) if (!migAfter.has(m)) push("removed", "migrations", m, `Migrations folder ${m} is gone.`);
  return out;
}

/** Sets one key. Keys can come from repo paths, so `__proto__` must stay a plain key. */
function put<T>(record: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true });
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
}

/**
 * The settings to write for a proposal. Keys in `editedKeys` (changed by a
 * person) and `lockedKeys` (held by a policy) are left alone and reported;
 * marketplace items come back as `pending` for the install review.
 */
export function applyProposal(proposal: Proposal, current: Partial<RepoSetup>, editedKeys: Iterable<string>, lockedKeys: Iterable<string> = []): ApplyResult {
  const settings: RepoSetup = {
    ...(current.group !== undefined ? { group: current.group } : {}),
    ...(current.effort !== undefined ? { effort: current.effort } : {}),
    agents: { ...current.agents },
    skills: { ...current.skills },
    routes: Object.fromEntries(Object.entries(current.routes ?? {}).map(([k, v]) => [k, { agents: [...v.agents], skills: [...v.skills] }])),
    never_send: [...(current.never_send ?? [])],
    rule_imports: Object.fromEntries(Object.entries(current.rule_imports ?? {}).map(([k, v]) => [k, { skill: v.skill, paths: [...v.paths] }])),
  };
  const edited = new Set(editedKeys);
  const locked = new Set(lockedKeys);
  const result: ApplyResult = { settings, applied: [], skipped: [], locked: [], pending: [] };

  for (const item of proposal.items) {
    if (item.kind === "marketplace") {
      result.pending.push(item);
      continue;
    }
    if (locked.has(item.key)) {
      result.locked.push(item.key);
      continue;
    }
    if (edited.has(item.key)) {
      result.skipped.push({ key: item.key, why: "edited" });
      continue;
    }
    let changed = false;
    switch (item.kind) {
      case "group":
        changed = settings.group !== item.group;
        settings.group = item.group;
        break;
      case "effort":
        changed = settings.effort !== item.effort;
        settings.effort = item.effort;
        break;
      case "agent":
        changed = !Object.hasOwn(settings.agents, item.agent) || settings.agents[item.agent] !== item.enabled;
        put(settings.agents, item.agent, item.enabled);
        break;
      case "skill":
        changed = !Object.hasOwn(settings.skills, item.skill) || settings.skills[item.skill] !== true;
        put(settings.skills, item.skill, true);
        break;
      case "route": {
        const before = Object.hasOwn(settings.routes, item.folder) ? settings.routes[item.folder] : undefined;
        changed = !before || !sameList(before.agents, item.agents) || !sameList(before.skills, item.skills);
        put(settings.routes, item.folder, { agents: [...item.agents], skills: [...item.skills] });
        break;
      }
      case "never-send":
        changed = !settings.never_send.includes(item.pattern);
        if (changed) settings.never_send.push(item.pattern);
        break;
      case "import-rules": {
        const before = Object.hasOwn(settings.rule_imports, item.path) ? settings.rule_imports[item.path] : undefined;
        changed = !before || before.skill !== item.skill || !sameList(before.paths, item.paths);
        put(settings.rule_imports, item.path, { skill: item.skill, paths: [...item.paths] });
        break;
      }
    }
    if (changed) result.applied.push(item.key);
    else result.skipped.push({ key: item.key, why: "unchanged" });
  }
  return result;
}
