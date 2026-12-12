import { runAs, SYSTEM_ACTOR } from "../../auth/worker";
import type { IntegrationDriver, IntegrationRecord, IntegrationStatus } from "../types";
import { lanesLine, SEVERITIES, STATE_COLOR, STATE_LABEL, STATE_EMOJI } from "./card";
import { chatConfigProblems } from "./config";
import { DISCORD_API, DiscordError, DiscordRest } from "./discord-api";
import { DiscordGateway, type GatewayOptions } from "./discord-gateway";
import { apiBaseProblems, cut, devBase, safeUrl, Seen, shortTokens } from "./hooks";
import { chatRuntime, type ChatRuntime } from "./run";
import type { ChatAdapter, ChatPlace, ChatReply, ChatUser } from "./types";

// The Discord bot (plan §7): a Gateway connection from the tenant's worker, so it needs no
// public URL. People mention @corev in a channel, DM it, or use /corev; replies are
// embeds in a reply to their message, edited live; Post to PR is a button. Private
// answers are ephemeral when Discord allows it (slash commands and button presses) and a
// DM otherwise.
//
// Secret: bot_token (Developer Portal → Bot → Reset Token). Config: the shared chat settings,
// plus `api_base` for a fake Discord in development.

export const DISCORD_POST = "corev_post";
const KNOWN = new Set(["allow", "match_email", "channels", "api_base"]);
/** View Channel, Send Messages, Embed Links, Read Message History, Use Application Commands, Send Messages in Threads. */
export const DISCORD_PERMISSIONS = (1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 16n) | (1n << 31n) | (1n << 38n);
const EPHEMERAL = 1 << 6;
/** Interaction tokens last 15 minutes. */
const INTERACTION_TTL = 14 * 60_000;

/** The /corev command corev registers (global; Discord may take a moment to show it). */
export const DISCORD_COMMAND = {
  name: "corev",
  description: "Ask corev to review a pull request, or what's running",
  type: 1,
  contexts: [0, 1],
  options: [{ type: 3, name: "command", description: "review <PR link> [quick|standard|deep] [post], status, link or help", required: false, max_length: 1500 }],
};

