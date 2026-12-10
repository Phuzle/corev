// Fake data for repo setup and stack recognition. Nothing here talks to the API.
// Stack recognition (plan §5c): what corev detects on a repo's base branch without a model,
// the setup it proposes from it, and later changes that arrive as suggestions.
import { BookOpen, Container, Database, FileText, FlaskConical, Hammer, type LucideIcon, Package, Palette, Server } from "lucide-react";
import { type BrandId, brandIds } from "@/components/brand-icon";
import type { Edition } from "../data";

// ───────────────────────── brand marks ─────────────────────────

const registered = new Set<string>(brandIds);

/**
 * The brand id if BrandIcon knows it, else undefined (BrandIcon then shows the lucide fallback).
 * Marks are registered in BrandIcon. If one is missing there (see `pendingMarks`), it falls back to a lucide icon,
 * and shows up here with no change once registered.
 */
export function markOf(mark?: string): BrandId | undefined {
  return mark && registered.has(mark) ? (mark as BrandId) : undefined;
}

/** Simple Icons ids used here that BrandIcon doesn't register yet. Playwright has no Simple Icons mark. */
export const pendingMarks: string[] = [];

// ───────────────────────── detected stack ─────────────────────────

export interface Tech {
  id: string;
  name: string;
  version?: string;
  /** Brand id (Simple Icons or official). May be pending in BrandIcon. */
  mark?: string;
  /** lucide icon when there's no mark. */
  icon: LucideIcon;
  /** Files it was detected from, on the base branch. */
  from: string[];
  /** One extra fact: "5 workflows", "react ^19.2.0". */
  note?: string;
  /** Only on the update screen. */
  isNew?: boolean;
  was?: string;
}

export interface Language {
  name: string;
  mark?: string;
  icon: LucideIcon;
  pct: number;
  files: number;
}

export interface Folder {
  path: string;
  kind: "app" | "package" | "infra";
  files: number;
  owners: string;
  stack: string[]; // Tech ids
  from: string;
}

export interface RuleFile {
  path: string;
  name: string;
  mark?: string;
  icon: LucideIcon;
  size: string;
  note: string;
  /** Can corev turn it into a skill? CODEOWNERS and existing skills can't. */
  importable: boolean;
  /** corev's proposal for importable files. */
  propose?: boolean;
  /** Skill name it would become. */
  skill?: string;
  why: string;
}

const t = (id: string, name: string, icon: LucideIcon, from: string[], extra: Partial<Tech> = {}): Tech => ({ id, name, icon, from, mark: id, ...extra });

