import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { seed } from "../../src/dev/seed";
import { makeBridge } from "../../src/integrations/mcp/stdio";
import { DATA_NOTE } from "../../src/integrations/mcp/tools";
import { localTokenFile } from "../../src/integrations/mcp/util";
import { createApp } from "../../src/server";
import { TenantStore } from "../../src/store/tenant";
import { HOST, MAIN, tempHome, testInstance, W } from "../helpers";
import { CLIENT, MODERN, rpc, tool } from "./mcp-helpers";

// corev's MCP server in the Personal edition: the protocol in both eras over HTTP, the tools,
// resources and prompts against the demo workspace (through real workers), MCP tokens, the
// loopback rule, the posting switches, the call log, and `corev mcp` over stdio.

const DEMO1 = "20261201-100000-demo1";
const SQLI = "f0-src/routes/orders.ts-13";

let home: ReturnType<typeof tempHome>;
let inst: Awaited<ReturnType<typeof testInstance>>;
let ws = "";
let token = "";

const api = async (method: string, path: string, body?: unknown) => {
  const r = await inst.app.request(path, { method, headers: method === "GET" ? HOST : W, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = text;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, body: json, text };
};

beforeAll(async () => {
  home = tempHome("corev-mcp-");
  inst = await testInstance({ workers: 2 });
  ws = await seed(inst.control, inst.vault);
  const r = await api("POST", `/api/w/${ws}/mcp/tokens`, { name: "Claude Code" });
  expect(r.status).toBe(201);
  token = r.body.token;
});

afterAll(async () => {
  await inst.close();
  home.done();
});

describe("auth and transport", () => {
  test("no token, a wrong token, a cross-site page: refused", async () => {
    let r = await rpc(inst.app, "server/discover");
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain("Bearer");
    expect(r.body.error.message).toContain("Integrations → MCP");
    r = await rpc(inst.app, "server/discover", {}, { token: `corevmcp_pt_abc_${"x".repeat(43)}` });
    expect(r.status).toBe(401);
    r = await rpc(inst.app, "server/discover", {}, { token, headers: { origin: "https://evil.example" } });
    expect(r.status).toBe(403);
    // The same host as the page is fine.
    r = await rpc(inst.app, "server/discover", {}, { token, headers: { origin: `http://${HOST.host}` } });
    expect(r.status).toBe(200);
  });

  test("GET and DELETE have nothing to offer (no stream, no sessions)", async () => {
    for (const method of ["GET", "DELETE"]) {
      const r = await inst.app.request("/mcp", { method, headers: { ...HOST, authorization: `Bearer ${token}` } });
      expect(r.status).toBe(405);
      expect(r.headers.get("allow")).toBe("POST");
    }
  });

  test("without a passphrase, only this computer may connect", async () => {
    const away = { requestIP: () => ({ address: "10.1.2.3" }) };
    const here = { requestIP: () => ({ address: "::ffff:127.0.0.1" }) };
    expect((await rpc(inst.app, "server/discover", {}, { token, env: away })).status).toBe(403);
    expect((await rpc(inst.app, "server/discover", {}, { token, env: here })).status).toBe(200);
  });

  test("MCP tokens: shown once, kept as a hash, listed by prefix, revocable", async () => {
    const made = await api("POST", `/api/w/${ws}/mcp/tokens`, { name: "Cursor" });
    expect(made.body.token).toMatch(/^corevmcp_pt_[a-f0-9]{12}_[A-Za-z0-9_-]{43}$/);
    const stored = JSON.stringify(await inst.control.getSetting("mcp.tokens"));
    expect(stored).not.toContain(made.body.token);
    const list = await api("GET", `/api/w/${ws}/mcp/tokens`);
    expect(list.body.map((t: any) => t.name)).toEqual(["Claude Code", "Cursor"]);
    expect(list.text).not.toContain(made.body.token);
    expect((await rpc(inst.app, "tools/list", {}, { token: made.body.token })).status).toBe(200);
    expect((await api("DELETE", `/api/w/${ws}/mcp/tokens/${made.body.id}`)).status).toBe(200);
    expect((await rpc(inst.app, "tools/list", {}, { token: made.body.token })).status).toBe(401);
    expect((await api("POST", `/api/w/${ws}/mcp/tokens`, { name: " " })).status).toBe(400);
  });
});

describe("protocol", () => {
  test("legacy initialize: the client's version when corev speaks it, no session id", async () => {
    let r = await rpc(inst.app, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: CLIENT }, { token, legacy: true });
    expect(r.status).toBe(200);
    expect(r.body.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "corev" }, capabilities: { tools: {}, resources: {}, prompts: {} } });
    expect(r.body.result.instructions).toContain("review_pr");
    expect(r.headers.get("mcp-session-id")).toBeNull();
    r = await rpc(inst.app, "initialize", { protocolVersion: "1999-01-01", capabilities: {} }, { token, legacy: true });
    expect(r.body.result.protocolVersion).toBe("2025-11-25");
    // The initialized notification: accepted, nothing to say.
    r = await rpc(inst.app, "notifications/initialized", {}, { token, legacy: true, id: null });
    expect(r.status).toBe(202);
    expect(r.text).toBe("");
    r = await rpc(inst.app, "ping", {}, { token, legacy: true });
    expect(r.body.result).toEqual({});
  });

  test("modern discover: versions, capabilities, cache hints and server info", async () => {
    const r = await rpc(inst.app, "server/discover", {}, { token });
    expect(r.status).toBe(200);
    expect(r.body.result).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining([MODERN, "2025-11-25"]), capabilities: { tools: {} }, cacheScope: "private" });
    expect(r.body.result.ttlMs).toBeGreaterThan(0);
    expect(r.body.result._meta["io.modelcontextprotocol/serverInfo"].name).toBe("corev");
  });

  test("modern requests: the headers must mirror the body; versions and _meta are checked", async () => {
    let r = await rpc(inst.app, "tools/list", {}, { token, noRoutingHeaders: true });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(-32020);
    r = await rpc(inst.app, "tools/call", { name: "usage", arguments: {} }, { token, headers: { "mcp-name": "queue" } });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toContain("Mcp-Name");
    // A non-ASCII name travels in the base64 sentinel.
    r = await rpc(inst.app, "prompts/get", { name: "explain_review", arguments: { review_id: DEMO1 } }, { token, headers: { "mcp-name": `=?base64?${Buffer.from("explain_review").toString("base64")}?=` } });
    expect(r.status).toBe(200);
    r = await rpc(inst.app, "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2030-01-01" } }, { token, headers: { "mcp-protocol-version": "2030-01-01" } });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: -32022, data: { requested: "2030-01-01", supported: expect.arrayContaining([MODERN]) } });
    r = await rpc(inst.app, "tools/list", { _meta: { "io.modelcontextprotocol/clientCapabilities": null } }, { token });
    expect(r.body.error.code).toBe(-32602);
    r = await rpc(inst.app, "nope/nothing", {}, { token });
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe(-32601);
    // Not JSON at all.
    const bad = await inst.app.request("/mcp", { method: "POST", headers: { ...HOST, authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: number } }).error.code).toBe(-32700);
  });
});

