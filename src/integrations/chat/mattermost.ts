import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { IS_DEV } from "../../edition";
import { instanceFetch } from "../../policy/outbound-fetch";
import { runAs, SYSTEM_ACTOR } from "../../auth/worker";
import { tenant } from "../../worker/context";
import type { IntegrationDriver, IntegrationRecord, IntegrationStatus } from "../types";
import { lanesLine, severityLine, STATE_COLOR, stateLine } from "./card";
import { chatConfigProblems } from "./config";
import { cut, hookUrl, json, later, publicBase, publicUrlProblems, registerChatHook, safeUrl, Seen, shortTokens, type ChatHookRequest, type ChatHookResponse } from "./hooks";
import { chatRuntime, type ChatRuntime } from "./run";
import type { ChatAdapter, ChatPlace, ChatReply, ChatUser } from "./types";

// The Mattermost bot (plan §7): a bot account on a (usually self-hosted) Mattermost.
//   - Events: the WebSocket API (/api/v4/websocket, authenticated with the bot token),
//     "posted" events that mention the bot or are DMs. A ping every 30 s finds a dead
//     socket; any drop reconnects with backoff.
//   - Replies: REST (POST /posts in the thread, PATCH to edit, /posts/ephemeral for
//     private answers), with the review card as a message attachment.
//   - Post to PR: an interactive button. Mattermost's server calls the button's URL when
//     someone presses it, so corev must be reachable from Mattermost:
//     <public URL>/hooks/chat/<ws>/<integration>. The button's context carries a signature
//     (HMAC with a key only this corev knows) and the review id; Mattermost never shows
//     a button's integration URL or context to clients. The presser's channel membership
//     and the post's author are checked through the API before anything happens, and each
//     press (trigger id) is handled once.
//
// Secret: bot_token. Config: url (the Mattermost server), public_url (how Mattermost reaches
// corev, for the buttons), plus the shared chat settings.

const KNOWN = new Set(["allow", "match_email", "channels", "url", "public_url"]);
export const MM_POST = "corevpost";
const ACTION_TTL = 30 * 86_400_000;
const PING_MS = 30_000;
/** Sign-in services that vouch for a person's email (for Enterprise email matching). */
const SSO = new Set(["saml", "gitlab", "google", "office365", "openid", "ldap"]);

export class MattermostError extends Error {
  constructor(
    readonly status: number,
    readonly id: string,
    detail: string,
  ) {
    super(detail);
  }
  get fatal() {
    return this.status === 401;
  }
}

export class MattermostApi {
  constructor(
    readonly url: string,
    private token: string,
  ) {}

  async call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const res = await instanceFetch(`${this.url}/api/v4${path}`, {
        method,
        headers: { authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { "content-type": "application/json" }), "x-requested-with": "XMLHttpRequest" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 429 && attempt < 2) {
        const reset = Number(res.headers.get("x-ratelimit-reset") ?? res.headers.get("retry-after") ?? 1);
        await Bun.sleep(Math.min(20, Math.max(1, reset)) * 1000);
        continue;
      }
      const data = (await res.json().catch(() => null)) as any;
      if (!res.ok) {
        const detail = res.status === 401 ? "Mattermost refused the bot token" : res.status === 403 ? `the bot isn't allowed to do that (${String(data?.message ?? "403")})` : String(data?.message ?? `HTTP ${res.status}`);
        throw new MattermostError(res.status, String(data?.id ?? ""), `${method} ${path.split("?")[0]}: ${detail}`);
      }
      return data as T;
    }
  }
}

// ---------------------------------------------------------------- rendering

