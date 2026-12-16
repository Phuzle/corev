import { IS_DEV } from "../../edition";
import { runAs, SYSTEM_ACTOR } from "../../auth/worker";
import { tenant } from "../../worker/context";
import type { IntegrationDriver, IntegrationRecord, IntegrationStatus } from "../types";
import { lanesLine, severityLine, stateLine } from "./card";
import { chatConfigProblems } from "./config";
import { apiBaseProblems, cut, devBase, hookUrl, json, later, publicBase, publicUrlProblems, registerChatHook, safeUrl, Seen, shortTokens, type ChatHookRequest, type ChatHookResponse } from "./hooks";
import { bearer, JwtError, verifyJwt } from "./jwt";
import { chatRuntime, type ChatRuntime } from "./run";
import type { ChatAdapter, ChatPlace, ChatReply, ChatUser } from "./types";

// The Microsoft Teams bot (plan §7), through the Bot Framework. Teams can't open a
// connection to corev's worker: it POSTs activities to the bot's messaging endpoint,
// which must be a public HTTPS URL: <public URL>/hooks/chat/<ws>/<integration>.
//   - Inbound: each request carries a Bot Framework JWT. corev checks it before reading
//     anything else: signed by a key from Bot Framework's OpenID metadata (and endorsed for
//     the channel), issuer https://api.botframework.com, audience = the bot's app id, not
//     expired, and its serviceurl claim equal to the activity's serviceUrl (the only
//     address corev then sends to). Activities are handled once (by id), and an app
//     restricted to one Microsoft Entra tenant refuses others. corev answers 200 at once
//     and works afterwards (Teams waits 15 s at most).
//   - Outbound: the Bot Connector API at that serviceUrl, with a client-credentials token
//     for the app id and client secret (Entra ID, scope api.botframework.com/.default).
//     Replies go in the message's thread and are edited live; the card is an Adaptive Card
//     whose Post to PR button is an Action.Submit (Action.Execute invokes are handled too).
//   - Who: the sender's Entra object id (aadObjectId) with the tenant id, and for email
//     matching the member's UPN / email from the conversation's member list.
// Private answers: Teams has no ephemeral messages in channels, so a 1:1 chat with the bot.
//
// Secret: app_password (the client secret). Config: app_id, tenant_id (single-tenant apps;
// also limits who may use it), public_url, the shared chat settings, and `api_base` for a
// fake Teams in development (token, OpenID metadata, and plain-HTTP service URLs).

const KNOWN = new Set(["allow", "match_email", "channels", "app_id", "tenant_id", "public_url", "api_base"]);
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPENID = "https://login.botframework.com/v1/.well-known/openidconfiguration";
const ISSUER = "https://api.botframework.com";
const LOGIN = "https://login.microsoftonline.com";
export const TEAMS_POST = "corev_post";

// ---------------------------------------------------------------- rendering

