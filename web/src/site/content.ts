// What the site shows besides the home page: the repo's docs/*.md and the built-in
// skills in src/skills/builtin (the corev-skills release in skills.lock), read as text at build time.

const docFiles = import.meta.glob("../../../docs/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const skillFiles = import.meta.glob("../../../src/skills/builtin/skills/phuzle/*/SKILL.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export const REPO = "https://github.com/phuzle/corev";
/** Where the skills live; src/skills/builtin is a release of it (skills.lock). */
export const SKILLS_REPO = "https://github.com/phuzle/corev-skills";

export interface Doc {
  slug: string;
  title: string;
  /** The page's first paragraph, for the docs index and the meta description. */
  summary: string;
  body: string;
}

const firstParagraph = (md: string) =>
  md
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith("#") && !p.startsWith(">") && !p.startsWith("|") && !p.startsWith("```"))
    ?.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ") ?? "";

export const docs: Record<string, Doc> = Object.fromEntries(
  Object.entries(docFiles).map(([path, text]) => {
    const file = path.split("/").pop()!.replace(/\.md$/, "");
    const slug = file === "README" ? "" : file;
    const title = text.match(/^#\s+(.+)$/m)?.[1].trim() ?? file;
    // The docs name the default address; the site shows the one it was built for.
    const body = text.replace(/^#\s+.+\n/m, "").replaceAll("https://corev.phuzle.com", __SITE_URL__);
    return [slug, { slug, title, summary: firstParagraph(body), body }];
  }),
);

/** The docs sidebar. Pages not written yet are left out. */
export const docGroups: { label: string; slugs: string[] }[] = [
  { label: "Get started", slugs: ["", "install", "running", "configuration", "editions"] },
  { label: "Connect", slugs: ["git-hosts", "models", "skills", "integrations", "mcp", "ci"] },
  { label: "Run a team server", slugs: ["enterprise", "database", "system"] },
  { label: "Operate", slugs: ["upgrading", "backup", "threat-model"] },
].map((g) => ({ ...g, slugs: g.slugs.filter((s) => s in docs) }));

const listed = new Set(docGroups.flatMap((g) => g.slugs));
const unlisted = Object.keys(docs).filter((s) => !listed.has(s)).sort();
if (unlisted.length) docGroups.push({ label: "More", slugs: unlisted });

export const docOrder = docGroups.flatMap((g) => g.slugs);

export interface Skill {
  name: string;
  description: string;
  kind: "review" | "language";
  languages: string[];
  agents: string[];
  body: string;
}

/** Just the frontmatter fields the site shows: scalars and `[a, b]` lists. */
function frontmatter(text: string): { data: Record<string, string>; body: string } {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { data: {}, body: text };
  const data: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([a-z_]+):\s*(.*)$/);
    if (kv) data[kv[1]] = kv[2].trim();
  }
  return { data, body: text.slice(m[0].length) };
}

const list = (v = "") =>
  v
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map((x) => x.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);

export const skills: Skill[] = Object.values(skillFiles)
  .map((text) => {
    const { data, body } = frontmatter(text);
    return {
      name: data.name ?? "",
      description: data.description?.replace(/^["']|["']$/g, "") ?? "",
      kind: data.kind === "language" ? "language" : "review",
      languages: list(data.languages),
      agents: list(data.agents),
      body,
    } satisfies Skill;
  })
  .filter((s) => s.name)
  .sort((a, b) => a.name.localeCompare(b.name));

export const reviewSkillCount = skills.filter((s) => s.kind === "review").length;
export const languageSkillCount = skills.filter((s) => s.kind === "language").length;