export const tech: Record<string, Tech> = {
  typescript: t("typescript", "TypeScript", FileText, ["tsconfig.json (project references)", "6 package.json files"], { version: "5.9", note: "typescript ^5.9.3" }),
  react: t("react", "React", Package, ["apps/web/package.json", "apps/marketing/package.json", "packages/ui/package.json"], { version: "19.2", note: "react ^19.2.0" }),
  vite: t("vite", "Vite", Hammer, ["apps/web/package.json", "apps/web/vite.config.ts"], { version: "8.0", note: "vite ^8.0.2" }),
  bun: t("bun", "Bun", Package, ["package.json (packageManager)", "bun.lock"], { version: "1.3", note: "bun@1.3.4, workspaces" }),
  hono: t("hono", "Hono", Package, ["apps/api/package.json"], { version: "4.9", note: "hono ^4.9.8" }),
  sqlite: t("sqlite", "SQLite", Database, ["apps/api/src/db/client.ts (bun:sqlite)", "apps/api/sql/*.sql"], { note: "bun:sqlite, 48 .sql files" }),
  tailwindcss: t("tailwindcss", "Tailwind CSS", Palette, ["apps/web/package.json", "packages/ui/package.json"], { version: "4.1", note: "tailwindcss ^4.1.14" }),
  xstate: t("xstate", "XState", Package, ["apps/web/package.json"], { version: "5.24", note: "xstate ^5.24.0, 11 machines" }),
  nextdotjs: t("nextdotjs", "Next.js", Package, ["apps/marketing/package.json"], { version: "15.5", note: "next ^15.5.4" }),
  reactquery: t("reactquery", "TanStack Query", Package, ["apps/web/package.json"], { version: "5.90", note: "@tanstack/react-query ^5.90.2" }),
  zod: t("zod", "Zod", Package, ["apps/api/package.json", "packages/api/package.json"], { version: "4.1", note: "zod ^4.1.12" }),
  radixui: t("radixui", "Radix UI", Package, ["packages/ui/package.json"], { version: "1.4", note: "radix-ui ^1.4.3" }),
  vitest: t("vitest", "Vitest", FlaskConical, ["apps/web/vitest.config.ts", "packages/ui/package.json"], { version: "3.2", note: "312 test files" }),
  playwright: t("playwright", "Playwright", FlaskConical, ["apps/web/playwright.config.ts"], { mark: undefined, version: "1.56", note: "apps/web/e2e, 41 specs" }),
  buntest: t("bun", "bun test", FlaskConical, ["apps/api/package.json (scripts.test)"], { id: "buntest", note: "apps/api, 88 test files" }),
  testinglibrary: t("testinglibrary", "Testing Library", FlaskConical, ["apps/web/package.json", "packages/ui/package.json"], { version: "16.3" }),
  turborepo: t("turborepo", "Turborepo", Hammer, ["turbo.json"], { version: "2.5", note: "build, test, lint pipelines" }),
  biome: t("biome", "Biome", Hammer, ["biome.json"], { version: "2.2", note: "formats and lints all folders" }),
  storybook: t("storybook", "Storybook", Package, ["packages/ui/.storybook/main.ts"], { version: "9.1", note: "86 stories" }),
  githubactions: t("githubactions", "GitHub Actions", Server, [".github/workflows/*.yml"], { note: "5 workflows" }),
  docker: t("docker", "Docker", Container, ["apps/api/Dockerfile", "apps/web/Dockerfile"], { note: "2 Dockerfiles" }),
  kubernetes: t("kubernetes", "Kubernetes", Server, ["infra/k8s/**/*.yaml"], { note: "14 manifests, kustomize overlays" }),
  terraform: t("terraform", "Terraform", Server, ["infra/terraform/versions.tf"], { version: "1.9", note: "3 modules, aws provider" }),
  renovate: t("renovate", "Renovate", Package, ["renovate.json"], { note: "grouped weekly updates" }),
  prisma: t("prisma", "Prisma", Database, ["packages/api/package.json", "packages/api/prisma/schema.prisma"], { version: "6.18", note: "prisma ^6.18.0, 9 models", isNew: true }),
};

export const languages: Language[] = [
  { name: "TypeScript", mark: "typescript", icon: FileText, pct: 71.8, files: 1284 },
  { name: "CSS", mark: "css", icon: Palette, pct: 9.4, files: 212 },
  { name: "SQL", icon: Database, pct: 6.2, files: 48 },
  { name: "HCL", mark: "terraform", icon: Server, pct: 4.1, files: 31 },
  { name: "YAML", mark: "yaml", icon: FileText, pct: 3.3, files: 39 },
  { name: "Markdown", mark: "markdown", icon: FileText, pct: 2.6, files: 57 },
  { name: "JavaScript", mark: "javascript", icon: FileText, pct: 1.7, files: 22 },
  { name: "Shell", mark: "gnubash", icon: FileText, pct: 0.9, files: 7 },
];

export const stackGroups: { id: "frameworks" | "tests" | "build" | "infra"; title: string; ids: string[] }[] = [
  { id: "frameworks", title: "Frameworks and libraries", ids: ["react", "hono", "nextdotjs", "tailwindcss", "xstate", "reactquery", "zod", "radixui", "sqlite"] },
  { id: "tests", title: "Tests", ids: ["vitest", "playwright", "buntest", "testinglibrary"] },
  { id: "build", title: "Package manager and build", ids: ["bun", "turborepo", "vite", "typescript", "biome", "storybook"] },
  { id: "infra", title: "CI and infra", ids: ["githubactions", "docker", "kubernetes", "terraform", "renovate"] },
];

