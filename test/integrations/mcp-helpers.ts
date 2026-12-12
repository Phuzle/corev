import { HOST } from "../helpers";

// Talking MCP to an in-process corev app, in both eras of the spec (src/integrations/mcp/protocol.ts).

export const MODERN = "2026-07-28";
export const CLIENT = { name: "mcp-test", version: "1.0" };

type App = { request(input: string | Request, init?: RequestInit, env?: unknown): Response | Promise<Response> };

export interface RpcOpts {
  token?: string;
  /** Legacy (no `_meta`, no routing headers). */
  legacy?: boolean;
  headers?: Record<string, string>;
  /** Leave out the routing headers a modern HTTP request must carry. */
  noRoutingHeaders?: boolean;
  env?: unknown;
  id?: number | null;
}

let next = 1;

/** One JSON-RPC message to /mcp; modern by default (with `_meta` and the mirrored headers). */
export async function rpc(app: App, method: string, params: Record<string, unknown> = {}, o: RpcOpts = {}) {
  const p = o.legacy ? params : { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": CLIENT, ...((params._meta as object) ?? {}) } };
  const headers: Record<string, string> = { ...HOST, "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  if (!o.legacy && !o.noRoutingHeaders) {
    headers["mcp-protocol-version"] = MODERN;
    headers["mcp-method"] = method;
    if (method === "tools/call" || method === "prompts/get") headers["mcp-name"] = String(params.name);
    if (method === "resources/read") headers["mcp-name"] = String(params.uri);
  }
  Object.assign(headers, o.headers ?? {});
  const id = o.id === undefined ? next++ : o.id;
  const body = JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params: p });
  const r = await app.request("/mcp", { method: "POST", headers, body }, o.env);
  const text = await r.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, headers: r.headers, body: json, text };
}

/** tools/call, returning the result (or the JSON-RPC error). */
export async function tool(app: App, name: string, args: Record<string, unknown>, o: RpcOpts = {}) {
  const r = await rpc(app, "tools/call", { name, arguments: args }, o);
  return { ...r, result: r.body?.result, data: r.body?.result?.structuredContent, error: r.body?.error, isError: !!r.body?.result?.isError, message: String(r.body?.result?.content?.[0]?.text ?? r.body?.error?.message ?? "") };
}
