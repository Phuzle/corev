import type { Database } from "bun:sqlite";
import { builtinSkills, mergeSkills, parseSkill, type Skill, SKILL_LIMITS, SkillError, splitFrontmatter } from "../engine/skills";
import type { SkillOrigin } from "../shared/engine";

// The tenant's skill library: SKILL.md texts written or imported in the UI.
// A tenant skill with a built-in's name replaces that built-in for this
// tenant. Disabled skills (built-in or tenant) are names in the kv key
// `skills.disabled`, which runs already pass to the router as `exclude`.
// Skill text is data for the model to read: nothing in it is ever run.

/** Tenant migration: one row per tenant skill. IF NOT EXISTS so a re-ordered append can't break a database. */
export const SKILLS_MIGRATION = `CREATE TABLE IF NOT EXISTS skills (
  name TEXT PRIMARY KEY, text TEXT NOT NULL, origin TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT
);`;

export const DISABLED_KEY = "skills.disabled";

export interface StoredSkill {
  name: string;
  text: string;
  origin: SkillOrigin;
  created_at: number;
  updated_at: number;
  updated_by: string | null;
}

/** What the store needs from TenantStore: its db and its kv. */
export interface SkillHost {
  db: Database;
  get<T>(key: string): T | undefined;
  set(key: string, value: unknown): void;
}

export class SkillStoreError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

/** Parses a tenant SKILL.md, throwing SkillStoreError(400) with every problem. */
export function parseTenantSkill(text: string, name?: string): Skill {
  if (new TextEncoder().encode(text).length > SKILL_LIMITS.skillMdBytes) throw new SkillStoreError(413, `SKILL.md is larger than ${SKILL_LIMITS.skillMdBytes / 1024} KB`);
  try {
    return parseSkill(text, { source: "tenant", origin: `tenant:${name ?? "new"}` });
  } catch (e) {
    if (e instanceof SkillError) throw new SkillStoreError(400, e.problems.join("; "), e.problems);
    throw e;
  }
}

export class SkillStore {
  constructor(private host: SkillHost) {}

  private get db() {
    return this.host.db;
  }

  list(): StoredSkill[] {
    return this.db.query("SELECT * FROM skills ORDER BY name").all() as StoredSkill[];
  }

  get(name: string): StoredSkill | null {
    return (this.db.query("SELECT * FROM skills WHERE name = ?").get(name) as StoredSkill | null) ?? null;
  }

