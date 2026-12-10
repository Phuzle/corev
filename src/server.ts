import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { assets } from "./assets.gen";
import { EFFORTS, getWorkspace, loadConfig, meta, newWorkspace, publicWorkspace, saveConfig, updateWorkspace, type Workspace } from "./config";
import { HttpError } from "./exec";
import { providers } from "./providers";
import { appManifest, finishAppManifest } from "./providers/github";
import { expandPath, repoRoot } from "./providers/local";
import { getJob, listJobs, postReview, publicJob, startReview, toMarkdown } from "./review";
import { fetchChange } from "./providers";
import { annotateDiff } from "./diff";
import { paths } from "./config";

export interface ServeOptions {
  port: number;
  /** The port the browser uses, when it differs (Docker port mapping). */
  publicPort: number;
  extraHosts: string[];
}

/** Only the local UI may talk to corev: requests must name a local host (stops
 * DNS rebinding), and writes must carry X-Corev (a page on another site can't
 * send that header without a CORS preflight, which corev never answers). */
export function allowedHosts(o: ServeOptions) {
  const ports = new Set([o.port, o.publicPort]);
  const names = ["corev.localhost", "localhost", "127.0.0.1", "[::1]", ...o.extraHosts];
  return new Set([...names.flatMap((n) => [...ports].map((p) => `${n}:${p}`)), ...(ports.has(80) ? names : [])]);
}

