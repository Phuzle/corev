import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import type { Context } from "hono";
import { METHOD_PERMS } from "../../auth/methods";
import { type Actor, can, PERSONAL_ACTOR, requirePerm } from "../../auth/rbac";
import { EDITION } from "../../edition";
import { HttpError } from "../../exec";
import { paths } from "../../paths";
import { MCP_DEFAULT_SETTINGS, type McpInfo, type McpSettings, type McpTokenCreated, type McpTokenRow } from "../../shared/mcp";
import type { IntegrationRoutes } from "../main-routes";
import { ACCESS_PREFIX, MCP_SCOPES, oauthActor, oauthRoutes } from "./oauth";
import { ERR, handleMessage } from "./protocol";
import { mcpHandlers } from "./server";
import { TOOL_INFO, type McpCtx } from "./tools";
import { clientAddress, isLoopback, localTokenFile, originOf, sameSecret, secret, sha256, shortId } from "./util";

// corev's MCP server over Streamable HTTP at /mcp (one JSON response per POST; no sessions,
// no server-sent stream, so GET and DELETE answer 405), and how a request proves who it is:
//
//   Enterprise: an org API token (`corev_…`, verified by deps.auth, needs the mcp.use scope) or
//     an OAuth access token from corev's own authorization server (oauth.ts).
//   Personal:   an MCP token made on the MCP page for one workspace (`corevmcp_pt_…`, kept as a
//     hash), or the local token `corev mcp` reads from corev's data folder (`corevmcp_local_…`,
//     new at every start, readable only by this user). Without a passphrase corev answers /mcp
//     from this computer only; with one, a token works from anywhere corev is reachable.
//
// Every call runs as that member, through the worker, with their permissions, repos, limits
// and guardrails; each one lands in the tenant's MCP call log.

const TOKENS_KEY = "mcp.tokens";
const PT_PREFIX = "corevmcp_pt_";
export const LOCAL_PREFIX = "corevmcp_local_";
const MAX_BODY = 1024 * 1024;

interface StoredToken extends McpTokenRow {
  hash: string;
}

interface Caller {
  ws: string;
  who: Actor;
  via: "http" | "stdio" | "oauth";
  client: string | null;
}

type AuthFail = { status: 400 | 401 | 403; message: string; scope?: boolean };

const bearerOf = (c: Context) => c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;

