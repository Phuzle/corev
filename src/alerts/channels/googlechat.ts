// Google Chat space webhooks: a cardsV2 message. The URL carries key and token,
// so it's a secret. An optional thread key keeps alerts in one thread.

import { renderTest } from "../render";
import { DeliveryError, type ChannelDriver, type GoogleChatConfig, type RenderedGoogleChat, type SendOptions, type SendResult, type TestOptions } from "../types";
import { checkUrl, postJson } from "./http";

export function validate(config: unknown): string[] {
  const c = config as Partial<GoogleChatConfig> | null;
  if (!c || typeof c !== "object") return ["config must be an object"];
  const errs = checkUrl(c.url);
  if (c.thread_key !== undefined && (typeof c.thread_key !== "string" || !/^[\w.-]{1,64}$/.test(c.thread_key)))
    errs.push("thread_key must be 1-64 letters, digits, dots, dashes or underscores");
  return errs;
}

export async function send(config: GoogleChatConfig, rendered: RenderedGoogleChat, opts: SendOptions = {}): Promise<SendResult> {
  const bad = validate(config);
  if (bad.length) throw new DeliveryError(`Google Chat: ${bad.join("; ")}`, { retryable: false, kind: "config" });
  const url = new URL(config.url);
  let body: object = rendered;
  if (config.thread_key) {
    url.searchParams.set("messageReplyOption", "REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD");
    body = { ...rendered, thread: { threadKey: config.thread_key } };
  }
  return postJson(url.href, body, { ...opts, service: "Google Chat" });
}

export const test = (config: GoogleChatConfig, opts: TestOptions = {}) => send(config, renderTest("googlechat", opts), opts);

export const driver: ChannelDriver<"googlechat"> = { type: "googlechat", label: "Google Chat", validate, send, test };