export const folders: Folder[] = [
  { path: "apps/web", kind: "app", files: 612, owners: "@acme/web-core", stack: ["typescript", "react", "vite", "tailwindcss", "xstate", "reactquery", "vitest", "playwright"], from: "apps/web/package.json" },
  { path: "apps/api", kind: "app", files: 288, owners: "@acme/api", stack: ["typescript", "bun", "hono", "sqlite", "zod", "buntest"], from: "apps/api/package.json" },
  { path: "apps/marketing", kind: "app", files: 174, owners: "@acme/growth", stack: ["typescript", "nextdotjs", "react", "tailwindcss"], from: "apps/marketing/package.json" },
  { path: "packages/ui", kind: "package", files: 236, owners: "@acme/design-system", stack: ["typescript", "react", "radixui", "tailwindcss", "storybook", "vitest"], from: "packages/ui/package.json" },
  { path: "packages/api", kind: "package", files: 91, owners: "@acme/api", stack: ["typescript", "zod"], from: "packages/api/package.json" },
  { path: "infra", kind: "infra", files: 64, owners: "@acme/platform", stack: ["terraform", "kubernetes", "docker"], from: "infra/terraform/versions.tf, infra/k8s/" },
];

export const ruleFiles: RuleFile[] = [
  { path: "AGENTS.md", name: "AGENTS.md", icon: FileText, size: "84 lines", note: "Commands, folder map and review rules for every agent.", importable: true, propose: true, skill: "acme-web-agents", why: "Conventions no built-in skill knows." },
  { path: "CLAUDE.md", name: "CLAUDE.md", mark: "claude", icon: FileText, size: "2 lines", note: "Only points to AGENTS.md.", importable: true, propose: false, skill: "acme-web-claude", why: "Not proposed: nothing that AGENTS.md doesn't already say." },
  { path: ".cursor/rules/*.mdc", name: "Cursor rules", mark: "cursor", icon: FileText, size: "4 files", note: "react-components, api-handlers, styling, testing.", importable: true, propose: true, skill: "acme-web-cursor", why: "4 rules become one skill; their globs become its paths." },
  { path: ".github/copilot-instructions.md", name: "Copilot instructions", mark: "githubcopilot", icon: FileText, size: "41 lines", note: "Mostly repeats AGENTS.md.", importable: true, propose: false, skill: "acme-web-copilot", why: "Not proposed: 80% overlaps AGENTS.md." },
  { path: ".github/CODEOWNERS", name: "CODEOWNERS", icon: FileText, size: "12 rules", note: "Owners for all 6 folders.", importable: false, why: "Not a skill: corev reads it to name folder owners in routing and summaries." },
  { path: ".claude/skills/web-copy/SKILL.md", name: "web-copy", icon: BookOpen, size: "1 skill", note: "Product copy rules.", importable: false, why: "Already loaded as a repo skill from the base branch." },
];

/** "Detected: TypeScript, React 19, Vite, Bun, Hono, SQLite, GitHub Actions" */
export const headline = ["typescript", "react", "vite", "bun", "hono", "sqlite", "githubactions"];

export const detection = {
  repo: "acme/web",
  host: "github" as const,
  branch: "main",
  sha: "44d8a71",
  at: "3 days ago",
  date: "18 Nov",
  files: 1700,
  /** Later run that found the update suggestions. */
  update: { sha: "7c2e91f", at: "2 min ago" },
};

/** The stack as the update screen sees it: Prisma is new and Next.js moved to 16. */
export function techFor(id: string, update: boolean): Tech {
  const base = tech[id];
  if (update && id === "nextdotjs") return { ...base, version: "16.0", was: "15.5", note: "next ^16.0.3" };
  return base;
}

// ───────────────────────── proposed setup ─────────────────────────

export type PartId = "group" | "agents" | "skills" | "market" | "routing" | "neversend" | "effort" | "imports";

export const parts: { id: PartId; title: string; description: string }[] = [
  { id: "group", title: "Agent group", description: "Which group reviews acme/web." },
  { id: "agents", title: "Agents", description: "Specialists and language agents for this stack." },
  { id: "skills", title: "Built-in skills", description: "Checklists the agents load for matching files." },
  { id: "market", title: "Marketplace skills", description: "Matched to detected libraries. Each goes through the install review before any agent can load it." },
  { id: "routing", title: "Per-folder routing", description: "Which agents and skills see each folder. Owners come from CODEOWNERS." },
  { id: "neversend", title: "Never-send paths", description: "Added to the paths agents never read, even with read_file." },
  { id: "effort", title: "Default effort", description: "Used when a review starts without picking." },
  { id: "imports", title: "Rule files", description: "Turn the repo's own rule files into skills. Imports go through the install review too." },
];