  /** Saves a SKILL.md under `name` (its frontmatter name must match). `create` refuses to replace a tenant skill. */
  save(name: string, text: string, opts: { origin?: SkillOrigin; by?: string; create?: boolean } = {}): Skill {
    const skill = parseTenantSkill(text, name);
    if (skill.name !== name) throw new SkillStoreError(400, `the frontmatter name "${skill.name}" must be "${name}"`);
    const prev = this.get(name);
    if (opts.create && prev) throw new SkillStoreError(409, `a skill named "${name}" already exists in this workspace`);
    if (!prev && this.list().length >= SKILL_LIMITS.skillsPerSource) throw new SkillStoreError(400, `a workspace can have up to ${SKILL_LIMITS.skillsPerSource} skills`);
    const now = Date.now();
    this.db
      .query(
        `INSERT INTO skills (name, text, origin, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET text = excluded.text, origin = excluded.origin, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      )
      .run(name, text, opts.origin ?? prev?.origin ?? "editor", prev?.created_at ?? now, now, opts.by ?? null);
    return skill;
  }

  delete(name: string): boolean {
    return this.db.query("DELETE FROM skills WHERE name = ?").run(name).changes > 0;
  }

  /** Tenant skills, parsed. A row that no longer parses (the format got stricter) is left out. */
  skills(): Skill[] {
    const out: Skill[] = [];
    for (const r of this.list()) {
      try {
        out.push(parseSkill(r.text, { source: "tenant", origin: `tenant:${r.name}` }));
      } catch {}
    }
    return out;
  }

  disabled(): string[] {
    return this.host.get<string[]>(DISABLED_KEY) ?? [];
  }

  setEnabled(name: string, enabled: boolean) {
    const set = new Set(this.disabled());
    if (enabled) set.delete(name);
    else set.add(name);
    this.host.set(DISABLED_KEY, [...set].sort());
  }
}

/** Built-in skills merged with the tenant's library (a tenant skill replaces a built-in of its name), without disabled ones. */
export function librarySkills(host: SkillHost): Skill[] {
  const store = new SkillStore(host);
  const off = new Set(store.disabled());
  return mergeSkills(builtinSkills(), store.skills()).skills.filter((s) => !off.has(s.name));
}

// ---------------------------------------------------------------- import

export interface Converted {
  format: SkillOrigin;
  text: string;
  notes: string[];
}

const kebab = (s: string) =>
  s
    .toLowerCase()
    .replace(/\.[a-z]+$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SKILL_LIMITS.nameChars)
    .replace(/-+$/, "");

/** The first paragraph of markdown that isn't a heading, as one line. */
function firstSentence(body: string): string {
  const para = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith("#") && !p.startsWith("```") && !p.startsWith("---"));
  const text = (para ?? "").replace(/^[-*>]\s+/gm, "").replace(/\s+/g, " ").trim();
  const sentence = /^(.{20,300}?[.!?])(\s|$)/.exec(text)?.[1] ?? text.slice(0, 300);
  return sentence.trim();
}

function firstHeading(body: string): string | null {
  return /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? null;
}

const yamlString = (s: string) => JSON.stringify(s);
const yamlList = (xs: string[]) => `[${xs.map(yamlString).join(", ")}]`;

function frontmatter(fm: { name: string; description: string; paths?: string[]; default?: string; extra?: string[] }) {
  const lines = ["---", `name: ${fm.name}`, `description: ${yamlString(fm.description)}`];
  if (fm.paths?.length) lines.push(`paths: ${yamlList(fm.paths)}`);
  if (fm.default) lines.push(`default: ${fm.default}`);
  lines.push(...(fm.extra ?? []), "---");
  return lines.join("\n");
}

/** Which format a pasted or uploaded file is, from its name first, then its shape. */
export function detectFormat(text: string, filename = ""): SkillOrigin {
  const base = filename.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (base.endsWith(".mdc")) return "cursor";
  if (base === "agents.md") return "agents";
  if (base === "claude.md") return "claude";
  if (base === "skill.md") return "skill";
  if (base === ".cursorrules" || base === ".windsurfrules" || base === "copilot-instructions.md") return "rules";
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (src.startsWith("---\n")) {
    try {
      const fm = Bun.YAML.parse(splitFrontmatter(src).frontmatter) as Record<string, unknown> | null;
      if (fm && typeof fm === "object" && typeof fm.name === "string") return "skill";
      if (fm && typeof fm === "object" && ("globs" in fm || "alwaysApply" in fm)) return "cursor";
    } catch {}
  }
  return "rules";
}

/**
 * Turns a pasted or uploaded file into a SKILL.md. SKILL.md is kept as is;
 * Cursor rules (.mdc) map `globs` to `paths` and `alwaysApply` to `default`;
 * AGENTS.md, CLAUDE.md and other rules files become an always-on skill with
 * the file as its body. Nothing is run: the text is only parsed as YAML and markdown.
 */
export function convertToSkill(text: string, opts: { filename?: string; name?: string; format?: SkillOrigin } = {}): Converted {
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const format = opts.format ?? detectFormat(src, opts.filename);
  const notes: string[] = [];
  const fileStem = kebab(opts.filename?.split(/[\\/]/).pop() ?? "");

  if (format === "skill") {
    if (!opts.name) return { format, text: src, notes };
    // Rename: rewrite only the name line of the frontmatter.
    const renamed = src.replace(/^(---\n[\s\S]*?^name:)[^\n]*$/m, `$1 ${opts.name}`);
    if (renamed !== src) notes.push(`Renamed to ${opts.name}.`);
    return { format, text: renamed, notes };
  }

  if (format === "cursor") {
    let fm: Record<string, unknown> = {};
    let body = src;
    if (src.startsWith("---\n")) {
      try {
        const split = splitFrontmatter(src, opts.filename || "rule.mdc");
        body = split.body;
        fm = (Bun.YAML.parse(split.frontmatter) as Record<string, unknown>) ?? {};
      } catch {
        notes.push("The frontmatter couldn't be read; it was left in the body.");
      }
    }
    const globs = typeof fm.globs === "string" ? fm.globs.split(",").map((g) => g.trim()).filter(Boolean) : Array.isArray(fm.globs) ? fm.globs.map(String).filter(Boolean) : [];
    const always = fm.alwaysApply === true;
    const name = opts.name || kebab(String(fm.name ?? "")) || fileStem || kebab(firstHeading(body) ?? "") || "cursor-rule";
    const description = (typeof fm.description === "string" && fm.description.trim()) || firstSentence(body) || `Rules imported from ${opts.filename || "a Cursor rule"}.`;
    const dflt = always ? "on" : globs.length ? "auto" : "off";
    if (globs.length) notes.push(`globs became paths: ${globs.join(", ")}.`);
    notes.push(always ? "alwaysApply: true became default: on." : globs.length ? "It attaches when a changed file matches its paths (default: auto)." : "No globs and not alwaysApply: it attaches only when picked by hand (default: off).");
    return { format, text: `${frontmatter({ name, description: description.replace(/\s+/g, " ").slice(0, SKILL_LIMITS.descriptionChars), paths: globs, default: dflt })}\n${body.trim()}\n`, notes };
  }

  // AGENTS.md, CLAUDE.md, .cursorrules and other plain rules files.
  let body = src;
  if (src.startsWith("---\n")) {
    try {
      body = splitFrontmatter(src).body;
      notes.push("Its frontmatter was dropped.");
    } catch {}
  }
  const label = format === "agents" ? "AGENTS.md" : format === "claude" ? "CLAUDE.md" : opts.filename || "a rules file";
  const name = opts.name || (format === "agents" ? "agents-md" : format === "claude" ? "claude-md" : fileStem || kebab(firstHeading(body) ?? "") || "repo-rules");
  const description = firstSentence(body) || `House rules from ${label}.`;
  notes.push(`${label} became an always-on skill (default: on) with the file as its body. Narrow it with paths or languages if it only applies to part of the code.`);
  return { format, text: `${frontmatter({ name, description: description.slice(0, SKILL_LIMITS.descriptionChars), default: "on" })}\n${body.trim() || `Rules from ${label}.`}\n`, notes };
}