export function createApp(o: ServeOptions) {
  const hosts = allowedHosts(o);
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as any);
    console.error(err);
    return c.json({ error: `${err.name}: ${err.message}` }, 500);
  });

  app.get("/healthz", (c) => c.json({ ok: true, version: meta().version }));

  app.use("*", async (c, next) => {
    const host = c.req.header("host") ?? "";
    if (!hosts.has(host)) return c.json({ error: `open corev at http://corev.localhost:${o.publicPort}` }, 403);
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("x-corev") !== "1") {
      return c.json({ error: "requests must come from the corev page" }, 403);
    }
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "no-referrer");
    await next();
  });

  // ---------------------------------------------------------------- workspaces

  app.get("/api/meta", (c) => c.json({ ...meta(), workspaces: loadConfig().workspaces.map((w) => ({ id: w.id, name: w.name, orgs: w.orgs })) }));

  app.post("/api/workspaces", async (c) => {
    const { name } = await c.req.json<any>();
    if (!String(name ?? "").trim()) throw new HttpError(400, "name the workspace");
    const cfg = loadConfig();
    const w = newWorkspace(String(name).trim().slice(0, 40));
    cfg.workspaces.push(w);
    saveConfig(cfg);
    return c.json(publicWorkspace(w), 201);
  });

  app.get("/api/w/:ws", (c) => c.json(publicWorkspace(getWorkspace(c.req.param("ws")))));

  app.patch("/api/w/:ws", async (c) => {
    const b = await c.req.json<any>();
    const w = updateWorkspace(c.req.param("ws"), (w) => applyPatch(w, b));
    return c.json(publicWorkspace(w));
  });

  app.delete("/api/w/:ws", (c) => {
    const cfg = loadConfig();
    if (cfg.workspaces.length < 2) throw new HttpError(400, "keep at least one workspace");
    const id = c.req.param("ws");
    getWorkspace(id);
    cfg.workspaces = cfg.workspaces.filter((w) => w.id !== id);
    saveConfig(cfg);
    rmSync(paths.reviews(id), { recursive: true, force: true });
    return c.json({ ok: true });
  });

  app.get("/api/w/:ws/identity", async (c) => {
    const w = getWorkspace(c.req.param("ws"));
    const [gh, gl] = await Promise.all([providers.github.whoami(w), providers.gitlab.whoami(w)]);
    return c.json({ github: gh, gitlab: gl });
  });

  app.get("/api/w/:ws/lists", (c) => {
    const w = getWorkspace(c.req.param("ws"));
    return c.json(
      (["github", "gitlab", "local"] as const).flatMap((p) => providers[p].lists(w).map((l) => ({ provider: p, ...l }))),
    );
  });

  app.get("/api/w/:ws/list/:provider/:list", async (c) => {
    const w = getWorkspace(c.req.param("ws"));
    const p = providers[c.req.param("provider") as keyof typeof providers];
    if (!p) throw new HttpError(404, "unknown provider");
    return c.json(await p.list(w, c.req.param("list")));
  });

  /** Looks a change up without reviewing it (for building bundles). */
  app.post("/api/w/:ws/preview", async (c) => {
    const w = getWorkspace(c.req.param("ws"));
    const { ref } = await c.req.json<any>();
    const ch = await fetchChange(w, String(ref ?? ""));
    const files = annotateDiff(ch.diff).files;
    return c.json({
      ref: ch.ref, provider: ch.provider, repo: ch.repo, number: ch.number, title: ch.title, url: ch.url, author: ch.author,
      base_label: ch.base_label, head_label: ch.head_label, can_post: ch.can_post,
      additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0), files: files.length,
    });
  });

  app.post("/api/w/:ws/local", async (c) => {
    const { path } = await c.req.json<any>();
    const p = expandPath(String(path ?? ""));
    if (!p) throw new HttpError(400, "use an absolute path (or ~/...)");
    const root = await repoRoot(p);
    const w = updateWorkspace(c.req.param("ws"), (w) => {
      if (!w.local_repos.includes(root)) w.local_repos.push(root);
    });
    return c.json(publicWorkspace(w));
  });

  // ---------------------------------------------------------------- reviews

  app.get("/api/w/:ws/reviews", (c) => c.json(listJobs(getWorkspace(c.req.param("ws")).id)));

  app.post("/api/w/:ws/reviews", async (c) => {
    const { refs } = await c.req.json<any>();
    const job = startReview(c.req.param("ws"), Array.isArray(refs) ? refs.map(String) : [String(refs ?? "")]);
    return c.json({ id: job.id }, 202);
  });

  app.get("/api/w/:ws/reviews/:id", (c) => c.json(publicJob(getJob(c.req.param("ws"), c.req.param("id")))));

  app.get("/api/w/:ws/reviews/:id/markdown", (c) => c.text(toMarkdown(getJob(c.req.param("ws"), c.req.param("id")))));

  app.delete("/api/w/:ws/reviews/:id", (c) => {
    const ws = getWorkspace(c.req.param("ws")).id;
    const id = c.req.param("id");
    getJob(ws, id);
    if (!/^[\w.-]+$/.test(id)) throw new HttpError(400, "bad id");
    rmSync(join(paths.reviews(ws), `${id}.json`), { force: true });
    return c.json({ ok: true });
  });

  app.post("/api/w/:ws/reviews/:id/post", async (c) => {
    const b = await c.req.json<any>();
    const posted = await postReview(c.req.param("ws"), c.req.param("id"), {
      change: Number(b.change) || 0,
      summary: String(b.summary ?? ""),
      findings: Array.isArray(b.findings) ? b.findings : [],
    });
    return c.json(posted);
  });

  // ---------------------------------------------------------------- GitHub App (bring your own)

  app.post("/api/w/:ws/github/app/manifest", async (c) => {
    const w = getWorkspace(c.req.param("ws"));
    const { org } = await c.req.json<any>();
    const origin = `http://${c.req.header("host")}`;
    return c.json(appManifest(w, origin, String(org ?? "").trim()));
  });

  app.get("/api/github/app/callback", async (c) => {
    const { ws, install_url } = await finishAppManifest(c.req.query("code") ?? "", c.req.query("state") ?? "");
    // Straight on to installing it; GitHub then returns to corev (setup_url).
    return c.redirect(install_url || `/?ws=${encodeURIComponent(ws)}`);
  });

  app.delete("/api/w/:ws/github/app", (c) => {
    const w = updateWorkspace(c.req.param("ws"), (w) => {
      w.github.app = undefined;
      if (w.github.actor === "app") w.github.actor = "gh";
    });
    return c.json(publicWorkspace(w));
  });

  // ---------------------------------------------------------------- the page

  app.get("*", async (c) => {
    const path = new URL(c.req.url).pathname;
    const file = assets[path] ?? (path.startsWith("/api/") ? undefined : assets["/index.html"]);
    if (file) {
      const f = Bun.file(file);
      c.header("Cache-Control", path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-store");
      return c.body(await f.arrayBuffer(), 200, { "Content-Type": f.type });
    }
    const dev = join(import.meta.dir, "..", "web", "dist");
    if (existsSync(dev)) {
      const f = Bun.file(join(dev, path === "/" || !existsSync(join(dev, path)) ? "index.html" : path));
      return c.body(await f.arrayBuffer(), 200, { "Content-Type": f.type });
    }
    return c.text("corev's page isn't built: run `bun run build:web` (or use `bun run dev:web`)", 404);
  });

  return app;
}

