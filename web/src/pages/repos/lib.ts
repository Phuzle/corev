// Helpers for the Repositories page (no components, so Fast Refresh stays happy).
import type { RepoListItem, RepoProposalItem } from "@shared/connections";
import { BookOpen, Bot, FileInput, Gauge, Route, ShieldCheck, Store, Workflow, type LucideIcon } from "lucide-react";
import { type BrandId, brandIds, guessBrand } from "@/components/brand-icon";
import type { HostId } from "@/components/kit";

const known = new Set<string>(brandIds);

/** A brand id from the detector (or a guess from the label), only when the mark exists. */
export function brandOf(brand: string | undefined, label?: string): BrandId | undefined {
  if (brand && known.has(brand)) return brand as BrandId;
  return guessBrand(label);
}

const LANG_LABEL: Record<string, string> = {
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

export const langLabel = (id: string) => LANG_LABEL[id] ?? id;

const KIND_LABEL: Record<string, string> = {
  runtime: "Runtime",
  framework: "Framework",
  library: "Library",
  test: "Testing",
  "package-manager": "Package manager",
  build: "Build",
  lint: "Lint",
  infra: "Infrastructure",
  ci: "CI",
  database: "Database",
  orm: "ORM",
};
export const kindLabel = (k: string) => KIND_LABEL[k] ?? k;

export const hostOf = (r: RepoListItem): HostId => (["github", "gitlab", "gitea", "bitbucket", "azure", "local"].includes(r.provider) ? (r.provider as HostId) : "local");

/** What a suggestion does, in a few words, with its icon. */
export function describeItem(i: RepoProposalItem, agentName: (id: string) => string = (id) => id): { icon: LucideIcon; title: string } {
  switch (i.kind) {
    case "group":
      return { icon: Workflow, title: `Use the ${i.group} agent group` };
    case "effort":
      return { icon: Gauge, title: `Effort: ${i.effort}` };
    case "agent":
      return { icon: Bot, title: `${i.enabled ? "Turn on" : "Turn off"} ${agentName(i.agent)}` };
    case "skill":
      return { icon: BookOpen, title: `Use the ${i.skill} skill` };
    case "marketplace":
      return { icon: Store, title: `Install ${i.skill} from the marketplace` };
    case "route":
      return { icon: Route, title: `Route ${i.folder || "the root"}/ to ${[...i.agents.map(agentName), ...i.skills].join(", ")}` };
    case "never-send":
      return { icon: ShieldCheck, title: `Never send ${i.pattern}` };
    case "import-rules":
      return { icon: FileInput, title: `Import ${i.path} as the ${i.skill} skill` };
  }
}
