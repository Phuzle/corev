import type { Database } from "bun:sqlite";
import { asc, eq } from "drizzle-orm";
import { type Orm, type TenantTables, tenantOrm, upsertKeyed } from "../store/orm";
import type { LanguageId } from "./languages";
import { type AgentDef, type Category, type GroupDef, type GroupNode, TASKS, TOOL_NAMES } from "./types";

// Built-in agents and groups, plus the tenant's own copies and additions. A
// tenant edits a built-in by saving an agent with the same id: the saved copy
// wins, and `version` tells the UI when the built-in has changed since.

const READ_TOOLS = [...TOOL_NAMES];

function agent(a: Partial<AgentDef> & Pick<AgentDef, "id" | "name" | "description" | "instructions">): AgentDef {
  return {
    builtin: true,
    version: 1,
    model: "",
    effort: "",
    focus: [],
    languages: [],
    paths: [],
    skills: [],
    tools: READ_TOOLS,
    fanout: { mode: "single" },
    enabled: true,
    ...a,
  };
}

const focus = (...c: Category[]) => c;

const SPECIALISTS: AgentDef[] = [
  agent({
    id: "general",
    name: "Reviewer",
    description: "One all-round reviewer, used by the Quick group.",
    instructions:
      "Review the whole change on your own. Look for bugs and wrong behaviour first, then security problems, data loss, races, broken error handling, API breaks, performance traps and missing tests for changed behaviour.",
  }),
  agent({
    id: "lead",
    name: "Lead",
    description: "Plans which specialists look at what, and writes the summary.",
    instructions:
      "You lead the review. When planning, decide which specialists the change needs and what each should focus on. When summarising, write for the authors: the overall risk and the most important things to fix.",
  }),
  agent({
    id: "correctness",
    name: "Correctness",
    description: "Logic errors, edge cases, wrong behaviour, broken error handling.",
    focus: focus("bug", "reliability"),
    fanout: { mode: "chunk", max: 4 },
    instructions:
      "Find code that does the wrong thing: logic errors, off-by-one, null and empty cases, wrong conditions, state that goes stale, errors swallowed or mishandled, and behaviour that contradicts the PR's stated intent. Give the input or sequence that triggers each bug.",
  }),
  agent({
    id: "security",
    name: "Security",
    description: "Injection, authz, secrets, SSRF, path traversal, crypto misuse.",
    focus: focus("security"),
    skills: ["security"],
    instructions:
      "Find security problems the change introduces or exposes: injection, missing authorization on a path, SSRF, path traversal, secrets in code or logs, unsafe deserialization, crypto misuse, CSRF/CORS mistakes and token handling. Say who can exploit it and how.",
  }),
  agent({
    id: "performance",
    name: "Performance",
    description: "N+1 queries, unbounded work, hot-path waste, render churn.",
    focus: focus("performance"),
    skills: ["performance"],
    instructions:
      "Find performance traps with real cost: N+1 queries, unbounded loops or result sets, work repeated in hot paths, needless allocation, missing pagination or caching where load makes it matter, and UI render churn. Skip micro-optimisations.",
  }),
  agent({
    id: "tests",
    name: "Tests",
    description: "Whether the tests prove the change.",
    focus: focus("tests"),
    skills: ["testing"],
    instructions:
      "Check whether the tests prove the changed behaviour: missing edge cases, assertions that can't fail, over-mocking that hides the bug, and flakiness from time, ordering or network. Point to the behaviour that is untested, not to coverage numbers.",
  }),
  agent({
    id: "api",
    name: "API & contracts",
    description: "Breaking changes, versioning, error shapes, schema drift.",
    focus: focus("bug", "maintainability"),
    skills: ["api-design"],
    paths: ["**/api/**", "**/routes/**", "**/controllers/**", "**/handlers/**", "**/*.proto", "**/*.graphql", "**/openapi*", "**/swagger*", "**/*.d.ts", "**/index.ts", "**/types.ts"],
    instructions:
      "Find contract breaks: removed or renamed fields, changed status codes or error shapes, nullability changes, pagination and idempotency mistakes, and specs (OpenAPI, proto, GraphQL) that no longer match the code. Name the callers that break.",
  }),
  agent({
    id: "docs",
    name: "Docs consistency",
    description: "Docs, README and comments match the behaviour.",
    focus: focus("docs"),
    skills: ["docs-consistency"],
    paths: ["**/*.md", "**/*.mdx", "**/*.rst", "docs/**", "**/README*", "**/CHANGELOG*"],
    instructions:
      "Check that docs, README, changelog and comments describe what the code now does. In a bundle, check the app change and the docs change agree. Report only real mismatches.",
  }),
  agent({
    id: "data",
    name: "Data & migrations",
    description: "Locking migrations, backfills, irreversible steps, deploy order.",
    focus: focus("bug", "reliability"),
    skills: ["data-migrations"],
    paths: ["**/migrations/**", "**/migrate/**", "**/*.sql", "**/*.prisma", "**/schema.rb", "**/models/**", "**/entities/**"],
    instructions:
      "Find migration and data risks: locks on large tables, unsafe backfills, irreversible steps, nullable-to-not-null traps, missing indexes, and code that needs the migration deployed in a particular order.",
  }),
  agent({
    id: "infra",
    name: "Infra & CI",
    description: "Dockerfiles, Kubernetes, Terraform and CI workflows.",
    focus: focus("security", "reliability"),
    skills: ["infra-ci"],
    languages: ["dockerfile", "kubernetes", "terraform", "ci"],
    instructions:
      "Review infrastructure and CI changes: containers running as root, unpinned bases or actions, secrets in layers or logs, missing limits and probes, public resources, state handling, and `pull_request_target` or token exposure in workflows.",
  }),
  agent({
    id: "style",
    name: "Style",
    description: "Readability and stated conventions. Off by default.",
    focus: focus("style", "maintainability"),
    enabled: false,
    instructions: "Report readability problems and breaks of the repository's stated conventions only. Mark them as nit unless they hide a bug.",
  }),
  agent({
    id: "ci-doctor",
    name: "CI doctor",
    description: "Reads failed CI checks and suggests fixes, in their own thread.",
    skills: ["ci-doctor"],
    tools: [],
    instructions:
      "For each CI check this change broke, find the failing test, step or error in its log, connect it to the changed lines, and suggest the smallest fix that makes it pass. Say plainly when a check was already failing on the base branch or looks flaky.",
  }),
  agent({
    id: "verifier",
    name: "Verifier",
    description: "Re-checks findings against the code; drops false positives.",
    skills: ["unslop"],
    instructions:
      "You check other agents' findings. For each one, read the code it points at and decide whether it is a real problem on that line. Drop false positives and findings that only restate the code. Keep severity honest. Rewrite a body only to make it shorter and more specific.",
  }),
];

