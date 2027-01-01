import { existsSync } from "node:fs";
import { join } from "node:path";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { matchedRoutes } from "hono/route";
import { streamSSE } from "hono/streaming";
import { apiAreas } from "./api";
import { METHOD_PERMS } from "./auth/methods";
import { type Actor, budgetReaches, can, PERSONAL_ACTOR, requirePerm } from "./auth/rbac";
import { requestActor, setActor, setTenantActor, tenantActor } from "./auth/request";
import { INTEGRATION_ROUTES, MACHINE_PATHS } from "./integrations/main-routes";
import { clientIp } from "./auth/client-ip";
import { systemRoutes } from "./api/system";
import { Kube } from "./system/kubernetes";
import { healthRoutes } from "./health";
import { Metrics } from "./metrics";
import { assets } from "./assets.gen";
import { type Capacity, CAPACITY_KINDS, type CapacityKind } from "./capacity";
import { ANTHROPIC_MODELS, EFFORTS } from "./config";
import { randomToken } from "./crypto";
import { COPYRIGHT, EDITION, SITE_URL, TENANT_WORD, VERSION } from "./edition";
import { enterprise } from "./edition-ext";
import { HttpError } from "./exec";
import { pageOrigin } from "./origin";
import { paths } from "./paths";
import { SETTINGS } from "./policy/registry";
import { checkWrite, resolveAll } from "./policy/resolve";
import type { ControlStore } from "./store/control";
import { createTenant, deleteTenant, ensureDefaultTenant } from "./store/tenants";
import { updateRoutes, Updates } from "./update";
import type { Vault } from "./vault";
import type { Workers } from "./worker/supervisor";

export interface ServeOptions {
  port: number;
  /** The port the browser uses, when it differs (Docker port mapping). */
  publicPort: number;
  extraHosts: string[];
}

export interface AppDeps {
  control: ControlStore;
  vault: Vault;
  sup: Workers;
  capacity: Capacity;
  /** Prometheus metrics (src/metrics.ts); one is made when not given. */
  metrics?: Metrics;
  /** The check for a newer corev (src/update.ts); one is made when not given. */
  updates?: Updates;
  /** This corev's own pods; read from the environment when left out. */
  kube?: Kube | null;
  /** False while it shouldn't get traffic (one of several replicas, src/cluster/). */
  ready?: () => boolean;
}

/** Only the local UI may talk to corev: requests must name a known host (stops
 * DNS rebinding), and writes must carry X-Corev (a page on another site can't
 * send that header without a CORS preflight, which corev never answers). */
export function allowedHosts(o: ServeOptions) {
  const ports = new Set([o.port, o.publicPort]);
  const names = ["corev.localhost", "localhost", "127.0.0.1", "[::1]", ...o.extraHosts];
  return new Set([...names.flatMap((n) => [...ports].map((p) => `${n}:${p}`)), ...(ports.has(80) || ports.has(443) ? names : [])]);
}

const SESSION_COOKIE = "corev_session";
const SESSION_MS = 12 * 3600_000;
/** How long an open live update stream may send events before it checks its reader again. */
const ACCESS_CHECK_MS = 5000;

