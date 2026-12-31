import { raise } from "../alerts/worker";
import { type Actor, can } from "../auth/rbac";
import { HttpError } from "../exec";
import { skillReviewer } from "../review";
import { getWorkspace } from "../config";
import { EDITION } from "../edition";
import { hostAccount, listAccounts } from "../hosts/accounts";
import { githubToken } from "../providers/github";
import { token as gitlabToken } from "../providers/gitlab";
import { type GitAccount, type GitAccounts, type InstanceSourceInfo, type InstanceSources, SkillSources, type Snapshot, type SourceInput, startSourceChecks, type WaitingForApproval } from "../skills/sources";
import type { ImportInput } from "../skills/sources/import";
import { tenant } from "../worker/context";
import type { Handler } from "../worker/rpc";
import { actorOf, type ApiArea, str } from "./types";

// Third-party skill sources (T-18): git repos and private servers, what they offer, installs,
// updates and approvals. Adding, editing, checking and installing need skills.manage; approving a source
// or a skill version needs policy.manage (an admin). Secrets go in, never out.

const sources = () =>
  new SkillSources({ store: tenant().store, reviewer: skillReviewer(), accounts: gitAccounts, ...(EDITION === "enterprise" ? { instance: instanceSources, onWaiting: alertAdmins } : {}) });

const alertAdmins = ({ by, ...data }: WaitingForApproval) => raise("agents.skill.needs_approval", { data, actor: { name: by } });

// How long each route that runs model checks waits for the worker, and the deadline the checks get:
// 30 s less, so the writes after them land before the route gives up.
const LIMIT = { check: 180_000, review: 300_000, install: 300_000, save: 180_000, rereview: 180_000, apply: 180_000, update: 180_000 };
const deadline = (route: keyof typeof LIMIT) => Date.now() + LIMIT[route] - 30_000;

/** Who is calling, whether they may approve, and whether they may lend a git account. Personal's single user always may. */
function actor(p: any): { name: string; admin: boolean; connectors: boolean } {
  const who = p?.who as Actor | undefined;
  return { name: actorOf(p), admin: who ? can(who, "policy.manage") : true, connectors: who ? can(who, "connectors.manage") : true };
}

/**
 * The workspace's git accounts: GitHub and GitLab as set up on Connectors, and each account on
 * Git hosts. A gh or glab login is this computer's, so it's offered only where the workspace may
 * use the computer's logins. Tokens are read when a fetch needs them.
 */
const gitAccounts: GitAccounts = {
  async list() {
    const t = tenant();
    const w = await getWorkspace(t.id);
    const out: GitAccount[] = [];
    const gh = w.github;
    if (gh.actor === "token" || gh.actor === "app" || (gh.actor === "gh" && t.hostCredentials)) {
      const who = gh.actor === "app" ? `GitHub App ${gh.app?.name ?? ""}`.trim() : gh.actor === "gh" ? `gh login${gh.gh_user ? ` (${gh.gh_user})` : ""}` : "GitHub token";
      out.push({ id: "github", label: `${who} on ${gh.host}`, kind: "github", host: gh.host });
    }
    const gl = w.gitlab;
    if (gl.actor === "token" || (gl.actor === "glab" && t.hostCredentials)) out.push({ id: "gitlab", label: `${gl.actor === "glab" ? "glab login" : "GitLab token"} on ${gl.host}`, kind: "gitlab", host: gl.host });
    for (const a of await listAccounts(t.store)) {
      if (a.has_secret) out.push({ id: `host:${a.id}`, label: `${a.label || a.id} on ${a.host}`, kind: a.kind, host: a.host });
    }
    return out;
  },
  async token(id, repo) {
    const t = tenant();
    const w = await getWorkspace(t.id);
    if (id === "github") {
      const [owner, name] = repo.split("/");
      return { token: await githubToken(w, owner, name), username: "x-access-token" };
    }
    if (id === "gitlab") return { token: await gitlabToken(w), username: "oauth2" };
    if (id.startsWith("host:")) {
      const a = await hostAccount(t.store, id.slice(5));
      if (a.auth.type === "basic") return { token: a.auth.password, username: a.auth.username };
      return { token: a.auth.token, username: a.kind === "bitbucket" ? "x-token-auth" : undefined };
    }
    throw new HttpError(404, `no git account "${id.slice(0, 64)}"`);
  },
};