/** Mattermost markdown: escaped so PR titles can't mention, link or format. */
export const escMm = (s: string) => s.replace(/([\\*_~`|>#[\]()!])/g, "\\$1").replace(/@/g, "@\u200b");

/** Mentions in text corev didn't write can't notify anyone (@channel, @all, @someone); `@corev` in its own hints stays. */
const defuse = (s: string) => s.replace(/@(?!corev\b)/gi, "@\u200b");

function summaryMd(md: string): string {
  return defuse(md).replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) => (safeUrl(u) ? `[${t}](${u})` : t));
}

export interface MmMessage {
  message: string;
  props: { attachments?: unknown[] };
}

/** `button(review)`: the Post to PR button's integration ({ url, context }), or null when corev has no address Mattermost can reach. */
export function renderMattermost(r: ChatReply, button: (reviewId: string) => { url: string; context: Record<string, unknown> } | null): MmMessage {
  const c = r.review;
  const links = (r.actions ?? []).filter((a) => a.kind === "link" && safeUrl(a.url)).map((a) => `[${escMm(a.label)}](${a.url})`);
  if (!c) return { message: cut([defuse(r.text), ...(r.text.includes("http") ? [] : links)].join("\n"), 16_000), props: {} };
  const actions: unknown[] = [];
  for (const a of r.actions ?? []) {
    if (a.kind !== "post" || !a.review_id) continue;
    const b = button(a.review_id);
    if (b) actions.push({ id: MM_POST, name: cut(a.label, 60), type: "button", style: "primary", integration: b });
  }
  const fields: unknown[] = [];
  const sev = severityLine(c, "   ");
  if (sev) fields.push({ short: false, title: "Findings", value: sev });
  const lanes = lanesLine(c, "\n");
  if (lanes) fields.push({ short: false, title: "Agents", value: escMm(lanes) });
  if (c.error) fields.push({ short: false, title: "Why", value: escMm(cut(c.error, 500)) });
  const attachment = {
    fallback: cut(r.text, 300),
    color: STATE_COLOR[c.state],
    title: cut(c.title, 200),
    ...(safeUrl(c.url) ? { title_link: c.url } : {}),
    text: cut([stateLine(c), c.summary ? summaryMd(c.summary) : "", links.join(" · ")].filter(Boolean).join("\n\n"), 7000),
    ...(fields.length ? { fields } : {}),
    footer: c.tokens ? `corev · ${shortTokens(c.tokens)} tokens` : "corev",
    ...(actions.length ? { actions } : {}),
  };
  // The message itself stays short (it's the notification); the attachment is the card.
  return { message: "", props: { attachments: [attachment] } };
}

// ---------------------------------------------------------------- signed button context

export function signAction(key: Buffer, integration: string, reviewId: string, exp: number): string {
  return createHmac("sha256", key).update(`${integration}|${reviewId}|${exp}`).digest("base64url");
}

export function checkAction(key: Buffer, integration: string, ctx: any): string | null {
  if (!ctx || typeof ctx !== "object") return null;
  const { review_id, exp, sig } = ctx as { review_id?: unknown; exp?: unknown; sig?: unknown };
  if (typeof review_id !== "string" || typeof sig !== "string" || typeof exp !== "number" || exp < Date.now()) return null;
  const want = Buffer.from(signAction(key, integration, review_id, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? review_id : null;
}

/** The key that signs this integration's buttons: random, kept in the tenant's store. */
async function actionKey(integration: string): Promise<Buffer> {
  const k = `chat.mattermost.key:${integration}`;
  const store = tenant().store;
  let v = await store.get<string>(k);
  if (!v) {
    v = randomBytes(32).toString("base64url");
    await store.set(k, v);
  }
  return Buffer.from(v, "base64url");
}

// ---------------------------------------------------------------- the bot

export interface MattermostBotOptions {
  record: IntegrationRecord;
  url: string;
  token: string;
  runtime: ChatRuntime;
  setStatus(s: Omit<IntegrationStatus, "at">): void;
  /** Where Mattermost reaches corev for button presses (null: no buttons). */
  callback: string | null;
  /** The key that signs button contexts. */
  key: Buffer;
  minBackoffMs?: number;
  maxBackoffMs?: number;
  pingMs?: number;
}

type Closed = { reason: string; fatal?: boolean };

export class MattermostBot {
  readonly api: MattermostApi;
  readonly adapter: ChatAdapter;
  private stopped = false;
  private ws: WebSocket | null = null;
  private loop: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private detach: (() => void) | null = null;
  private unhook: (() => void) | null = null;
  private self: { id: string; username: string } | null = null;
  private seen = new Seen();
  private presses = new Seen(24 * 3600_000);
  private users = new Map<string, { name: string; email?: string; verified: boolean; at: number }>();
  private dms = new Map<string, string>();
  connections = 0;

  constructor(private o: MattermostBotOptions) {
    this.api = new MattermostApi(o.url, o.token);
    this.adapter = {
      send: (p, r, to) => this.send(p, r, to),
      edit: (p, id, r) => this.edit(p, id, r),
      email: async (u) => {
        const p = await this.profile(u.id);
        return p?.email ? { email: p.email, verified: p.verified } : null;
      },
    };
  }

  async start() {
    this.detach = this.o.runtime.attach(this.o.record, this.adapter);
    this.unhook = registerChatHook(this.o.record.id, (req) => this.hook(req));
    this.loop = this.run();
  }

  async stop() {
    this.stopped = true;
    this.detach?.();
    this.unhook?.();
    this.wake?.();
    try {
      this.ws?.close(1000, "corev stopping");
    } catch {}
    await this.loop?.catch(() => {});
  }

  /** For tests: drop the socket as a network failure would. */
  drop() {
    try {
      this.ws?.close(4900, "dropped");
    } catch {}
  }

  private button = (reviewId: string) => {
    if (!this.o.callback) return null;
    const exp = Date.now() + ACTION_TTL;
    return { url: this.o.callback, context: { action: "post", review_id: reviewId, exp, sig: signAction(this.o.key, this.o.record.id, reviewId, exp) } };
  };

  // ---------------------------------------------------------------- the socket

  private backoff(attempt: number) {
    const min = this.o.minBackoffMs ?? 1000;
    const max = this.o.maxBackoffMs ?? 60_000;
    const exp = Math.min(max, min * 2 ** Math.min(attempt, 16));
    return Math.round(exp / 2 + Math.random() * (exp / 2));
  }

  private sleep(ms: number) {
    return new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        this.wake = null;
        resolve();
      }, ms);
      this.wake = () => {
        clearTimeout(t);
        this.wake = null;
        resolve();
      };
    });
  }

  private async run() {
    let attempt = 0;
    while (!this.stopped) {
      let closed: Closed;
      try {
        this.self = await this.api.call<{ id: string; username: string }>("GET", "/users/me");
        if (this.stopped) break;
        closed = await this.connect(() => (attempt = 0));
      } catch (e) {
        closed = e instanceof MattermostError && e.fatal ? { reason: e.message, fatal: true } : { reason: (e as Error).message };
      }
      if (this.stopped) break;
      if (closed.fatal) {
        this.o.setStatus({ state: "error", detail: closed.reason });
        return;
      }
      const wait = this.backoff(attempt++);
      this.o.setStatus({ state: "connecting", detail: `reconnecting in ${Math.max(1, Math.round(wait / 1000))} s: ${closed.reason}` });
      await this.sleep(wait);
    }
  }

  private connect(ready: () => void): Promise<Closed> {
    return new Promise<Closed>((resolve) => {
      const wsUrl = `${this.o.url.replace(/^http/, "ws")}/api/v4/websocket`;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      this.connections++;
      let result: Closed = { reason: "the socket closed" };
      let settled = false;
      let seq = 1;
      let waiting: number | null = null;
      let ping: ReturnType<typeof setInterval> | null = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (ping) clearInterval(ping);
        clearTimeout(helloTimer);
        if (this.ws === ws) this.ws = null;
        resolve(result);
      };
      const close = (reason: string) => {
        result = { reason };
        try {
          ws.close(4900, reason.slice(0, 100));
        } catch {}
        finish();
      };
      const helloTimer = setTimeout(() => close("Mattermost didn't say hello"), 30_000);
      ws.onopen = () => {
        ws.send(JSON.stringify({ seq: seq++, action: "authentication_challenge", data: { token: this.o.token } }));
      };
      ws.onmessage = (ev) => {
        const m = json(typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer));
        if (!m || typeof m !== "object") return;
        if (m.seq_reply !== undefined) {
          if (m.seq_reply === waiting) waiting = null;
          if (m.status === "FAIL" && m.seq_reply === 1) {
            result = { reason: "Mattermost refused the bot token on the socket", fatal: true };
            try {
              ws.close(1000);
            } catch {}
            finish();
          }
          return;
        }
        if (m.event === "hello") {
          clearTimeout(helloTimer);
          ready();
          this.o.setStatus({ state: "connected", detail: `Connected as @${this.self?.username ?? "corev"} on ${new URL(this.o.url).host}` });
          ping = setInterval(() => {
            if (waiting !== null) return close("Mattermost stopped answering pings");
            waiting = seq;
            try {
              ws.send(JSON.stringify({ seq: seq++, action: "ping" }));
            } catch {}
          }, this.o.pingMs ?? PING_MS);
          return;
        }
        if (m.event === "posted") void this.posted(m.data).catch((e) => console.error("[mattermost] handling a post:", (e as Error).message));
      };
      ws.onerror = () => {
        if (result.reason === "the socket closed") result = { reason: "the socket failed" };
      };
      ws.onclose = (ev) => {
        if (!settled && result.reason === "the socket closed" && ev.code !== 1000) result = { reason: `the socket closed (${ev.code}${ev.reason ? ` ${ev.reason}` : ""})` };
        finish();
      };
    });
  }

  // ---------------------------------------------------------------- events

  private async posted(data: any) {
    if (!data || !this.self) return;
    const post = typeof data.post === "string" ? json(data.post) : data.post;
    if (!post || typeof post !== "object" || !post.id || !post.user_id) return;
    if (post.user_id === this.self.id || post.type || post.props?.from_bot === "true" || post.props?.from_webhook === "true") return;
    if (!this.seen.first(post.id)) return;
    const mentions = typeof data.mentions === "string" ? json(data.mentions) : data.mentions;
    const direct = data.channel_type === "D";
    const mentioned = Array.isArray(mentions) && mentions.includes(this.self.id);
    if (!direct && !mentioned) return;
    const text = String(post.message ?? "").replace(new RegExp(`@${this.self.username.replace(/[.\\-]/g, "\\$&")}\\b`, "gi"), " ");
    const place: ChatPlace = { conversation: String(post.channel_id), thread: String(post.root_id || post.id), ...(direct ? { direct: true } : {}) };
    const p = await this.profile(String(post.user_id));
    // Mattermost user ids are unique on the server: no team part.
    return this.o.runtime.message(this.o.record, { provider: "mattermost", id: String(post.user_id), ...(p?.name ? { name: p.name } : {}) }, place, text);
  }

  /** A button press, relayed by the Mattermost server. */
  private async hook(req: ChatHookRequest): Promise<ChatHookResponse> {
    const b = json(req.body);
    // The signature first: nothing else is looked at for a request corev didn't sign.
    const reviewId = checkAction(this.o.key, this.o.record.id, b?.context);
    if (!reviewId) return { status: 401, body: { error: "bad or expired button" } };
    const user = typeof b.user_id === "string" ? b.user_id : "";
    const channel = typeof b.channel_id === "string" ? b.channel_id : "";
    const postId = typeof b.post_id === "string" ? b.post_id : "";
    if (!/^\w{26}$/.test(user) || !/^\w{26}$/.test(channel) || !/^\w{26}$/.test(postId)) return { status: 400, body: { error: "missing ids" } };
    const press = typeof b.trigger_id === "string" && b.trigger_id ? b.trigger_id : `${postId}|${user}|${Math.floor(Date.now() / 5000)}`;
    if (!this.presses.first(press)) return { status: 200, body: {} };
    later(async () => {
      // The post must be the bot's, in that channel, and the presser a member of it.
      const post = await this.api.call<{ user_id: string; channel_id: string; root_id?: string }>("GET", `/posts/${postId}`);
      if (post.user_id !== this.self?.id || post.channel_id !== channel) return;
      await this.api.call("GET", `/channels/${channel}/members/${user}`);
      const p = await this.profile(user);
      const ch = await this.api.call<{ type: string }>("GET", `/channels/${channel}`).catch(() => ({ type: "O" }));
      const place: ChatPlace = { conversation: channel, thread: post.root_id || postId, ...(ch.type === "D" ? { direct: true } : {}) };
      await this.o.runtime.action(this.o.record, { provider: "mattermost", id: user, ...(p?.name ? { name: p.name } : {}) }, place, { kind: "post", review_id: reviewId });
    }, "mattermost button");
    // An empty answer leaves the card as it is; the runtime edits it when posted.
    return { status: 200, body: {} };
  }

  // ---------------------------------------------------------------- the adapter

  private async send(place: ChatPlace, reply: ChatReply, to: ChatUser): Promise<string | null> {
    const m = renderMattermost(reply, this.button);
    const root = place.thread ? { root_id: place.thread } : {};
    if (reply.private && !place.direct) {
      try {
        await this.api.call("POST", "/posts/ephemeral", { user_id: to.id, post: { channel_id: place.conversation, ...m, ...root } });
      } catch (e) {
        // Ephemeral posts need create_post_ephemeral, which Mattermost gives only to admins
        // by default: a DM instead.
        if (!(e instanceof MattermostError) || e.status !== 403) throw e;
        await this.api.call("POST", "/posts", { channel_id: await this.dm(to.id), ...m });
      }
      return null;
    }
    const r = await this.api.call<{ id: string }>("POST", "/posts", { channel_id: place.conversation, ...m, ...root });
    return r.id;
  }

  private async edit(_place: ChatPlace, id: string, reply: ChatReply) {
    const m = renderMattermost(reply, this.button);
    await this.api.call("PUT", `/posts/${id}/patch`, { message: m.message, props: m.props });
  }

  private async dm(user: string): Promise<string> {
    const hit = this.dms.get(user);
    if (hit) return hit;
    const ch = await this.api.call<{ id: string }>("POST", "/channels/direct", [this.self?.id, user]);
    this.dms.set(user, ch.id);
    if (this.dms.size > 2000) this.dms.delete(this.dms.keys().next().value!);
    return ch.id;
  }

  private async profile(id: string) {
    const hit = this.users.get(id);
    if (hit && hit.at > Date.now() - 10 * 60_000) return hit;
    try {
      const u = await this.api.call<{ username?: string; first_name?: string; last_name?: string; nickname?: string; email?: string; auth_service?: string; delete_at?: number; is_bot?: boolean }>("GET", `/users/${id}`);
      const name = [u.first_name, u.last_name].filter(Boolean).join(" ") || u.nickname || u.username || id;
      // Mattermost only shows the email when its privacy settings let the bot see it; an
      // address from single sign-on is vouched for by the identity provider.
      const p = { name, ...(u.email ? { email: u.email } : {}), verified: !!u.email && SSO.has(String(u.auth_service ?? "")) && !u.delete_at && !u.is_bot, at: Date.now() };
      this.users.set(id, p);
      if (this.users.size > 2000) this.users.delete(this.users.keys().next().value!);
      return p;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------- the driver

const urlOf = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\/+$/, "") : "");

export const mattermostDriver: IntegrationDriver = {
  kind: "mattermost",
  name: "Mattermost",
  category: "chat",
  secretFields: ["bot_token"],

  validate(config, secrets) {
    const out = chatConfigProblems(config);
    for (const k of Object.keys(config)) if (!KNOWN.has(k)) out.push(`"${k}" isn't a Mattermost setting`);
    if (config.url !== undefined) {
      try {
        const u = new URL(urlOf(config.url));
        if (!/^https?:$/.test(u.protocol) || u.search || u.username) out.push("url is your Mattermost's address, like https://chat.acme.dev");
        else if (u.protocol === "http:" && !IS_DEV && !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.(local|internal|lan)$/.test(u.hostname)) out.push("use https:// for a Mattermost outside your network");
      } catch {
        out.push("url is your Mattermost's address, like https://chat.acme.dev");
      }
    }
    out.push(...publicUrlProblems(config.public_url));
    if (secrets.bot_token !== undefined && !/^[a-z0-9]{26}$/.test(secrets.bot_token.trim())) out.push("that isn't a Mattermost access token (System Console → Bot Accounts → your bot → Create New Token)");
    return out;
  },

  async test(ctx) {
    const url = urlOf(ctx.record.config.url);
    const token = ctx.secret("bot_token")?.trim();
    if (!url) return { ok: false, detail: "Set your Mattermost's address first." };
    if (!token) return { ok: false, detail: "Paste the bot's access token first." };
    const api = new MattermostApi(url, token);
    try {
      const me = await api.call<{ username: string; is_bot?: boolean }>("GET", "/users/me");
      const teams = await api.call<unknown[]>("GET", "/users/me/teams").catch(() => []);
      const base = await publicBase(ctx.record.config);
      const buttons = base ? "" : " Set corev's public URL so the Post to PR button works.";
      return { ok: true, detail: `Connected as @${me.username}${me.is_bot ? "" : " (not a bot account)"}, in ${teams.length} ${teams.length === 1 ? "team" : "teams"}.${teams.length ? "" : " Add the bot to a team."}${buttons}` };
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  },

  start(ctx) {
    const url = urlOf(ctx.record.config.url);
    const token = ctx.secret("bot_token")?.trim();
    if (!url || !token) {
      ctx.setStatus({ state: "error", detail: !url ? "Set your Mattermost's address to connect." : "Paste the bot's access token to connect." });
      return { stop() {} };
    }
    return runAs(SYSTEM_ACTOR, async () => {
      const base = await publicBase(ctx.record.config);
      const b = new MattermostBot({
        record: ctx.record,
        url,
        token,
        runtime: chatRuntime(),
        setStatus: ctx.setStatus,
        callback: base ? hookUrl(base, tenant().id, ctx.record.id) : null,
        key: await actionKey(ctx.record.id),
      });
      await b.start();
      return { stop: () => b.stop() };
    });
  },
};