/** Discord markdown is literal for these: escaped so PR titles can't format, mention or link. */
export const escDiscord = (s: string) => s.replace(/([\\*_~`|>#[\]()-])/g, "\\$1").replace(/@/g, "@\u200b");

const hex = (c: string) => Number.parseInt(c.slice(1), 16);

/** Summary markdown → Discord markdown: mentions defused, headings bold, links kept only if http(s). */
function summaryMd(md: string): string {
  return md
    .replace(/@/g, "@\u200b")
    .replace(/<([@#][!&]?\d+)>/g, "<\u200b$1>")
    .replace(/^#{1,6}\s+(.+)$/gm, "**$1**")
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) => (safeUrl(u) ? `[${t}](${u})` : t));
}

export interface DiscordMessage {
  content: string;
  embeds: unknown[];
  components: unknown[];
  allowed_mentions: { parse: string[] };
}

export function renderDiscord(r: ChatReply): DiscordMessage {
  const embeds: unknown[] = [];
  const c = r.review;
  if (c) {
    const fields: unknown[] = [];
    const lanes = lanesLine(c, "\n");
    if (lanes) fields.push({ name: "Agents", value: cut(escDiscord(lanes), 1024) });
    if (c.severities) {
      const parts = SEVERITIES.filter(([k]) => c.severities![k]).map(([k, e]) => `${e} ${c.severities![k]} ${k}`);
      fields.push({ name: "Findings", value: parts.length ? parts.join("  ") : "✨ No findings" });
    }
    if (c.error) fields.push({ name: "Why", value: cut(escDiscord(c.error), 1024) });
    embeds.push({
      title: cut(c.title, 256),
      ...(safeUrl(c.url) ? { url: c.url } : {}),
      color: hex(STATE_COLOR[c.state]),
      description: cut([`${STATE_EMOJI[c.state]} ${STATE_LABEL[c.state]}${c.changes ? ` · bundle of ${c.changes} changes` : ""}${c.posted ? " · posted to the PR" : ""}`, c.summary ? summaryMd(c.summary) : ""].filter(Boolean).join("\n\n"), 4096),
      ...(fields.length ? { fields } : {}),
      ...(c.tokens ? { footer: { text: `${shortTokens(c.tokens)} tokens · corev` } } : { footer: { text: "corev" } }),
    });
  }
  const buttons: unknown[] = [];
  for (const a of r.actions ?? []) {
    if (a.kind === "post" && a.review_id) buttons.push({ type: 2, style: 1, label: cut(a.label, 80), custom_id: cut(`${DISCORD_POST}:${a.review_id}`, 100), emoji: { name: "📤" } });
    else if (a.kind === "link" && safeUrl(a.url)) buttons.push({ type: 2, style: 5, label: cut(a.label, 80), url: a.url });
  }
  // With a card, the text is only a notification line; without one, it's the message.
  // allowed_mentions (no parse) keeps any @everyone or <@id> in it from pinging anyone.
  const content = c ? "" : cut(r.text, 2000);
  return { content, embeds, components: buttons.length ? [{ type: 1, components: buttons.slice(0, 5) }] : [], allowed_mentions: { parse: [] } };
}

export interface DiscordBotOptions {
  record: IntegrationRecord;
  token: string;
  base: string;
  runtime: ChatRuntime;
  setStatus(s: Omit<IntegrationStatus, "at">): void;
  gateway?: Partial<Pick<GatewayOptions, "minBackoffMs" | "maxBackoffMs" | "helloTimeoutMs">>;
}

/** A slash command or button press corev answered with "thinking"; its token lets corev reply privately. */
interface Pending {
  app: string;
  token: string;
  /** Whether @original (the deferred "thinking…") was filled yet. */
  used: boolean;
  at: number;
}

export class DiscordBot {
  readonly rest: DiscordRest;
  readonly gateway: DiscordGateway;
  readonly adapter: ChatAdapter;
  private detach: (() => void) | null = null;
  private seen = new Seen();
  private dms = new Map<string, string>();
  /** "channel|user" → the latest interaction corev deferred there. */
  private pending = new Map<string, Pending>();
  private registered = false;

  constructor(private o: DiscordBotOptions) {
    this.rest = new DiscordRest(o.token, o.base);
    this.adapter = { send: (p, r, to) => this.send(p, r, to), edit: (p, id, r) => this.edit(p, id, r) };
    this.gateway = new DiscordGateway({
      token: o.token,
      rest: this.rest,
      allowAnyUrl: o.base !== DISCORD_API,
      ...o.gateway,
      onDispatch: (t, d) => this.dispatch(t, d),
      onStatus: (s) => {
        if (s.state === "connected") {
          const me = this.gateway.self;
          o.setStatus({ state: "connected", detail: `Connected as @${me?.username ?? "corev"} (Gateway)` });
        } else o.setStatus(s);
      },
    });
  }

  async start() {
    this.detach = this.o.runtime.attach(this.o.record, this.adapter);
    this.gateway.start();
  }

  async stop() {
    this.detach?.();
    this.detach = null;
    await this.gateway.stop();
  }

  // ---------------------------------------------------------------- events

  private async dispatch(type: string, d: any) {
    if (!d || typeof d !== "object") return;
    if (type === "READY") return this.registerCommand(d);
    if (type === "MESSAGE_CREATE") return this.message(d);
    if (type === "INTERACTION_CREATE") return this.interaction(d);
  }

  /** Registers /corev once per connection (bulk overwrite is idempotent). */
  private async registerCommand(d: any) {
    const app = String(d.application?.id ?? "");
    if (!app || this.registered) return;
    try {
      await this.rest.call("PUT", `/applications/${app}/commands`, [DISCORD_COMMAND]);
      this.registered = true;
    } catch (e) {
      console.error("[discord] registering /corev:", (e as Error).message);
    }
  }

  private userOf(u: any, guild: string | undefined): ChatUser {
    return { provider: "discord", id: String(u.id), ...(guild ? { team: guild } : {}), name: String(u.global_name || u.username || u.id) };
  }

  private async message(m: any) {
    const author = m.author;
    if (!author || author.bot || m.webhook_id || !this.gateway.self) return;
    // Plain messages and replies only (not joins, pins, thread starters…).
    if (m.type !== 0 && m.type !== 19) return;
    if (!this.seen.first(`m:${m.id}`)) return;
    const me = this.gateway.self.id;
    const guild = typeof m.guild_id === "string" ? m.guild_id : undefined;
    const direct = !guild;
    const mentioned = Array.isArray(m.mentions) && m.mentions.some((u: any) => String(u?.id) === me);
    if (!direct && !mentioned) return;
    const text = String(m.content ?? "").replace(new RegExp(`<@!?${me}>`, "g"), " ");
    const place: ChatPlace = { conversation: String(m.channel_id), thread: String(m.id), ...(direct ? { direct: true } : {}) };
    return this.o.runtime.message(this.o.record, this.userOf(author, guild), place, text);
  }

  private async interaction(i: any) {
    if (!this.seen.first(`i:${i.id}`)) return;
    const u = i.member?.user ?? i.user;
    if (!u?.id || typeof i.token !== "string" || typeof i.channel_id !== "string") return;
    const guild = typeof i.guild_id === "string" ? i.guild_id : undefined;
    const user = this.userOf(u, guild);
    const app = String(i.application_id ?? "");
    const place: ChatPlace = { conversation: i.channel_id, thread: "", ...(guild ? {} : { direct: true }) };
    // Answer within 3 s: a deferred, private "thinking" for commands, a silent ack for buttons.
    if (i.type === 2 && i.data?.name === "corev") {
      await this.rest.call("POST", `/interactions/${i.id}/${i.token}/callback`, { type: 5, data: { flags: EPHEMERAL } }, { auth: false });
      this.remember(place.conversation, user.id, { app, token: i.token, used: false, at: Date.now() });
      const arg = Array.isArray(i.data.options) ? i.data.options.find((o: any) => o?.name === "command")?.value : "";
      return this.o.runtime.message(this.o.record, user, place, String(arg ?? ""));
    }
    if (i.type === 3 && typeof i.data?.custom_id === "string" && i.data.custom_id.startsWith(`${DISCORD_POST}:`)) {
      await this.rest.call("POST", `/interactions/${i.id}/${i.token}/callback`, { type: 6 }, { auth: false });
      // The deferred update has no message of its own: private replies are follow-ups.
      this.remember(place.conversation, user.id, { app, token: i.token, used: true, at: Date.now() });
      const thread = String(i.message?.message_reference?.message_id ?? i.message?.id ?? "");
      return this.o.runtime.action(this.o.record, user, { ...place, thread }, { kind: "post", review_id: i.data.custom_id.slice(DISCORD_POST.length + 1) });
    }
  }

  private remember(channel: string, user: string, p: Pending) {
    this.pending.set(`${channel}|${user}`, p);
    if (this.pending.size > 500) this.pending.delete(this.pending.keys().next().value!);
  }

  // ---------------------------------------------------------------- the adapter

  private async send(place: ChatPlace, reply: ChatReply, to: ChatUser): Promise<string | null> {
    const m = renderDiscord(reply);
    const k = `${place.conversation}|${to.id}`;
    const p = this.pending.get(k);
    const live = p && p.at > Date.now() - INTERACTION_TTL ? p : null;
    if (reply.private) {
      if (live) {
        if (!live.used) {
          live.used = true;
          await this.rest.call("PATCH", `/webhooks/${live.app}/${live.token}/messages/@original`, m, { auth: false });
        } else await this.rest.call("POST", `/webhooks/${live.app}/${live.token}`, { ...m, flags: EPHEMERAL }, { auth: false });
        return null;
      }
      if (place.direct) {
        await this.rest.call("POST", `/channels/${place.conversation}/messages`, { ...m, ...(place.thread ? { message_reference: { message_id: place.thread, fail_if_not_exists: false } } : {}) });
        return null;
      }
      // A mention in a channel: no ephemeral messages there, so a DM.
      await this.rest.call("POST", `/channels/${await this.dm(to.id)}/messages`, m);
      return null;
    }
    const posted = await this.rest.call<{ id: string }>("POST", `/channels/${place.conversation}/messages`, {
      ...m,
      ...(place.thread ? { message_reference: { message_id: place.thread, fail_if_not_exists: false } } : {}),
    });
    // A /corev answered in the channel: the private "thinking…" says where.
    if (live && !live.used) {
      live.used = true;
      await this.rest.call("PATCH", `/webhooks/${live.app}/${live.token}/messages/@original`, { content: "Started: see the message in the channel.", embeds: [], components: [] }, { auth: false }).catch(() => {});
    }
    return posted.id;
  }

  private async edit(place: ChatPlace, id: string, reply: ChatReply) {
    await this.rest.call("PATCH", `/channels/${place.conversation}/messages/${id}`, renderDiscord(reply));
  }

  private async dm(user: string): Promise<string> {
    const hit = this.dms.get(user);
    if (hit) return hit;
    const ch = await this.rest.call<{ id: string }>("POST", "/users/@me/channels", { recipient_id: user });
    this.dms.set(user, ch.id);
    if (this.dms.size > 2000) this.dms.delete(this.dms.keys().next().value!);
    return ch.id;
  }
}

// ---------------------------------------------------------------- the driver

const TOKEN_RE = /^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/;

/** The invite link that adds the bot to a server with the permissions it needs. */
export const discordInviteUrl = (appId: string) => `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(appId)}&scope=bot%20applications.commands&permissions=${DISCORD_PERMISSIONS}`;

export const discordDriver: IntegrationDriver = {
  kind: "discord",
  name: "Discord",
  category: "chat",
  secretFields: ["bot_token"],

  validate(config, secrets) {
    const out = chatConfigProblems(config);
    for (const k of Object.keys(config)) if (!KNOWN.has(k)) out.push(`"${k}" isn't a Discord setting`);
    out.push(...apiBaseProblems(config.api_base));
    if (secrets.bot_token !== undefined && !TOKEN_RE.test(secrets.bot_token.trim())) out.push("that isn't a Discord bot token (Developer Portal → your app → Bot → Reset Token)");
    return out;
  },

  async test(ctx) {
    const token = ctx.secret("bot_token");
    if (!token) return { ok: false, detail: "Paste the bot token first." };
    const rest = new DiscordRest(token, devBase(ctx.record.config) ?? DISCORD_API);
    try {
      const me = await rest.call<{ username: string; id: string }>("GET", "/users/@me");
      const app = await rest.call<{ id: string; name?: string; flags?: number }>("GET", "/applications/@me").catch(() => null);
      const guilds = await rest.call<unknown[]>("GET", "/users/@me/guilds?limit=200").catch(() => null);
      await rest.call("GET", "/gateway/bot");
      const n = guilds?.length ?? 0;
      return { ok: true, detail: `Connected as @${me.username}${app?.name ? ` (${app.name})` : ""}, in ${n} ${n === 1 ? "server" : "servers"}.${n ? "" : " Invite it to a server to use it there."}` };
    } catch (e) {
      return { ok: false, detail: e instanceof DiscordError && e.status === 401 ? "Discord refused the bot token: reset it in the Developer Portal and paste the new one." : (e as Error).message };
    }
  },

  start(ctx) {
    const token = ctx.secret("bot_token")?.trim();
    if (!token) {
      ctx.setStatus({ state: "error", detail: "Paste the bot token to connect." });
      return { stop() {} };
    }
    return runAs(SYSTEM_ACTOR, async () => {
      const b = new DiscordBot({ record: ctx.record, token, base: devBase(ctx.record.config) ?? DISCORD_API, runtime: chatRuntime(), setStatus: ctx.setStatus });
      await b.start();
      return { stop: () => b.stop() };
    });
  },
};
