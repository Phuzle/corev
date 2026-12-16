import { builtinSkills, parseSkill, routeSkills, type Skill } from "../engine/skills";
import { HttpError } from "../exec";
import { builtinSkillFiles } from "../skills/builtin.gen";
import type { SkillDetail, SkillImportPreview, SkillItem, SkillOrigin, SkillRouteResult } from "../shared/engine";
import { convertToSkill, librarySkills, SkillStore, SkillStoreError, type StoredSkill } from "../skills/store";
import { tenant } from "../worker/context";
import { actorOf, type ApiArea, str } from "./types";

// The workspace's skill library: built-in skills (shipped) plus the tenant's
// own SKILL.md files, each enabled or disabled per workspace. Runs read the
// same library through tenantSkills() in src/review.ts.

const ORIGINS: SkillOrigin[] = ["editor", "skill", "cursor", "agents", "claude", "rules"];
const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const store = () => new SkillStore(tenant().store);

function checkName(name: string) {
  if (!NAME_RE.test(name) || name.length > 64) throw new HttpError(400, "a skill name is kebab-case: lower-case letters, digits and single hyphens, up to 64");
  // `new` is the editor's own page (/skills/new), so a skill can't take that name.
  if (name === "new" || name === "import" || name === "route") throw new HttpError(400, `"${name}" is reserved: pick another skill name`);
  return name;
}

/** Store errors carry their status; problems from parsing go to the client as one message. */
async function wrap<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof SkillStoreError) throw new HttpError(e.status, e.message);
    throw e;
  }
}

function item(s: Skill, row: StoredSkill | null, builtinNames: Set<string>, disabled: Set<string>): SkillItem {
  return {
    name: s.name,
    description: s.description,
    kind: s.kind,
    languages: s.languages,
    paths: s.paths,
    agents: s.agents,
    default: s.default,
    version: s.version,
    source: s.source === "builtin" ? "builtin" : "tenant",
    forks_builtin: s.source !== "builtin" && builtinNames.has(s.name),
    enabled: !disabled.has(s.name),
    files: Object.keys(s.files).sort(),
    origin: row?.origin ?? null,
    updated: row?.updated_at ?? null,
    updated_by: row?.updated_by ?? null,
  };
}