/** Language agents: one per language pack. `skill` is the built-in pack it carries. */
const LANGUAGE_AGENTS: { lang: string; name: string; languages: LanguageId[] }[] = [
  { lang: "typescript", name: "TypeScript", languages: ["typescript"] },
  { lang: "javascript", name: "JavaScript", languages: ["javascript"] },
  { lang: "python", name: "Python", languages: ["python"] },
  { lang: "go", name: "Go", languages: ["go"] },
  { lang: "rust", name: "Rust", languages: ["rust"] },
  { lang: "java", name: "Java & Kotlin", languages: ["java", "kotlin"] },
  { lang: "csharp", name: "C#", languages: ["csharp"] },
  { lang: "cpp", name: "C & C++", languages: ["c", "cpp"] },
  { lang: "ruby", name: "Ruby", languages: ["ruby"] },
  { lang: "php", name: "PHP", languages: ["php"] },
  { lang: "swift", name: "Swift", languages: ["swift"] },
  { lang: "sql", name: "SQL", languages: ["sql"] },
  { lang: "shell", name: "Shell", languages: ["shell"] },
  { lang: "terraform", name: "Terraform", languages: ["terraform"] },
  { lang: "dockerfile", name: "Dockerfile", languages: ["dockerfile"] },
  { lang: "kubernetes", name: "Kubernetes", languages: ["kubernetes"] },
  { lang: "ci", name: "CI workflows", languages: ["ci"] },
  { lang: "css", name: "CSS", languages: ["css"] },
];

