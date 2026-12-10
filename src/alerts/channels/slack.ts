// Slack incoming webhooks: a Block Kit message. The URL carries the token, so
// it's sealed at rest and never shown in errors.

import { renderTest } from "../render";
import { DeliveryError, type ChannelDriver, type RenderedSlack, type SendOptions, type SendResult, type SlackConfig, type TestOptions } from "../types";
import { checkUrl, postJson } from "./http";

export function validate(config: unknown): string[] {
  const c = config as Partial<SlackConfig> | null;
  if (!c || typeof c !== "object") return ["config must be an object"];
  return checkUrl(c.url);
}

export async function send(config: SlackConfig, rendered: RenderedSlack, opts: SendOptions = {}): Promise<SendResult> {
  const bad = validate(config);
  if (bad.length) throw new DeliveryError(`Slack: ${bad.join("; ")}`, { retryable: false, kind: "config" });
  return postJson(config.url, rendered, { ...opts, service: "Slack" });
}

export const test = (config: SlackConfig, opts: TestOptions = {}) => send(config, renderTest("slack", opts), opts);

export const driver: ChannelDriver<"slack"> = { type: "slack", label: "Slack", validate, send, test };
