import type { ChatRuntime } from "../chat/run";
import type { ChatAdapter, ChatPlace, ChatReply, ChatUser } from "../chat/types";
import type { IntegrationRecord, IntegrationStatus } from "../types";
import { checkResponseUrl, SlackError, slackCall } from "./api";
import { DESCRIBE_ACTION, describeValue, POST_ACTION, renderSlack } from "./render";
import { type SocketOptions, SocketMode } from "./socket";

// One Slack connection: the socket, the events it carries (app_mention, DMs, /corev,
// the Post to PR button) turned into chat runtime calls, and the ChatAdapter that sends
// and edits the bot's messages with the bot token.

export interface SlackBotOptions {
  record: IntegrationRecord;
  botToken: string;
  appToken: string;
  base: string;
  runtime: ChatRuntime;
  setStatus(s: Omit<IntegrationStatus, "at">): void;
  socket?: Partial<Pick<SocketOptions, "minBackoffMs" | "maxBackoffMs" | "helloTimeoutMs">>;
}

interface Profile {
  name?: string;
  email?: string;
  verified: boolean;
  at: number;
}

const PROFILE_TTL = 10 * 60_000;
const RESPONSE_URL_TTL = 30 * 60_000;

export class SlackBot {
  private socket: SocketMode;
  private detach: (() => void) | null = null;
  private self: { user_id: string; bot_id?: string; team?: string; team_id?: string; user?: string } | null = null;
  private seen = new Set<string>();
  private profiles = new Map<string, Profile>();
  /** Recent /corev response URLs by "channel|user": the fallback when the bot isn't in that channel. */
  private responseUrls = new Map<string, { url: string; at: number }>();
  readonly adapter: ChatAdapter;

  constructor(private o: SlackBotOptions) {
    this.adapter = {
      send: (place, reply, to) => this.send(place, reply, to),
      edit: (place, message, reply) => this.edit(place, message, reply),
      email: async (u) => {
        const p = await this.profile(u.id);
        return p?.email ? { email: p.email, verified: p.verified } : null;
      },
    };
    this.socket = new SocketMode({
      appToken: o.appToken,
      base: o.base,
      ...o.socket,
      onEnvelope: (type, payload) => this.envelope(type, payload),
      onStatus: (s) => {
        if (s.state === "connected") {
          const who = this.self ? `@${this.self.user ?? "corev"}${this.self.team ? ` in ${this.self.team}` : ""}` : "Slack";
          o.setStatus({ state: "connected", detail: `Connected as ${who} (Socket Mode)` });
        } else o.setStatus(s);
      },
    });
  }