export interface AgentProposal {
  id: string;
  name: string;
  kind: "specialist" | "language";
  propose: boolean;
  why: string;
  from?: string;
  mark?: string;
}

/** Already in the Standard group: shown, not proposed. */
export const groupAgents = ["Lead", "Correctness", "Security", "Performance", "Tests", "Verify"];

export const agentProposals: AgentProposal[] = [
  { id: "infra", name: "Infra/CI", kind: "specialist", propose: true, why: "Terraform, 14 Kubernetes manifests and 5 GitHub Actions workflows.", from: "infra/, .github/workflows/" },
  { id: "api", name: "API & contracts", kind: "specialist", propose: true, why: "Hono routes and an OpenAPI spec in apps/api.", from: "apps/api/src/routes/, apps/api/openapi.yaml" },
  { id: "docs", name: "Docs consistency", kind: "specialist", propose: true, why: "AGENTS.md, a docs/ folder and 57 Markdown files.", from: "docs/, AGENTS.md" },
  { id: "data", name: "Data & migrations", kind: "specialist", propose: false, why: "Not proposed: no migrations folder or ORM schema found." },
  { id: "style", name: "Style", kind: "specialist", propose: false, why: "Not proposed: Biome already formats and lints every folder.", from: "biome.json" },
  { id: "lang-ts", name: "TypeScript / JS / React edge cases", kind: "language", propose: true, why: "71.8% of the code, 1,284 files.", mark: "typescript" },
  { id: "lang-css", name: "CSS edge cases", kind: "language", propose: true, why: "9.4%, mostly Tailwind layers in apps/web and packages/ui.", mark: "css" },
  { id: "lang-sql", name: "SQL / migrations edge cases", kind: "language", propose: true, why: "48 .sql files in apps/api/sql." },
  { id: "lang-tf", name: "Terraform edge cases", kind: "language", propose: true, why: "31 .tf files in infra/terraform.", mark: "terraform" },
  { id: "lang-k8s", name: "Dockerfile / Kubernetes edge cases", kind: "language", propose: true, why: "2 Dockerfiles and 14 manifests.", mark: "kubernetes" },
  { id: "lang-ci", name: "CI YAML edge cases", kind: "language", propose: true, why: "5 workflows in .github/workflows.", mark: "githubactions" },
  { id: "lang-sh", name: "Shell edge cases", kind: "language", propose: false, why: "Not proposed: 7 small scripts, under 1% of the code.", mark: "gnubash" },
];

export const builtinSkillProposals: { id: string; propose: boolean; why: string }[] = [
  { id: "ui", propose: true, why: "React components in apps/web and packages/ui." },
  { id: "accessibility", propose: true, why: "UI files in 3 folders." },
  { id: "statechart", propose: true, why: "11 XState machines in apps/web/src/machines." },
  { id: "api-design", propose: true, why: "Hono routes in apps/api." },
  { id: "infra-ci", propose: true, why: "infra/ and .github/workflows/." },
  { id: "dependencies", propose: true, why: "bun.lock and 6 package.json files." },
  { id: "testing", propose: true, why: "Vitest, Playwright and bun test." },
  { id: "feature-flags", propose: false, why: "Not proposed: no flag SDK found." },
];

export interface MarketProposal {
  name: string;
  propose: boolean;
  why: string;
  from: string;
}

/** Names match `registrySkills` in data.ts. */
export const marketProposals: MarketProposal[] = [
  { name: "xstate-v5", propose: true, why: "xstate is a dependency of apps/web.", from: "apps/web/package.json" },
  { name: "nextjs-app-router", propose: true, why: "next is a dependency of apps/marketing.", from: "apps/marketing/package.json" },
  { name: "k8s-hardening", propose: true, why: "infra/k8s has 14 manifests.", from: "infra/k8s/" },
  { name: "openapi-drift", propose: true, why: "apps/api has an OpenAPI spec next to its routes.", from: "apps/api/openapi.yaml" },
  { name: "terraform-aws", propose: false, why: "infra/terraform uses the aws provider. Not verified, so it's off until you pick it.", from: "infra/terraform/versions.tf" },
];

export interface RouteTarget {
  id: string;
  kind: "agent" | "skill";
  label: string;
}

