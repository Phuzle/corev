import { createSign } from "node:crypto";
import { IS_DEV } from "../../edition";
import { runAs, SYSTEM_ACTOR } from "../../auth/worker";
import { tenant } from "../../worker/context";
import type { IntegrationDriver, IntegrationRecord, IntegrationStatus } from "../types";
import { lanesLine, severityLine, STATE_COLOR, stateLine } from "./card";
import { chatConfigProblems } from "./config";
import { apiBaseProblems, cut, devBase, hookUrl, json, later, publicBase, publicUrlProblems, registerChatHook, safeUrl, Seen, shortTokens, type ChatHookRequest, type ChatHookResponse } from "./hooks";
import { bearer, JwtError, verifyJwt } from "./jwt";
import { chatRuntime, type ChatRuntime } from "./run";
import type { ChatAdapter, ChatPlace, ChatReply, ChatUser } from "./types";

// The Google Chat app (plan §7): an HTTP endpoint Google calls for every event, so corev
// needs a public HTTPS URL: <public URL>/hooks/chat/<ws>/<integration>.
//   - Inbound: Google signs each request with a bearer token, checked before anything else.
//     Its audience is what the Chat app's settings say ("Authentication audience"):
//       project number: a JWT from chat@system.gserviceaccount.com, audience = the project number;
//       HTTP endpoint URL: a Google ID token (issuer accounts.google.com) for the email
//         chat@system.gserviceaccount.com, audience = corev's endpoint URL.
//     Events are handled once, and stale ones (eventTime) are refused. corev answers at once
//     (Google waits 30 s) and replies afterwards through the Chat API.
//   - Outbound: the Chat API with the app's service account (its JSON key, scope chat.bot):
//     replies in the thread as cards v2, edited live; private answers are private messages
//     (privateMessageViewer) in spaces. Post to PR is a card button (CARD_CLICKED).
//   - Who: users/<id> (the numeric part); the email Google sends is the Google account's.
//   - Two event formats. A classic Chat app gets { type: "MESSAGE" | "CARD_CLICKED" | …, user,
//     space, message, common }. An app built as a Google Workspace add-on ("Build this Chat app
//     as a Google Workspace add-on") gets { commonEventObject, authorizationEventObject, chat:
//     { user, space, eventTime, messagePayload | addedToSpacePayload | buttonClickedPayload |
//     appCommandPayload | … } }, signed by an ID token for
//     service-<project number>@gcp-sa-gsuiteaddons.iam.gserviceaccount.com with the endpoint URL
//     as audience; its synchronous answers are wrapped in hostAppDataAction. fromAddonEvent turns
//     the second into the first. (developers.google.com/workspace/add-ons/concepts/event-objects)
//
// Secret: service_account (the JSON key). Config: audience ("project" or "url"),
// project_number, public_url, the shared chat settings, and `api_base` for a fake Google.

const KNOWN = new Set(["allow", "match_email", "channels", "audience", "project_number", "public_url", "api_base"]);
const CHAT_API = "https://chat.googleapis.com/v1";
const TOKEN_URI = "https://oauth2.googleapis.com/token";
const CHAT_ISSUER = "chat@system.gserviceaccount.com";
const CHAT_JWKS = "https://www.googleapis.com/service_accounts/v1/jwk/chat@system.gserviceaccount.com";
const GOOGLE_JWKS = "https://www.googleapis.com/oauth2/v3/certs";
const SCOPE = "https://www.googleapis.com/auth/chat.bot";
export const GCHAT_POST = "corev_post";
/** The service account a Workspace add-on's requests come from; the number is the Cloud project's. */
const ADDON_SA = /^service-(\d+)@gcp-sa-gsuiteaddons\.iam\.gserviceaccount\.com$/;
const STALE_MS = 15 * 60_000;

// ---------------------------------------------------------------- the service account

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri: string;
  project_id?: string;
}