function applyPatch(w: Workspace, b: any) {
  if (typeof b.name === "string" && b.name.trim()) w.name = b.name.trim().slice(0, 40);
  if (Array.isArray(b.orgs)) w.orgs = b.orgs.map((s: unknown) => String(s).trim()).filter(Boolean);
  if (Array.isArray(b.local_repos)) w.local_repos = b.local_repos.map(String);
  const l = b.llm ?? {};
  if (l.provider === "anthropic" || l.provider === "openai") w.llm.provider = l.provider;
  if (typeof l.anthropic_model === "string" && l.anthropic_model.trim()) w.llm.anthropic_model = l.anthropic_model.trim();
  if (EFFORTS.includes(l.effort)) w.llm.effort = l.effort;
  if (typeof l.openai_model === "string") w.llm.openai_model = l.openai_model.trim();
  if (typeof l.openai_base_url === "string") w.llm.openai_base_url = l.openai_base_url.trim();
  if (typeof l.instructions === "string") w.llm.instructions = l.instructions;
  if (typeof l.use_env === "boolean") w.llm.use_env = l.use_env;
  if (l.max_context_chars !== undefined) {
    const n = Number(l.max_context_chars);
    if (!Number.isFinite(n) || n < 20_000) throw new HttpError(400, "the context budget must be at least 20,000 characters");
    w.llm.max_context_chars = Math.round(n);
  }
  if (typeof l.anthropic_key === "string" && l.anthropic_key.trim()) w.llm.anthropic_key = l.anthropic_key.trim();
  if (typeof l.openai_key === "string" && l.openai_key.trim()) w.llm.openai_key = l.openai_key.trim();
  if (l.clear_anthropic_key) delete w.llm.anthropic_key;
  if (l.clear_openai_key) delete w.llm.openai_key;
  const g = b.github ?? {};
  if (["gh", "token", "app", "off"].includes(g.actor)) {
    if (g.actor === "app" && !w.github.app) throw new HttpError(400, "create the GitHub App first");
    w.github.actor = g.actor;
  }
  if (typeof g.host === "string" && /^[a-z0-9.-]+$/i.test(g.host.trim())) w.github.host = g.host.trim().toLowerCase();
  if (typeof g.gh_user === "string") w.github.gh_user = g.gh_user.trim();
  if (typeof g.token === "string" && g.token.trim()) w.github.token = g.token.trim();
  if (g.clear_token) delete w.github.token;
  const gl = b.gitlab ?? {};
  if (["glab", "token", "off"].includes(gl.actor)) w.gitlab.actor = gl.actor;
  if (typeof gl.host === "string" && /^[a-z0-9.-]+$/i.test(gl.host.trim())) w.gitlab.host = gl.host.trim().toLowerCase();
  if (typeof gl.token === "string" && gl.token.trim()) w.gitlab.token = gl.token.trim();
  if (gl.clear_token) delete w.gitlab.token;
}