export const languageAgentId = (lang: string) => `lang-${lang}`;

const LANGUAGE: AgentDef[] = LANGUAGE_AGENTS.map(({ lang, name, languages }) =>
  agent({
    id: languageAgentId(lang),
    name: `${name} edge cases`,
    description: `Language-specific edge cases in ${name} files.`,
    languages,
    skills: [`lang-${lang}`],
    fanout: { mode: "chunk", max: 3 },
    focus: focus("bug", "reliability", "security", "performance"),
    instructions: `You review only the ${name} files in this change. Use the ${name} language pack: find the language-specific pitfalls it lists that apply to the changed lines. Skip general issues other specialists cover unless they are specific to ${name}.`,
  }),
);

export const BUILTIN_AGENTS: AgentDef[] = [...SPECIALISTS, ...LANGUAGE];

const n = (id: string, task: GroupNode["task"], agent: string | undefined, after: string[] = []): GroupNode => (agent ? { id, task, agent, after } : { id, task, after });

const REVIEWERS = ["correctness", "security", "performance", "tests", "api", "docs", "data", "infra"];

export const BUILTIN_GROUPS: GroupDef[] = [
  {
    id: "quick",
    name: "Quick",
    description: "One reviewer, no planning or verification. Cheapest.",
    builtin: true,
    version: 1,
    nodes: [n("review", "review", "general"), n("summary", "summarize", "general", ["review"])],
  },
  {
    id: "standard",
    name: "Standard",
    description: "Plan, specialists and language agents in parallel, one verifier, summary, and the CI doctor.",
    builtin: true,
    version: 2,
    nodes: [
      n("plan", "plan", "lead"),
      ...REVIEWERS.map((a) => n(a, "review", a, ["plan"])),
      n("languages", "router", undefined, ["plan"]),
      n("verify", "verify", "verifier", [...REVIEWERS, "languages"]),
      n("summary", "summarize", "lead", ["verify"]),
      n("ci", "ci", "ci-doctor"),
    ],
  },
  {
    id: "deep",
    name: "Deep",
    description: "More specialists, two independent verifiers that must agree, higher effort.",
    builtin: true,
    version: 2,
    effort: "xhigh",
    nodes: [
      n("plan", "plan", "lead"),
      ...[...REVIEWERS, "style"].map((a) => n(a, "review", a, ["plan"])),
      n("languages", "router", undefined, ["plan"]),
      n("verify-a", "verify", "verifier", [...REVIEWERS, "style", "languages"]),
      n("verify-b", "verify", "verifier", [...REVIEWERS, "style", "languages"]),
      n("summary", "summarize", "lead", ["verify-a", "verify-b"]),
      n("ci", "ci", "ci-doctor"),
    ],
  },
];