export const routeTargets: RouteTarget[] = [
  { id: "lang-ts", kind: "agent", label: "TypeScript / JS / React" },
  { id: "lang-css", kind: "agent", label: "CSS" },
  { id: "lang-sql", kind: "agent", label: "SQL / migrations" },
  { id: "lang-tf", kind: "agent", label: "Terraform" },
  { id: "lang-k8s", kind: "agent", label: "Dockerfile / Kubernetes" },
  { id: "lang-ci", kind: "agent", label: "CI YAML" },
  { id: "infra", kind: "agent", label: "Infra/CI" },
  { id: "api", kind: "agent", label: "API & contracts" },
  { id: "docs", kind: "agent", label: "Docs consistency" },
  { id: "security", kind: "agent", label: "Security" },
  { id: "ui", kind: "skill", label: "ui" },
  { id: "accessibility", kind: "skill", label: "accessibility" },
  { id: "statechart", kind: "skill", label: "statechart" },
  { id: "api-design", kind: "skill", label: "api-design" },
  { id: "xstate-v5", kind: "skill", label: "xstate-v5" },
  { id: "nextjs-app-router", kind: "skill", label: "nextjs-app-router" },
  { id: "openapi-drift", kind: "skill", label: "openapi-drift" },
  { id: "k8s-hardening", kind: "skill", label: "k8s-hardening" },
];

export const routeProposals: { folder: string; glob: string; targets: string[] }[] = [
  { folder: "apps/web", glob: "apps/web/**", targets: ["lang-ts", "lang-css", "ui", "accessibility", "statechart", "xstate-v5"] },
  { folder: "apps/api", glob: "apps/api/**", targets: ["lang-ts", "lang-sql", "api", "api-design", "openapi-drift"] },
  { folder: "apps/marketing", glob: "apps/marketing/**", targets: ["lang-ts", "lang-css", "ui", "nextjs-app-router"] },
  { folder: "packages/ui", glob: "packages/ui/**", targets: ["lang-ts", "lang-css", "ui", "accessibility"] },
  { folder: "packages/api", glob: "packages/api/**", targets: ["lang-ts", "api"] },
  { folder: "infra", glob: "infra/**, .github/workflows/**", targets: ["infra", "lang-tf", "lang-k8s", "lang-ci", "k8s-hardening"] },
];

export const neverSendProposals: { glob: string; why: string }[] = [
  { glob: "fixtures/secrets/**", why: "3 .pem files and a .env.test live here." },
  { glob: "apps/web/e2e/.auth/**", why: "Playwright storage state: signed-in session cookies." },
  { glob: "infra/terraform/*.tfvars", why: "Terraform variables often hold credentials." },
];

export const effortProposal = { value: "medium" as const, why: "Mostly UI code. Infra/CI and API & contracts run at high on their own." };

export const groupProposal = {
  name: "Web monorepo",
  base: "Standard",
  why: "6 folders, infra and CI: Standard plus Infra/CI, API & contracts and Docs consistency. About $0.38 a review; Deep would be about $0.92.",
};

// ───────────────────────── policy, locks, people ─────────────────────────

export interface PolicyLock {
  layer: string;
  by: string;
}

export const autoSetup: Record<Edition, { value: "apply" | "suggest"; layer: string; by: string }> = {
  personal: { value: "apply", layer: "workspace Personal", by: "you" },
  enterprise: { value: "suggest", layer: "org Acme Inc.", by: "Maya Chen" },
};

/** Locked policies that win over corev's proposal. */
export const setupLocks: Record<Edition, { effort: PolicyLock & { value: "high" }; security: PolicyLock; neverSend: PolicyLock; infra?: PolicyLock; deep?: PolicyLock }> = {
  personal: {
    effort: { value: "high", layer: "workspace Personal", by: "you" },
    security: { layer: "workspace Personal", by: "you" },
    neverSend: { layer: "workspace Personal", by: "corev defaults" },
  },
  enterprise: {
    effort: { value: "high", layer: "org Acme Inc.", by: "Maya Chen" },
    security: { layer: "org Acme Inc.", by: "Maya Chen" },
    neverSend: { layer: "instance", by: "setup" },
    infra: { layer: "org Acme Inc.", by: "Maya Chen" },
    deep: { layer: "team Web", by: "Arjun Mehta" },
  },
};

/** Never-send paths that already apply, locked. */
export const inheritedNeverSend = [".env*", "*.pem", "secrets/**"];

