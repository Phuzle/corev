import type { Effort } from "../../connectors/types";
import type { LanguageId } from "../languages";

// Shapes for stack recognition (plan §5c): the profile detected from a repo's
// base branch, and the setup proposed from it.

export interface StackInput {
  /** Every path on the base branch, repo-relative. */
  files: string[];
  /** Reads one file from the base branch; null when it is missing or not text. */
  read(path: string): Promise<string | null>;
  /** File sizes in bytes, when the caller has them (`git ls-tree -l`). Without them, languages are weighed by file count only. */
  sizes?: Record<string, number>;
}

export const TECH_KINDS = ["runtime", "framework", "library", "test", "package-manager", "build", "lint", "infra", "ci", "database", "orm"] as const;
export type TechKind = (typeof TECH_KINDS)[number];

/** What a detected tool says about the code, used to pick agents and skills. */
export const TECH_TAGS = ["ui", "api", "data", "infra", "money", "auth", "statechart", "flags", "async", "observability", "tests"] as const;
export type TechTag = (typeof TECH_TAGS)[number];

export interface Tech {
  id: string;
  label: string;
  kind: TechKind;
  /** BrandIcon id (web/src/components/brand-icon.tsx), when the product has a mark there. */
  brand?: string;
  tags: TechTag[];
  /** From the manifest, without range operators: "19.3.1" for `^19.3.1`. */
  version?: string;
  /** Files that showed it: a manifest, a config file or a sample of matching files. At most 5. */
  evidence: string[];
  /** Package folders it was found in ("" is the repo root). Set on the repo-level list only. */
  packages?: string[];
}

export interface LanguageShare {
  id: LanguageId;
  files: number;
  /** Share of files with a known language, 0–1. */
  share: number;
  bytes?: number;
  byteShare?: number;
}

export interface PackageProfile {
  /** Folder, repo-relative, without a trailing slash; "" for the root. */
  path: string;
  name?: string;
  manifests: string[];
  files: number;
  languages: LanguageShare[];
  tech: Tech[];
}

export const MONOREPO_KINDS = ["npm-workspaces", "pnpm-workspace", "lerna", "go-work", "cargo-workspace", "maven-modules", "gradle-multi", "multi-manifest"] as const;
export type MonorepoKind = (typeof MONOREPO_KINDS)[number];

export const RULE_FILE_KINDS = ["agents", "claude", "gemini", "cursor", "copilot", "windsurf", "cline", "corev", "codeowners"] as const;
export type RuleFileKind = (typeof RULE_FILE_KINDS)[number];

export interface RuleFile {
  path: string;
  kind: RuleFileKind;
}

export interface StackProfile {
  version: 1;
  files: number;
  bytes?: number;
  languages: LanguageShare[];
  /** Everything detected, merged across packages. */
  tech: Tech[];
  /** The root first, then each folder with its own manifest. Empty for an empty repo. */
  packages: PackageProfile[];
  /** Set when the repo has more than one package folder. */
  monorepo?: { kinds: MonorepoKind[] };
  /** Folders that hold database migrations. */
  migrations: string[];
  ruleFiles: RuleFile[];
  /** Files that look like secrets or data dumps and the built-in never-send list misses, by SENSITIVE pattern. At most 3 paths each. */
  sensitive: { pattern: string; paths: string[] }[];
  /** `<ecosystem>:<name>` from every manifest (`npm:react`, `pypi:django`), lower-cased, for marketplace matching. */
  dependencies: string[];
  /** Files read, and files skipped for the size or count caps or because they failed to parse. */
  read: { files: string[]; skipped: { path: string; why: string }[] };
}

export interface Catalog {
  agents: { id: string; languages?: string[]; paths?: string[] }[];
  groups: string[];
  skills: { name: string; languages?: string[]; paths?: string[] }[];
  /** Marketplace skills and what they match: tech ids (`xstate`) or dependencies (`npm:xstate`). */
  marketplace?: { name: string; matches: string[] }[];
}

interface ItemBase {
  /** Stable across runs, so an edit or a dismissal can be remembered: `agent:security`, `never-send:*.tfvars`. */
  key: string;
  /** One line, shown next to the item. */
  reason: string;
}

export type ProposalItem =
  | (ItemBase & { kind: "group"; group: string })
  | (ItemBase & { kind: "effort"; effort: Effort })
  | (ItemBase & { kind: "agent"; agent: string; enabled: boolean })
  | (ItemBase & { kind: "skill"; skill: string })
  | (ItemBase & { kind: "marketplace"; skill: string })
  | (ItemBase & { kind: "route"; folder: string; agents: string[]; skills: string[] })
  | (ItemBase & { kind: "never-send"; pattern: string })
  | (ItemBase & { kind: "import-rules"; path: string; skill: string; paths: string[] });

export interface Proposal {
  items: ProposalItem[];
}

export interface ProfileChange {
  key: string;
  change: "added" | "removed";
  what: "language" | "tech" | "package" | "rule-file" | "migrations";
  id: string;
  reason: string;
}

/** The per-repo settings a proposal writes. */
export interface RepoSetup {
  group?: string;
  effort?: Effort;
  agents: Record<string, boolean>;
  skills: Record<string, boolean>;
  /** Folder → agents and skills for changes under it. */
  routes: Record<string, { agents: string[]; skills: string[] }>;
  never_send: string[];
  /** Repo path → the skill it is imported as. */
  rule_imports: Record<string, { skill: string; paths: string[] }>;
}

export interface ApplyResult {
  settings: RepoSetup;
  applied: string[];
  /** Not written: a person edited the key, or the setting already had that value. */
  skipped: { key: string; why: "edited" | "unchanged" }[];
  /** Not written because a policy locks the key. */
  locked: string[];
  /** Marketplace skills: they go through the install review, never straight into settings. */
  pending: ProposalItem[];
}