/** Enterprise: the instance admin's sources, from main. Main never sends their sign-in. */
const instanceSources: InstanceSources = {
  list: () => tenant().main.call<InstanceSourceInfo[]>("skills.instance.list", {}),
  snapshot: (id) => tenant().main.call<Snapshot>("skills.instance.snapshot", { id }, 120_000),
};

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
  // Lending a connected account is for whoever manages the git connectors, as for a source.
  if (kind === "git" && p.auth === "account" && !actor(p).connectors) throw new HttpError(403, "only people who manage git connectors can use a connected account");
  if (kind === "zip") {
    if (typeof p.data !== "string" || !p.data) throw new HttpError(400, "send the zip as base64 in data");
    if (p.data.length > ZIP_BASE64_MAX) throw new HttpError(413, "the zip is larger than 16 MB");
    return { kind, data: new Uint8Array(Buffer.from(p.data, "base64")), label: typeof p.label === "string" ? p.label : undefined };
  }
  if (kind === "folder") {
    if (!Array.isArray(p.files)) throw new HttpError(400, "send the folder's files as [{ path, text }]");
    const files = p.files.slice(0, 2001).map((f: any) => {
      if (f?.left === "large" || f?.left === "binary") return { path: str(f.path), left: f.left };
      if (typeof f?.text !== "string") throw new HttpError(400, `${str(f?.path).slice(0, 200)}: send text files only`);
      return { path: str(f.path), text: f.text };
    });
    return { kind, files, label: typeof p.label === "string" ? p.label : undefined };
  }
  if (kind === "url") return { kind, url: str(p.url) };
  if (kind === "git") {
    const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    const auth = p.auth === "token" || p.auth === "account" ? p.auth : "none";
    return { kind, url: str(p.url), ref: s(p.ref), subfolder: s(p.subfolder), auth, auth_user: s(p.auth_user), secret: s(p.secret) };
  }
  throw new HttpError(400, "kind is zip, folder, url or git");
}

const names = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).slice(0, 200) : []);

function input(p: any): SourceInput {
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  return { name: str(p.name), type: p.type, url: str(p.url), ref: s(p.ref), subfolder: s(p.subfolder), auth: p.auth, auth_user: s(p.auth_user), secret: s(p.secret), ca: s(p.ca), host_key: s(p.host_key), key_id: s(p.key_id) };
}

/** An edit: a CA that isn't given stays as it is; null removes it. */
const editInput = (p: any): SourceInput => ({ ...input(p), ca: p.ca === undefined ? undefined : typeof p.ca === "string" ? p.ca : null });

/** The address an admin was shown when they approved, when the page sent it. */
const seen = (v: any) => (typeof v?.url === "string" ? { url: v.url, ref: typeof v.ref === "string" ? v.ref : null, subfolder: typeof v.subfolder === "string" ? v.subfolder : null } : undefined);