/** Checks a group is a valid DAG over known agents. Returns problems as sentences; empty when fine. */
export function validateGroup(g: GroupDef, agents: Map<string, AgentDef>): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const node of g.nodes) {
    if (!/^[a-z0-9][a-z0-9-#]*$/.test(node.id)) problems.push(`Node id "${node.id}" must be lowercase letters, digits and dashes.`);
    if (ids.has(node.id)) problems.push(`Node id "${node.id}" is used twice.`);
    ids.add(node.id);
    if (!TASKS.includes(node.task)) problems.push(`Node "${node.id}" has an unknown task "${node.task}".`);
    if (node.task === "router" ? node.agent : !node.agent) problems.push(node.task === "router" ? `Router "${node.id}" can't have an agent.` : `Node "${node.id}" needs an agent.`);
    if (node.agent && !agents.has(node.agent)) problems.push(`Node "${node.id}" uses an unknown agent "${node.agent}".`);
  }
  for (const node of g.nodes) for (const dep of node.after) if (!ids.has(dep)) problems.push(`Node "${node.id}" waits for "${dep}", which isn't in the group.`);
  if (g.nodes.filter((x) => x.task === "summarize").length > 1) problems.push("A group can have at most one summarize node.");
  if (g.nodes.filter((x) => x.task === "ci").length > 1) problems.push("A group can have at most one CI node.");
  // Cycle check (Kahn).
  const indeg = new Map(g.nodes.map((x) => [x.id, x.after.filter((d) => ids.has(d)).length]));
  const queue = [...indeg].filter(([, d]) => d === 0).map(([id]) => id);
  let seen = 0;
  while (queue.length) {
    const id = queue.shift()!;
    seen++;
    for (const x of g.nodes) if (x.after.includes(id)) {
      indeg.set(x.id, indeg.get(x.id)! - 1);
      if (indeg.get(x.id) === 0) queue.push(x.id);
    }
  }
  if (seen < g.nodes.length) problems.push("The group has a cycle: some nodes wait for each other.");
  return problems;
}

// ---- tenant copies (tables from tenant migration 2)

export class AgentStore {
  private o: Orm<TenantTables>;
  constructor(db: Database | Orm<TenantTables>) {
    this.o = tenantOrm(db);
  }

  async agents(): Promise<AgentDef[]> {
    const { db, t } = this.o;
    const rows = await db.select({ data: t.agents.data }).from(t.agents).orderBy(asc(t.agents.id));
    const saved = new Map(rows.map((r) => {
      const a = JSON.parse(r.data) as AgentDef;
      return [a.id, a];
    }));
    const out = BUILTIN_AGENTS.map((b) => {
      const s = saved.get(b.id);
      saved.delete(b.id);
      return s ? { ...b, ...s, builtin: true } : b;
    });
    return [...out, ...[...saved.values()].map((a) => ({ ...a, builtin: false }))];
  }

  async agentMap(): Promise<Map<string, AgentDef>> {
    return new Map((await this.agents()).map((a) => [a.id, a]));
  }

  async saveAgent(a: AgentDef) {
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(a.id)) throw new Error("agent id: lowercase letters, digits and dashes, up to 48");
    await upsertKeyed(this.o, this.o.t.agents, a.id, a);
  }

  /** Deletes a custom agent, or resets a built-in to its shipped version. */
  async deleteAgent(id: string) {
    await this.o.db.delete(this.o.t.agents).where(eq(this.o.t.agents.id, id));
  }

  async groups(): Promise<GroupDef[]> {
    const { db, t } = this.o;
    const rows = await db.select({ data: t.agent_groups.data }).from(t.agent_groups).orderBy(asc(t.agent_groups.id));
    const saved = new Map(rows.map((r) => {
      const g = JSON.parse(r.data) as GroupDef;
      return [g.id, g];
    }));
    const out = BUILTIN_GROUPS.map((b) => {
      const s = saved.get(b.id);
      saved.delete(b.id);
      return s ? { ...b, ...s, builtin: true } : b;
    });
    return [...out, ...[...saved.values()].map((g) => ({ ...g, builtin: false }))];
  }

  async saveGroup(g: GroupDef) {
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(g.id)) throw new Error("group id: lowercase letters, digits and dashes, up to 48");
    const problems = validateGroup(g, await this.agentMap());
    if (problems.length) throw new Error(problems.join(" "));
    await upsertKeyed(this.o, this.o.t.agent_groups, g.id, g);
  }

  async deleteGroup(id: string) {
    await this.o.db.delete(this.o.t.agent_groups).where(eq(this.o.t.agent_groups.id, id));
  }
}