export function parseServiceAccount(raw: string | undefined): ServiceAccount | { problem: string } {
  const k = raw ? json(raw) : null;
  if (!k || typeof k !== "object") return { problem: "the service account key is the JSON file Google gives you (IAM → Service accounts → Keys → Add key → JSON)" };
  if (k.type !== "service_account") return { problem: "that JSON isn't a service account key (its type isn't service_account)" };
  if (typeof k.client_email !== "string" || !k.client_email.includes("@")) return { problem: "the key has no client_email" };
  if (typeof k.private_key !== "string" || !k.private_key.includes("PRIVATE KEY")) return { problem: "the key has no private_key" };
  return { client_email: k.client_email, private_key: k.private_key, token_uri: typeof k.token_uri === "string" ? k.token_uri : TOKEN_URI, ...(typeof k.project_id === "string" ? { project_id: k.project_id } : {}) };
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** Access tokens for the service account (OAuth 2.0 JWT bearer grant), cached until near expiry. */
export class GoogleAuth {
  private token: { value: string; until: number } | null = null;
  constructor(
    private sa: ServiceAccount,
    private base: string | null,
  ) {}

  async get(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    // Only Google's token endpoint is used (a fake one in development), whatever the key file says.
    const uri = this.base ? `${this.base}/token` : TOKEN_URI;
    const now = Math.floor(Date.now() / 1000);
    const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const body = b64u(JSON.stringify({ iss: this.sa.client_email, scope: SCOPE, aud: TOKEN_URI, iat: now, exp: now + 3600 }));
    const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(this.sa.private_key);
    const res = await fetch(uri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${body}.${b64u(sig)}` }),
      signal: AbortSignal.timeout(15_000),
    });
    const b = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string; error_description?: string } | null;
    if (!res.ok || !b?.access_token) throw new Error(`getting a Google token: ${b?.error === "invalid_grant" ? "Google refused the service account key (deleted or disabled?)" : (b?.error_description ?? b?.error ?? `HTTP ${res.status}`)}`);
    this.token = { value: b.access_token, until: Date.now() + Math.max(60, (b.expires_in ?? 3600) - 300) * 1000 };
    return b.access_token;
  }
}

// ---------------------------------------------------------------- rendering

/** Card text paragraphs take a little HTML: escaped so PR text can't add tags or links. */
export const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function summaryHtml(md: string): string {
  return escHtml(md)
    .replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s"]+)\)/g, (_m, t: string, u: string) => `<a href="${u.replace(/&amp;/g, "&").replace(/"/g, "%22")}">${t}</a>`)
    .replace(/\n/g, "<br>");
}

export interface GChatMessage {
  text: string;
  cardsV2?: unknown[];
}

/**
 * `addonEndpoint`: set when the app is a Workspace add-on. Its buttons call the endpoint URL
 * (an HTTP add-on's action function), and the action travels as a parameter instead.
 */
export function renderGoogleChat(r: ChatReply, addonEndpoint?: string | null): GChatMessage {
  const c = r.review;
  const buttons: unknown[] = [];
  for (const a of r.actions ?? []) {
    if (a.kind === "post" && a.review_id) {
      const action = addonEndpoint
        ? { function: addonEndpoint, parameters: [{ key: "action", value: GCHAT_POST }, { key: "review_id", value: a.review_id }] }
        : { function: GCHAT_POST, parameters: [{ key: "review_id", value: a.review_id }] };
      buttons.push({ text: cut(a.label, 40), icon: { materialIcon: { name: "send" } }, onClick: { action } });
    }
    else if (a.kind === "link" && safeUrl(a.url)) buttons.push({ text: cut(a.label, 40), icon: { materialIcon: { name: "open_in_new" } }, onClick: { openLink: { url: a.url } } });
  }
  if (!c) {
    // A plain answer is a plain message (Google Chat's text formatting: links are bare URLs).
    if (!buttons.length) return { text: cut(r.text, 4000) };
    return { text: cut(r.text, 4000), cardsV2: [{ cardId: "corev-actions", card: { sections: [{ widgets: [{ buttonList: { buttons } }] }] } }] };
  }
  const widgets: unknown[] = [];
  const lanes = lanesLine(c, "<br>");
  if (lanes) widgets.push({ textParagraph: { text: escHtml(lanes).replace(/&lt;br&gt;/g, "<br>") } });
  const sev = severityLine(c, "   ");
  if (sev) widgets.push({ textParagraph: { text: `<b>${escHtml(sev)}</b>` } });
  if (c.summary) widgets.push({ textParagraph: { text: cut(summaryHtml(c.summary), 4000) } });
  if (c.error) widgets.push({ textParagraph: { text: `<font color="${STATE_COLOR.failed}">⚠️ ${escHtml(cut(c.error, 500))}</font>` } });
  if (c.tokens) widgets.push({ textParagraph: { text: `<font color="#8a8a8a">${shortTokens(c.tokens)} tokens</font>` } });
  const sections: unknown[] = [];
  if (widgets.length) sections.push({ widgets });
  if (buttons.length) sections.push({ widgets: [{ buttonList: { buttons } }] });
  return {
    text: cut(r.text.split("\n")[0] ?? "", 500),
    cardsV2: [{ cardId: "corev-review", card: { header: { title: cut(c.title, 200), subtitle: stateLine(c) }, sections } }],
  };
}

// ---------------------------------------------------------------- the bot

export interface GoogleChatBotOptions {
  record: IntegrationRecord;
  sa: ServiceAccount;
  audience: "project" | "url";
  projectNumber?: string;
  /** corev's endpoint URL (the audience in "url" mode, and the status line). */
  endpoint: string | null;
  base: string | null;
  runtime: ChatRuntime;
  setStatus(s: Omit<IntegrationStatus, "at">): void;
}

const ADDON_TYPES: [payload: string, type: string][] = [
  ["messagePayload", "MESSAGE"],
  ["appCommandPayload", "MESSAGE"], // a slash command: message.argumentText holds its arguments
  ["addedToSpacePayload", "ADDED_TO_SPACE"],
  ["removedFromSpacePayload", "REMOVED_FROM_SPACE"],
  ["buttonClickedPayload", "CARD_CLICKED"],
  ["widgetUpdatedPayload", "WIDGET_UPDATED"],
  ["systemCommandPayload", "SYSTEM_COMMAND"],
];

/**
 * A Workspace add-on event in the classic event's shape (`addon: true`), or null when `ev` isn't
 * one. The add-on format has no `type`: the payload key under `chat` says what happened.
 */
export function fromAddonEvent(ev: any): any | null {
  const chat = ev?.chat;
  if (!chat || typeof chat !== "object" || typeof ev.type === "string") return null;
  const found = ADDON_TYPES.find(([k]) => chat[k] && typeof chat[k] === "object");
  const p = found ? chat[found[0]] : {};
  const common = ev.commonEventObject ?? {};
  return {
    type: found?.[1] ?? "OTHER",
    eventTime: chat.eventTime,
    user: chat.user,
    space: p.space && typeof p.space === "object" ? p.space : chat.space,
    message: p.message,
    common: { invokedFunction: common.invokedFunction, parameters: common.parameters ?? {} },
    addon: true,
  };
}

/** "spaces/AAA" → "AAA" (the id the chat settings use), "users/123" → "123". */
const tail = (name: unknown) => (typeof name === "string" ? (name.split("/").pop() ?? "") : "");

export class GoogleChatBot {
  readonly adapter: ChatAdapter;
  readonly auth: GoogleAuth;
  private detach: (() => void) | null = null;
  private unhook: (() => void) | null = null;
  private seen = new Seen(60 * 60_000);
  private emails = new Map<string, string>();
  private heard = false;
  /** Set once an add-on event arrives: cards then use the add-on's button actions. */
  private addon = false;

  constructor(private o: GoogleChatBotOptions) {
    this.auth = new GoogleAuth(o.sa, o.base);
    this.adapter = {
      send: (p, r, to) => this.send(p, r, to),
      edit: (p, id, r) => this.edit(p, id, r),
      email: async (u) => {
        const e = this.emails.get(u.id);
        return e ? { email: e, verified: true } : null;
      },
    };
  }

  private get api() {
    return this.o.base ? `${this.o.base}/v1` : CHAT_API;
  }

  async start() {
    this.detach = this.o.runtime.attach(this.o.record, this.adapter);
    this.unhook = registerChatHook(this.o.record.id, (req) => this.hook(req));
    if (!this.o.endpoint) this.o.setStatus({ state: "error", detail: "Google Chat needs a public HTTPS address for corev: set the public URL, then use it as the app's HTTP endpoint." });
    else if (this.o.audience === "project" && !this.o.projectNumber) this.o.setStatus({ state: "error", detail: "Set the project number (the authentication audience), or switch the audience to the endpoint URL." });
    else this.o.setStatus({ state: "connected", detail: `Ready: Google Chat sends events to ${this.o.endpoint}` });
  }

  async stop() {
    this.detach?.();
    this.unhook?.();
  }

  // ---------------------------------------------------------------- inbound

  /** Checks Google's token; true when it's a Workspace add-on's. */
  private async verify(token: string): Promise<boolean> {
    if (this.o.audience === "project") {
      if (!this.o.projectNumber) throw new JwtError("no project number set");
      await verifyJwt(token, { jwks: this.o.base ? `${this.o.base}/jwk/chat` : CHAT_JWKS, issuers: [CHAT_ISSUER], audiences: [this.o.projectNumber] });
      return false;
    }
    if (!this.o.endpoint) throw new JwtError("no endpoint URL set");
    const v = await verifyJwt(token, { jwks: this.o.base ? `${this.o.base}/oauth2/v3/certs` : GOOGLE_JWKS, issuers: ["https://accounts.google.com", "accounts.google.com"], audiences: [this.o.endpoint] });
    if (v.claims.email_verified !== true) throw new JwtError("not sent by Google Chat");
    if (v.claims.email === CHAT_ISSUER) return false;
    // A Workspace add-on: any Cloud project's add-on could name this URL, so only this project's.
    const addon = ADDON_SA.exec(String(v.claims.email ?? ""));
    if (!addon) throw new JwtError("not sent by Google Chat");
    if (!this.o.projectNumber) throw new JwtError("set the project number to accept a Workspace add-on's events");
    if (addon[1] !== this.o.projectNumber) throw new JwtError("sent for another project's add-on");
    return true;
  }

  private async hook(req: ChatHookRequest): Promise<ChatHookResponse> {
    const token = bearer(req.headers);
    if (!token) return { status: 401, body: { error: "no Google token" } };
    let addonToken = false;
    try {
      addonToken = await this.verify(token);
    } catch (e) {
      return { status: 401, body: { error: e instanceof JwtError ? e.message : "bad token" } };
    }
    const raw = json(req.body);
    const ev = fromAddonEvent(raw) ?? raw;
    if (!ev || typeof ev !== "object" || typeof ev.type !== "string") return { status: 400, body: { error: "not a Chat event" } };
    // Each format comes with its own token: an add-on's events from the add-on's service account.
    if (!!ev.addon !== addonToken) return { status: 401, body: { error: ev.addon ? "an add-on event needs the add-on's token" : "not sent by Google Chat" } };
    if (ev.addon) this.addon = true;
    const at = Date.parse(String(ev.eventTime ?? ""));
    if (Number.isFinite(at) && Math.abs(Date.now() - at) > STALE_MS) return { status: 400, body: { error: "stale event" } };
    const once = `${ev.type}|${ev.message?.name ?? ""}|${ev.eventTime ?? ""}|${ev.user?.name ?? ""}|${ev.common?.invokedFunction ?? ev.action?.actionMethodName ?? ""}`;
    if (!this.seen.first(once)) return { status: 200, body: {} };
    if (!this.heard) {
      this.heard = true;
      this.o.setStatus({ state: "connected", detail: `Receiving from Google Chat at ${this.o.endpoint ?? "its endpoint"}` });
    }
    if (ev.type === "ADDED_TO_SPACE") {
      const message = { text: "Hi, I'm corev. Mention me with `review <PR link>` to review a pull request, or say `help`." };
      return { status: 200, body: ev.addon ? { hostAppDataAction: { chatDataAction: { createMessageAction: { message } } } } : message };
    }
    if (ev.type === "MESSAGE") later(() => this.message(ev), "google chat message");
    else if (ev.type === "CARD_CLICKED") {
      const fn = ev.common?.invokedFunction ?? ev.action?.actionMethodName;
      const params: Record<string, string> = { ...(ev.common?.parameters ?? {}) };
      for (const p of ev.action?.parameters ?? []) if (p && typeof p.key === "string") params[p.key] = String(p.value ?? "");
      // An add-on's button calls the endpoint URL; the action is a parameter (renderGoogleChat).
      if ((fn === GCHAT_POST || (ev.addon && params.action === GCHAT_POST)) && params.review_id) later(() => this.press(ev, params.review_id!), "google chat button");
    }
    return { status: 200, body: {} };
  }

  private who(ev: any): { user: ChatUser; place: ChatPlace } | null {
    const u = ev.user;
    if (!u?.name || u.type === "BOT") return null;
    const id = tail(u.name);
    const space = tail(ev.space?.name);
    if (!/^[\w.-]{1,128}$/.test(id) || !/^[\w.-]{1,128}$/.test(space)) return null;
    if (typeof u.email === "string" && u.email.includes("@")) {
      this.emails.set(id, u.email);
      if (this.emails.size > 2000) this.emails.delete(this.emails.keys().next().value!);
    }
    const direct = ev.space?.type === "DM" || ev.space?.spaceType === "DIRECT_MESSAGE" || ev.space?.singleUserBotDm === true;
    const thread = typeof ev.message?.thread?.name === "string" ? ev.message.thread.name : "";
    return {
      user: { provider: "googlechat", id, ...(u.displayName ? { name: String(u.displayName) } : {}), ...(u.email ? { email: String(u.email), emailVerified: true } : {}) },
      place: { conversation: space, thread, ...(direct ? { direct: true } : {}) },
    };
  }

  private async message(ev: any) {
    const w = this.who(ev);
    if (!w) return;
    // argumentText is the message without the @mention (or the slash command's arguments).
    const text = String(ev.message?.argumentText ?? ev.message?.text ?? "");
    return this.o.runtime.message(this.o.record, w.user, w.place, text);
  }

  private async press(ev: any, reviewId: string) {
    const w = this.who(ev);
    if (!w) return;
    return this.o.runtime.action(this.o.record, w.user, w.place, { kind: "post", review_id: reviewId });
  }

  // ---------------------------------------------------------------- outbound

  private async call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${this.api}${path}`, {
        method,
        headers: { authorization: `Bearer ${await this.auth.get()}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if ((res.status === 429 || res.status === 503) && attempt < 2) {
        await Bun.sleep(Math.min(20, 2 ** attempt + Math.random()) * 1000);
        continue;
      }
      const data = (await res.json().catch(() => null)) as any;
      if (!res.ok) throw new Error(`Google Chat ${method} ${path.split("?")[0]}: ${String(data?.error?.message ?? `HTTP ${res.status}`)}`);
      return data as T;
    }
  }

  private async send(place: ChatPlace, reply: ChatReply, to: ChatUser): Promise<string | null> {
    const m = renderGoogleChat(reply, this.addon ? this.o.endpoint : null);
    const body = {
      ...m,
      ...(place.thread ? { thread: { name: place.thread } } : {}),
      // In a space, a private answer is a private message only the asker sees.
      ...(reply.private && !place.direct ? { privateMessageViewer: { name: `users/${to.id}` } } : {}),
    };
    const q = place.thread ? "?messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD" : "";
    const r = await this.call<{ name?: string }>("POST", `/spaces/${encodeURIComponent(place.conversation)}/messages${q}`, body);
    return reply.private ? null : (r?.name ?? null);
  }

  private async edit(_place: ChatPlace, id: string, reply: ChatReply) {
    if (!/^spaces\/[\w.-]+\/messages\/[\w.-]+$/.test(id)) throw new Error("not a Google Chat message name");
    const m = renderGoogleChat(reply, this.addon ? this.o.endpoint : null);
    await this.call("PATCH", `/${id}?updateMask=text,cardsV2`, { text: m.text, cardsV2: m.cardsV2 ?? [] });
  }
}

