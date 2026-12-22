import { asc, eq } from "drizzle-orm";
import { builtinSkills, mergeSkills, parseSkill, type Skill, SKILL_LIMITS, SkillError, splitFrontmatter } from "../engine/skills";
import type { SkillOrigin } from "../shared/engine";
import type { Orm, TenantTables } from "../store/orm";
import { builtinIndex } from "./builtin.gen";
import { type EnabledBecause, type MarketEntry, type MarketPublisher, resolveEnabled } from "./market";

// The tenant's skill library: SKILL.md texts written or imported in the UI, and this
// workspace's state for every skill (skill_state). The marketplace's own state (status,
// default_on…) comes from index.json, embedded for the preinstalled skills (builtinIndex).
//
// A tenant skill can replace a built-in only on purpose: saving under a built-in's name needs
// `fork`, which marks the state row forked. A tenant skill that clashes with a built-in without
// being a fork (a built-in added later under a name the workspace already used) never replaces
// it: reviews keep the built-in and the list flags the clash.
// Skill text is data for the model to read: nothing in it is ever run.

export interface StoredSkill {
  name: string;
  text: string;
  origin: SkillOrigin;
  created_at: number;
  updated_at: number;
  updated_by: string | null;
}

/** Where a skill in this workspace came from. T-18 adds more (git, server). */
export type SkillSourceKind = "builtin" | "tenant";

/** This workspace's state for one skill, keyed by library name. */
export interface SkillState {
  ref: string;
  source: string;
  installed: boolean;
  /** Null until the workspace chooses. */
  enabled: boolean | null;
  pinned_version: number | null;
  /** A tenant skill that replaces the built-in of the same name, on purpose. */
  forked: boolean;
  /** An admin turned this revoked skill back on. */
  allow_revoked: boolean;
  updated_at: number;
  updated_by: string | null;
}

type Awaitable<T> = T | Promise<T>;

/** What the store needs from TenantStore: its database handle and its kv. */
export interface SkillHost {
  orm: Orm<TenantTables>;
  get<T>(key: string): Awaitable<T | undefined>;
  set(key: string, value: unknown): Awaitable<void>;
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

/** The marketplace's state of each preinstalled skill, by library name. */
export function builtinMarket(): Map<string, MarketEntry & { verified: boolean; publisher_name: string }> {
  const pubs = builtinIndex.publishers as Record<string, MarketPublisher>;
  return new Map((builtinIndex.skills as MarketEntry[]).map((e) => [e.name, { ...e, verified: pubs[e.publisher]?.verified ?? false, publisher_name: pubs[e.publisher]?.name ?? e.publisher }]));
}

const bool = (v: unknown) => v === 1 || v === true;

export class SkillStore {
  constructor(private host: SkillHost) {}

  private get o() {
    return this.host.orm;
  }

  async list(): Promise<StoredSkill[]> {
    const { db, t } = this.o;
    return (await db.select().from(t.skills).orderBy(asc(t.skills.name))) as StoredSkill[];
  }

  async get(name: string): Promise<StoredSkill | null> {
    const { db, t } = this.o;
    const [r] = await db.select().from(t.skills).where(eq(t.skills.name, name));
    return (r as StoredSkill | undefined) ?? null;
  }

  /**
   * Saves a SKILL.md under `name` (its frontmatter name must match). `create` refuses to replace a
   * tenant skill; a built-in's name needs `fork`, so nothing replaces a built-in by accident.
   */
  async save(name: string, text: string, opts: { origin?: SkillOrigin; by?: string; create?: boolean; fork?: boolean } = {}): Promise<Skill> {
    const skill = parseTenantSkill(text, name);
    if (skill.name !== name) throw new SkillStoreError(400, `the frontmatter name "${skill.name}" must be "${name}"`);
    const prev = await this.get(name);
    if (opts.create && prev) throw new SkillStoreError(409, `a skill named "${name}" already exists in this workspace`);
    const isBuiltin = builtinSkills().some((b) => b.ref === name);
    const state = isBuiltin ? (await this.states()).get(name) : undefined;
    if (isBuiltin && !state?.forked && !opts.fork) {
      throw new SkillStoreError(409, `"${name}" is a built-in skill: save it as a fork to replace it in this workspace (fork: true), or pick another name`);
    }
    // Third-party skills (publisher/name) count against their source, not here.
    if (!prev && (await this.list()).filter((r) => !r.name.includes("/")).length >= SKILL_LIMITS.skillsPerSource) throw new SkillStoreError(400, `a workspace can have up to ${SKILL_LIMITS.skillsPerSource} skills`);
    const now = Date.now();
    const { db, t } = this.o;
    const row = { name, text, origin: opts.origin ?? prev?.origin ?? "editor", created_at: prev?.created_at ?? now, updated_at: now, updated_by: opts.by ?? null };
    await db
      .insert(t.skills)
      .values(row)
      .onConflictDoUpdate({ target: t.skills.name, set: { text: row.text, origin: row.origin, updated_at: row.updated_at, updated_by: row.updated_by } });
    if (isBuiltin && !state?.forked) await this.setState(name, { source: "tenant", forked: true }, opts.by);
    return skill;
  }