export const skillSources: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/skill-sources", async (c) => c.json(await call(c, "skills.sources.list")));
    app.get("/api/w/:ws/skill-sources/accounts", async (c) => c.json(await call(c, "skills.sources.accounts")));
    app.get("/api/w/:ws/skill-sources/offers", async (c) => c.json(await call(c, "skills.sources.offers")));
    app.post("/api/w/:ws/skill-sources/test", async (c) => c.json(await call(c, "skills.sources.test", await c.req.json<any>(), 180_000)));
    app.post("/api/w/:ws/skill-sources/deploy-key", async (c) => c.json(await call(c, "skills.sources.deploykey", {}, 30_000)));
    app.post("/api/w/:ws/skill-sources", async (c) => c.json(await call(c, "skills.sources.add", await c.req.json<any>(), 180_000)));
    app.post("/api/w/:ws/skill-sources/host-keys", async (c) => c.json(await call(c, "skills.sources.hostkeys", await c.req.json<any>(), 30_000)));
    app.put("/api/w/:ws/skill-sources/:id", async (c) => c.json(await call(c, "skills.sources.update", { ...(await c.req.json<any>()), id: c.req.param("id") }, LIMIT.update)));
    app.delete("/api/w/:ws/skill-sources/:id", async (c) => c.json(await call(c, "skills.sources.remove", { id: c.req.param("id") })));
    app.post("/api/w/:ws/skill-sources/:id/approve", async (c) => c.json(await call(c, "skills.sources.approve", { id: c.req.param("id"), seen: (await c.req.json<any>().catch(() => ({})))?.seen }, 180_000)));
    app.post("/api/w/:ws/skill-sources/:id/check", async (c) => c.json(await call(c, "skills.sources.check", { id: c.req.param("id") }, LIMIT.check)));
    app.post("/api/w/:ws/skill-sources/:id/preview", async (c) => c.json(await call(c, "skills.sources.preview", { id: c.req.param("id") }, 180_000)));
    app.post("/api/w/:ws/skill-sources/:id/review", async (c) => c.json(await call(c, "skills.sources.review", { id: c.req.param("id"), names: (await c.req.json<any>()).names }, LIMIT.review)));
    app.post("/api/w/:ws/skill-sources/:id/files", async (c) => {
      const b = await c.req.json<any>();
      return c.json(await call(c, "skills.sources.files", { id: c.req.param("id"), name: b.name, checksum: b.checksum }, 180_000));
    });
    // What a skill's page shows. POST, since it may fetch the source.
    app.post("/api/w/:ws/skill-sources/:id/text", async (c) => {
      const b = await c.req.json<any>();
      return c.json(await call(c, "skills.sources.text", { id: c.req.param("id"), name: b.name, checksum: b.checksum }, 180_000));
    });
    app.post("/api/w/:ws/skill-sources/:id/install", async (c) => {
      const b = await c.req.json<any>();
      return c.json(await call(c, "skills.sources.install", { id: c.req.param("id"), names: b.names, pin: b.pin }, LIMIT.install));
    });
    app.get("/api/w/:ws/skill-installs", async (c) => c.json(await call(c, "skills.installs.list")));
    app.post("/api/w/:ws/skill-installs/approve", async (c) => c.json(await call(c, "skills.installs.approve", await c.req.json<any>())));
    app.post("/api/w/:ws/skill-installs/uninstall", async (c) => c.json(await call(c, "skills.installs.uninstall", await c.req.json<any>())));
    app.post("/api/w/:ws/skill-installs/review", async (c) => c.json(await call(c, "skills.installs.review", await c.req.json<any>(), LIMIT.rereview)));
    app.post("/api/w/:ws/skill-imports/preview", async (c) => c.json(await call(c, "skills.imports.preview", await c.req.json<any>(), 60_000)));
    app.post("/api/w/:ws/skill-imports/review", async (c) => c.json(await call(c, "skills.imports.review", await c.req.json<any>(), LIMIT.review)));
    app.post("/api/w/:ws/skill-imports/files", async (c) => c.json(await call(c, "skills.imports.files", await c.req.json<any>(), 180_000)));
    app.post("/api/w/:ws/skill-imports/save", async (c) => c.json(await call(c, "skills.imports.save", await c.req.json<any>(), LIMIT.save)));
    app.get("/api/w/:ws/skill-updates", async (c) => c.json(await call(c, "skills.updates.list")));
    app.post("/api/w/:ws/skill-updates/apply", async (c) => c.json(await call(c, "skills.updates.apply", await c.req.json<any>(), LIMIT.apply)));
    app.post("/api/w/:ws/skill-updates/dismiss", async (c) => c.json(await call(c, "skills.updates.dismiss", await c.req.json<any>())));
  },

  handlers: () => {
    // Handlers are installed once the worker's tenant is set: start the daily update check then.
    startSourceChecks(sources);
    return handlersOf();
  },
};