export const registerMcp: IntegrationRoutes = (app, deps) => {
  const { control, vault, sup } = deps;
  const ent = deps.auth;

  // ---- Personal: the local token for `corev mcp`, and tokens made on the page

  let localHash: string | null = null;
  if (!ent) {
    try {
      const token = `${LOCAL_PREFIX}${secret()}`;
      mkdirSync(paths.dir, { recursive: true });
      writeFileSync(localTokenFile(), `${token}\n`, { mode: 0o600 });
      chmodSync(localTokenFile(), 0o600);
      localHash = sha256(token);
    } catch (e) {
      console.error("[mcp] couldn't write the local token:", (e as Error).message);
    }
  }
  const tokens = async () => (await control.getSetting<StoredToken[]>(TOKENS_KEY)) ?? [];
  const publicToken = ({ hash: _h, ...t }: StoredToken): McpTokenRow => t;

  /** A workspace by id or name; with none named, the only one. */
  async function pickWorkspace(asked: string | undefined): Promise<string | AuthFail> {
    const all = await control.tenants();
    if (asked) {
      const hit = all.find((t) => t.id === asked) ?? all.find((t) => t.name.toLowerCase() === asked.toLowerCase());
      return hit ? hit.id : { status: 400, message: `no workspace "${asked}" (workspaces: ${all.map((t) => t.id).join(", ")})` };
    }
    if (all.length === 1) return all[0]!.id;
    return { status: 400, message: `this corev has ${all.length} workspaces: pick one with --workspace=<id> (${all.map((t) => `${t.id} "${t.name}"`).join(", ")})` };
  }

  async function authenticate(c: Context): Promise<Caller | AuthFail> {
    const bearer = bearerOf(c);
    if (!bearer) return { status: 401, message: ent ? "sign in: send an OAuth access token or an org API token with the mcp.use scope" : "send an MCP token: make one in corev under Integrations → MCP" };
    const ip = clientAddress(c);
    if (!ent) {
      // In-process requests (tests) have no address; a real socket always does.
      if (!vault.hasPassphrase && ip && !isLoopback(ip)) return { status: 403, message: "corev answers MCP from this computer only. Set a passphrase in corev to use it from other machines." };
      if (bearer.startsWith(LOCAL_PREFIX)) {
        if (!localHash || !sameSecret(sha256(bearer), localHash)) return { status: 401, message: "this local token is out of date: corev restarted, so start the MCP client again" };
        const ws = await pickWorkspace(c.req.header("x-corev-workspace") || undefined);
        return typeof ws === "string" ? { ws, who: PERSONAL_ACTOR, via: "stdio", client: null } : ws;
      }
      if (bearer.startsWith(PT_PREFIX)) {
        const h = sha256(bearer);
        const all = await tokens();
        const t = all.find((x) => sameSecret(x.hash, h));
        if (!t || !await control.tenant(t.workspace)) return { status: 401, message: "unknown or revoked MCP token" };
        if (!t.last_used || t.last_used < Date.now() - 60_000) await control.setSetting(TOKENS_KEY, all.map((x) => (x.id === t.id ? { ...x, last_used: Date.now() } : x)));
        return { ws: t.workspace, who: PERSONAL_ACTOR, via: c.req.header("x-corev-mcp-transport") === "stdio" ? "stdio" : "http", client: null };
      }
      return { status: 401, message: "unknown MCP token" };
    }
    if (bearer.startsWith(ACCESS_PREFIX)) {
      const r = await oauthActor(deps, bearer, ip);
      if (!r) return { status: 401, message: "the access token is unknown, expired or revoked" };
      return { ws: r.ws, who: r.who, via: "oauth", client: r.client };
    }
    const a = await ent.actorOf(c);
    if (!a || a.kind !== "token") return { status: 401, message: "unknown, expired or revoked token" };
    const ws = (a.teams ?? []).find((t) => t.startsWith("tenant:"))?.slice(7) ?? "";
    const who = ws ? await ent.inTenant(a, ws, { ip }) : null;
    if (!who) return { status: 403, message: "this token can't reach its organization from here" };
    if (!can(who, "mcp.use")) return { status: 403, message: "this token needs the mcp.use scope", scope: true };
    return { ws, who, via: c.req.header("x-corev-mcp-transport") === "stdio" ? "stdio" : "http", client: null };
  }

  const challenge = (c: Context, f: AuthFail) => {
    if (ent) {
      const meta = `${originOf(c)}/.well-known/oauth-protected-resource/mcp`;
      const err = f.scope ? 'error="insufficient_scope", ' : f.status === 401 && bearerOf(c) ? 'error="invalid_token", ' : "";
      c.header("WWW-Authenticate", `Bearer ${err}resource_metadata="${meta}", scope="${f.scope ? "mcp.use" : MCP_SCOPES.join(" ")}"`);
    } else if (f.status === 401) c.header("WWW-Authenticate", 'Bearer realm="corev"');
    return c.json({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: f.message } }, f.status);
  };

  /** A browser page on another site may not talk to /mcp (DNS rebinding, drive-by requests). */
  const originOk = (c: Context) => {
    const o = c.req.header("origin");
    if (!o || o === "null") return !o;
    try {
      return new URL(o).host.toLowerCase() === (c.req.header("host") ?? "").toLowerCase();
    } catch {
      return false;
    }
  };

  function contextFor(c: Context, caller: Caller): McpCtx {
    let settings: Promise<McpSettings> | null = null;
    const call: McpCtx["call"] = (method, params = {}, timeoutMs) => {
      const rule = METHOD_PERMS[method];
      if (!rule || rule === "webhook") throw new HttpError(403, "not allowed");
      if (rule !== "member") requirePerm(caller.who, rule);
      if (vault.locked) throw new HttpError(423, "corev is locked");
      return sup.call(caller.ws, method, { ...params, actor: caller.who.kind === "personal" ? "user" : caller.who.name, who: caller.who }, timeoutMs);
    };
    return {
      ws: caller.ws,
      who: caller.who,
      base: originOf(c),
      call,
      settings: () => (settings ??= vault.locked ? Promise.resolve(MCP_DEFAULT_SETTINGS) : call<McpSettings>("mcp.settings.get")),
    };
  }

  app.post("/mcp", async (c) => {
    if (!originOk(c)) return c.json({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: "requests from web pages on other sites aren't allowed" } }, 403);
    const auth = await authenticate(c);
    if ("status" in auth) return challenge(c, auth);
    if (Number(c.req.header("content-length") ?? 0) > MAX_BODY) return c.json({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: "request too large" } }, 413);
    const text = await c.req.text();
    if (text.length > MAX_BODY) return c.json({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: "request too large" } }, 413);
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      return c.json({ jsonrpc: "2.0", id: null, error: { code: ERR.parse, message: "Parse error" } }, 400);
    }
    const ctx = contextFor(c, auth);
    const fallback = auth.client ?? c.req.header("x-corev-mcp-client")?.slice(0, 80) ?? c.req.header("user-agent")?.slice(0, 80) ?? null;
    const handlers = mcpHandlers(ctx, (e) => {
      if (vault.locked) return;
      sup
        .call(auth.ws, "mcp.log", {
          actor: auth.who.kind === "personal" ? "user" : auth.who.name,
          client: e.client.name ?? fallback,
          tool: e.tool,
          ok: e.ok,
          ms: e.ms,
          detail: { via: auth.via, ...(e.error ? { error: e.error } : {}) },
        })
        .catch((err) => console.error("[mcp] log:", (err as Error).message));
    });
    const h = await handleMessage(msg, handlers, c.req.raw.headers);
    c.header("Cache-Control", "no-store");
    if (!h.response) return c.body(null, 202);
    return c.json(h.response, h.status as 200);
  });

  const notAllowed = (c: Context) => {
    c.header("Allow", "POST");
    return c.json({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: "corev's MCP server takes one POST per message; it has no stream to GET or session to DELETE" } }, 405);
  };
  app.get("/mcp", notAllowed);
  app.delete("/mcp", notAllowed);

  if (ent) oauthRoutes(app, deps);

  // ---- for the MCP page

  app.get("/api/w/:ws/mcp/info", (c) => {
    const info: McpInfo = {
      edition: EDITION,
      endpoint: `${originOf(c)}/mcp`,
      oauth: !!ent,
      scopes: MCP_SCOPES,
      loopback_only: !ent && !vault.hasPassphrase,
      tools: TOOL_INFO,
    };
    return c.json(info);
  });

  const personalOnly = () => {
    if (ent) throw new HttpError(404, "in an organization, use an API token with the mcp.use scope, or sign in with OAuth");
  };

  app.get("/api/w/:ws/mcp/tokens", async (c) => {
    personalOnly();
    return c.json((await tokens()).filter((t) => t.workspace === c.req.param("ws")).map(publicToken));
  });

  app.post("/api/w/:ws/mcp/tokens", async (c) => {
    personalOnly();
    const ws = c.req.param("ws");
    if (!await control.tenant(ws)) throw new HttpError(404, `no workspace "${ws}"`);
    const b = await c.req.json<{ name?: string }>().catch(() => ({}) as { name?: string });
    const name = String(b.name ?? "").trim().slice(0, 80);
    if (!name) throw new HttpError(400, "name the token after the app that uses it");
    const all = await tokens();
    if (all.length >= 100) throw new HttpError(400, "100 MCP tokens is the most: revoke some first");
    const id = shortId();
    const token = `${PT_PREFIX}${id}_${secret()}`;
    const row: StoredToken = { id, name, prefix: `${PT_PREFIX}${id}`, workspace: ws, created_at: Date.now(), last_used: null, hash: sha256(token) };
    await control.setSetting(TOKENS_KEY, [...all, row]);
    deps.audit(c, "mcp.token.created", row.prefix, { name }, ws);
    const out: McpTokenCreated = { ...publicToken(row), token };
    return c.json(out, 201);
  });

  app.delete("/api/w/:ws/mcp/tokens/:id", async (c) => {
    personalOnly();
    const all = await tokens();
    const t = all.find((x) => x.id === c.req.param("id") && x.workspace === c.req.param("ws"));
    if (!t) throw new HttpError(404, "no such token");
    await control.setSetting(TOKENS_KEY, all.filter((x) => x.id !== t.id));
    deps.audit(c, "mcp.token.revoked", t.prefix, { name: t.name }, t.workspace);
    return c.json({ ok: true });
  });

};