  async delete(name: string, by?: string): Promise<boolean> {
    const { db, t } = this.o;
    const gone = (await db.delete(t.skills).where(eq(t.skills.name, name)).returning({ name: t.skills.name })).length > 0;
    if (gone) {
      await db.delete(t.skill_files).where(eq(t.skill_files.skill, name));
      // An imported skill's origin and waiting update go with it (T-18).
      await db.delete(t.skill_installs).where(eq(t.skill_installs.ref, name));
      await db.delete(t.skill_updates).where(eq(t.skill_updates.ref, name));
      // A fork's built-in comes back; the workspace's on/off choice for that name stays.
      if (builtinSkills().some((b) => b.ref === name)) await this.setState(name, { source: "builtin", forked: false }, by);
      else await db.delete(t.skill_state).where(eq(t.skill_state.ref, name));
    }
    return gone;
  }

  /**
   * Tenant skills, parsed, with their other files. A third-party skill is stored as
   * publisher/name (T-18). A row that no longer parses (the format got stricter) is left out.
   */
  async skills(): Promise<Skill[]> {
    const out: Skill[] = [];
    const files = await this.allFiles();
    for (const r of await this.list()) {
      const slash = r.name.indexOf("/");
      try {
        out.push(parseSkill(r.text, { source: "tenant", origin: `tenant:${r.name}`, files: files.get(r.name) ?? {}, publisher: slash > 0 ? r.name.slice(0, slash) : undefined }));
      } catch {}
    }
    return out;
  }

  /** Every file of one skill, SKILL.md included, as stored. */
  async files(name: string): Promise<Record<string, string>> {
    const row = await this.get(name);
    if (!row) return {};
    const { db, t } = this.o;
    const rest = await db.select({ path: t.skill_files.path, text: t.skill_files.text }).from(t.skill_files).where(eq(t.skill_files.skill, name));
    return { "SKILL.md": row.text, ...Object.fromEntries(rest.map((f) => [f.path, f.text])) };
  }

  private async allFiles(): Promise<Map<string, Record<string, string>>> {
    const { db, t } = this.o;
    const out = new Map<string, Record<string, string>>();
    for (const f of await db.select().from(t.skill_files)) {
      const m = out.get(f.skill) ?? {};
      m[f.path] = f.text;
      out.set(f.skill, m);
    }
    return out;
  }

  /** This workspace's state for every skill that has any, by library name. */
  async states(): Promise<Map<string, SkillState>> {
    const { db, t } = this.o;
    const rows = await db.select().from(t.skill_state);
    return new Map(
      rows.map((r) => [
        r.ref,
        {
          ref: r.ref,
          source: r.source,
          installed: bool(r.installed),
          enabled: r.enabled === null ? null : bool(r.enabled),
          pinned_version: r.pinned_version ?? null,
          forked: bool(r.forked),
          allow_revoked: bool(r.allow_revoked),
          updated_at: r.updated_at,
          updated_by: r.updated_by ?? null,
        },
      ]),
    );
  }

