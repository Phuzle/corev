// Shared types for alert channels: their configs, what render.ts produces for
// each, and the error every sender throws.

export const CHANNEL_TYPES = ["email", "webhook", "slack", "teams", "discord", "googlechat", "mattermost"] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];
export const isChannelType = (t: unknown): t is ChannelType => typeof t === "string" && (CHANNEL_TYPES as readonly string[]).includes(t);

// ---- configs ----------------------------------------------------------------
// Fields marked "secret" must be sealed at rest (tenant `setSecret`) and never
// returned by the API; `SECRET_FIELDS` lists them per channel type.

export interface SmtpConfig {
  host: string;
  /** Default: 465 for "tls", 587 for "starttls", 25 for "none". */
  port?: number;
  /** "tls": implicit TLS (465). "starttls": upgrade a plain connection, required (587). "none": no TLS (local relays only). */
  security?: "tls" | "starttls" | "none";
  user?: string;
  /** secret */
  pass?: string;
  /** Default "auto": PLAIN if offered, else LOGIN. */
  auth?: "auto" | "plain" | "login";
  /** Envelope and header sender, e.g. "corev <alerts@example.com>". */
  from: string;
  /** EHLO name. Default: the machine's hostname, or "localhost". */
  heloName?: string;
  /** Per-step timeout (connect, greeting, each reply). Default 30 000 ms. */
  timeoutMs?: number;
  tls?: { rejectUnauthorized?: boolean; servername?: string; ca?: string | string[]; minVersion?: "TLSv1.2" | "TLSv1.3" };
  /** Allow AUTH over a connection without TLS to a non-loopback host. Default false. */
  allowInsecureAuth?: boolean;
}

export interface EmailConfig {
  to: string[];
  cc?: string[];
  /** The SMTP sender. The main session fills it from the instance or tenant settings. */
  smtp: SmtpConfig;
}

export interface WebhookConfig {
  url: string;
  /** secret: the HMAC key for X-Corev-Signature. */
  secret: string;
  /** Extra headers (e.g. an auth header for the receiver). Values are treated as secret. */
  headers?: Record<string, string>;
}

/** secret: the incoming-webhook URL (it carries the token). */
export interface SlackConfig {
  url: string;
}
/** A Teams Workflows ("Post to a channel when a webhook request is received") URL. secret. */
export interface TeamsConfig {
  url: string;
}
export interface DiscordConfig {
  /** secret */
  url: string;
  username?: string;
  avatar_url?: string;
  /** Post into a thread of a forum or text channel. */
  thread_id?: string;
}
/** secret: the space webhook URL (it carries key and token). */
export interface GoogleChatConfig {
  url: string;
  /** Reply in one thread per key, e.g. "corev-alerts". */
  thread_key?: string;
}
export interface MattermostConfig {
  /** secret */
  url: string;
  channel?: string;
  username?: string;
  icon_url?: string;
}

export interface ChannelConfigMap {
  email: EmailConfig;
  webhook: WebhookConfig;
  slack: SlackConfig;
  teams: TeamsConfig;
  discord: DiscordConfig;
  googlechat: GoogleChatConfig;
  mattermost: MattermostConfig;
}

/** Config fields to seal at rest, as dotted paths. */
export const SECRET_FIELDS: { readonly [K in ChannelType]: readonly string[] } = {
  email: ["smtp.pass"],
  webhook: ["secret", "headers"],
  slack: ["url"],
  teams: ["url"],
  discord: ["url"],
  googlechat: ["url"],
  mattermost: ["url"],
};

export type Channel<T extends ChannelType = ChannelType> = {
  [K in T]: { id: string; type: K; name?: string; enabled?: boolean; config: ChannelConfigMap[K] };
}[T];

// ---- rendered output ----------------------------------------------------------

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
  /** Extra mail headers, e.g. X-Corev-Event for mail filters. */
  headers?: Record<string, string>;
}

/** The JSON body of an outgoing webhook. */
export interface WebhookPayload {
  version: 1;
  id: string;
  type: string;
  label: string;
  severity: string;
  tenant: string;
  at: string;
  title: string;
  summary: string;
  url: string;
  actor?: Record<string, unknown>;
  repo?: string;
  data: Record<string, unknown>;
}
export interface RenderedWebhook {
  body: WebhookPayload;
}

type Json = Record<string, unknown>;
/** Block Kit message for an incoming webhook. */
export interface RenderedSlack {
  text: string;
  blocks: Json[];
}
/** A Teams message with one Adaptive Card attachment. */
export interface RenderedTeams {
  type: "message";
  attachments: { contentType: "application/vnd.microsoft.card.adaptive"; contentUrl: null; content: Json }[];
}
export interface RenderedDiscord {
  embeds: Json[];
  allowed_mentions: { parse: string[] };
}
export interface RenderedGoogleChat {
  text: string;
  cardsV2: { cardId: string; card: Json }[];
}
export interface RenderedMattermost {
  text: string;
  attachments: Json[];
}

export interface RenderedMap {
  email: RenderedEmail;
  webhook: RenderedWebhook;
  slack: RenderedSlack;
  teams: RenderedTeams;
  discord: RenderedDiscord;
  googlechat: RenderedGoogleChat;
  mattermost: RenderedMattermost;
}
export type Rendered<T extends ChannelType = ChannelType> = RenderedMap[T];

// ---- sending ------------------------------------------------------------------

export interface SendOptions {
  /** Injected for tests; defaults to the global fetch. */
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** HTTP timeout. Default 15 000 ms. (SMTP uses SmtpConfig.timeoutMs.) */
  timeoutMs?: number;
  /** The delivery id, sent as X-Corev-Delivery so receivers can dedupe. */
  deliveryId?: string;
  /** Clock for signatures and mail dates. */
  now?: () => number;
}

export interface TestOptions extends SendOptions {
  baseUrl?: string;
  instance?: string;
  /** The workspace, for the "Manage alerts" link. */
  tenant?: string;
}

export interface SendResult {
  /** HTTP status, or the SMTP reply code to DATA. */
  status?: number;
  /** A short response summary (no secrets), e.g. the SMTP queue id. */
  response?: string;
  /** Recipients the SMTP server refused (others still got it). */
  rejected?: string[];
}

/**
 * Every sender throws this. `retryable` false means trying again won't help
 * (bad config, auth failure, 4xx); the queue then fails the delivery at once.
 */
export class DeliveryError extends Error {
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly status?: number;
  readonly kind: string;
  constructor(message: string, opts: { retryable: boolean; retryAfterMs?: number; status?: number; kind?: string; cause?: unknown }) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "DeliveryError";
    this.retryable = opts.retryable;
    this.retryAfterMs = opts.retryAfterMs;
    this.status = opts.status;
    this.kind = opts.kind ?? "error";
  }
}

/** The interface each channel module implements. */
export interface ChannelDriver<T extends ChannelType = ChannelType> {
  type: T;
  label: string;
  /** Problems with a config (empty when valid). */
  validate(config: unknown): string[];
  send(config: ChannelConfigMap[T], rendered: RenderedMap[T], opts?: SendOptions): Promise<SendResult>;
  /** Sends a test message. */
  test(config: ChannelConfigMap[T], opts?: TestOptions): Promise<SendResult>;
}
