import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { DEFAULT_PORT } from "../../config";
import { VERSION } from "../../edition";
import { localTokenFile } from "./util";
import { ERR, META } from "./protocol";

// `corev mcp`: corev's MCP server over stdio, for clients that start a command (Claude Code,
// Claude Desktop, Cursor). It holds no tools itself: each message goes to the running corev's
// /mcp over HTTP, with the headers that transport wants, and the answer comes back on stdout.
//
// On this computer (Personal) it needs nothing: it reads the local token the running corev
// writes to its data folder. Against a corev server it takes --server and an org API token.
// stdout carries MCP messages only; everything else goes to stderr.

export const MCP_HELP = `corev mcp: corev's MCP server over stdio, for Claude Code, Claude Desktop, Cursor and other agents.

Usage:
  corev mcp [options]

It talks to the corev that is running: start corev first. On your own computer that's all it
needs. For a corev server, give its URL and an org API token with the mcp.use scope.

Options:
  --server <url>        corev server ($COREV_SERVER; default: the corev on this computer)
  --token <token>       org API token or MCP token ($COREV_TOKEN; prefer the variable)
  --workspace <id>      workspace, when this corev has several ($COREV_WORKSPACE)
  --port <n>            the corev on this computer listens on this port ($COREV_PORT)
  -h, --help            this help

Claude Code:   claude mcp add corev -- corev mcp
Other clients: command "corev", args ["mcp"]`;

export interface BridgeOptions {
  server: string;
  /** A fixed token; without one, the local token file is read before every request (corev may restart). */
  token?: string;
  workspace?: string;
  fetch?: typeof fetch;
  readLocalToken?: () => string | null;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Header values must be plain ASCII; anything else goes in MCP's base64 sentinel. */
const headerSafe = (v: string) => (/^[\x20-\x7e]*$/.test(v) && !/^=\?base64\?.*\?=$/.test(v) ? v : `=?base64?${Buffer.from(v, "utf8").toString("base64")}?=`);

function readLocal(): string | null {
  try {
    return readFileSync(localTokenFile(), "utf8").trim() || null;
  } catch {
    return null;
  }
}

/** Turns one stdio message into one HTTP request to corev, and its answer into a stdio line (or nothing). */
export function makeBridge(o: BridgeOptions) {
  const doFetch = o.fetch ?? fetch;
  const url = `${o.server.replace(/\/+$/, "")}/mcp`;
  const inflight = new Map<string | number, AbortController>();
  let client: string | null = null;

  const error = (id: unknown, message: string, code: number = ERR.internal) => JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

  async function handle(line: string): Promise<string | null> {
    if (!line.trim()) return null;
    let msg: Record<string, unknown>;
    try {
      msg = obj(JSON.parse(line));
    } catch {
      return error(null, "Parse error", ERR.parse);
    }
    const method = typeof msg.method === "string" ? msg.method : "";
    const isRequest = method !== "" && msg.id !== undefined && msg.id !== null;
    const params = obj(msg.params);
    if (!isRequest) {
      // Notifications need no answer; a cancellation stops the request it names.
      if (method === "notifications/cancelled") inflight.get(params.requestId as string)?.abort();
      return null;
    }
    const id = msg.id as string | number;
    const meta = obj(params._meta);
    const info = obj(method === "initialize" ? params.clientInfo : meta[META.clientInfo]);
    if (typeof info.name === "string") client = `${info.name.slice(0, 60)}${typeof info.version === "string" ? ` ${info.version.slice(0, 20)}` : ""}`;

    const token = o.token ?? (o.readLocalToken ?? readLocal)();
    if (!token) return error(id, `corev isn't running on this computer (no local token in its data folder). Start corev, or pass --server and --token.`);
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
      "x-corev-mcp-transport": "stdio",
      "user-agent": `corev-mcp-stdio/${VERSION}`,
    };
    if (o.workspace) headers["x-corev-workspace"] = o.workspace;
    if (client) headers["x-corev-mcp-client"] = headerSafe(client);
    // A modern request: the HTTP headers mirror its body (stdio has none of its own).
    const version = meta[META.version];
    if (typeof version === "string") {
      headers["mcp-protocol-version"] = version;
      headers["mcp-method"] = method;
      if (method === "tools/call" || method === "prompts/get") headers["mcp-name"] = headerSafe(String(params.name ?? ""));
      if (method === "resources/read") headers["mcp-name"] = headerSafe(String(params.uri ?? ""));
    }
    const ctl = new AbortController();
    inflight.set(id, ctl);
    try {
      const r = await doFetch(url, { method: "POST", headers, body: line, signal: ctl.signal });
      if (r.status === 202) return null;
      const text = await r.text();
      const type = r.headers.get("content-type") ?? "";
      let body: Record<string, unknown> | null = null;
      if (type.includes("text/event-stream")) {
        // The last JSON-RPC message on the stream is the response.
        for (const l of text.split("\n")) if (l.startsWith("data:")) body = obj(JSON.parse(l.slice(5)));
      } else {
        try {
          body = obj(JSON.parse(text));
        } catch {
          body = null;
        }
      }
      if (body?.jsonrpc === "2.0" && ("result" in body || "error" in body)) {
        // Auth failures come back without the request's id.
        return JSON.stringify({ ...body, id });
      }
      // Not MCP at all: corev's own guards (a host it doesn't know, a locked API) or something else on that port.
      const why = typeof body?.error === "string" ? `: ${body.error}` : "";
      return error(id, r.status === 404 ? `${url} isn't a corev MCP server (HTTP 404)` : `corev refused the request (HTTP ${r.status})${why}`);
    } catch (e) {
      if (ctl.signal.aborted) return null;
      return error(id, `can't reach corev at ${o.server}: is it running? Start it with \`corev\`. (${(e as Error).message})`);
    } finally {
      inflight.delete(id);
    }
  }

  return { handle };
}

function parseArgs(args: string[]): { server: string; token?: string; workspace?: string; help: boolean } | string {
  const out = { server: process.env.COREV_SERVER || `http://127.0.0.1:${Number(process.env.COREV_PORT) || DEFAULT_PORT}`, token: process.env.COREV_TOKEN || undefined, workspace: process.env.COREV_WORKSPACE || undefined, help: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const [k, inline] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
    const value = () => inline ?? args[++i] ?? "";
    if (k === "-h" || k === "--help") out.help = true;
    else if (k === "--server") out.server = value();
    else if (k === "--port") out.server = `http://127.0.0.1:${Number(value()) || DEFAULT_PORT}`;
    else if (k === "--token") out.token = value() || undefined;
    else if (k === "--workspace") out.workspace = value() || undefined;
    else return `unknown option ${k}: see corev mcp --help`;
  }
  if (!/^https?:\/\//.test(out.server)) return "--server takes an http(s) URL";
  return out;
}

export async function runMcpStdio(args: string[]): Promise<number> {
  const o = parseArgs(args);
  if (typeof o === "string") {
    console.error(`corev mcp: ${o}`);
    return 2;
  }
  if (o.help) {
    console.error(MCP_HELP);
    return 0;
  }
  const bridge = makeBridge(o);
  const pending = new Set<Promise<void>>();
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const p = bridge
      .handle(line)
      .then((out) => {
        if (out) process.stdout.write(`${out}\n`);
      })
      .catch((e) => console.error("corev mcp:", (e as Error).message));
    pending.add(p);
    void p.finally(() => pending.delete(p));
  }
  await Promise.all(pending);
  return 0;
}
