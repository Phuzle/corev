import { type Actor, can } from "../auth/rbac";
import { HttpError } from "../exec";
import { skillReviewer } from "../review";
import { SkillSources, type SourceInput, startSourceChecks } from "../skills/sources";
import type { ImportInput } from "../skills/sources/import";
import { tenant } from "../worker/context";
import type { Handler } from "../worker/rpc";
import { actorOf, type ApiArea, str } from "./types";

// Third-party skill sources (T-18): git repos and private servers, what they offer, installs,
// updates and approvals. Adding, checking and installing need skills.manage; approving a source
// or a skill version needs policy.manage (an admin). Secrets go in, never out.

const sources = () => new SkillSources({ store: tenant().store, reviewer: skillReviewer() });

/** Who is calling, and whether they may approve. Personal's single user always may. */
function actor(p: any): { name: string; admin: boolean } {
  const who = p?.who as Actor | undefined;
  return { name: actorOf(p), admin: who ? can(who, "policy.manage") : true };
}

// source/skill, or a bare name for a one-time import.
const REF_RE = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)?[a-z0-9]+(?:-[a-z0-9]+)*$/;
function ref(v: unknown): string {
  const r = str(v);
  if (!REF_RE.test(r) || r.length > 104) throw new HttpError(400, "name the skill as source/skill, or by its name for an import");
  return r;
}

const ZIP_BASE64_MAX = 23 * 1024 * 1024;

/** A one-time import from the request: a zip as base64, a folder's text files, or a URL. */
function importInput(p: any): ImportInput {
  const kind = p?.kind;
  if (kind === "zip") {
    if (typeof p.data !== "string" || !p.data) throw new HttpError(400, "send the zip as base64 in data");
    if (p.data.length > ZIP_BASE64_MAX) throw new HttpError(413, "the zip is larger than 16 MB");
    return { kind, data: new Uint8Array(Buffer.from(p.data, "base64")), label: typeof p.label === "string" ? p.label : undefined };
  }
  if (kind === "folder") {
    if (!Array.isArray(p.files)) throw new HttpError(400, "send the folder's files as [{ path, text }]");
    const files = p.files.slice(0, 2001).map((f: any) => {
      if (typeof f?.text !== "string") throw new HttpError(400, `${str(f?.path).slice(0, 200)}: send text files only`);
      return { path: str(f.path), text: f.text };
    });
    return { kind, files, label: typeof p.label === "string" ? p.label : undefined };
  }
  if (kind === "url") return { kind, url: str(p.url) };
  throw new HttpError(400, "kind is zip, folder or url");
}

function input(p: any): SourceInput {
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  return { name: str(p.name), type: p.type, url: str(p.url), ref: s(p.ref), subfolder: s(p.subfolder), auth: p.auth, auth_user: s(p.auth_user), secret: s(p.secret), ca: s(p.ca), host_key: s(p.host_key) };
}