/** People with agents.manage who can apply a suggestion (Enterprise). */
export const setupAdmins = ["Maya Chen", "Arjun Mehta"];
/** The member in `?role=member`. */
export const setupMember = { name: "Liam O'Brien", role: "Reviewer", team: "Web" };

/** Edits a person made after corev applied the setup. corev never changes these without asking. */
export const seededEdits: Record<Edition, { by: string; when: string }> = {
  personal: { by: "you", when: "2 Dec" },
  enterprise: { by: "Sofia Rossi", when: "2 Dec" },
};

/** First pull request that made corev look at acme/web (`?from=pr`). */
export const firstPr = { number: 1287, title: "Move checkout to Hono" };

// ───────────────────────── later changes ─────────────────────────

export interface UpdateChange {
  id: string;
  kind: "agent" | "skill" | "market" | "route" | "neversend";
  title: string;
  detail: string;
  /** Marketplace skill name, for the install review link. */
  skill?: string;
}

export interface UpdateSuggestion {
  id: string;
  title: string;
  mark: string;
  icon: LucideIcon;
  found: string;
  from: { file: string; change: string }[];
  changes: UpdateChange[];
  /** What corev left alone because a person edited it. */
  skipped?: { title: string; detail: string };
  /** A locked policy that overrides part of the suggestion. */
  locked?: { title: string; detail: string };
}

export const updateSuggestions: UpdateSuggestion[] = [
  {
    id: "prisma",
    title: "Prisma added in packages/api",
    mark: "prisma",
    icon: Database,
    found: "2 min ago on main @ 7c2e91f",
    from: [
      { file: "packages/api/package.json", change: "+ prisma ^6.18.0, + @prisma/client ^6.18.0" },
      { file: "packages/api/prisma/schema.prisma", change: "new, 9 models" },
      { file: "packages/api/prisma/migrations/", change: "new, 3 migrations" },
    ],
    changes: [
      { id: "agent", kind: "agent", title: "Add the Data & migrations agent", detail: "Prisma migrations can lock tables, drop columns and backfill without batching." },
      { id: "skill", kind: "skill", title: "Attach data-migrations", detail: "Built-in checklist for locking, backfills and irreversible steps." },
      { id: "market", kind: "market", title: "Install prisma-migrations 1.2.0", detail: "Verified, by @ormwise. Goes through the install review first.", skill: "prisma-migrations" },
      { id: "route", kind: "route", title: "Route packages/api/prisma/** to Data & migrations and SQL", detail: "A new rule next to your packages/api rule." },
      { id: "neversend", kind: "neversend", title: "Never send packages/api/prisma/seed/**", detail: "Seed files hold sample customer emails." },
    ],
    skipped: { title: "Left alone: routing for packages/api/**", detail: "edited it on 2 Dec, so corev doesn't touch it and adds the prisma rule beside it." },
    locked: { title: "Effort stays high", detail: "corev would run Data & migrations at max." },
  },
  {
    id: "next16",
    title: "Next.js 15 → 16 in apps/marketing",
    mark: "nextdotjs",
    icon: Package,
    found: "2 min ago on main @ 7c2e91f",
    from: [{ file: "apps/marketing/package.json", change: "next ^15.5.4 → ^16.0.3" }],
    changes: [
      { id: "route", kind: "route", title: "Route apps/marketing/src/proxy.ts to Security", detail: "Next.js 16 renamed middleware.ts to proxy.ts; the old rule pointed at a file that's gone." },
      { id: "skill", kind: "skill", title: "Switch nextjs-app-router to its Next.js 16 rules", detail: "Checks async params, cookies() and headers(); drops the Next.js 15 caching rules." },
    ],
  },
];

/** A marketplace skill the Prisma suggestion installs (move into registrySkills). */
export const prismaSkill = {
  name: "prisma-migrations",
  description: "Destructive migrations, missing indexes on relations, implicit many-to-many tables, raw queries and N+1 through include.",
  author: "@ormwise",
  verified: true,
  version: "1.2.0",
  licence: "MIT",
  languages: ["typescript", "sql"],
  category: "Data",
  installs: 3120,
  updated: "5 days ago",
  registry: "phuzle/corev-skills",
};

// ───────────────────────── short profiles (repo page card) ─────────────────────────

export interface ProfileItem {
  name: string;
  version?: string;
  mark?: string;
  icon: LucideIcon;
  from: string;
}