async function listItems(): Promise<SkillItem[]> {
  const st = store();
  const builtins = builtinSkills();
  const builtinNames = new Set(builtins.map((s) => s.name));
  const rows = new Map((await st.list()).map((r) => [r.name, r]));
  const disabled = new Set(await st.disabled());
  const tenantSkills = new Map((await st.skills()).map((s) => [s.name, s]));
  const out = builtins.map((b) => {
    const t = tenantSkills.get(b.name);
    return t ? item(t, rows.get(b.name) ?? null, builtinNames, disabled) : item(b, null, builtinNames, disabled);
  });
  for (const [name, t] of tenantSkills) if (!builtinNames.has(name)) out.push(item(t, rows.get(name) ?? null, builtinNames, disabled));
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** A built-in's SKILL.md as shipped. */
function builtinText(name: string): string | null {
  return builtinSkillFiles[`${name}/SKILL.md`] ?? null;
}

async function detail(name: string): Promise<SkillDetail> {
  const st = store();
  const row = await st.get(name);
  const builtins = builtinSkills();
  const builtinNames = new Set(builtins.map((s) => s.name));
  const disabled = new Set(await st.disabled());
  if (row) {
    const s = parseSkill(row.text, { source: "tenant", origin: `tenant:${name}` });
    return { ...item(s, row, builtinNames, disabled), text: row.text, body: s.body, extra: s.extra, builtin_text: builtinNames.has(name) ? builtinText(name) : null };
  }
  const b = builtins.find((s) => s.name === name);
  if (!b) throw new HttpError(404, `no skill "${name}"`);
  return { ...item(b, null, builtinNames, disabled), text: builtinText(name)!, body: b.body, extra: b.extra, builtin_text: null };
}

async function preview(text: string, opts: { filename?: string; name?: string; format?: SkillOrigin }): Promise<SkillImportPreview> {
  const c = convertToSkill(text, opts);
  let skill: SkillImportPreview["skill"] = null;
  let problems: string[] = [];
  try {
    const s = await wrap(() => parseSkill(c.text, { source: "tenant", origin: opts.filename || "import" }));
    skill = { name: s.name, description: s.description, kind: s.kind, languages: s.languages, paths: s.paths, agents: s.agents, default: s.default, version: s.version };
  } catch (e) {
    problems = String((e as Error).message)
      .replace(/^[^:]*: /, "")
      .split("; ");
  }
  const name = skill?.name;
  const exists = !name ? null : (await store().get(name)) ? "tenant" : builtinSkills().some((s) => s.name === name) ? "builtin" : null;
  return { format: c.format, text: c.text, skill, problems, notes: c.notes, exists };
}

export const skills: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/skills", async (c) => c.json(await call(c, "skills.list")));
    app.post("/api/w/:ws/skills/import/preview", async (c) => c.json(await call(c, "skills.import.preview", await c.req.json<any>())));
    app.post("/api/w/:ws/skills/route", async (c) => c.json(await call(c, "skills.route", await c.req.json<any>())));
    app.get("/api/w/:ws/skills/:name", async (c) => c.json(await call(c, "skills.get", { name: c.req.param("name") })));
    app.put("/api/w/:ws/skills/:name", async (c) => {
      const b = await c.req.json<any>();
      return c.json(await call(c, "skills.save", { name: c.req.param("name"), text: b.text, origin: b.origin, create: b.create }));
    });
    app.put("/api/w/:ws/skills/:name/enabled", async (c) => c.json(await call(c, "skills.enable", { name: c.req.param("name"), enabled: (await c.req.json<any>()).enabled })));
    app.delete("/api/w/:ws/skills/:name", async (c) => c.json(await call(c, "skills.delete", { name: c.req.param("name") })));
  },

  handlers: () => ({
    "skills.list": async () => ({ skills: await listItems() }),
    "skills.get": (p) => detail(checkName(str(p.name))),
    "skills.save": async (p) => {
      const name = checkName(str(p.name));
      if (typeof p.text !== "string") throw new HttpError(400, "send the SKILL.md as text");
      const origin = ORIGINS.includes(p.origin) ? (p.origin as SkillOrigin) : undefined;
      await wrap(() => store().save(name, p.text, { origin, by: actorOf(p), create: p.create === true }));
      // The audit keeps the name and origin, never the text.
      await tenant().store.audit({ actor: actorOf(p), action: "skill.save", target: name, detail: { origin: origin ?? null, create: p.create === true } });
      return detail(name);
    },
    "skills.delete": async (p) => {
      const name = checkName(str(p.name));
      if (!(await store().delete(name))) throw new HttpError(404, builtinSkills().some((s) => s.name === name) ? `"${name}" is a built-in skill: turn it off instead` : `no skill "${name}"`);
      await tenant().store.audit({ actor: actorOf(p), action: "skill.delete", target: name });
      return { ok: true };
    },
    "skills.enable": async (p) => {
      const name = checkName(str(p.name));
      if (typeof p.enabled !== "boolean") throw new HttpError(400, "send enabled: true or false");
      if (!(await store().get(name)) && !builtinSkills().some((s) => s.name === name)) throw new HttpError(404, `no skill "${name}"`);
      await store().setEnabled(name, p.enabled);
      await tenant().store.audit({ actor: actorOf(p), action: p.enabled ? "skill.enable" : "skill.disable", target: name });
      return { ok: true, enabled: p.enabled };
    },
    "skills.import.preview": (p) => {
      if (typeof p.text !== "string" || !p.text.trim()) throw new HttpError(400, "paste or upload the file's text");
      if (p.text.length > 256 * 1024) throw new HttpError(413, "the file is larger than 256 KB");
      const name = p.name ? checkName(str(p.name)) : undefined;
      const format = ORIGINS.includes(p.format) ? (p.format as SkillOrigin) : undefined;
      return preview(p.text, { filename: p.filename ? str(p.filename).slice(0, 200) : undefined, name, format });
    },
    /** Which skills reviews would attach for these paths (and agent): the same library and router runs use. */
    "skills.route": async (p): Promise<SkillRouteResult> => {
      const paths = Array.isArray(p.paths) ? p.paths.map(String).filter(Boolean).slice(0, 500) : [];
      const routed = routeSkills(await librarySkills(tenant().store), { files: paths, agentId: p.agent ? str(p.agent) : undefined, include: Array.isArray(p.include) ? p.include.map(String) : [] });
      return { skills: routed.map((r) => ({ name: r.skill.name, reason: r.reason, files: r.files })) };
    },
  }),
};