export const skillSources: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/skill-sources", async (c) => c.json(await call(c, "skills.sources.list")));
    app.post("/api/w/:ws/skill-sources", async (c) => c.json(await call(c, "skills.sources.add", await c.req.json<any>(), 60_000)));
    app.post("/api/w/:ws/skill-sources/host-keys", async (c) => c.json(await call(c, "skills.sources.hostkeys", await c.req.json<any>(), 30_000)));
    app.delete("/api/w/:ws/skill-sources/:id", async (c) => c.json(await call(c, "skills.sources.remove", { id: c.req.param("id") })));
    app.post("/api/w/:ws/skill-sources/:id/approve", async (c) => c.json(await call(c, "skills.sources.approve", { id: c.req.param("id") })));
    app.post("/api/w/:ws/skill-sources/:id/check", async (c) => c.json(await call(c, "skills.sources.check", { id: c.req.param("id") }, 180_000)));
    app.post("/api/w/:ws/skill-sources/:id/preview", async (c) => c.json(await call(c, "skills.sources.preview", { id: c.req.param("id") }, 180_000)));
    app.post("/api/w/:ws/skill-sources/:id/install", async (c) => c.json(await call(c, "skills.sources.install", { id: c.req.param("id"), names: (await c.req.json<any>()).names }, 180_000)));
    app.get("/api/w/:ws/skill-installs", async (c) => c.json(await call(c, "skills.installs.list")));
    app.post("/api/w/:ws/skill-installs/approve", async (c) => c.json(await call(c, "skills.installs.approve", await c.req.json<any>())));
    app.post("/api/w/:ws/skill-installs/uninstall", async (c) => c.json(await call(c, "skills.installs.uninstall", await c.req.json<any>())));
    app.post("/api/w/:ws/skill-installs/review", async (c) => c.json(await call(c, "skills.installs.review", await c.req.json<any>(), 180_000)));
    app.post("/api/w/:ws/skill-imports/preview", async (c) => c.json(await call(c, "skills.imports.preview", await c.req.json<any>(), 60_000)));
    app.post("/api/w/:ws/skill-imports/save", async (c) => c.json(await call(c, "skills.imports.save", await c.req.json<any>(), 180_000)));
    app.get("/api/w/:ws/skill-updates", async (c) => c.json(await call(c, "skills.updates.list")));
    app.post("/api/w/:ws/skill-updates/apply", async (c) => c.json(await call(c, "skills.updates.apply", await c.req.json<any>())));
    app.post("/api/w/:ws/skill-updates/dismiss", async (c) => c.json(await call(c, "skills.updates.dismiss", await c.req.json<any>())));
  },

  handlers: () => {
    // Handlers are installed once the worker's tenant is set: start the daily update check then.
    startSourceChecks(() => tenant().store);
    return handlersOf();
  },
};

const handlersOf = (): Record<string, Handler> => ({
  "skills.sources.list": async () => ({ sources: await sources().list() }),
  "skills.sources.hostkeys": async (p) => ({ keys: await sources().hostKeys(str(p.url)) }),
  "skills.sources.add": (p) => sources().add(input(p), actor(p)),
  "skills.sources.remove": async (p) => {
    await sources().remove(str(p.id), actorOf(p));
    return { ok: true };
  },
  "skills.sources.approve": (p) => sources().approve(str(p.id), actorOf(p)),
  "skills.sources.check": (p) => sources().check(str(p.id), actorOf(p)),
  "skills.sources.preview": (p) => sources().preview(str(p.id)),
  "skills.sources.install": (p) => {
    const names = Array.isArray(p.names) ? p.names.map(String).slice(0, 200) : [];
    return sources().install(str(p.id), names, actor(p));
  },
  "skills.installs.list": async () => ({ installs: await sources().installInfo() }),
  "skills.installs.approve": async (p) => {
    await sources().approveSkill(ref(p.ref), actorOf(p));
    return { ok: true };
  },
  "skills.installs.uninstall": async (p) => {
    await sources().uninstall(ref(p.ref), actorOf(p));
    return { ok: true };
  },
  "skills.installs.review": async (p) => ({ review: await sources().rereview(ref(p.ref), { update: p.update === true }) }),
  "skills.imports.preview": (p) => sources().importPreview(importInput(p)),
  "skills.imports.save": (p) => {
    const names = Array.isArray(p.names) ? p.names.map(String).slice(0, 200) : [];
    const replace = Array.isArray(p.replace) ? p.replace.map(String).slice(0, 200) : [];
    return sources().importSave(importInput(p), names, { pin: str(p.pin), replace }, actor(p));
  },
  "skills.updates.list": async () => ({ updates: await sources().updates() }),
  "skills.updates.apply": async (p) => {
    await sources().applyUpdate(ref(p.ref), actor(p));
    return { ok: true };
  },
  "skills.updates.dismiss": async (p) => {
    await sources().dismissUpdate(ref(p.ref), actorOf(p));
    return { ok: true };
  },
});