/** Adaptive Card TextBlocks render a little markdown: escaped so PR text can't format or link. */
export const escTeams = (s: string) => s.replace(/([\\*_~`[\]()#>|-])/g, "\\$1").replace(/</g, "&lt;");

function summaryMd(md: string): string {
  return md.replace(/</g, "&lt;").replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) => (safeUrl(u) ? `[${t}](${u})` : t));
}

export interface TeamsMessage {
  type: "message";
  text?: string;
  textFormat?: "plain" | "markdown";
  attachments?: unknown[];
  summary?: string;
}

export function adaptiveCard(r: ChatReply): Record<string, unknown> {
  const c = r.review;
  const body: unknown[] = [];
  if (c) {
    body.push({ type: "TextBlock", text: escTeams(cut(c.title, 200)), weight: "Bolder", size: "Medium", wrap: true });
    body.push({ type: "TextBlock", text: escTeams(stateLine(c)), isSubtle: true, spacing: "None", wrap: true, color: c.state === "failed" ? "Attention" : c.state === "done" ? "Good" : "Default" });
    const lanes = lanesLine(c, "\n\n");
    if (lanes) body.push({ type: "TextBlock", text: escTeams(lanes), wrap: true, size: "Small" });
    const sev = severityLine(c, "   ");
    if (sev) body.push({ type: "TextBlock", text: sev, wrap: true, weight: "Bolder" });
    if (c.summary) body.push({ type: "TextBlock", text: cut(summaryMd(c.summary), 4000), wrap: true });
    if (c.error) body.push({ type: "TextBlock", text: `⚠️ ${escTeams(cut(c.error, 500))}`, wrap: true, color: "Attention", size: "Small" });
    if (c.tokens) body.push({ type: "TextBlock", text: `${shortTokens(c.tokens)} tokens`, isSubtle: true, size: "Small" });
  } else body.push({ type: "TextBlock", text: escTeams(cut(r.text, 4000)), wrap: true });
  const actions: unknown[] = [];
  for (const a of r.actions ?? []) {
    if (a.kind === "post" && a.review_id) actions.push({ type: "Action.Submit", title: cut(a.label, 40), style: "positive", data: { corev: TEAMS_POST, review_id: a.review_id } });
    else if (a.kind === "link" && safeUrl(a.url)) actions.push({ type: "Action.OpenUrl", title: cut(a.label, 40), url: a.url });
  }
  return { type: "AdaptiveCard", $schema: "http://adaptivecards.io/schemas/adaptive-card.json", version: "1.4", body, ...(actions.length ? { actions } : {}), msteams: { width: "Full" } };
}

export function renderTeams(r: ChatReply): TeamsMessage {
  // A plain answer is a plain message; a review is a card (with the text as the notification).
  if (!r.review && !r.actions?.some((a) => a.kind === "post")) {
    const links = (r.actions ?? []).filter((a) => a.kind === "link" && safeUrl(a.url) && !r.text.includes(a.url!));
    return { type: "message", textFormat: "plain", text: cut([r.text, ...links.map((a) => `${a.label}: ${a.url}`)].join("\n"), 20_000) };
  }
  return { type: "message", summary: cut(r.text.split("\n")[0] ?? "", 200), attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: adaptiveCard(r) }] };
}

/** A Teams message's text → what the command parser reads: mentions dropped, links unwrapped, tags stripped. */
export function teamsText(html: string): string {
  return html
    .replace(/<at[^>]*>.*?<\/at>/gi, " ")
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>.*?<\/a>/gi, " $1 ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

// ---------------------------------------------------------------- tokens

/** Client-credentials tokens for the Bot Connector, cached until shortly before they expire. */
export class TeamsAuth {
  private token: { value: string; until: number } | null = null;
  constructor(
    private appId: string,
    private password: string,
    private tenantId: string | undefined,
    private base: string | null,
  ) {}

  async get(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const authority = this.tenantId || "botframework.com";
    const url = `${this.base ?? LOGIN}/${encodeURIComponent(authority)}/oauth2/v2.0/token`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: this.appId, client_secret: this.password, scope: "https://api.botframework.com/.default" }),
      signal: AbortSignal.timeout(15_000),
    });
    const b = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string; error_description?: string } | null;
    if (!res.ok || !b?.access_token) {
      const why = b?.error === "invalid_client" ? "Microsoft refused the app id or client secret" : b?.error === "unauthorized_client" ? "the app isn't in that tenant (check the tenant id, or leave it empty for a multi-tenant bot)" : (b?.error_description?.split("\r\n")[0] ?? `HTTP ${res.status}`);
      throw new Error(`getting a Bot Framework token: ${why}`);
    }
    this.token = { value: b.access_token, until: Date.now() + Math.max(60, (b.expires_in ?? 3600) - 300) * 1000 };
    return b.access_token;
  }
}

// ---------------------------------------------------------------- the bot

interface Conversation {
  serviceUrl: string;
  tenant?: string;
  /** The bot's id in this conversation ("28:<app id>"). */
  bot: string;
}

interface Person {
  /** The Teams user id ("29:…"), needed to open a 1:1 chat. */
  teamsId: string;
  conversation: string;
}

export interface TeamsBotOptions {
  record: IntegrationRecord;
  appId: string;
  password: string;
  tenantId?: string;
  /** A fake Teams in development (token, OpenID metadata, http service URLs). */
  base: string | null;
  runtime: ChatRuntime;
  setStatus(s: Omit<IntegrationStatus, "at">): void;
  /** The messaging endpoint, for the status line. */
  endpoint: string | null;
  /** Where conversations' service URLs are kept (the tenant's store; tests pass their own). */
  kv?: { get<T>(k: string): Promise<T | undefined>; set(k: string, v: unknown): Promise<void> };
}

export class TeamsBot {
  readonly adapter: ChatAdapter;
  readonly auth: TeamsAuth;
  private detach: (() => void) | null = null;
  private unhook: (() => void) | null = null;
  private seen = new Seen(60 * 60_000);
  private people = new Map<string, Person>();
  private profiles = new Map<string, { email?: string; at: number }>();
  private heard = false;

  constructor(private o: TeamsBotOptions) {
    this.auth = new TeamsAuth(o.appId, o.password, o.tenantId, o.base);
    this.adapter = {
      send: (p, r, to) => this.send(p, r, to),
      edit: (p, id, r) => this.edit(p, id, r),
      email: (u) => this.email(u),
    };
  }

  async start() {
    this.detach = this.o.runtime.attach(this.o.record, this.adapter);
    this.unhook = registerChatHook(this.o.record.id, (req) => this.hook(req));
    if (!this.o.endpoint) this.o.setStatus({ state: "error", detail: "Teams needs a public HTTPS address for corev: set the public URL, then use it as the bot's messaging endpoint." });
    else this.o.setStatus({ state: "connected", detail: `Ready: Teams sends messages to ${this.o.endpoint}` });
  }

  async stop() {
    this.detach?.();
    this.unhook?.();
  }

  // ---------------------------------------------------------------- inbound

  private openid = async () => {
    const res = await fetch(this.o.base ? `${this.o.base}/v1/.well-known/openidconfiguration` : OPENID, { signal: AbortSignal.timeout(10_000) });
    const b = (await res.json().catch(() => null)) as { jwks_uri?: string } | null;
    if (!res.ok || typeof b?.jwks_uri !== "string") throw new JwtError("couldn't read Bot Framework's OpenID metadata");
    return b.jwks_uri;
  };

  private serviceUrlOk(u: unknown): u is string {
    if (typeof u !== "string") return false;
    try {
      const x = new URL(u);
      return x.protocol === "https:" || (!!this.o.base && x.protocol === "http:");
    } catch {
      return false;
    }
  }

  private async hook(req: ChatHookRequest): Promise<ChatHookResponse> {
    const token = bearer(req.headers);
    if (!token) return { status: 401, body: { error: "no Bot Framework token" } };
    let claims: Record<string, unknown>;
    let endorsements: string[] | undefined;
    try {
      const v = await verifyJwt(token, { jwks: this.openid, issuers: [ISSUER], audiences: [this.o.appId] });
      claims = v.claims;
      endorsements = v.key.endorsements;
    } catch (e) {
      return { status: 401, body: { error: e instanceof JwtError ? e.message : "bad token" } };
    }
    const a = json(req.body);
    if (!a || typeof a !== "object" || typeof a.type !== "string") return { status: 400, body: { error: "not an activity" } };
    if (claims.serviceurl !== undefined && claims.serviceurl !== a.serviceUrl) return { status: 401, body: { error: "the token is for another service URL" } };
    if (Array.isArray(endorsements) && !endorsements.includes(String(a.channelId))) return { status: 401, body: { error: "the key isn't endorsed for this channel" } };
    if (!this.serviceUrlOk(a.serviceUrl)) return { status: 400, body: { error: "bad service URL" } };
    const tenantId = String(a.conversation?.tenantId ?? a.channelData?.tenant?.id ?? "");
    if (this.o.tenantId && tenantId && tenantId.toLowerCase() !== this.o.tenantId.toLowerCase()) return { status: 403, body: { error: "this bot is for another Microsoft Entra tenant" } };
    if (typeof a.id === "string" && !this.seen.first(a.id)) return { status: 200, body: {} };
    if (!this.heard) {
      this.heard = true;
      this.o.setStatus({ state: "connected", detail: `Receiving from Teams at ${this.o.endpoint ?? "its endpoint"}` });
    }

    if (a.type === "invoke" && a.name === "adaptiveCard/action") {
      const d = a.value?.action?.data ?? {};
      if (d.corev === TEAMS_POST && typeof d.review_id === "string") later(() => this.press(a, d.review_id), "teams button");
      return { status: 200, body: { statusCode: 200, type: "application/vnd.microsoft.activity.message", value: "On it." } };
    }
    if (a.type === "message") {
      if (a.value && typeof a.value === "object" && a.value.corev === TEAMS_POST && typeof a.value.review_id === "string") later(() => this.press(a, a.value.review_id), "teams button");
      else later(() => this.message(a), "teams message");
    }
    return { status: 200, body: {} };
  }

  private async remember(a: any): Promise<{ user: ChatUser; place: ChatPlace } | null> {
    const from = a.from;
    const conv = a.conversation;
    if (!from?.id || !conv?.id || from.role === "bot") return null;
    const tenantId = String(conv.tenantId ?? a.channelData?.tenant?.id ?? "") || undefined;
    const convs = await this.conversations();
    const known = convs[conv.id];
    if (!known || known.serviceUrl !== a.serviceUrl || known.bot !== a.recipient?.id) {
      convs[conv.id] = { serviceUrl: a.serviceUrl, ...(tenantId ? { tenant: tenantId } : {}), bot: String(a.recipient?.id ?? `28:${this.o.appId}`) };
      const keys = Object.keys(convs);
      for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete convs[k];
      await this.kv.set(this.convKey, convs);
    }
    const id = String(from.aadObjectId || from.id);
    this.people.set(id, { teamsId: String(from.id), conversation: conv.id });
    if (this.people.size > 2000) this.people.delete(this.people.keys().next().value!);
    const direct = conv.conversationType === "personal";
    // Threads in a channel: conversation id "<channel>;messageid=<root>"; reply to the activity.
    return {
      user: { provider: "teams", id, ...(tenantId ? { team: tenantId } : {}), ...(from.name ? { name: String(from.name) } : {}) },
      place: { conversation: conv.id, thread: String(a.id ?? ""), ...(direct ? { direct: true } : {}) },
    };
  }

  private async message(a: any) {
    const who = await this.remember(a);
    if (!who) return;
    return this.o.runtime.message(this.o.record, who.user, who.place, teamsText(String(a.text ?? "")));
  }

  private async press(a: any, reviewId: string) {
    const who = await this.remember(a);
    if (!who) return;
    return this.o.runtime.action(this.o.record, who.user, { ...who.place, thread: String(a.replyToId ?? who.place.thread) }, { kind: "post", review_id: reviewId });
  }

  // ---------------------------------------------------------------- outbound

  private get kv() {
    return this.o.kv ?? tenant().store;
  }

  private get convKey() {
    return `chat.teams.conversations:${this.o.record.id}`;
  }

  private async conversations(): Promise<Record<string, Conversation>> {
    return (await this.kv.get<Record<string, Conversation>>(this.convKey)) ?? {};
  }

  private async connector<T = any>(serviceUrl: string, method: string, path: string, body?: unknown): Promise<T> {
    if (!this.serviceUrlOk(serviceUrl)) throw new Error("no trusted service URL for that conversation");
    const url = `${serviceUrl.replace(/\/+$/, "")}${path}`;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method,
        headers: { authorization: `Bearer ${await this.auth.get()}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if ((res.status === 429 || res.status === 503) && attempt < 2) {
        await Bun.sleep(Math.min(20, Math.max(1, Number(res.headers.get("retry-after")) || 2 ** attempt)) * 1000);
        continue;
      }
      const data = (await res.json().catch(() => null)) as any;
      if (!res.ok) throw new Error(`Teams ${method} ${path.split("?")[0]!.replace(/\/[^/]{20,}/g, "/…")}: ${String(data?.error?.message ?? data?.message ?? `HTTP ${res.status}`)}`);
      return data as T;
    }
  }

  private async conv(place: ChatPlace): Promise<Conversation> {
    const c = (await this.conversations())[place.conversation];
    if (!c) throw new Error("corev hasn't heard from that Teams conversation");
    return c;
  }

  private async send(place: ChatPlace, reply: ChatReply, to: ChatUser): Promise<string | null> {
    const c = await this.conv(place);
    const m = renderTeams(reply);
    if (reply.private && !place.direct) {
      const p = this.people.get(to.id);
      if (!p) throw new Error("corev doesn't know that Teams user yet");
      try {
        const chat = await this.connector<{ id: string }>(c.serviceUrl, "POST", "/v3/conversations", { bot: { id: c.bot }, members: [{ id: p.teamsId }], isGroup: false, ...(c.tenant ? { tenantId: c.tenant, channelData: { tenant: { id: c.tenant } } } : {}) });
        await this.connector(c.serviceUrl, "POST", `/v3/conversations/${encodeURIComponent(chat.id)}/activities`, m);
      } catch (e) {
        // A 1:1 chat needs the app installed for that person. Never post the private text in
        // the channel (it may be a link token): say where to look instead.
        const hint = renderTeams({ text: `${to.name ?? "You"}: I have a private answer for you, but couldn't open a chat with you. Add corev in Teams (Apps → corev → Add), then ask again.` });
        const path = place.thread ? `/v3/conversations/${encodeURIComponent(place.conversation)}/activities/${encodeURIComponent(place.thread)}` : `/v3/conversations/${encodeURIComponent(place.conversation)}/activities`;
        await this.connector(c.serviceUrl, "POST", path, hint).catch(() => {});
        throw e;
      }
      return null;
    }
    const path = place.thread ? `/v3/conversations/${encodeURIComponent(place.conversation)}/activities/${encodeURIComponent(place.thread)}` : `/v3/conversations/${encodeURIComponent(place.conversation)}/activities`;
    const r = await this.connector<{ id?: string }>(c.serviceUrl, "POST", path, { ...m, ...(place.thread ? { replyToId: place.thread } : {}) });
    return reply.private ? null : (r?.id ?? null);
  }

  private async edit(place: ChatPlace, id: string, reply: ChatReply) {
    const c = await this.conv(place);
    await this.connector(c.serviceUrl, "PUT", `/v3/conversations/${encodeURIComponent(place.conversation)}/activities/${encodeURIComponent(id)}`, { ...renderTeams(reply), id });
  }

  /** The member's UPN (or email) from the conversation's roster: Entra vouches for it. */
  private async email(u: ChatUser): Promise<{ email: string; verified: boolean } | null> {
    const hit = this.profiles.get(u.id);
    if (hit && hit.at > Date.now() - 10 * 60_000) return hit.email ? { email: hit.email, verified: true } : null;
    const p = this.people.get(u.id);
    const c = p && (await this.conversations())[p.conversation];
    if (!p || !c) return null;
    try {
      const m = await this.connector<{ email?: string; userPrincipalName?: string; aadObjectId?: string }>(c.serviceUrl, "GET", `/v3/conversations/${encodeURIComponent(p.conversation)}/members/${encodeURIComponent(p.teamsId)}`);
      const email = (m.email || m.userPrincipalName || "").trim();
      const ok = !!email && email.includes("@") && (!m.aadObjectId || m.aadObjectId === u.id);
      this.profiles.set(u.id, { ...(ok ? { email } : {}), at: Date.now() });
      return ok ? { email, verified: true } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------- the driver

export const teamsDriver: IntegrationDriver = {
  kind: "teams",
  name: "Microsoft Teams",
  category: "chat",
  secretFields: ["app_password"],

  validate(config, secrets) {
    const out = chatConfigProblems(config);
    for (const k of Object.keys(config)) if (!KNOWN.has(k)) out.push(`"${k}" isn't a Teams setting`);
    if (config.app_id !== undefined && (typeof config.app_id !== "string" || !GUID.test(config.app_id.trim()))) out.push("the app id is a GUID (Azure Bot → Configuration → Microsoft App ID)");
    if (config.tenant_id !== undefined && config.tenant_id !== "" && (typeof config.tenant_id !== "string" || !GUID.test(config.tenant_id.trim()))) out.push("the tenant id is a GUID (Microsoft Entra ID → Overview → Tenant ID)");
    out.push(...publicUrlProblems(config.public_url, { https: true }));
    out.push(...apiBaseProblems(config.api_base));
    if (secrets.app_password !== undefined && (secrets.app_password.trim().length < 16 || /\s/.test(secrets.app_password.trim()))) out.push("that doesn't look like a client secret (Azure Bot → Configuration → Manage Password → New client secret: copy its Value)");
    return out;
  },

  async test(ctx) {
    const appId = typeof ctx.record.config.app_id === "string" ? ctx.record.config.app_id.trim() : "";
    const password = ctx.secret("app_password");
    if (!appId) return { ok: false, detail: "Set the Microsoft App ID first." };
    if (!password) return { ok: false, detail: "Paste the client secret first." };
    try {
      const tenantId = typeof ctx.record.config.tenant_id === "string" && ctx.record.config.tenant_id ? ctx.record.config.tenant_id : undefined;
      await new TeamsAuth(appId, password, tenantId, devBase(ctx.record.config)).get();
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
    const base = await publicBase(ctx.record.config);
    const endpoint = base ? hookUrl(base, tenant().id, ctx.record.id) : null;
    if (!endpoint) return { ok: false, detail: "The app id and secret work, but corev has no public URL: Teams can't reach it yet." };
    if (!endpoint.startsWith("https://") && !IS_DEV) return { ok: false, detail: `The app id and secret work, but ${endpoint} isn't HTTPS: Teams only calls HTTPS endpoints.` };
    return { ok: true, detail: `The app id and secret work. Messaging endpoint: ${endpoint}` };
  },

  start(ctx) {
    const appId = typeof ctx.record.config.app_id === "string" ? ctx.record.config.app_id.trim() : "";
    const password = ctx.secret("app_password");
    if (!appId || !password) {
      ctx.setStatus({ state: "error", detail: !appId ? "Set the Microsoft App ID to connect." : "Paste the client secret to connect." });
      return { stop() {} };
    }
    return runAs(SYSTEM_ACTOR, async () => {
      const base = await publicBase(ctx.record.config);
      const endpoint = base && (base.startsWith("https://") || IS_DEV) ? hookUrl(base, tenant().id, ctx.record.id) : null;
      const tenantId = typeof ctx.record.config.tenant_id === "string" && ctx.record.config.tenant_id ? ctx.record.config.tenant_id.trim() : undefined;
      const b = new TeamsBot({ record: ctx.record, appId, password, tenantId, base: devBase(ctx.record.config), runtime: chatRuntime(), setStatus: ctx.setStatus, endpoint });
      await b.start();
      return { stop: () => b.stop() };
    });
  },
};
