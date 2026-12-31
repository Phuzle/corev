import { builtinSkills, parseSkill, routeSkills, type Skill } from "../engine/skills";
import { HttpError } from "../exec";
import { builtinSkillFiles } from "../skills/builtin.gen";
import type { SkillDetail, SkillImportPreview, SkillItem, SkillOrigin, SkillRouteResult } from "../shared/engine";
import { forgetPublish } from "../skills/publish";
import { SkillSources } from "../skills/sources";
import { convertToSkill, type LibraryEntry, librarySkills, libraryView, type SkillState, SkillStore, SkillStoreError, type StoredSkill } from "../skills/store";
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

/** A library name: a workspace or built-in skill, or a third-party one as source/skill (T-18). */
function checkRef(name: string) {
  const slash = name.indexOf("/");
  if (slash < 0) return checkName(name);
  if (!NAME_RE.test(name.slice(0, slash)) || slash > 39) throw new HttpError(400, "name a third-party skill as source/skill");
  checkName(name.slice(slash + 1));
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

function item(e: { skill: Skill; row: StoredSkill | null; state: SkillState | null; market: LibraryEntry["market"]; enabled: boolean; because: LibraryEntry["because"]; forked: boolean }, clash = false): SkillItem {
  const { skill: s, row, market: m } = e;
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
    ref: s.ref,
    publisher: s.publisher,
    market: m
      ? { publisher_name: m.publisher_name, verified: m.verified, author: m.author, licence: m.licence, checksum: m.checksum, preinstalled: m.preinstalled, default_on: m.default_on, status: m.status, reason: m.reason }
      : null,
    forks_builtin: e.forked,
    clashes_builtin: clash,
    enabled: e.enabled,
    enabled_because: e.because,
    pinned_version: e.state?.pinned_version ?? null,
    files: Object.keys(s.files).sort(),
    origin: row?.origin ?? null,
    updated: row?.updated_at ?? null,
    updated_by: row?.updated_by ?? null,
  };
}

async function listItems(): Promise<SkillItem[]> {
  const view = await libraryView(tenant().store);
  const out = view.entries.map((e) => item(e));
  // A clashing tenant skill is listed too (off: reviews keep the built-in), so it can be renamed or forked.
  for (const c of view.clashes) out.push(item({ skill: c.skill, row: c.row, state: null, market: null, enabled: false, because: "default", forked: false }, true));
  return out.sort((a, b) => a.ref.localeCompare(b.ref) || Number(a.clashes_builtin) - Number(b.clashes_builtin));
}

/** A built-in's SKILL.md as shipped. */
function builtinText(name: string): string | null {
  return builtinSkillFiles[`${name}/SKILL.md`] ?? null;
}