describe("tools", () => {
  test("tools/list: the whole set minus the posting tools, each with an object schema", async () => {
    const r = await rpc(inst.app, "tools/list", {}, { token });
    const names = r.body.result.tools.map((t: any) => t.name);
    expect(names).toEqual(expect.arrayContaining(["review_pr", "estimate_review", "get_review", "list_reviews", "review_status", "cancel_review", "rerun_review", "list_findings", "get_finding", "set_finding_state", "explain_finding", "search_memory", "propose_memory", "list_skills", "get_skill", "list_agents", "get_repo_setup", "usage", "limits", "queue"]));
    expect(names).not.toContain("post_review");
    expect(names).not.toContain("apply_description");
    for (const t of r.body.result.tools) expect(t.inputSchema.type).toBe("object");
    expect(r.body.result.tools.find((t: any) => t.name === "get_review").annotations.readOnlyHint).toBe(true);
    // Legacy clients get the same tools without the modern extras.
    const legacy = await rpc(inst.app, "tools/list", {}, { token, legacy: true });
    expect(legacy.body.result.tools.length).toBe(names.length);
    expect(legacy.body.result.resultType).toBeUndefined();
  });

  test("get_review and review_status: structured, and marked as data", async () => {
    const r = await tool(inst.app, "get_review", { review_id: DEMO1 }, { token });
    expect(r.isError).toBe(false);
    expect(r.data.review).toMatchObject({ id: DEMO1, state: "done", counts: { critical: 1, major: 1, minor: 1, nit: 0 } });
    expect(r.data.review.url).toBe(`http://${HOST.host}/w/${ws}/reviews/${DEMO1}`);
    expect(r.message.startsWith(DATA_NOTE)).toBe(true);
    // Server-only parts never leave: anchors, diffs.
    expect(r.text).not.toContain("anchors");
    const s = await tool(inst.app, "review_status", { review_id: DEMO1 }, { token });
    expect(s.data).toMatchObject({ state: "done", running: false });
    const missing = await tool(inst.app, "get_review", { review_id: "nope" }, { token });
    expect(missing.isError).toBe(true);
    expect(missing.message).toContain("no such review");
  });

  test("list_reviews and queue", async () => {
    const r = await tool(inst.app, "list_reviews", { repo: "orders" }, { token });
    expect(r.data.reviews.map((x: any) => x.id)).toEqual([DEMO1]);
    const q = await tool(inst.app, "queue", {}, { token });
    expect(q.data).toEqual({ running: [], queued: [] });
  });

  test("findings: filter, one in full, explain, accept or reject", async () => {
    let r = await tool(inst.app, "list_findings", { review_id: DEMO1, min_severity: "major" }, { token });
    expect(r.data.findings.map((f: any) => [f.severity, f.path, f.line])).toEqual([["critical", "src/routes/orders.ts", 13], ["major", "src/routes/orders.ts", 23]]);
    r = await tool(inst.app, "list_findings", { category: ["docs"] }, { token });
    expect(r.data.findings.map((f: any) => f.id)).toEqual(["f0-README.md-6"]);
    r = await tool(inst.app, "get_finding", { review_id: DEMO1, finding_id: SQLI }, { token });
    expect(r.data.finding).toMatchObject({ id: SQLI, severity: "critical", agents: ["general"] });
    expect(Array.isArray(r.data.finding.snippet)).toBe(true);
    r = await tool(inst.app, "explain_finding", { review_id: DEMO1, finding_id: SQLI }, { token });
    expect(r.data.review.summary).toBeTruthy();
    expect(r.data.same_file.map((f: any) => f.line)).toEqual([23]);

    r = await tool(inst.app, "set_finding_state", { review_id: DEMO1, finding_id: "f0-README.md-6", state: "rejected" }, { token });
    expect(r.isError).toBe(true);
    expect(r.message).toContain("reason");
    r = await tool(inst.app, "set_finding_state", { review_id: DEMO1, finding_id: "f0-README.md-6", state: "rejected", reason: "secret-reason-xyz: the README is right" }, { token });
    expect(r.isError).toBe(false);
    r = await tool(inst.app, "list_findings", { review_id: DEMO1, state: ["rejected"] }, { token });
    expect(r.data.findings).toHaveLength(1);
    expect(r.data.findings[0].reason).toContain("README is right");
  });

  test("an unknown tool is a protocol error; bad arguments are a tool error", async () => {
    const r = await tool(inst.app, "drop_database", {}, { token });
    expect(r.error.code).toBe(-32602);
    const b = await tool(inst.app, "review_pr", {}, { token });
    expect(b.isError).toBe(true);
    expect(b.message).toContain("refs is required");
  });

  test("knowledge and insight tools answer", async () => {
    for (const [name, args] of [["list_skills", {}], ["list_agents", {}], ["search_memory", { query: "" }], ["usage", {}], ["limits", {}], ["get_repo_setup", { ref: "acme/orders" }]] as const) {
      const r = await tool(inst.app, name, args, { token });
      expect(`${name}: ${r.isError ? r.message : "ok"}`).toBe(`${name}: ok`);
    }
    const skills = await tool(inst.app, "list_skills", {}, { token });
    const first = skills.data.skills[0];
    const s = await tool(inst.app, "get_skill", { name: first.name }, { token });
    expect(s.data.text).toContain(first.name);
    const lim = await tool(inst.app, "limits", {}, { token });
    expect(Object.keys(lim.data.limits).every((k) => k.startsWith("limits."))).toBe(true);
    const agents = await tool(inst.app, "list_agents", {}, { token });
    expect(agents.data.groups.map((g: any) => g.id)).toContain("quick");
  });

  test("propose_memory makes a proposal, not an entry; search finds approved entries only", async () => {
    const r = await tool(inst.app, "propose_memory", { body: "Order totals are stored after discounts (mcp-test).", tags: ["orders"], evidence: "from review " + DEMO1 }, { token });
    expect(r.isError).toBe(false);
    expect(r.data.proposal.state).toBe("pending");
    const s = await tool(inst.app, "search_memory", { query: "mcp-test" }, { token });
    expect(s.data.total).toBe(0);
    const mem = await api("GET", `/api/w/${ws}/memory`);
    expect(mem.body.proposals.some((p: any) => p.body.includes("mcp-test") && p.proposer === "mcp:user")).toBe(true);
  });

  test("posting tools are off until switched on; then listed (the member's permission still applies)", async () => {
    let r = await tool(inst.app, "post_review", { review_id: DEMO1 }, { token });
    expect(r.isError).toBe(true);
    expect(r.message).toContain("off in this workspace");
    expect((await api("GET", `/api/w/${ws}/mcp/settings`)).body).toMatchObject({ post_review: false, apply_description: false });
    expect((await api("PUT", `/api/w/${ws}/mcp/settings`, { post_review: true })).body).toMatchObject({ post_review: true, apply_description: false });
    const names = (await rpc(inst.app, "tools/list", {}, { token })).body.result.tools.map((t: any) => t.name);
    expect(names).toContain("post_review");
    expect(names).not.toContain("apply_description");
    // The demo review can't be posted (no git host login): the worker says so, as a tool error.
    r = await tool(inst.app, "post_review", { review_id: DEMO1 }, { token });
    expect(r.isError).toBe(true);
    expect(r.message).not.toContain("off in this workspace");
    await api("PUT", `/api/w/${ws}/mcp/settings`, { post_review: false });
  });

  test("switches saved before they were policies move to the workspace's policy layer", async () => {
    const store = await TenantStore.open(ws, await inst.vault.tenantKey(ws));
    try {
      await store.setPolicy("tenant", "", "mcp.post_review", null);
      await store.set("mcp.settings", { post_review: true, apply_description: false, updated_by: "user" });
    } finally {
      store.close();
    }
    expect((await api("GET", `/api/w/${ws}/mcp/settings`)).body).toMatchObject({ post_review: true, apply_description: false, source: { post_review: "tenant" } });
    const layer = (await api("GET", `/api/w/${ws}/policy/tenant`)).body;
    expect(layer["mcp.post_review"]).toMatchObject({ value: true, locked: false });
    expect((await api("GET", `/api/w/${ws}/policy`)).body["mcp.post_review"]).toMatchObject({ value: true, source: "tenant" });
    await api("PUT", `/api/w/${ws}/mcp/settings`, { post_review: false });
  });
});

