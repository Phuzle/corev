// Outgoing webhooks: the alert as JSON, POSTed with
//   X-Corev-Timestamp: <unix seconds>
//   X-Corev-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">
//   X-Corev-Event: <event type>     X-Corev-Delivery: <delivery id, for dedupe>
// Receivers check it with `verify` (or the same three lines in any language):
// recompute the HMAC over the timestamp and the raw body, compare in constant
// time, and reject timestamps more than 5 minutes off.

import { createHmac, timingSafeEqual } from "node:crypto";
import { renderTest } from "../render";
import { DeliveryError, type ChannelDriver, type RenderedWebhook, type SendOptions, type SendResult, type TestOptions, type WebhookConfig } from "../types";
import { checkUrl, postJson } from "./http";

export const SIGNATURE_HEADER = "X-Corev-Signature";
export const TIMESTAMP_HEADER = "X-Corev-Timestamp";
export const EVENT_HEADER = "X-Corev-Event";
export const DELIVERY_HEADER = "X-Corev-Delivery";
export const DEFAULT_TOLERANCE_SEC = 300;

const RESERVED = new Set([SIGNATURE_HEADER, TIMESTAMP_HEADER, EVENT_HEADER, DELIVERY_HEADER, "content-type", "content-length", "host", "user-agent"].map((h) => h.toLowerCase()));
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** "sha256=<hex>" over `${timestamp}.${body}`. */
export function sign(secret: string, timestamp: number | string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

export function validate(config: unknown): string[] {
  const c = config as Partial<WebhookConfig> | null;
  if (!c || typeof c !== "object") return ["config must be an object"];
  const errs = checkUrl(c.url);
  if (typeof c.secret !== "string" || c.secret.length < 16) errs.push("secret must be at least 16 characters");
  if (c.headers !== undefined) {
    if (!c.headers || typeof c.headers !== "object") errs.push("headers must be an object");
    else
      for (const [k, v] of Object.entries(c.headers)) {
        if (!TOKEN.test(k)) errs.push(`header name "${k}" isn't valid`);
        else if (RESERVED.has(k.toLowerCase())) errs.push(`header ${k} is set by corev`);
        if (typeof v !== "string" || /[\r\n]/.test(v)) errs.push(`header ${k} must be a single-line string`);
      }
  }
  return errs;
}

export async function send(config: WebhookConfig, rendered: RenderedWebhook, opts: SendOptions = {}): Promise<SendResult> {
  const bad = validate(config);
  if (bad.length) throw new DeliveryError(`Webhook: ${bad.join("; ")}`, { retryable: false, kind: "config" });
  const raw = JSON.stringify(rendered.body);
  const ts = Math.floor((opts.now ?? Date.now)() / 1000);
  const headers: Record<string, string> = {
    ...config.headers,
    [TIMESTAMP_HEADER]: String(ts),
    [SIGNATURE_HEADER]: sign(config.secret, ts, raw),
    [EVENT_HEADER]: rendered.body.type,
  };
  if (opts.deliveryId) headers[DELIVERY_HEADER] = opts.deliveryId;
  return postJson(config.url, undefined, { ...opts, raw, headers, service: "Webhook" });
}

export function test(config: WebhookConfig, opts: TestOptions = {}): Promise<SendResult> {
  return send(config, renderTest("webhook", opts), opts);
}

export type VerifyResult = { ok: true } | { ok: false; reason: "missing" | "malformed" | "stale" | "bad_signature" };

export interface VerifyInput {
  /** The shared secret; several while rotating. */
  secret: string | string[];
  /** The raw request body, exactly as received. */
  body: string;
  /** The X-Corev-Signature header. */
  signature: string | null | undefined;
  /** The X-Corev-Timestamp header. */
  timestamp: string | number | null | undefined;
  /** How far the timestamp may be from now. Default 300 s. */
  toleranceSec?: number;
  now?: () => number;
}

/** Checks a received webhook. Use the raw body: re-serialised JSON won't match. */
export function verify(input: VerifyInput): VerifyResult {
  const { signature, timestamp } = input;
  if (!signature || timestamp === undefined || timestamp === null || timestamp === "") return { ok: false, reason: "missing" };
  const ts = typeof timestamp === "number" ? timestamp : /^\d{1,12}$/.test(timestamp) ? Number(timestamp) : NaN;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(signature.trim());
  if (!Number.isFinite(ts) || !m) return { ok: false, reason: "malformed" };
  const nowSec = (input.now ?? Date.now)() / 1000;
  if (Math.abs(nowSec - ts) > (input.toleranceSec ?? DEFAULT_TOLERANCE_SEC)) return { ok: false, reason: "stale" };
  const got = Buffer.from(m[1]!.toLowerCase(), "hex");
  const secrets = Array.isArray(input.secret) ? input.secret : [input.secret];
  for (const s of secrets) {
    if (!s) continue;
    const want = Buffer.from(sign(s, ts, input.body).slice(7), "hex");
    if (want.length === got.length && timingSafeEqual(want, got)) return { ok: true };
  }
  return { ok: false, reason: "bad_signature" };
}

/** `verify` for a fetch-style Request; returns the raw body too, so it's read once. */
export async function verifyRequest(req: Request, secret: string | string[], opts: { toleranceSec?: number; now?: () => number } = {}) {
  const body = await req.text();
  const result = verify({ secret, body, signature: req.headers.get(SIGNATURE_HEADER), timestamp: req.headers.get(TIMESTAMP_HEADER), ...opts });
  return { ...result, body };
}

export const driver: ChannelDriver<"webhook"> = { type: "webhook", label: "Webhook", validate, send, test };