async function detail(name: string): Promise<SkillDetail> {
  const view = await libraryView(tenant().store);
  const isBuiltin = builtinSkills().some((s) => s.ref === name);
  const clash = view.clashes.find((c) => c.skill.ref === name);
  if (clash) {
    const row = clash.row!;
    return { ...item({ skill: clash.skill, row, state: null, market: null, enabled: false, because: "default", forked: false }, true), text: row.text, body: clash.skill.body, extra: clash.skill.extra, builtin_text: builtinText(name) };
  }
  const e = view.entries.find((x) => x.skill.ref === name);
  if (!e) throw new HttpError(404, `no skill "${name}"`);
  if (e.row) return { ...item(e), text: e.row.text, body: e.skill.body, extra: e.skill.extra, builtin_text: isBuiltin ? builtinText(name) : null };
  return { ...item(e), text: builtinText(name)!, body: e.skill.body, extra: e.skill.extra, builtin_text: null };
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
  const exists = !name ? null : (await store().get(name)) ? "tenant" : builtinSkills().some((s) => s.ref === name) ? "builtin" : null;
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
      return c.json(await call(c, "skills.save", { name: c.req.param("name"), text: b.text, origin: b.origin, create: b.create, fork: b.fork }));
    });
    // Turning a revoked skill back on is an admin's decision, so it is a method of its own (src/auth/methods.ts).
    app.put("/api/w/:ws/skills/:name/enabled", async (c) => {
      const { enabled, allow_revoked } = await c.req.json<any>();
      return c.json(await call(c, enabled === true && allow_revoked === true ? "skills.allow_revoked" : "skills.enable", { name: c.req.param("name"), enabled }));
    });
    app.delete("/api/w/:ws/skills/:name", async (c) => c.json(await call(c, "skills.delete", { name: c.req.param("name") })));
  },

  handlers: () => ({
    "skills.list": async () => ({ skills: await listItems() }),
    "skills.get": (p) => detail(checkRef(str(p.name))),
    "skills.save": async (p) => {
      const name = checkName(str(p.name));
      if (typeof p.text !== "string") throw new HttpError(400, "send the SKILL.md as text");
      const origin = ORIGINS.includes(p.origin) ? (p.origin as SkillOrigin) : undefined;
      await wrap(() => store().save(name, p.text, { origin, by: actorOf(p), create: p.create === true, fork: p.fork === true }));
      // The audit keeps the name and origin, never the text.
      await tenant().store.audit({ actor: actorOf(p), action: "skill.save", target: name, detail: { origin: origin ?? null, create: p.create === true, fork: p.fork === true } });
      return detail(name);
    },
    "skills.delete": async (p) => {
      const name = checkName(str(p.name));
      if (!(await store().delete(name, actorOf(p)))) throw new HttpError(404, builtinSkills().some((s) => s.ref === name) ? `"${name}" is a built-in skill: turn it off instead` : `no skill "${name}"`);
      await forgetPublish(tenant().store, name);
      await tenant().store.audit({ actor: actorOf(p), action: "skill.delete", target: name });
      return { ok: true };
    },
    "skills.enable": async (p) => {
      const name = checkRef(str(p.name));
      if (typeof p.enabled !== "boolean") throw new HttpError(400, "send enabled: true or false");
      if (!(await store().get(name)) && !builtinSkills().some((s) => s.ref === name)) throw new HttpError(404, `no skill "${name}"`);
      if (p.enabled) {
        const may = await new SkillSources({ store: tenant().store }).mayEnable(name);
        if (!may.ok) throw new HttpError(403, `"${name}" can't be turned on: ${may.why}`);
        const e = (await libraryView(tenant().store)).entries.find((x) => x.skill.ref === name);
        if (e?.market?.status === "revoked" && !e.state?.allow_revoked) throw new HttpError(409, `"${name}" was revoked${e.market.reason ? `: ${e.market.reason.replace(/\.$/, "")}` : ""}. An admin can turn it back on from the Skills page`);
      }
      // Turned off, a revoked skill needs an admin again.
      await store().setState(name, { enabled: p.enabled, ...(p.enabled ? {} : { allow_revoked: false }) }, actorOf(p));
      await tenant().store.audit({ actor: actorOf(p), action: p.enabled ? "skill.enable" : "skill.disable", target: name });
      return { ok: true, enabled: p.enabled };
    },
    /** An admin turns a revoked built-in back on, knowing why it was revoked. */
    "skills.allow_revoked": async (p) => {
      const name = checkRef(str(p.name));
      const e = (await libraryView(tenant().store)).entries.find((x) => x.skill.ref === name);
      if (e?.market?.status !== "revoked") throw new HttpError(409, `"${name}" isn't revoked: turn it on as usual`);
      await store().setState(name, { enabled: true, allow_revoked: true }, actorOf(p));
      await tenant().store.audit({ actor: actorOf(p), action: "skill.allow_revoked", target: name, detail: { reason: e.market.reason } });
      return { ok: true, enabled: true };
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
      return { skills: routed.map((r) => ({ name: r.skill.ref, reason: r.reason, files: r.files })) };
    },
  }),
};
