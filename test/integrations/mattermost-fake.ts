import { randomBytes } from "node:crypto";
import type { ServerWebSocket } from "bun";

// A fake Mattermost on loopback: the REST API (/api/v4) and the WebSocket events API
// (authentication_challenge, hello, ping, "posted" events), so the bot can be driven
// end to end. Ids are Mattermost-shaped (26 lowercase characters) and made at runtime.

export const mmId = () => randomBytes(20).toString("hex").slice(0, 26);
export const MM_TOKEN = randomBytes(20).toString("hex").slice(0, 26);
export const MM_BOT = mmId();
export const MM_CHANNEL = mmId();
export const MM_TEAM = mmId();

export interface MmPost {
  id: string;
  channel_id: string;
  root_id: string;
  message: string;
  props: any;
  edits: { message: string; props: any }[];
  ephemeral?: string;
}

export async function fakeMattermost(o: { users?: Record<string, { username: string; email?: string; auth_service?: string }>; members?: string[] } = {}) {
  const users = o.users ?? {};
  const state = { opens: 0, auths: 0, pings: 0, answerPings: true, ephemeralForbidden: false, badSocketToken: false };
  const posts: MmPost[] = [];
  const channelMembers = new Set(o.members ?? Object.keys(users));
  const dms = new Map<string, string>();
  const sockets = new Set<ServerWebSocket<unknown>>();
  let seq = 0;

  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, srv): Promise<Response | undefined> {
      const p = new URL(req.url).pathname;
      if (p === "/api/v4/websocket") {
        state.opens++;
        return srv.upgrade(req, { data: undefined }) ? undefined : new Response("no", { status: 400 });
      }
      if (req.headers.get("authorization") !== `Bearer ${MM_TOKEN}`) return json({ id: "api.context.session_expired.app_error", message: "Invalid or expired session, please login again.", status_code: 401 }, 401);
      const path = p.slice("/api/v4".length);
      const body: any = req.method === "GET" ? null : await req.json().catch(() => null);
      if (path === "/users/me") return json({ id: MM_BOT, username: "corev", is_bot: true });
      if (path === "/users/me/teams") return json([{ id: MM_TEAM, name: "acme" }]);
      const u = /^\/users\/(\w+)$/.exec(path);
      if (u) {
        const x = users[u[1]!];
        return x ? json({ id: u[1], ...x }) : json({ message: "not found" }, 404);
      }
      if (path === "/posts" && req.method === "POST") {
        const id = mmId();
        posts.push({ id, channel_id: body.channel_id, root_id: body.root_id ?? "", message: body.message ?? "", props: body.props ?? {}, edits: [] });
        return json({ id, channel_id: body.channel_id, user_id: MM_BOT }, 201);
      }
      if (path === "/posts/ephemeral" && req.method === "POST") {
        if (state.ephemeralForbidden) return json({ id: "api.context.permissions.app_error", message: "You do not have the appropriate permissions." }, 403);
        const id = mmId();
        posts.push({ id, channel_id: body.post.channel_id, root_id: body.post.root_id ?? "", message: body.post.message ?? "", props: body.post.props ?? {}, edits: [], ephemeral: body.user_id });
        return json({ id }, 201);
      }
      const pp = /^\/posts\/(\w+)(\/patch)?$/.exec(path);
      if (pp) {
        const post = posts.find((x) => x.id === pp[1]);
        if (!post) return json({ message: "not found" }, 404);
        if (pp[2] && req.method === "PUT") {
          post.edits.push({ message: body.message, props: body.props });
          return json({ id: post.id });
        }
        return json({ id: post.id, user_id: MM_BOT, channel_id: post.channel_id, root_id: post.root_id });
      }
      if (path === "/channels/direct" && req.method === "POST") {
        const other = (body as string[]).find((x) => x !== MM_BOT)!;
        if (!dms.has(other)) dms.set(other, mmId());
        return json({ id: dms.get(other), type: "D" }, 201);
      }
      const cm = /^\/channels\/(\w+)\/members\/(\w+)$/.exec(path);
      if (cm) return channelMembers.has(cm[2]!) ? json({ channel_id: cm[1], user_id: cm[2] }) : json({ message: "not a member" }, 404);
      const ch = /^\/channels\/(\w+)$/.exec(path);
      if (ch) return json({ id: ch[1], type: [...dms.values()].includes(ch[1]!) ? "D" : "O" });
      return json({ message: "not here" }, 404);
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
      },
      message(ws, raw) {
        const m = JSON.parse(String(raw));
        if (m.action === "authentication_challenge") {
          if (state.badSocketToken || m.data?.token !== MM_TOKEN) {
            ws.send(JSON.stringify({ status: "FAIL", seq_reply: m.seq, error: { id: "api.web_socket_router.not_authenticated.app_error" } }));
            return;
          }
          state.auths++;
          ws.send(JSON.stringify({ status: "OK", seq_reply: m.seq }));
          ws.send(JSON.stringify({ event: "hello", data: { server_version: "9.11.0" }, broadcast: {}, seq: seq++ }));
          return;
        }
        if (m.action === "ping") {
          state.pings++;
          if (state.answerPings) ws.send(JSON.stringify({ status: "OK", seq_reply: m.seq, data: { text: "pong" } }));
        }
      },
      close(ws) {
        sockets.delete(ws);
      },
    },
  });

  const emit = (data: unknown) => {
    for (const ws of sockets) ws.send(JSON.stringify({ event: "posted", data, broadcast: { channel_id: (data as any).channel_id }, seq: seq++ }));
  };

  return {
    url: `http://127.0.0.1:${server.port}`,
    state,
    posts,
    dms,
    channelMembers,
    connected: () => sockets.size,
    /** A post that mentions @corev in the channel; returns its id. */
    mention(user: string, text: string, opts: { id?: string; root?: string; channel?: string } = {}) {
      const id = opts.id ?? mmId();
      const post = { id, user_id: user, channel_id: opts.channel ?? MM_CHANNEL, root_id: opts.root ?? "", message: `@corev ${text}`, type: "", props: {} };
      emit({ channel_type: "O", channel_id: post.channel_id, team_id: MM_TEAM, post: JSON.stringify(post), mentions: JSON.stringify([MM_BOT]), sender_name: `@${users[user]?.username ?? user}` });
      return id;
    },
    chatter(user: string, text: string) {
      const post = { id: mmId(), user_id: user, channel_id: MM_CHANNEL, root_id: "", message: text, type: "", props: {} };
      emit({ channel_type: "O", channel_id: MM_CHANNEL, team_id: MM_TEAM, post: JSON.stringify(post) });
    },
    dm(user: string, text: string) {
      if (!dms.has(user)) dms.set(user, mmId());
      const post = { id: mmId(), user_id: user, channel_id: dms.get(user)!, root_id: "", message: text, type: "", props: {} };
      emit({ channel_type: "D", channel_id: post.channel_id, post: JSON.stringify(post) });
      return post.channel_id;
    },
    dropAll() {
      for (const ws of sockets) ws.close(1011, "server restart");
    },
    /** What the Mattermost server POSTs to a button's integration URL when `user` presses it. */
    pressBody(post: MmPost, user: string, opts: { trigger?: string; context?: Record<string, unknown> } = {}) {
      const att = (post.edits.at(-1)?.props ?? post.props).attachments?.[0];
      const action = att?.actions?.[0];
      return {
        url: action?.integration?.url as string,
        body: { user_id: user, user_name: users[user]?.username ?? user, channel_id: post.channel_id, team_id: MM_TEAM, post_id: post.id, trigger_id: opts.trigger ?? randomBytes(8).toString("hex"), type: "", context: opts.context ?? action?.integration?.context },
      };
    },
    close() {
      for (const ws of sockets) ws.close(1001);
      server.stop(true);
    },
  };
}

export type FakeMattermost = Awaited<ReturnType<typeof fakeMattermost>>;
