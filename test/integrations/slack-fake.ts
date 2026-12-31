import type { ServerWebSocket } from "bun";

// A fake Slack on loopback: the Web API methods the bot uses (auth.test,
// apps.connections.open, chat.postMessage/update/postEphemeral, users.info) and a
// Socket Mode WebSocket that says hello, records acks and can push envelopes,
// ask for a reconnect or drop the connection. Tokens are built at runtime.

export const BOT_TOKEN = ["xoxb", "100", "fake", "bot0token"].join("-");
export const APP_TOKEN = ["xapp", "1", "A100", "fake0app0token"].join("-");
export const BOT_USER = "UCOREVBOT";
export const TEAM = "T0ACME";

export interface Posted {
  ts: string;
  channel: string;
  text: string;
  blocks: any[];
  thread_ts?: string;
  user?: string;
  kind: "message" | "ephemeral" | "response_url";
  updates: { text: string; blocks: any[] }[];
}

export interface FakeSlackUser {
  name: string;
  email?: string;
  confirmed?: boolean;
}

export async function fakeSlack(opts: { scopes?: string[]; users?: Record<string, FakeSlackUser> } = {}) {
  const s = {
    calls: [] as { method: string; token: string; body: Record<string, any> }[],
    posts: [] as Posted[],
    acks: [] as string[],
    opens: 0,
    sockets: new Set<ServerWebSocket<unknown>>(),
    /** apps.connections.open answers this error (once each) while the list isn't empty. */
    openErrors: [] as string[],
    hello: true,
    users: opts.users ?? {},
    scopes: opts.scopes ?? ["app_mentions:read", "chat:write", "commands", "im:history", "im:read", "im:write", "users:read", "users:read.email"],
  };
  let ts = 1_700_000_000;
  let env = 0;
  const nextTs = () => `${++ts}.000100`;

  let port = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, srv): Promise<Response | undefined> {
      const url = new URL(req.url);
      if (url.pathname === "/socket") {
        if (srv.upgrade(req)) return undefined;
        return new Response("upgrade failed", { status: 400 });
      }
      if (url.pathname.startsWith("/response/")) {
        const b = (await req.json()) as any;
        s.posts.push({ ts: nextTs(), channel: url.pathname.split("/")[2]!, text: b.text, blocks: b.blocks ?? [], kind: "response_url", updates: [] });
        return new Response("ok");
      }
      const method = url.pathname.replace(/^\/api\//, "");
      const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
      const type = req.headers.get("content-type") ?? "";
      const body: Record<string, any> = type.includes("json") ? ((await req.json().catch(() => ({}))) as any) : Object.fromEntries(new URLSearchParams(await req.text()));
      s.calls.push({ method, token, body });
      const json = (b: unknown, headers: Record<string, string> = {}) => Response.json(b, { headers });
      const isBot = token === BOT_TOKEN;
      switch (method) {
        case "auth.test":
          if (!isBot) return json({ ok: false, error: "invalid_auth" });
          return json({ ok: true, url: "https://acme.slack.com/", team: "Acme", user: "corev", team_id: TEAM, user_id: BOT_USER, bot_id: "BCOREV" }, { "x-oauth-scopes": s.scopes.join(",") });
        case "apps.connections.open": {
          if (token !== APP_TOKEN) return json({ ok: false, error: token.startsWith("xoxb-") ? "not_allowed_token_type" : "invalid_auth" });
          const err = s.openErrors.shift();
          if (err) return json({ ok: false, error: err });
          s.opens++;
          return json({ ok: true, url: `ws://127.0.0.1:${port}/socket?n=${s.opens}` });
        }
        case "chat.postMessage": {
          if (!isBot) return json({ ok: false, error: "invalid_auth" });
          if (body.channel === "CNOTIN") return json({ ok: false, error: "not_in_channel" });
          const p: Posted = { ts: nextTs(), channel: body.channel, text: body.text, blocks: body.blocks ?? [], thread_ts: body.thread_ts, kind: "message", updates: [] };
          s.posts.push(p);
          return json({ ok: true, ts: p.ts, channel: p.channel });
        }
        case "chat.postEphemeral": {
          if (!isBot) return json({ ok: false, error: "invalid_auth" });
          if (body.channel === "CNOTIN") return json({ ok: false, error: "channel_not_found" });
          s.posts.push({ ts: nextTs(), channel: body.channel, text: body.text, blocks: body.blocks ?? [], thread_ts: body.thread_ts, user: body.user, kind: "ephemeral", updates: [] });
          return json({ ok: true, message_ts: String(ts) });
        }
        case "chat.update": {
          const p = s.posts.find((x) => x.ts === body.ts && x.channel === body.channel);
          if (!p) return json({ ok: false, error: "message_not_found" });
          p.updates.push({ text: body.text, blocks: body.blocks ?? [] });
          return json({ ok: true, ts: p.ts, channel: p.channel });
        }
        case "users.info": {
          const u = s.users[body.user];
          if (!u) return json({ ok: false, error: "user_not_found" });
          return json({ ok: true, user: { id: body.user, name: u.name.toLowerCase(), real_name: u.name, is_email_confirmed: u.confirmed ?? false, profile: { display_name: u.name, ...(u.email ? { email: u.email } : {}) } } });
        }
        default:
          return json({ ok: false, error: "unknown_method" });
      }
    },
    websocket: {
      open(ws) {
        s.sockets.add(ws);
        if (s.hello) ws.send(JSON.stringify({ type: "hello", num_connections: s.sockets.size, connection_info: { app_id: "A100" } }));
      },
      message(_ws, m) {
        try {
          const j = JSON.parse(String(m));
          if (j.envelope_id) s.acks.push(j.envelope_id);
        } catch {}
      },
      close(ws) {
        s.sockets.delete(ws);
      },
    },
  });

  port = server.port!;
  const base = `http://127.0.0.1:${port}/api`;
  const push = (type: string, payload: unknown, extra: Record<string, unknown> = {}) => {
    const id = `env-${++env}`;
    for (const ws of s.sockets) ws.send(JSON.stringify({ envelope_id: id, type, payload, accepts_response_payload: false, ...extra }));
    return id;
  };
  let evt = 0;
  const event = (event: Record<string, unknown>, eventId = `Ev${++evt}`) => push("events_api", { team_id: TEAM, event_id: eventId, event: { ts: nextTs(), team: TEAM, ...event } });

  return {
    ...s,
    state: s,
    base,
    port,
    /** @corev in a channel. */
    mention: (user: string, text: string, o: { channel?: string; thread_ts?: string; eventId?: string } = {}) => event({ type: "app_mention", user, text: `<@${BOT_USER}> ${text}`, channel: o.channel ?? "C0WEB", ...(o.thread_ts ? { thread_ts: o.thread_ts } : {}) }, o.eventId),
    dm: (user: string, text: string) => event({ type: "message", channel_type: "im", user, text, channel: "D0DM" }),
    event,
    slash: (user: string, text: string, channel = "C0WEB") =>
      push("slash_commands", { command: "/corev", text, user_id: user, team_id: TEAM, channel_id: channel, channel_name: "web", response_url: `http://127.0.0.1:${port}/response/${channel}`, trigger_id: "t1" }),
    click: (user: string, msg: Posted, value: string, action = "corev_post") =>
      push("interactive", {
        type: "block_actions",
        user: { id: user, team_id: TEAM, username: user.toLowerCase() },
        team: { id: TEAM },
        channel: { id: msg.channel },
        container: { type: "message", message_ts: msg.ts, channel_id: msg.channel, thread_ts: msg.thread_ts },
        message: { ts: msg.ts, thread_ts: msg.thread_ts },
        actions: [{ action_id: action, value, block_id: "b1" }],
        response_url: `http://127.0.0.1:${port}/response/${msg.channel}`,
      }),
    push,
    /** Slack asks the app to reconnect. */
    disconnect: (reason = "refresh_requested") => {
      for (const ws of s.sockets) ws.send(JSON.stringify({ type: "disconnect", reason }));
    },
    /** The connection drops without a word. */
    drop: () => {
      for (const ws of s.sockets) ws.close(1011, "gone");
    },
    connected: () => s.sockets.size,
    /** Messages and ephemerals the bot sent, newest last. */
    sent: (kind?: Posted["kind"]) => s.posts.filter((p) => !kind || p.kind === kind),
    last: (kind?: Posted["kind"]) => s.posts.filter((p) => !kind || p.kind === kind).at(-1),
    /** The latest look of a message (after its edits). */
    view: (p: Posted) => p.updates.at(-1) ?? { text: p.text, blocks: p.blocks },
    close: () => server.stop(true),
  };
}

export type FakeSlack = Awaited<ReturnType<typeof fakeSlack>>;

/** Waits until `fn` returns something truthy. */
export async function until<T>(fn: () => T | Promise<T>, ms = 5000, what = "condition"): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(10);
  }
}