const handlersOf = (): Record<string, Handler> => ({
  "skills.sources.list": async () => ({ sources: await sources().list() }),
  "skills.sources.accounts": async () => ({ accounts: await gitAccounts.list() }),
  "skills.sources.offers": async () => ({ sources: await sources().offers() }),
  // With an id it's an edit of that source: what the edit leaves out is kept, as in update.
  "skills.sources.test": (p) => (p.id ? sources().test(editInput(p), actor(p), str(p.id)) : sources().test(input(p), actor(p))),
  "skills.sources.deploykey": () => sources().newDeployKey(),
  "skills.sources.review": (p) => sources().review(str(p.id), names(p.names), { deadline: deadline("review") }),
  "skills.sources.files": (p) => sources().reviewText(str(p.id), str(p.name), str(p.checksum)),
  "skills.sources.text": (p) => sources().marketText(str(p.id), str(p.name), str(p.checksum)),
  "skills.sources.hostkeys": async (p) => ({ keys: await sources().hostKeys(str(p.url)) }),
  "skills.sources.add": (p) => sources().add(input(p), actor(p)),
  "skills.sources.update": (p) => sources().update(str(p.id), editInput(p), actor(p), { deadline: deadline("update") }),
  "skills.sources.remove": async (p) => {
    await sources().remove(str(p.id), actorOf(p));
    return { ok: true };
  },
  "skills.sources.approve": (p) => sources().approve(str(p.id), actorOf(p), seen(p.seen)),
  "skills.sources.check": (p) => sources().check(str(p.id), actorOf(p), { deadline: deadline("check") }),
  "skills.sources.preview": (p) => sources().preview(str(p.id)),
  "skills.sources.install": (p) => sources().install(str(p.id), names(p.names), actor(p), { pin: typeof p.pin === "string" ? p.pin : undefined, deadline: deadline("install") }),
  "skills.installs.list": async () => ({ installs: await sources().installInfo() }),
  "skills.installs.approve": async (p) => {
    await sources().approveSkill(ref(p.ref), actorOf(p));
    return { ok: true };
  },
  "skills.installs.uninstall": async (p) => {
    await sources().uninstall(ref(p.ref), actorOf(p));
    return { ok: true };
  },
  "skills.installs.review": async (p) => ({ review: await sources().rereview(ref(p.ref), { update: p.update === true, deadline: deadline("rereview") }) }),
  "skills.imports.preview": (p) => sources().importPreview(importInput(p)),
  "skills.imports.review": (p) => sources().importReview(importInput(p), names(p.names), { pin: str(p.pin), deadline: deadline("review") }),
  "skills.imports.files": (p) => sources().importText(importInput(p), str(p.name), str(p.checksum)),
  "skills.imports.save": (p) => {
    const names = Array.isArray(p.names) ? p.names.map(String).slice(0, 200) : [];
    const replace = Array.isArray(p.replace) ? p.replace.map(String).slice(0, 200) : [];
    return sources().importSave(importInput(p), names, { pin: str(p.pin), replace, deadline: deadline("save") }, actor(p));
  },
  "skills.updates.list": async () => ({ updates: await sources().updates() }),
  "skills.updates.apply": async (p) => {
    await sources().applyUpdate(ref(p.ref), actor(p), { deadline: deadline("apply") });
    return { ok: true };
  },
  "skills.updates.dismiss": async (p) => {
    await sources().dismissUpdate(ref(p.ref), actorOf(p));
    return { ok: true };
  },
});
