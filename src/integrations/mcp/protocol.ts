import { VERSION } from "../../edition";

// MCP's JSON-RPC layer, for both eras of the spec:
//   modern (2026-07-28): stateless; every request carries its version and client in `_meta`,
//     `server/discover` replaces the handshake, lists carry `ttlMs`/`cacheScope`, and over HTTP
//     the Mcp-Method / Mcp-Name / MCP-Protocol-Version headers must mirror the body.
//   legacy (2025-11-25 and earlier): `initialize` negotiates a version; corev keeps no session
//     state either way, so no Mcp-Session-Id is ever minted.
// The transports (http.ts, stdio.ts) only move messages; this file decides what they mean.

export const MODERN_VERSION = "2026-07-28";
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
const MODERN_VERSIONS = [MODERN_VERSION];

export const META = {
  version: "io.modelcontextprotocol/protocolVersion",
  capabilities: "io.modelcontextprotocol/clientCapabilities",
  clientInfo: "io.modelcontextprotocol/clientInfo",
  serverInfo: "io.modelcontextprotocol/serverInfo",
} as const;

export const SERVER_INFO = { name: "corev", title: "corev", version: VERSION };

export const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  headerMismatch: -32020,
  missingCapability: -32021,
  unsupportedVersion: -32022,
} as const;

export type Id = string | number | null;

export interface RpcRequest {
  jsonrpc: "2.0";
  id?: Id;
  method: string;
  params?: Record<string, unknown>;
}

export interface RpcError {
  code: number;
  message: string;
  data?: unknown;
}

export type RpcResponse = { jsonrpc: "2.0"; id: Id; result: unknown } | { jsonrpc: "2.0"; id: Id; error: RpcError };

/** A protocol error a handler throws: becomes a JSON-RPC error (and an HTTP status over HTTP). */
export class McpError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
    readonly http = 200,
  ) {
    super(message);
  }
}

export type Era = "modern" | "legacy";

/** What a request told us about its client, for the call log. */
export interface ClientMeta {
  era: Era;
  version: string;
  name: string | null;
}

/** The server side: what corev answers, given who is asking (http.ts builds one per request). */
export interface McpHandlers {
  instructions: string;
  tools(): Promise<unknown[]> | unknown[];
  callTool(name: string, args: Record<string, unknown>, client: ClientMeta): Promise<{ content: unknown[]; structuredContent?: unknown; isError?: boolean }>;
  resources(): Promise<unknown[]>;
  resourceTemplates(): unknown[];
  readResource(uri: string, client: ClientMeta): Promise<unknown[]>;
  prompts(): unknown[];
  getPrompt(name: string, args: Record<string, string>, client: ClientMeta): Promise<{ description?: string; messages: unknown[] }>;
}

const CAPABILITIES = { tools: {}, resources: {}, prompts: {} };
/** Lists depend on who asks (permissions, the posting switches): private, and short-lived. */
const LIST_CACHE = { ttlMs: 60_000, cacheScope: "private" as const };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Over HTTP, the headers a modern request must carry; absent for stdio. */
export interface HttpHeaders {
  get(name: string): string | null;
}

/** Decodes the `=?base64?…?=` sentinel MCP uses for header values that aren't plain ASCII. */
function headerValue(v: string | null): string | null {
  if (v === null) return null;
  const m = v.match(/^=\?base64\?([A-Za-z0-9+/=]*)\?=$/);
  return m ? Buffer.from(m[1]!, "base64").toString("utf8") : v;
}

const NAMED = new Set(["tools/call", "resources/read", "prompts/get"]);

/** The era of one request, and the checks its era asks for (version, `_meta`, HTTP headers). */
export function classify(req: RpcRequest, headers?: HttpHeaders): ClientMeta {
  const params = obj(req.params);
  const meta = obj(params._meta);
  const version = meta[META.version];
  if (version === undefined) {
    // Legacy: no per-request version. Over HTTP the header, when sent, must name a version corev speaks.
    const h = headers?.get("mcp-protocol-version");
    if (h && !([...MODERN_VERSIONS, ...LEGACY_VERSIONS] as string[]).includes(h)) {
      throw new McpError(ERR.unsupportedVersion, `unsupported protocol version ${h}`, { supported: [...MODERN_VERSIONS, ...LEGACY_VERSIONS], requested: h }, 400);
    }
    return { era: "legacy", version: h || LEGACY_VERSIONS[0], name: null };
  }
  if (typeof version !== "string" || !MODERN_VERSIONS.includes(version)) {
    throw new McpError(ERR.unsupportedVersion, `unsupported protocol version ${String(version)}`, { supported: [...MODERN_VERSIONS, ...LEGACY_VERSIONS], requested: version }, 400);
  }
  if (!meta[META.capabilities] || typeof meta[META.capabilities] !== "object") {
    throw new McpError(ERR.invalidParams, `_meta is missing ${META.capabilities}`, undefined, 400);
  }
  if (headers) {
    const mismatch = (what: string, got: string | null, want: string) => {
      throw new McpError(ERR.headerMismatch, got === null ? `Header mismatch: ${what} header is missing` : `Header mismatch: ${what} header value '${got}' does not match body value '${want}'`, undefined, 400);
    };
    const pv = headers.get("mcp-protocol-version");
    if (pv !== version) mismatch("MCP-Protocol-Version", pv, version);
    const mm = headers.get("mcp-method");
    if (mm !== req.method) mismatch("Mcp-Method", mm, req.method);
    if (NAMED.has(req.method)) {
      const want = String(req.method === "resources/read" ? params.uri : params.name);
      const got = headerValue(headers.get("mcp-name"));
      if (got !== want) mismatch("Mcp-Name", got, want);
    }
  }
  const info = obj(meta[META.clientInfo]);
  return { era: "modern", version, name: clientName(info) };
}

