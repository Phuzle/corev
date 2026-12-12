import { randomBytes } from "node:crypto";
import type { ServerWebSocket } from "bun";

// A fake Discord on loopback: the REST API (/api/v10) and the Gateway (a WebSocket that
// says Hello, takes Identify/Resume and heartbeats, and sends dispatches), so the bot can
// be driven end to end. The token is made at runtime in the Discord shape.

export const APP_ID = "1100000000000000001";
export const BOT_ID = APP_ID;
export const GUILD = "1200000000000000001";
export const CHANNEL = "1300000000000000001";
/** "<base64 app id>.<ts>.<hmac>": the shape of a real bot token, random each run. */
export const DISCORD_TOKEN = [Buffer.from(APP_ID).toString("base64").replace(/=+$/, ""), randomBytes(4).toString("base64url").padEnd(6, "x"), randomBytes(24).toString("base64url")].join(".");

export interface DMessage {
  id: string;
  channel: string;
  body: any;
  edits: any[];
  via: "rest" | "followup" | "original";
}

let snow = 1_400_000_000_000_000_000n;
const nextId = () => String(++snow);

export async function fakeDiscord(o: { heartbeatMs?: number } = {}) {
  const state = {
    identifies: [] as any[],
    resumes: [] as any[],
    heartbeats: 0,
    ackHeartbeats: true,
    /** Close codes to use on the next sockets (then cleared). */
    commands: [] as any[],
    callbacks: [] as { id: string; token: string; body: any }[],
    rateLimitNext: 0,
    gets: 0,
  };
  const messages: DMessage[] = [];
  const dms = new Map<string, string>();
  const sockets = new Set<ServerWebSocket<{ id: number }>>();
  let seq = 0;
  let session = "";
  let n = 0;

  const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });
  const authOk = (req: Request) => req.headers.get("authorization") === `Bot ${DISCORD_TOKEN}`;

  const server = Bun.serve<{ id: number }>({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, srv): Promise<Response | undefined> {
      const url = new URL(req.url);
      const p = url.pathname;
      if (p === "/gateway") return srv.upgrade(req, { data: { id: ++n } }) ? undefined : new Response("no", { status: 400 });
      if (!p.startsWith("/api/v10")) return new Response("not found", { status: 404 });
      const path = p.slice("/api/v10".length);
      const body: any = req.method === "GET" ? null : await req.json().catch(() => null);
      // Interaction callbacks and webhooks are authenticated by their token, not the bot's.
      const m = /^\/interactions\/(\d+)\/([\w.-]+)\/callback$/.exec(path);
      if (m && req.method === "POST") {
        state.callbacks.push({ id: m[1]!, token: m[2]!, body });
        return new Response(null, { status: 204 });
      }
      const w = /^\/webhooks\/(\d+)\/([\w.-]+)(?:\/messages\/(@original|\d+))?$/.exec(path);
      if (w) {
        if (w[3] === "@original" && req.method === "PATCH") {
          const id = `orig-${w[2]}`;
          const cur = messages.find((x) => x.id === id);
          if (cur) cur.edits.push(body);
          else messages.push({ id, channel: "interaction", body, edits: [], via: "original" });
          return json({ id });
        }
        if (req.method === "POST") {
          const id = nextId();
          messages.push({ id, channel: "interaction", body, edits: [], via: "followup" });
          return json({ id });
        }
      }
      if (!authOk(req)) return json({ message: "401: Unauthorized", code: 0 }, 401);
      if (state.rateLimitNext > 0 && req.method !== "GET") {
        state.rateLimitNext--;
        return json({ message: "You are being rate limited.", retry_after: 0.05, global: false }, 429, { "x-ratelimit-remaining": "0", "x-ratelimit-reset-after": "0.05" });
      }
      if (path === "/gateway/bot") {
        state.gets++;
        return json({ url: `ws://127.0.0.1:${server.port}/gateway`, shards: 1, session_start_limit: { total: 1000, remaining: 999, reset_after: 0, max_concurrency: 1 } });
      }
      if (path === "/users/@me") return json({ id: BOT_ID, username: "corev", bot: true });
      if (path === "/applications/@me") return json({ id: APP_ID, name: "corev" });
      if (path.startsWith("/users/@me/guilds")) return json([{ id: GUILD, name: "Acme" }]);
      if (path === `/applications/${APP_ID}/commands` && req.method === "PUT") {
        state.commands.push(body);
        return json(body);
      }
      if (path === "/users/@me/channels" && req.method === "POST") {
        const u = String(body?.recipient_id);
        if (!dms.has(u)) dms.set(u, nextId());
        return json({ id: dms.get(u), type: 1 });
      }
      const cm = /^\/channels\/(\d+)\/messages(?:\/(\d+))?$/.exec(path);
      if (cm) {
        if (req.method === "POST" && !cm[2]) {
          const id = nextId();
          messages.push({ id, channel: cm[1]!, body, edits: [], via: "rest" });
          return json({ id, channel_id: cm[1] }, 200, { "x-ratelimit-remaining": "4", "x-ratelimit-reset-after": "1" });
        }
        if (req.method === "PATCH" && cm[2]) {
          const msg = messages.find((x) => x.id === cm[2]);
          if (!msg) return json({ message: "Unknown Message", code: 10008 }, 404);
          msg.edits.push(body);
          return json({ id: msg.id });
        }
      }
      return json({ message: "not here", code: 0 }, 404);
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
        ws.send(JSON.stringify({ op: 10, d: { heartbeat_interval: o.heartbeatMs ?? 200 }, s: null, t: null }));
      },
      message(ws, raw) {
        const m = JSON.parse(String(raw));
        if (m.op === 1) {
          state.heartbeats++;
          if (state.ackHeartbeats) ws.send(JSON.stringify({ op: 11 }));
          return;
        }
        if (m.op === 2) {
          state.identifies.push(m.d);
          if (m.d.token !== DISCORD_TOKEN) {
            ws.close(4004, "Authentication failed.");
            return;
          }
          session = randomBytes(8).toString("hex");
          send(ws, "READY", { v: 10, session_id: session, resume_gateway_url: `ws://127.0.0.1:${server.port}/gateway`, user: { id: BOT_ID, username: "corev", bot: true }, application: { id: APP_ID, flags: 0 }, guilds: [] });
          return;
        }
        if (m.op === 6) {
          state.resumes.push(m.d);
          if (m.d.session_id !== session) {
            ws.send(JSON.stringify({ op: 9, d: false }));
            return;
          }
          send(ws, "RESUMED", {});
        }
      },
      close(ws) {
        sockets.delete(ws);
      },
    },
  });

  const send = (ws: ServerWebSocket<{ id: number }>, t: string, d: unknown) => ws.send(JSON.stringify({ op: 0, t, s: ++seq, d }));
  const dispatch = (t: string, d: unknown) => {
    for (const ws of sockets) send(ws, t, d);
  };
  const user = (id: string, name = id) => ({ id, username: name, global_name: name, bot: false });

  return {
    base: `http://127.0.0.1:${server.port}/api/v10`,
    state,
    messages,
    dms,
    connected: () => sockets.size,
    /** A message mentioning the bot in the server's channel. */
    mention(from: string, text: string, opts: { id?: string; channel?: string } = {}) {
      const id = opts.id ?? nextId();
      dispatch("MESSAGE_CREATE", { id, type: 0, channel_id: opts.channel ?? CHANNEL, guild_id: GUILD, author: user(from), content: `<@${BOT_ID}> ${text}`, mentions: [user(BOT_ID, "corev")] });
      return id;
    },
    /** A message in the server that doesn't mention the bot. */
    chatter(from: string, text: string) {
      dispatch("MESSAGE_CREATE", { id: nextId(), type: 0, channel_id: CHANNEL, guild_id: GUILD, author: user(from), content: text, mentions: [] });
    },
    dm(from: string, text: string) {
      const ch = dms.get(from) ?? nextId();
      dms.set(from, ch);
      dispatch("MESSAGE_CREATE", { id: nextId(), type: 0, channel_id: ch, author: user(from), content: text, mentions: [] });
      return ch;
    },
    slash(from: string, text: string) {
      const id = nextId();
      const token = `itok-${randomBytes(6).toString("hex")}`;
      dispatch("INTERACTION_CREATE", { id, application_id: APP_ID, type: 2, token, channel_id: CHANNEL, guild_id: GUILD, member: { user: user(from) }, data: { name: "corev", type: 1, options: text ? [{ name: "command", type: 3, value: text }] : [] } });
      return { id, token };
    },
    press(from: string, message: DMessage, customId: string) {
      const id = nextId();
      const token = `itok-${randomBytes(6).toString("hex")}`;
      dispatch("INTERACTION_CREATE", { id, application_id: APP_ID, type: 3, token, channel_id: message.channel, guild_id: GUILD, member: { user: user(from) }, message: { id: message.id, message_reference: message.body.message_reference }, data: { custom_id: customId, component_type: 2 } });
      return { id, token };
    },
    /** Closes every gateway socket with `code`. */
    closeAll(code: number, reason = "") {
      for (const ws of sockets) ws.close(code, reason);
    },
    reconnectOp() {
      for (const ws of sockets) ws.send(JSON.stringify({ op: 7, d: null }));
    },
    inChannel: (channel = CHANNEL) => messages.filter((m) => m.channel === channel && m.via === "rest"),
    close() {
      for (const ws of sockets) ws.close(1001);
      server.stop(true);
    },
  };
}

export type FakeDiscord = Awaited<ReturnType<typeof fakeDiscord>>;
