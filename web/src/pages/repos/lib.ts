// Helpers for the Repositories page (no components, so Fast Refresh stays happy).
import type { RepoListItem, RepoProposalItem } from "@shared/connections";
import type { TriggersResponse } from "@shared/triggers";
import { BookOpen, Bot, FileInput, Gauge, Route, ShieldCheck, Store, Workflow, type LucideIcon } from "lucide-react";
import { type BrandId, brandIds, guessBrand } from "@/components/brand-icon";
import type { HostId } from "@/components/kit";
import { useWsQuery } from "@/lib/client";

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

// ───────────────────────── triggers ─────────────────────────

export const TRIGGER_HOSTS = ["github", "gitlab", "gitea", "bitbucket", "azure"] as const;
export type TriggerHostId = (typeof TRIGGER_HOSTS)[number];
export const isTriggerHost = (h: string): h is TriggerHostId => (TRIGGER_HOSTS as readonly string[]).includes(h);

/** How each host names a repo, for the add dialog. */
export const REPO_PLACEHOLDER: Record<TriggerHostId, string> = {
  github: "acme/app",
  gitlab: "group/sub/project",
  gitea: "codeberg.org/acme/app",
  bitbucket: "bitbucket.org/workspace/repo",
  azure: "dev.azure.com/org/project/repo",
};

/** Where to add the webhook on each host, and what to send. */
export const WEBHOOK_HINTS: Record<TriggerHostId, { where: string; steps: string[] }> = {
  github: {
    where: "Repository → Settings → Webhooks → Add webhook",
    steps: ["Payload URL: the URL above", "Content type: application/json", "Secret: the secret", "Events: Pull requests, Issue comments, Check suites"],
  },
  gitlab: {
    where: "Project → Settings → Webhooks → Add new webhook",
    steps: ["URL: the URL above", "Secret token: the secret", "Trigger: Merge request events, Comments, Pipeline events"],
  },
  gitea: {
    where: "Repository → Settings → Webhooks → Add webhook → Gitea (or Forgejo)",
    steps: ["Target URL: the URL above", "Content type: application/json", "Secret: the secret", "Events: Pull request, Pull request comments, Workflow runs"],
  },
  bitbucket: {
    where: "Repository settings → Webhooks → Add webhook",
    steps: ["URL: the URL above", "Secret: the secret", "Triggers: Pull request Created, Updated, Comment created; Build status updated"],
  },
  azure: {
    where: "Project settings → Service hooks → Create subscription → Web Hooks",
    steps: ["Events: Pull request created, updated and commented on", "URL: the URL above", "Basic authentication: any user name, the secret as password"],
  },
};

export const POLL_INTERVALS = [1, 2, 5, 15, 30, 60] as const;

/** Every repo's triggers and the comment allowlist. */
export const useTriggers = (ws: string) => useWsQuery<TriggersResponse>(ws, "/triggers", { key: ["triggers"] });