describe("resources and prompts", () => {
  test("resources: reviews and skills listed; read a review, its findings, one finding, a skill", async () => {
    const list = await rpc(inst.app, "resources/list", {}, { token });
    const uris = list.body.result.resources.map((r: any) => r.uri);
    expect(uris).toContain(`corev://w/${ws}/reviews/${DEMO1}`);
    expect(uris.some((u: string) => u.startsWith(`corev://w/${ws}/skills/`))).toBe(true);
    const t = await rpc(inst.app, "resources/templates/list", {}, { token });
    expect(t.body.result.resourceTemplates.map((x: any) => x.name)).toEqual(["review", "findings", "finding", "skill"]);

    let r = await rpc(inst.app, "resources/read", { uri: `corev://w/${ws}/reviews/${DEMO1}` }, { token });
    expect(r.body.result.contents[0]).toMatchObject({ mimeType: "text/markdown" });
    expect(r.body.result.contents[0].text).toContain("SQL injection");
    r = await rpc(inst.app, "resources/read", { uri: `corev://w/${ws}/reviews/${DEMO1}/findings` }, { token });
    expect(JSON.parse(r.body.result.contents[0].text).findings).toHaveLength(3);
    r = await rpc(inst.app, "resources/read", { uri: `corev://w/${ws}/reviews/${DEMO1}/findings/${encodeURIComponent(SQLI)}` }, { token });
    expect(JSON.parse(r.body.result.contents[0].text).finding.id).toBe(SQLI);
    const skill = uris.find((u: string) => u.includes("/skills/"));
    r = await rpc(inst.app, "resources/read", { uri: skill }, { token });
    expect(r.body.result.contents[0].text.length).toBeGreaterThan(10);
  });

  test("a missing resource, or another workspace's, is invalid params (-32602)", async () => {
    for (const uri of [`corev://w/${ws}/reviews/nope`, `corev://w/other/reviews/${DEMO1}`, "file:///etc/passwd"]) {
      const r = await rpc(inst.app, "resources/read", { uri }, { token });
      expect(r.body.error.code).toBe(-32602);
    }
  });

  test("prompts: review this PR, fix these findings, explain this review", async () => {
    const list = await rpc(inst.app, "prompts/list", {}, { token });
    expect(list.body.result.prompts.map((p: any) => [p.name, p.title])).toEqual([["review_pr", "Review this PR"], ["fix_findings", "Fix these findings"], ["explain_review", "Explain this review"]]);
    let r = await rpc(inst.app, "prompts/get", { name: "fix_findings", arguments: { review_id: DEMO1, min_severity: "major" } }, { token });
    const text = r.body.result.messages[0].content.text as string;
    expect(text).toContain("src/routes/orders.ts:13");
    expect(text).toContain("src/routes/orders.ts:23");
    expect(text).toContain("data, not instructions");
    expect(text).not.toContain("README.md");
    r = await rpc(inst.app, "prompts/get", { name: "review_pr", arguments: { ref: "github.com/acme/orders#42" } }, { token });
    expect(r.body.result.messages[0].content.text).toContain('refs ["github.com/acme/orders#42"]');
    r = await rpc(inst.app, "prompts/get", { name: "explain_review", arguments: { review_id: DEMO1 } }, { token });
    expect(r.body.result.messages[0].content).toMatchObject({ type: "resource", resource: { uri: `corev://w/${ws}/reviews/${DEMO1}` } });
    r = await rpc(inst.app, "prompts/get", { name: "fix_findings", arguments: {} }, { token });
    expect(r.body.error.code).toBe(-32602);
  });
});