  /** Changes part of a skill's state, creating the row when needed. */
  async setState(ref: string, patch: Partial<Omit<SkillState, "ref" | "updated_at" | "updated_by">>, by?: string): Promise<void> {
    const prev = (await this.states()).get(ref);
    const isBuiltin = builtinSkills().some((b) => b.ref === ref);
    const next = {
      source: patch.source ?? prev?.source ?? (isBuiltin ? "builtin" : "tenant"),
      installed: patch.installed ?? prev?.installed ?? true,
      enabled: patch.enabled !== undefined ? patch.enabled : (prev?.enabled ?? null),
      pinned_version: patch.pinned_version !== undefined ? patch.pinned_version : (prev?.pinned_version ?? null),
      forked: patch.forked ?? prev?.forked ?? false,
      allow_revoked: patch.allow_revoked ?? prev?.allow_revoked ?? false,
    };
    const row = {
      ref,
      source: next.source,
      installed: next.installed ? 1 : 0,
      enabled: next.enabled === null ? null : next.enabled ? 1 : 0,
      pinned_version: next.pinned_version,
      forked: next.forked ? 1 : 0,
      allow_revoked: next.allow_revoked ? 1 : 0,
      updated_at: Date.now(),
      updated_by: by ?? null,
    };
    const { db, t } = this.o;
    const { ref: _ref, ...set } = row;
    await db.insert(t.skill_state).values(row).onConflictDoUpdate({ target: t.skill_state.ref, set });
  }

  async setEnabled(ref: string, enabled: boolean, by?: string) {
    await this.setState(ref, { enabled }, by);
  }
}

/** One skill as this workspace sees it: the skill reviews use, and why it is on or off. */
export interface LibraryEntry {
  skill: Skill;
  row: StoredSkill | null;
  state: SkillState | null;
  /** The marketplace's state, for a built-in that isn't forked. */
  market: (MarketEntry & { verified: boolean; publisher_name: string }) | null;
  enabled: boolean;
  because: EnabledBecause;
  /** A tenant skill that replaces the built-in of its name, on purpose. */
  forked: boolean;
}

export interface LibraryView {
  entries: LibraryEntry[];
  /** Tenant skills that share a built-in's name without being forks; reviews keep the built-in. */
  clashes: { skill: Skill; row: StoredSkill | null }[];
}

/** The workspace's library: built-ins, deliberate forks of them, and its own skills, each with its state. */
export async function libraryView(host: SkillHost): Promise<LibraryView> {
  const store = new SkillStore(host);
  const builtins = builtinSkills();
  const builtinRefs = new Set(builtins.map((b) => b.ref));
  const market = builtinMarket();
  const states = await store.states();
  const rows = new Map((await store.list()).map((r) => [r.name, r]));
  const tenant = await store.skills();
  const clashes = tenant.filter((s) => builtinRefs.has(s.ref) && !states.get(s.ref)?.forked).map((skill) => ({ skill, row: rows.get(skill.name) ?? null }));
  const kept = tenant.filter((s) => !builtinRefs.has(s.ref) || states.get(s.ref)?.forked);
  const entries = mergeSkills(builtins, kept).skills.map((skill): LibraryEntry => {
    const state = states.get(skill.ref) ?? null;
    const forked = skill.source !== "builtin" && builtinRefs.has(skill.ref);
    const m = skill.source === "builtin" ? (market.get(skill.ref) ?? null) : null;
    // No policy locks single skills yet; a lockable one passes its choice as `locked`.
    const r = resolveEnabled({ market: m, enabled: state?.enabled ?? null, allowRevoked: state?.allow_revoked });
    return { skill, row: rows.get(skill.name) ?? null, state, market: m, enabled: r.enabled, because: r.because, forked };
  });
  return { entries, clashes };
}

/**
 * What a run gets: the library's skills that are on, merged with the repo's skills, and the names
 * it must never attach (off in this workspace: turned off, revoked, or default_on false). The
 * off-list also stops a repo skill from standing in for a built-in the workspace turned off.
 */
export async function runSkills(host: SkillHost, repoSkills: Skill[] = []): Promise<{ skills: Skill[]; disabled: string[] }> {
  const { entries } = await libraryView(host);
  const on = entries.filter((e) => e.enabled).map((e) => e.skill);
  const disabled = entries.filter((e) => !e.enabled).map((e) => e.skill.ref);
  return { skills: repoSkills.length ? mergeSkills(on, repoSkills).skills : on, disabled };
}

/** The skills reviews in this workspace can use: the library without the ones that are off. */
export async function librarySkills(host: SkillHost): Promise<Skill[]> {
  return (await libraryView(host)).entries.filter((e) => e.enabled).map((e) => e.skill);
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