  private call<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, form = false) {
    return slackCall<T>(method, this.o.botToken, params, { base: this.o.base, form });
  }

  /** Checks the bot token, then opens the socket. */
  async start() {
    try {
      this.self = await this.call("auth.test");
    } catch (e) {
      this.o.setStatus({ state: "error", detail: (e as Error).message });
      if (e instanceof SlackError && e.fatal) return;
    }
    this.detach = this.o.runtime.attach(this.o.record, this.adapter);
    this.socket.start();
  }

  async stop() {
    this.detach?.();
    this.detach = null;
    await this.socket.stop();
  }

  /** For tests: how many sockets it opened. */
  get connections() {
    return this.socket.connections;
  }

  // ---------------------------------------------------------------- events

  private async envelope(type: string, payload: any) {
    if (!payload || typeof payload !== "object") return;
    if (type === "events_api") return this.event(payload);
    if (type === "slash_commands") return this.slash(payload);
    if (type === "interactive") return this.interactive(payload);
  }

  /** Slack may deliver one event twice (retries): handle it once. */
  private once(id: unknown): boolean {
    if (typeof id !== "string" || !id) return true;
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value!);
    return true;
  }

  private async user(id: string, team: string | undefined): Promise<ChatUser> {
    const p = await this.profile(id);
    return { provider: "slack", id, ...(team ? { team } : {}), ...(p?.name ? { name: p.name } : {}) };
  }

  private async event(p: any) {
    const ev = p.event;
    if (!ev || typeof ev !== "object" || !this.once(p.event_id)) return;
    // Never answer bots (corev itself included) or edits, joins and other message subtypes.
    if (ev.bot_id || ev.subtype || !ev.user || ev.user === this.self?.user_id) return;
    const team = typeof ev.team === "string" ? ev.team : typeof p.team_id === "string" ? p.team_id : undefined;
    if (ev.type === "app_mention") {
      const place: ChatPlace = { conversation: String(ev.channel), thread: String(ev.thread_ts ?? ev.ts) };
      return this.o.runtime.message(this.o.record, await this.user(String(ev.user), team), place, String(ev.text ?? ""));
    }
    if (ev.type === "message" && ev.channel_type === "im") {
      const place: ChatPlace = { conversation: String(ev.channel), thread: String(ev.thread_ts ?? ""), direct: true };
      return this.o.runtime.message(this.o.record, await this.user(String(ev.user), team), place, String(ev.text ?? ""));
    }
  }

  private async slash(p: any) {
    if (typeof p.user_id !== "string" || typeof p.channel_id !== "string") return;
    const url = checkResponseUrl(p.response_url, this.o.base);
    if (url) {
      this.responseUrls.set(`${p.channel_id}|${p.user_id}`, { url, at: Date.now() });
      if (this.responseUrls.size > 500) this.responseUrls.delete(this.responseUrls.keys().next().value!);
    }
    const direct = p.channel_name === "directmessage" || String(p.channel_id).startsWith("D");
    const place: ChatPlace = { conversation: p.channel_id, thread: "", ...(direct ? { direct: true } : {}) };
    return this.o.runtime.message(this.o.record, await this.user(p.user_id, typeof p.team_id === "string" ? p.team_id : undefined), place, String(p.text ?? ""));
  }

  private async interactive(p: any) {
    if (p.type !== "block_actions" || !Array.isArray(p.actions) || typeof p.user?.id !== "string") return;
    const channel = String(p.channel?.id ?? p.container?.channel_id ?? "");
    if (!channel) return;
    const team = typeof p.user.team_id === "string" ? p.user.team_id : typeof p.team?.id === "string" ? p.team.id : undefined;
    const thread = String(p.message?.thread_ts ?? p.container?.thread_ts ?? p.message?.ts ?? p.container?.message_ts ?? "");
    const place: ChatPlace = { conversation: channel, thread, ...(channel.startsWith("D") ? { direct: true } : {}) };
    for (const a of p.actions) {
      if (typeof a?.value !== "string") continue;
      const draft = a.action_id === DESCRIBE_ACTION ? describeValue(a.value) : null;
      if (a.action_id !== POST_ACTION && !draft) continue;
      await this.o.runtime.action(this.o.record, await this.user(p.user.id, team), place, draft ? { kind: "describe", ...draft } : { kind: "post", review_id: a.value });
    }
  }

  // ---------------------------------------------------------------- the adapter

  private async send(place: ChatPlace, reply: ChatReply, to: ChatUser): Promise<string | null> {
    const m = renderSlack(reply);
    const thread = place.thread ? { thread_ts: place.thread } : {};
    if (reply.private && !place.direct) {
      try {
        await this.call("chat.postEphemeral", { channel: place.conversation, user: to.id, ...m, ...thread });
        return null;
      } catch (e) {
        if (await this.viaResponseUrl(place, to, m, "ephemeral")) return null;
        throw e;
      }
    }
    try {
      const r = await this.call<{ ts: string }>("chat.postMessage", { channel: place.conversation, ...m, ...thread, unfurl_links: false, unfurl_media: false });
      return r.ts;
    } catch (e) {
      // /corev in a channel the bot isn't in: answer through the command's response URL (no live edits then).
      if (e instanceof SlackError && (e.code === "not_in_channel" || e.code === "channel_not_found") && (await this.viaResponseUrl(place, to, m, "in_channel"))) return null;
      throw e;
    }
  }

  private async viaResponseUrl(place: ChatPlace, to: ChatUser, m: { text: string; blocks: unknown[] }, kind: "ephemeral" | "in_channel"): Promise<boolean> {
    const k = `${place.conversation}|${to.id}`;
    const r = this.responseUrls.get(k);
    if (!r || r.at < Date.now() - RESPONSE_URL_TTL) return false;
    const res = await fetch(r.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ response_type: kind, replace_original: false, ...m }), signal: AbortSignal.timeout(10_000) }).catch(() => null);
    return !!res?.ok;
  }

  private async edit(place: ChatPlace, message: string, reply: ChatReply) {
    await this.call("chat.update", { channel: place.conversation, ts: message, ...renderSlack(reply) });
  }

  /** users.info, cached: the display name, and the email when the app has users:read.email. */
  private async profile(id: string): Promise<Profile | null> {
    const hit = this.profiles.get(id);
    if (hit && hit.at > Date.now() - PROFILE_TTL) return hit;
    try {
      const r = await this.call<{ user?: any }>("users.info", { user: id }, true);
      const u = r.user ?? {};
      const p: Profile = {
        name: String(u.profile?.display_name || u.real_name || u.name || "") || undefined,
        email: typeof u.profile?.email === "string" ? u.profile.email : undefined,
        // Slack only vouches for an address the person confirmed.
        verified: u.is_email_confirmed === true && !u.is_bot && !u.deleted,
        at: Date.now(),
      };
      this.profiles.set(id, p);
      if (this.profiles.size > 2000) this.profiles.delete(this.profiles.keys().next().value!);
      return p;
    } catch {
      return null;
    }
  }
}