export function createApp(o: ServeOptions, d: AppDeps) {
  const { control, vault, sup, capacity } = d;
  const hosts = allowedHosts(o);
  const app = new Hono();
  const ext = enterprise();
  const ent = ext ? ext.auth(control) : null;
  const metrics = d.metrics ?? new Metrics();
  sup.useMetrics(metrics);
  metrics.attach({ workers: () => sup.own(), workersMax: () => capacity.get("workers").value, capacity: () => capacity.stats(), draining: () => !!sup.drain });

  // Personal edition with a passphrase: unlocking gives the browser a session.
  const sessions = new Map<string, number>();
  // Wrong passphrases per client address (an IPv6 /64 counts as one), so one address can't lock
  // everyone else out, plus a ceiling for all addresses together, so many addresses can't
  // guess without limit.
  const failures = new Map<string, number[]>();
  let allFailures: number[] = [];
  const PER_ADDRESS = 10;
  const ALL_ADDRESSES = 100;
  const sessionOk = (c: Context) => {
    const t = getCookie(c, SESSION_COOKIE);
    const exp = t ? sessions.get(t) : undefined;
    if (!t || !exp || exp < Date.now()) return false;
    sessions.set(t, Date.now() + SESSION_MS);
    return true;
  };
  setInterval(() => {
    const now = Date.now();
    for (const [t, exp] of sessions) if (exp < now) sessions.delete(t);
    // Nobody is signed in and nothing is running: lock again.
    if (vault.hasPassphrase && !vault.locked && !sessions.size && !sup.busy) {
      vault.lock();
      void sup.stopAll();
    }
  }, 60_000).unref();

  const startSession = (c: Context) => {
    const t = randomToken();
    sessions.set(t, Date.now() + SESSION_MS);
    setCookie(c, SESSION_COOKIE, t, { httpOnly: true, sameSite: "Lax", path: "/", secure: c.req.header("x-forwarded-proto") === "https" || c.req.url.startsWith("https:") });
  };

  /** Writes an instance audit row; a failed write is logged, never thrown into the request that made it. */
  const audit = async (c: Context, action: string, target?: string, detail?: unknown, tenant?: string) =>
    control.audit({ tenant, actor: requestActor(c)?.name ?? "user", action, target, detail, ip: clientIp(c) }).catch((e) => console.error("[audit]", (e as Error).message));

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as any);
    console.error(err);
    return c.json({ error: `${err.name}: ${err.message}` }, 500);
  });

  // Every request, by method, route pattern (never the raw path: no ids or names) and status.
  const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
  app.use("*", async (c, next) => {
    await next();
    // The first matched route that isn't middleware (app.use) is the one that answered.
    const route = matchedRoutes(c).find((r) => r.method !== "ALL")?.path ?? "unmatched";
    metrics.onHttp(METHODS.has(c.req.method) ? c.req.method : "OTHER", route, c.res.status);
  });

  healthRoutes(app, { metrics, ready: d.ready, hosts, publicPort: o.publicPort });

  app.use("*", async (c, next) => {
    // Git host webhooks come from the host's servers, on whatever public name points here.
    // They carry no X-Corev; the tenant worker verifies each one's signature instead.
    // c.req.path is what the router matches; the URL's own path still has its escapes.
    const pathname = c.req.path;
    if (c.req.method === "POST" && pathname.startsWith("/hooks/")) return next();
    const host = c.req.header("host") ?? "";
    if (!hosts.has(host)) return c.json({ error: `open corev at http://corev.localhost:${o.publicPort}` }, 403);
    // MCP clients and OAuth: bearer tokens, not the page's cookie, so no X-Corev (src/integrations/main-routes.ts).
    const machine = MACHINE_PATHS.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") || p.endsWith("-") ? p : `${p}/`));
    if (!machine && c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("x-corev") !== "1") {
      return c.json({ error: "requests must come from the corev page" }, 403);
    }
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    await next();
  });

  // Everything under /api needs an unlocked vault and an actor: in Personal, the person at
  // this computer (after the passphrase, when one is set); in Enterprise, a signed-in member
  // or an API token. Sign-in routes (/api/auth/*) are open.
  const open = new Set(["/api/meta", "/api/vault/unlock"]);
  app.use("/api/*", async (c, next) => {
    const path = c.req.path;
    if (ent) {
      const a = await ent.actorOf(c);
      if (a) setActor(c, a);
      if (open.has(path) || path.startsWith("/api/auth/") || path === "/api/github/app/callback") return next();
      if (vault.locked) throw new HttpError(423, "corev is locked");
      if (!a) throw new HttpError(401, "sign in first");
      return next();
    }
    setActor(c, PERSONAL_ACTOR);
    if (open.has(path) || path === "/api/github/app/callback") return next();
    if (vault.hasPassphrase && !sessionOk(c)) throw new HttpError(401, "unlock corev first");
    if (vault.locked) throw new HttpError(423, "corev is locked: unlock it with your passphrase");
    return next();
  });

  // Instance settings, and the vault's lock and passphrase, are for instance admins only. Matched by
  // the router, like the routes it guards, so no spelling of a path reaches one without the other.
  for (const area of ["/api/instance/*", "/api/vault/*"]) {
    app.use(area, async (c, next) => {
      if (ent && !open.has(c.req.path) && !requestActor(c)?.instance_admin) throw new HttpError(403, "only instance admins can change the instance");
      return next();
    });
  }

  // A workspace route needs membership of that workspace (org). Non-members get 404, so
  // org ids can't be probed.
  app.use("/api/w/:ws/*", async (c, next) => {
    setTenantActor(c, await scopedActor(c));
    return next();
  });
  app.use("/api/w/:ws", async (c, next) => {
    setTenantActor(c, await scopedActor(c));
    return next();
  });
  const scopedActor = (c: Context) => actorIn(c, c.req.param("ws") ?? "");
  async function actorIn(c: Context, id: string): Promise<Actor> {
    if (!ent) return PERSONAL_ACTOR;
    const a = requestActor(c);
    const s = a && (await control.tenant(id)) ? await ent.inTenant(a, id, { ip: clientIp(c) }) : null;
    if (!s) throw new HttpError(404, `no ${TENANT_WORD} "${id}"`);
    return s;
  }

  // ---------------------------------------------------------------- instance

  app.get("/api/meta", async (c) => {
    const me = requestActor(c);
    const signedIn = ent ? !!me : !vault.hasPassphrase || sessionOk(c);
    // Enterprise: only the orgs this person belongs to.
    const mine = ext && me ? new Set(me.kind === "user" ? await ext.userTenants(control, me.id) : (me.teams ?? []).flatMap((t) => (t.startsWith("tenant:") ? [t.slice(7)] : []))) : null;
    // Orgs whose IP allowlist or required provider keeps this session out are listed apart (src/enterprise/signin/routes.ts).
    const signin = ext && me ? await ext.signInMeta(control, c, me) : null;
    for (const b of signin?.blocked_orgs ?? []) mine?.delete(b.id);
    return c.json({
      version: VERSION,
      edition: EDITION,
      copyright: COPYRIGHT,
      site_url: SITE_URL,
      tenant_word: TENANT_WORD,
      config_dir: signedIn && (!ent || me?.instance_admin) ? paths.dir : null,
      me: ent && me ? { id: me.id, name: me.name, email: me.email ?? null, kind: me.kind, instance_admin: !!me.instance_admin, ...signin } : null,
      setup_needed: ext ? await ext.setupNeeded(control) : false,
      vault: { mode: vault.mode, locked: vault.locked, passphrase: vault.hasPassphrase, signed_in: signedIn },
      anthropic_models: ANTHROPIC_MODELS,
      efforts: EFFORTS,
      workspaces: signedIn && !vault.locked ? (await control.tenants()).filter((t) => !mine || mine.has(t.id)).map((t) => ({ id: t.id, name: t.name, host_credentials: t.host_credentials })) : [],
    });
  });

  app.post("/api/vault/unlock", async (c) => {
    const now = Date.now();
    const who = lockoutKey(clientIp(c));
    const mine = (failures.get(who) ?? []).filter((t) => t >= now - 600_000);
    allFailures = allFailures.filter((t) => t >= now - 600_000);
    if (mine.length >= PER_ADDRESS || allFailures.length >= ALL_ADDRESSES) throw new HttpError(429, "too many wrong passphrases: wait a few minutes");
    const { passphrase } = await c.req.json<{ passphrase?: string }>();
    if (vault.hasPassphrase && !vault.unlock(String(passphrase ?? ""))) {
      failures.delete(who);
      failures.set(who, [...mine, now]);
      allFailures.push(now);
      // Bounded: the oldest addresses go first.
      if (failures.size > 10_000) failures.delete(failures.keys().next().value!);
      await audit(c, "vault.unlock_failed");
      throw new HttpError(403, "wrong passphrase");
    }
    startSession(c);
    await ensureDefaultTenant(control, vault);
    await audit(c, "vault.unlocked");
    return c.json({ ok: true });
  });

  app.post("/api/vault/lock", async (c) => {
    const t = getCookie(c, SESSION_COOKIE);
    if (t) sessions.delete(t);
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    if (vault.hasPassphrase) {
      sessions.clear();
      vault.lock();
      await sup.stopAll();
    }
    await audit(c, "vault.locked");
    return c.json({ ok: true });
  });

  app.post("/api/vault/passphrase", async (c) => {
    const { next, current } = await c.req.json<{ next?: string; current?: string }>();
    await vault.setPassphrase(String(next ?? ""), current === undefined ? undefined : String(current));
    // Other browsers must unlock; this one just proved it knows the passphrase.
    sessions.clear();
    startSession(c);
    await audit(c, "vault.passphrase_set");
    return c.json({ ok: true });
  });

  app.delete("/api/vault/passphrase", async (c) => {
    const { current } = await c.req.json<{ current?: string }>();
    await vault.removePassphrase(String(current ?? ""));
    sessions.clear();
    await audit(c, "vault.passphrase_removed");
    return c.json({ ok: true });
  });

  app.get("/api/instance/capacity", (c) => c.json({ ...capacity.all(), usage: capacity.stats(), workers_alive: sup.status() }));

  app.patch("/api/instance/capacity", async (c) => {
    const b = await c.req.json<Partial<Record<CapacityKind, number>>>();
    for (const k of CAPACITY_KINDS) if (b[k] !== undefined) await capacity.set(k, b[k], "user");
    await audit(c, "capacity.set", undefined, b);
    return c.json(capacity.all());
  });

  app.get("/api/instance/policy", async (c) => c.json({ entries: await control.policyLayer("instance"), resolved: resolveAll([{ name: "instance", entries: await control.policyLayer("instance") }]), settings: SETTINGS }));

  app.put("/api/instance/policy/:key", async (c) => {
    const key = c.req.param("key");
    if (key.startsWith("capacity.")) throw new HttpError(400, "set capacity in /api/instance/capacity");
    const b = await c.req.json<{ value: unknown; locked?: boolean }>();
    if (b.value === null) await control.setPolicy("instance", "", key, null);
    else await control.setPolicy("instance", "", key, { value: checkWrite([], "instance", key, b.value), locked: !!b.locked }, "user");
    await audit(c, "policy.set", `instance:${key}`, b);
    return c.json({ ok: true });
  });

  app.get("/api/instance/audit", async (c) => c.json(await control.auditLog(Math.min(Number(c.req.query("limit")) || 200, 1000))));

  // ---------------------------------------------------------------- workspaces

  const tenantOf = async (c: Context) => {
    const id = c.req.param("ws") ?? "";
    if (!await control.tenant(id)) throw new HttpError(404, `no ${TENANT_WORD} "${id}"`);
    return id;
  };
  /**
   * Calls the tenant worker as the request's actor. The method's rule (src/auth/methods.ts) is
   * checked here; the worker gets the actor as `who` for repo-scoped checks.
   */
  const call = async <T = unknown>(c: Context, method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> => {
    const id = await tenantOf(c);
    const who = tenantActor(c) ?? (await scopedActor(c));
    const rule = METHOD_PERMS[method];
    if (ent) {
      if (!rule || rule === "webhook") throw new HttpError(403, "not allowed");
      if (rule !== "member") requirePerm(who, rule);
    }
    return sup.call<T>(id, method, { ...params, actor: who.kind === "personal" ? "user" : who.name, who }, timeoutMs);
  };
  /** For main-process routes that act on a workspace without a worker call. */
  const need = async (c: Context, perm: Parameters<typeof requirePerm>[1]) => requirePerm(tenantActor(c) ?? (await scopedActor(c)), perm);
  const withControl = async (id: string, w: any) => {
    const t = await control.tenant(id);
    if (!t) throw new HttpError(404, `no ${TENANT_WORD} "${id}"`);
    return { ...w, name: t.name, host_credentials: t.host_credentials };
  };

  /** A git host webhook for one workspace. The worker checks the signature, dedupes and acts (src/api/triggers.ts). */
  app.post("/hooks/:ws/:provider", async (c) => {
    const ws = await tenantOf(c);
    if (vault.locked) return c.json({ error: "corev is locked" }, 503);
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > 1024 * 1024) return c.json({ error: "payload too large" }, 413);
    const body = await c.req.text();
    if (body.length > 1024 * 1024) return c.json({ error: "payload too large" }, 413);
    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    const r = await sup.call<{ status?: number; outcome: string }>(ws, "triggers.webhook", { provider: c.req.param("provider"), headers, body, actor: "webhook" }, 15_000);
    return c.json({ outcome: r.outcome }, (r.status ?? 202) as 200 | 202);
  });

  // Enterprise-only routes (sign-in, members, teams, invites, tokens): src/enterprise/routes.ts.
  if (ext && ent) for (const r of ext.routes) r(app, { control, vault, sup, auth: ent, audit, need });
  // M7 (both editions): chat account linking, chat app webhooks, corev's MCP server.
  for (const r of INTEGRATION_ROUTES) r(app, { control, vault, sup, auth: ent ?? null, audit, need });

  app.post("/api/workspaces", async (c) => {
    if (ent && !requestActor(c)?.instance_admin) throw new HttpError(403, "only instance admins can create organizations");
    const { name } = await c.req.json<{ name?: string }>();
    const id = await createTenant(control, vault, String(name ?? ""));
    await audit(c, "tenant.created", id, undefined, id);
    return c.json(await withControl(id, await sup.call(id, "settings.get")), 201);
  });

  app.get("/api/w/:ws", async (c) => c.json(await withControl(await tenantOf(c), await call(c, "settings.get"))));

  app.patch("/api/w/:ws", async (c) => {
    const id = await tenantOf(c);
    await need(c, "org.manage");
    const b = await c.req.json<any>();
    if (typeof b.name === "string" && b.name.trim()) await control.updateTenant(id, { name: b.name.trim().slice(0, 40) });
    if (typeof b.host_credentials === "boolean") {
      if (EDITION !== "personal" && b.host_credentials) throw new HttpError(400, "organizations can't use the server's own logins");
      await control.updateTenant(id, { host_credentials: b.host_credentials });
      await audit(c, "tenant.host_credentials", id, { on: b.host_credentials }, id);
      await sup.stop(id); // its next start gets the new environment
    }
    return c.json(await withControl(id, await call(c, "settings.patch", { patch: b })));
  });

  app.delete("/api/w/:ws", async (c) => {
    const id = await tenantOf(c);
    await need(c, "org.manage");
    if (EDITION === "personal" && (await control.tenants()).length < 2) throw new HttpError(400, "keep at least one workspace");
    await sup.stop(id);
    await deleteTenant(control, id);
    await audit(c, "tenant.deleted", id, undefined, id);
    return c.json({ ok: true });
  });

  app.get("/api/w/:ws/identity", async (c) => c.json(await call(c, "identity")));
  app.get("/api/w/:ws/lists", async (c) => c.json(await call(c, "lists")));
  app.get("/api/w/:ws/list/:provider/:list", async (c) => c.json(await call(c, "list", { provider: c.req.param("provider"), list: c.req.param("list") })));

  /** Looks a change up without reviewing it (for building bundles). */
  app.post("/api/w/:ws/preview", async (c) => c.json(await call(c, "preview", { ref: (await c.req.json<any>()).ref })));

  app.post("/api/w/:ws/local", async (c) => c.json(await withControl(await tenantOf(c), await call(c, "local.add", { path: (await c.req.json<any>()).path }))));

  app.get("/api/w/:ws/policy", async (c) => c.json(await call(c, "policy.resolved", { repo: c.req.query("repo") })));
  app.get("/api/w/:ws/policy/:layer", async (c) => c.json(await call(c, "policy.layer", { layer: c.req.param("layer"), scope: c.req.query("scope") })));
  app.put("/api/w/:ws/policy", async (c) => c.json(await call(c, "policy.set", await c.req.json<any>())));
  app.get("/api/w/:ws/audit", async (c) => c.json(await call(c, "audit.list", { limit: c.req.query("limit") })));

  /** Live updates for one tenant: review progress, worker restarts. */
  app.get("/api/w/:ws/events", async (c) => {
    const id = await tenantOf(c);
    await need(c, "review.view");
    let who: Actor | null = tenantActor(c) ?? (await scopedActor(c));
    let checked = Date.now();
    // The stream outlives the request that opened it: a session that ended, an account turned off or a role
    // that changed since counts here too.
    const recheck = async (maxAge: number) => {
      if (!ent || !who || Date.now() - checked < maxAge) return;
      checked = Date.now();
      const a = await ent.actorOf(c, { quiet: true });
      const s = a && (await ent.inTenant(a, id, { ip: clientIp(c) }));
      who = s && can(s, "review.view") ? s : null;
    };
    return streamSSE(c, async (stream) => {
      let end!: () => void;
      const ended = new Promise<void>((r) => (end = r));
      const send = (e: { name: string; data: unknown }) => {
        if (!who) return;
        // Someone's private review: their own sign-in, and nobody else (src/review.ts tell).
        if (e.name === "private") {
          const mine = e.data as { to: string; name: string; data: unknown };
          if (who.kind !== "user" || who.id !== mine.to) return;
          e = { name: mine.name, data: mine.data };
        }
        // Reviews of repos outside the member's teams don't reach them: review events name their repos (src/review.ts).
        const repos = (e.data as { repos?: unknown } | null)?.repos;
        if (ent && who.repos && Array.isArray(repos) && !repos.every((r) => can(who, "review.view", String(r)))) return;
        // A team's or member's budget warning reaches only the people that budget counts (src/review.ts checkLimits).
        if (ent && e.name === "limit.warning" && !budgetReaches(who, e.data)) return;
        void stream.writeSSE({ event: e.name, data: JSON.stringify(e.data) });
      };
      // One at a time, so events stay in order while the reader is checked again.
      let queue: Promise<void> = Promise.resolve();
      const check = (maxAge: number, e?: { name: string; data: unknown }) =>
        (queue = queue
          .then(() => recheck(maxAge))
          .then(() => (who ? e && send(e) : end()))
          // Can't tell who is reading: they may connect again.
          .catch(() => {
            who = null;
            end();
          }));
      const onEvent = (e: { tenant: string; name: string; data: unknown }) => {
        if (e.tenant === id) void check(ACCESS_CHECK_MS, e);
      };
      // Somebody's access just ended (src/enterprise/instance/users.ts).
      const onAccess = () => void check(0);
      sup.events.on("event", onEvent);
      sup.events.on("access", onAccess);
      stream.onAbort(() => {
        sup.events.off("event", onEvent);
        sup.events.off("access", onAccess);
        end();
      });
      while (!stream.aborted && who) {
        await stream.writeSSE({ event: "ping", data: "{}" });
        await Promise.race([stream.sleep(25_000), ended]);
        if (!stream.aborted) await check(ACCESS_CHECK_MS);
      }
      sup.events.off("event", onEvent);
      sup.events.off("access", onAccess);
    });
  });

  // ---------------------------------------------------------------- reviews

  app.get("/api/w/:ws/reviews", async (c) => c.json(await call(c, "reviews.list")));
  app.post("/api/w/:ws/reviews", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await call(c, "reviews.start", { refs: b.refs, options: b.options }), 202);
  });
  app.post("/api/w/:ws/reviews/estimate", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await call(c, "reviews.estimate", { refs: b.refs, options: b.options }, 120_000));
  });
  app.put("/api/w/:ws/reviews/:id/findings/:finding", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await call(c, "reviews.finding", { id: c.req.param("id"), finding: c.req.param("finding"), state: b.state, reason: b.reason }));
  });
  app.post("/api/w/:ws/reviews/:id/description/post", async (c) => c.json(await call(c, "reviews.description.post", { id: c.req.param("id"), ...(await c.req.json<any>()) }, 120_000)));
  app.post("/api/w/:ws/reviews/:id/description/apply", async (c) => c.json(await call(c, "reviews.description.apply", { id: c.req.param("id"), ...(await c.req.json<any>()) }, 120_000)));

  app.get("/api/w/:ws/repos/setup", async (c) => c.json(await call(c, "repos.setup", { ref: c.req.query("ref"), detect: false }, 120_000)));
  app.post("/api/w/:ws/repos/setup/detect", async (c) => c.json(await call(c, "repos.setup", { ref: (await c.req.json<any>()).ref, detect: true }, 120_000)));
  app.post("/api/w/:ws/repos/setup/accept", async (c) => c.json(await call(c, "repos.setup.accept", await c.req.json<any>(), 120_000)));
  app.put("/api/w/:ws/repos/setup", async (c) => c.json(await call(c, "repos.setup.edit", await c.req.json<any>(), 120_000)));

  app.get("/api/w/:ws/memory", async (c) => c.json(await call(c, "memory.list", { scope: c.req.query("scope") })));
  app.post("/api/w/:ws/memory/tabs", async (c) => c.json(await call(c, "memory.tab.create", await c.req.json<any>()), 201));
  app.patch("/api/w/:ws/memory/tabs/:id", async (c) => c.json(await call(c, "memory.tab.rename", { id: c.req.param("id"), name: (await c.req.json<any>()).name })));
  app.put("/api/w/:ws/memory/tabs/order", async (c) => c.json(await call(c, "memory.tab.reorder", await c.req.json<any>())));
  app.delete("/api/w/:ws/memory/tabs/:id", async (c) => c.json(await call(c, "memory.tab.delete", { id: c.req.param("id"), withEntries: c.req.query("entries") === "1" })));
  app.post("/api/w/:ws/memory/entries", async (c) => c.json(await call(c, "memory.entry.create", { entry: await c.req.json<any>() }), 201));
  app.patch("/api/w/:ws/memory/entries/:id", async (c) => c.json(await call(c, "memory.entry.update", { id: c.req.param("id"), patch: await c.req.json<any>() })));
  app.delete("/api/w/:ws/memory/entries/:id", async (c) => c.json(await call(c, "memory.entry.delete", { id: c.req.param("id") })));
  app.post("/api/w/:ws/memory/proposals/:id/approve", async (c) => c.json(await call(c, "memory.proposal.approve", { id: c.req.param("id"), edits: await c.req.json<any>().catch(() => ({})) })));
  app.post("/api/w/:ws/memory/proposals/:id/dismiss", async (c) => c.json(await call(c, "memory.proposal.dismiss", { id: c.req.param("id"), reason: (await c.req.json<any>().catch(() => ({}))).reason })));
  app.get("/api/w/:ws/memory/export", async (c) => c.json(await call(c, "memory.export", { scopes: c.req.queries("scope") })));
  app.post("/api/w/:ws/memory/import/preview", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await call(c, "memory.import.preview", { data: b.data, overwrite: b.overwrite }));
  });
  app.post("/api/w/:ws/memory/import", async (c) => {
    const b = await c.req.json<any>();
    return c.json(await call(c, "memory.import", { data: b.data, overwrite: b.overwrite }));
  });

  app.post("/api/w/:ws/reviews/:id/cancel", async (c) => c.json(await call(c, "reviews.cancel", { id: c.req.param("id") })));

  app.get("/api/w/:ws/usage", async (c) => c.json(await call(c, "usage.now")));
  app.get("/api/w/:ws/agents", async (c) => c.json(await call(c, "agents.list")));
  app.put("/api/w/:ws/agents/:id", async (c) => c.json(await call(c, "agents.save", { agent: { ...(await c.req.json<any>()), id: c.req.param("id") } })));
  app.delete("/api/w/:ws/agents/:id", async (c) => c.json(await call(c, "agents.delete", { id: c.req.param("id") })));
  app.get("/api/w/:ws/agents/:id/history", async (c) => c.json(await call(c, "agents.history", { id: c.req.param("id"), ...c.req.query() })));
  app.put("/api/w/:ws/groups/:id", async (c) => c.json(await call(c, "groups.save", { group: { ...(await c.req.json<any>()), id: c.req.param("id") } })));
  app.delete("/api/w/:ws/groups/:id", async (c) => c.json(await call(c, "groups.delete", { id: c.req.param("id") })));

  app.get("/api/w/:ws/connectors", async (c) => c.json(await call(c, "connectors.list")));
  app.put("/api/w/:ws/connectors/:id", async (c) => c.json(await call(c, "connectors.save", { connector: { ...(await c.req.json<any>()), id: c.req.param("id") } })));
  app.delete("/api/w/:ws/connectors/:id", async (c) => c.json(await call(c, "connectors.delete", { id: c.req.param("id") })));
  app.post("/api/w/:ws/connectors/:id/test", async (c) => c.json(await call(c, "connectors.test", { id: c.req.param("id") }, 60_000)));
  app.get("/api/w/:ws/connectors/:id/models", async (c) => c.json(await call(c, "connectors.models", { id: c.req.param("id") }, 60_000)));
  app.post("/api/w/:ws/connectors/:id/probe", async (c) => c.json(await call(c, "connectors.probe", { id: c.req.param("id"), model: (await c.req.json<any>()).model }, 60_000)));
  app.get("/api/w/:ws/connectors/:id/prices", async (c) => c.json(await call(c, "prices.check", { id: c.req.param("id") }, 60_000)));
  app.put("/api/w/:ws/connectors/:id/prices", async (c) => c.json(await call(c, "prices.set", { id: c.req.param("id"), rows: (await c.req.json<any>()).rows })));
  app.get("/api/w/:ws/prices", async (c) => c.json(await call(c, "prices.entries")));
  app.post("/api/w/:ws/prices/refresh", async (c) => c.json(await call(c, "prices.refresh", {}, 60_000)));
  app.get("/api/w/:ws/reviews/:id", async (c) => c.json(await call(c, "reviews.get", { id: c.req.param("id") })));
  app.get("/api/w/:ws/reviews/:id/markdown", async (c) => c.text(await call<string>(c, "reviews.markdown", { id: c.req.param("id") })));
  app.delete("/api/w/:ws/reviews/:id", async (c) => c.json(await call(c, "reviews.delete", { id: c.req.param("id") })));
  app.post("/api/w/:ws/reviews/:id/post-as-me", async (c) => c.json(await call(c, "reviews.post_as_me", { id: c.req.param("id"), ...(await c.req.json<any>()) }, 600_000)));
  app.post("/api/w/:ws/reviews/:id/post", async (c) => c.json(await call(c, "reviews.post", { id: c.req.param("id"), ...(await c.req.json<any>()) }, 600_000)));

  // ---------------------------------------------------------------- GitHub App (bring your own)

  app.post("/api/w/:ws/github/app/manifest", async (c) => {
    const { org, enforce } = await c.req.json<any>();
    return c.json(await call(c, "github.manifest", { org, enforce: enforce === true, origin: await pageOrigin(control, c) }));
  });

  app.get("/api/github/app/callback", async (c) => {
    // The state starts with the tenant id (see appManifest); that tenant's worker checks the rest.
    const state = c.req.query("state") ?? "";
    const id = state.split(".")[0];
    if (!await control.tenant(id)) throw new HttpError(400, "this GitHub App setup link expired: start again from Settings");
    if (vault.locked) throw new HttpError(423, "unlock corev, then start the GitHub App setup again");
    const { ws, install_url } = await sup.call<{ ws: string; install_url: string }>(id, "github.finish", { code: c.req.query("code") ?? "", state });
    await control.audit({ tenant: id, actor: requestActor(c)?.name ?? "user", action: "github_app.created" });
    return c.redirect(install_url || `/w/${encodeURIComponent(ws)}/git-hosts?app=created`);
  });

  app.post("/api/w/:ws/me/git-accounts/github/connect", async (c) => c.json(await call(c, "accounts.github.connect", { origin: await pageOrigin(control, c) })));

  // A person connected their own GitHub account (src/accounts/): GitHub sends their browser back here. The
  // worker checks that they are the one who started; it opened in a tab of its own, so it ends on their page.
  app.get("/api/github/user/callback", async (c) => {
    const state = c.req.query("state") ?? "";
    const id = state.split(".")[0]!;
    if (!(await control.tenant(id))) throw new HttpError(400, "this link expired: connect again");
    const who = await actorIn(c, id);
    if (ent) requirePerm(who, "review.act");
    let end = "connected";
    await sup.call(id, "accounts.github.finish", { state, code: c.req.query("code") ?? "", error: c.req.query("error") ?? "", actor: who.name, who }, 60_000).catch((e) => {
      // A code, never text: anyone can send someone this address.
      const status = e instanceof HttpError ? e.status : 500;
      end = c.req.query("error") === "access_denied" ? "denied" : status === 403 ? "not-yours" : status === 409 ? "app" : status === 400 ? "again" : "github";
      console.error("[accounts] connecting:", (e as Error).message);
    });
    const q = end === "connected" ? "github=connected" : `github=failed&why=${end}`;
    return c.redirect(`/w/${encodeURIComponent(id)}/git-accounts?${q}`);
  });

  app.delete("/api/w/:ws/github/app", async (c) => c.json(await withControl(await tenantOf(c), await call(c, "github.remove"))));
  app.get("/api/w/:ws/github/app/installations", async (c) => c.json(await call(c, "github.installations", {}, 60_000)));
  app.put("/api/w/:ws/github/app/repos", async (c) => c.json(await call(c, "github.pick", { repos: (await c.req.json<any>()).repos }, 60_000)));

  // A workspace's own gh login (`gh auth login --web` in its sandbox home), and logout.
  app.get("/api/w/:ws/github/gh-login", async (c) => c.json(await call(c, "github.login.state")));
  app.post("/api/w/:ws/github/gh-login", async (c) => c.json(await call(c, "github.login.start", {}, 30_000)));
  app.delete("/api/w/:ws/github/gh-login", async (c) => c.json(await call(c, "github.login.cancel")));
  app.post("/api/w/:ws/github/gh-logout", async (c) => c.json(await call(c, "github.logout", {}, 30_000)));

  // ---------------------------------------------------------------- the page

  // System page: info, database, maintenance and drain (src/api/system.ts).
  systemRoutes(app, { control, sup, metrics, audit, kube: d.kube === undefined ? Kube.detect() : d.kube });
  updateRoutes(app, d.updates ?? new Updates({ control }), audit);
  for (const area of apiAreas()) area.routes(app, call);

  app.get("*", async (c) => {
    // The raw path on purpose: decoded, "..%5C" would be a step up on Windows.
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
    return c.text("corev's page isn't built: run `bun run build:web` (or use `bun run dev`)", 404);
  });

  return app;
}

/** The lockout bucket for a client address: an IPv6 address by its /64, which one client usually holds whole. */
export function lockoutKey(ip: string | null): string {
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