// ---------------------------------------------------------------- the driver

const audienceOf = (c: Record<string, unknown>): "project" | "url" => (c.audience === "url" ? "url" : "project");
const projectOf = (c: Record<string, unknown>) => (typeof c.project_number === "string" && c.project_number.trim() ? c.project_number.trim() : undefined);

export const googleChatDriver: IntegrationDriver = {
  kind: "googlechat",
  name: "Google Chat",
  category: "chat",
  secretFields: ["service_account"],

  validate(config, secrets) {
    const out = chatConfigProblems(config);
    for (const k of Object.keys(config)) if (!KNOWN.has(k)) out.push(`"${k}" isn't a Google Chat setting`);
    if (config.audience !== undefined && config.audience !== "project" && config.audience !== "url") out.push('audience is "project" (the project number) or "url" (the endpoint URL)');
    if (config.project_number !== undefined && config.project_number !== "" && (typeof config.project_number !== "string" || !/^\d{6,20}$/.test(config.project_number.trim()))) out.push("the project number is digits only (Google Cloud console → project settings → Project number)");
    out.push(...publicUrlProblems(config.public_url, { https: true }));
    out.push(...apiBaseProblems(config.api_base));
    if (secrets.service_account !== undefined && secrets.service_account !== "") {
      const sa = parseServiceAccount(secrets.service_account);
      if ("problem" in sa) out.push(sa.problem);
      else if (sa.token_uri !== TOKEN_URI && !IS_DEV) out.push("the key's token_uri isn't Google's");
    }
    return out;
  },

  async test(ctx) {
    const sa = parseServiceAccount(ctx.secret("service_account"));
    if ("problem" in sa) return { ok: false, detail: ctx.secret("service_account") ? sa.problem : "Paste the service account key (JSON) first." };
    const auth = new GoogleAuth(sa, devBase(ctx.record.config));
    try {
      await auth.get();
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
    const base = await publicBase(ctx.record.config);
    const endpoint = base ? hookUrl(base, tenant().id, ctx.record.id) : null;
    const audience = audienceOf(ctx.record.config);
    if (audience === "project" && !projectOf(ctx.record.config)) return { ok: false, detail: `The key works (${sa.client_email}), but set the project number so corev can check Google's requests.` };
    if (!endpoint) return { ok: false, detail: `The key works (${sa.client_email}), but corev has no public URL: Google Chat can't reach it yet.` };
    if (!endpoint.startsWith("https://") && !IS_DEV) return { ok: false, detail: `The key works, but ${endpoint} isn't HTTPS: Google Chat only calls HTTPS endpoints.` };
    return { ok: true, detail: `The key works (${sa.client_email}). HTTP endpoint: ${endpoint}` };
  },

  start(ctx) {
    const sa = parseServiceAccount(ctx.secret("service_account"));
    if ("problem" in sa) {
      ctx.setStatus({ state: "error", detail: "Paste the service account key (JSON) to connect." });
      return { stop() {} };
    }
    return runAs(SYSTEM_ACTOR, async () => {
      const base = await publicBase(ctx.record.config);
      const endpoint = base && (base.startsWith("https://") || IS_DEV) ? hookUrl(base, tenant().id, ctx.record.id) : null;
      const b = new GoogleChatBot({ record: ctx.record, sa, audience: audienceOf(ctx.record.config), projectNumber: projectOf(ctx.record.config), endpoint, base: devBase(ctx.record.config), runtime: chatRuntime(), setStatus: ctx.setStatus });
      await b.start();
      return { stop: () => b.stop() };
    });
  },
};