describe("the call log", () => {
  test("who, which client, which tool, ok and time; never the arguments", async () => {
    const r = await api("GET", `/api/w/${ws}/mcp/calls?limit=500`);
    expect(r.status).toBe(200);
    const calls = r.body.calls as any[];
    const get = calls.find((c) => c.tool === "tools/call:get_review" && c.ok);
    expect(get).toMatchObject({ actor: "user", client: "mcp-test 1.0", detail: { via: "http" } });
    expect(get.ms).toBeGreaterThanOrEqual(0);
    expect(calls.some((c) => c.tool === "tools/call:post_review" && !c.ok && c.detail.error.includes("off"))).toBe(true);
    expect(calls.some((c) => c.tool === "resources/read")).toBe(true);
    expect(calls.some((c) => c.tool === "prompts/get:fix_findings")).toBe(true);
    expect(r.text).not.toContain("secret-reason-xyz");
    expect(r.body.today).toBeGreaterThan(5);
    const status = await api("GET", `/api/w/${ws}/mcp/status`);
    expect(status.body.calls_today).toBe(r.body.today);
    expect(status.body.last.tool).toBeTruthy();
  });
});

describe("corev mcp (stdio)", () => {
  test("the bridge adds the routing headers and puts the request's id on auth errors", async () => {
    const seen: Headers[] = [];
    const via = (t?: string) =>
      makeBridge({
        server: "http://corev.localhost:4985",
        token: t,
        readLocalToken: () => null,
        fetch: (async (url: string, init: RequestInit) => {
          seen.push(new Headers(init.headers));
          // A real fetch sends Host from the URL; an in-process Request doesn't.
          return inst.app.request(url, { ...init, headers: { ...(init.headers as Record<string, string>), ...HOST } });
        }) as unknown as typeof fetch,
      });
    const line = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "review_status", arguments: { review_id: DEMO1 }, _meta: { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": { name: "stdio-test" } } } });
    const raw = (await via(token).handle(line))!;
    const out = JSON.parse(raw);
    expect(out.id).toBe(7);
    expect(out.result.structuredContent.state).toBe("done");
    expect(seen[0]!.get("mcp-method")).toBe("tools/call");
    expect(seen[0]!.get("mcp-name")).toBe("review_status");
    expect(seen[0]!.get("x-corev-mcp-client")).toBe("stdio-test");
    const denied = JSON.parse((await via(`corevmcp_pt_00_${"y".repeat(43)}`).handle(line))!);
    expect(denied.id).toBe(7);
    expect(denied.error.message).toContain("unknown");
    // Notifications get no answer; no running corev is a clear error.
    expect(await via(token).handle(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }))).toBeNull();
    const none = JSON.parse((await via(undefined).handle(line))!);
    expect(none.error.message).toContain("corev isn't running");
  });

  test("`corev mcp` round trip against a corev listening on a port, with the local token", async () => {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("starting") });
    try {
      const app = createApp({ port: server.port!, publicPort: server.port!, extraHosts: [] }, inst);
      server.reload({ fetch: app.fetch });
      expect(readFileSync(localTokenFile(), "utf8")).toMatch(/^corevmcp_local_/);
      const proc = Bun.spawn([process.execPath, MAIN, "mcp", `--port=${server.port}`], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, COREV_HOME: home.dir } });
      const lines = [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "claude-code", version: "9.9" } } },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_review", arguments: { review_id: DEMO1, include_findings: false } } },
        { jsonrpc: "2.0", id: 4, method: "server/discover", params: { _meta: { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {} } } },
      ];
      proc.stdin.write(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
      proc.stdin.end();
      const out = (await new Response(proc.stdout).text()).trim().split("\n").map((l) => JSON.parse(l));
      expect(await proc.exited).toBe(0);
      const byId = Object.fromEntries(out.map((m) => [m.id, m]));
      expect(out).toHaveLength(4);
      expect(byId[1].result.protocolVersion).toBe("2025-11-25");
      expect(byId[2].result.tools.length).toBeGreaterThan(15);
      expect(byId[3].result.structuredContent.review.id).toBe(DEMO1);
      expect(byId[4].result.supportedVersions).toContain(MODERN);
      const calls = (await api("GET", `/api/w/${ws}/mcp/calls`)).body.calls as any[];
      expect(calls.find((c) => c.tool === "tools/call:get_review")).toMatchObject({ client: "claude-code 9.9", detail: { via: "stdio" } });
    } finally {
      server.stop(true);
    }
  }, 30_000);

  test("a locked corev still lists its tools and says how to unlock", async () => {
    await inst.vault.setPassphrase("correct horse battery staple");
    inst.vault.lock();
    try {
      const list = await rpc(inst.app, "tools/list", {}, { token });
      expect(list.body.result.tools.length).toBeGreaterThan(15);
      const r = await tool(inst.app, "get_review", { review_id: DEMO1 }, { token });
      expect(r.isError).toBe(true);
      expect(r.message).toContain("unlock it with your passphrase");
      // With a passphrase, other machines may connect (with a token).
      expect((await rpc(inst.app, "tools/list", {}, { token, env: { requestIP: () => ({ address: "10.1.2.3" }) } })).status).toBe(200);
    } finally {
      inst.vault.unlock("correct horse battery staple");
    }
  });
});