const clientName = (info: Record<string, unknown>) => (typeof info.name === "string" ? `${info.name.slice(0, 60)}${typeof info.version === "string" ? ` ${info.version.slice(0, 20)}` : ""}` : null);

const ok = (id: Id, result: unknown): RpcResponse => ({ jsonrpc: "2.0", id, result });
const fail = (id: Id, e: RpcError): RpcResponse => ({ jsonrpc: "2.0", id, error: e });

/** Adds what a modern result carries; a legacy client gets the plain result. */
function finish(client: ClientMeta, result: Record<string, unknown>, cache?: { ttlMs: number; cacheScope: "public" | "private" }) {
  if (client.era === "legacy") return result;
  return { resultType: "complete", ...result, ...(cache ?? {}), _meta: { ...obj(result._meta), [META.serverInfo]: SERVER_INFO } };
}

export interface Handled {
  /** null for a notification (nothing to send back). */
  response: RpcResponse | null;
  /** HTTP status for this message. */
  status: number;
  client: ClientMeta | null;
}

/** Validates one JSON-RPC message (already parsed) and answers it. */
export async function handleMessage(raw: unknown, server: McpHandlers, headers?: HttpHeaders): Promise<Handled> {
  if (Array.isArray(raw)) return { response: fail(null, { code: ERR.invalidRequest, message: "JSON-RPC batches aren't supported" }), status: 400, client: null };
  const m = obj(raw);
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") {
    // A response from the client (corev never sends it requests), or garbage.
    if ("result" in m || "error" in m) return { response: null, status: 202, client: null };
    return { response: fail((m.id as Id) ?? null, { code: ERR.invalidRequest, message: "not a JSON-RPC 2.0 request" }), status: 400, client: null };
  }
  const req = m as unknown as RpcRequest;
  const isNotification = !("id" in m) || m.id === undefined;
  const id = (req.id ?? null) as Id;
  // Notifications (initialized, cancelled) need no answer, and corev keeps no state they could change.
  if (isNotification) return { response: null, status: 202, client: null };
  let client: ClientMeta | null = null;
  try {
    client = classify(req, headers);
    const result = await dispatch(req, client, server);
    return { response: ok(id, result), status: 200, client };
  } catch (e) {
    if (e instanceof McpError) {
      const status = e.code === ERR.methodNotFound && headers ? 404 : e.http;
      return { response: fail(id, { code: e.code, message: e.message, ...(e.data === undefined ? {} : { data: e.data }) }), status, client };
    }
    console.error("[mcp]", e);
    return { response: fail(id, { code: ERR.internal, message: (e as Error).message || "internal error" }), status: 200, client };
  }
}

async function dispatch(req: RpcRequest, client: ClientMeta, s: McpHandlers): Promise<unknown> {
  const p = obj(req.params);
  switch (req.method) {
    case "initialize": {
      // Legacy handshake: answer with the client's version when corev speaks it, else the newest legacy one.
      const asked = typeof p.protocolVersion === "string" ? p.protocolVersion : "";
      const version = (LEGACY_VERSIONS as readonly string[]).includes(asked) ? asked : LEGACY_VERSIONS[0];
      client.version = version;
      client.name = clientName(obj(p.clientInfo));
      return { protocolVersion: version, capabilities: CAPABILITIES, serverInfo: SERVER_INFO, instructions: s.instructions };
    }
    case "server/discover":
      return finish(client, { supportedVersions: [...MODERN_VERSIONS, ...LEGACY_VERSIONS], capabilities: CAPABILITIES, instructions: s.instructions }, LIST_CACHE);
    case "ping":
      if (client.era === "modern") break;
      return {};
    case "tools/list":
      return finish(client, { tools: await s.tools() }, LIST_CACHE);
    case "tools/call": {
      if (typeof p.name !== "string") throw new McpError(ERR.invalidParams, "name the tool to call");
      return finish(client, await s.callTool(p.name, obj(p.arguments), client));
    }
    case "resources/list":
      return finish(client, { resources: await s.resources() }, LIST_CACHE);
    case "resources/templates/list":
      return finish(client, { resourceTemplates: s.resourceTemplates() }, LIST_CACHE);
    case "resources/read": {
      if (typeof p.uri !== "string") throw new McpError(ERR.invalidParams, "name the resource's uri");
      return finish(client, { contents: await s.readResource(p.uri, client) }, { ttlMs: 0, cacheScope: "private" });
    }
    case "prompts/list":
      return finish(client, { prompts: s.prompts() }, LIST_CACHE);
    case "prompts/get": {
      if (typeof p.name !== "string") throw new McpError(ERR.invalidParams, "name the prompt");
      const args = Object.fromEntries(Object.entries(obj(p.arguments)).map(([k, v]) => [k, String(v ?? "")]));
      return finish(client, await s.getPrompt(p.name, args, client));
    }
  }
  throw new McpError(ERR.methodNotFound, `Method not found: ${req.method}`);
}