export interface ShortProfile {
  branch: string;
  sha: string;
  at: string;
  items: ProfileItem[];
  more: number;
  folders?: number;
  /** Later changes waiting as suggestions. */
  suggestions?: number;
}

const pi = (name: string, mark: string | undefined, icon: LucideIcon, from: string, version?: string): ProfileItem => ({ name, mark, icon, from, version });

export const shortProfiles: Record<string, ShortProfile> = {
  "acme/web": {
    branch: "main",
    sha: "44d8a71",
    at: "3 days ago",
    items: headline.map((id) => {
      const x = tech[id];
      return { name: x.name, version: id === "react" ? "19" : undefined, mark: x.mark, icon: x.icon, from: x.from[0] };
    }),
    more: 16,
    folders: 6,
    suggestions: 2,
  },
  "acme/payments": {
    branch: "main",
    sha: "9b1e0c2",
    at: "1 day ago",
    items: [pi("TypeScript", "typescript", FileText, "tsconfig.json"), pi("Hono", "hono", Package, "package.json", "4.9"), pi("PostgreSQL", "postgresql", Database, "docker-compose.yml", "17"), pi("Stripe", "stripe", Package, "package.json"), pi("Vitest", "vitest", FlaskConical, "vitest.config.ts"), pi("Docker", "docker", Container, "Dockerfile"), pi("GitHub Actions", "githubactions", Server, ".github/workflows/")],
    more: 6,
  },
  "platform/infra": {
    branch: "main",
    sha: "e41a0b7",
    at: "2 days ago",
    items: [pi("Terraform", "terraform", Server, "versions.tf", "1.9"), pi("Go", "go", FileText, "go.mod", "1.25"), pi("Kubernetes", "kubernetes", Server, "k8s/"), pi("Helm", "helm", Package, "charts/"), pi("Ansible", "ansible", Server, "playbooks/"), pi("GitLab CI", "gitlab", Server, ".gitlab-ci.yml")],
    more: 3,
    folders: 4,
  },
  "acme/mobile": {
    branch: "main",
    sha: "5fa20c9",
    at: "1 week ago",
    items: [pi("Swift", "swift", FileText, "ios/Package.swift", "6.2"), pi("Kotlin", "kotlin", FileText, "android/build.gradle.kts", "2.2"), pi("GitHub Actions", "githubactions", Server, ".github/workflows/")],
    more: 5,
    folders: 2,
  },
  "tools/cli": {
    branch: "main",
    sha: "c0d4e18",
    at: "4 days ago",
    items: [pi("Go", "go", FileText, "go.mod", "1.25"), pi("Cobra", undefined, Package, "go.mod"), pi("GoReleaser", undefined, Package, ".goreleaser.yaml"), pi("Docker", "docker", Container, "Dockerfile")],
    more: 1,
  },
  "data/pipelines": {
    branch: "main",
    sha: "81b7f3a",
    at: "6 days ago",
    items: [pi("Python", "python", FileText, "pyproject.toml", "3.13"), pi("PostgreSQL", "postgresql", Database, "pyproject.toml (psycopg)"), pi("pytest", undefined, FlaskConical, "pyproject.toml"), pi("Docker", "docker", Container, "Dockerfile")],
    more: 4,
  },
  "Acme/Platform/orders": {
    branch: "main",
    sha: "2e9a6d0",
    at: "1 week ago",
    items: [pi("C#", "csharp", FileText, "Orders.csproj", "13"), pi(".NET", "dotnet", Package, "Orders.csproj", "9"), pi("PostgreSQL", "postgresql", Database, "appsettings.json"), pi("Azure Pipelines", "azuredevops", Server, "azure-pipelines.yml")],
    more: 3,
  },
  "~/code/corev": {
    branch: "main",
    sha: "d17c3b5",
    at: "today",
    items: [pi("TypeScript", "typescript", FileText, "tsconfig.json"), pi("React", "react", Package, "web/package.json", "19"), pi("Vite", "vite", Hammer, "web/package.json"), pi("Bun", "bun", Package, "bun.lock"), pi("Hono", "hono", Package, "package.json"), pi("SQLite", "sqlite", Database, "src/db/"), pi("GitHub Actions", "githubactions", Server, ".github/workflows/")],
    more: 9,
    folders: 2,
  },
};

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
