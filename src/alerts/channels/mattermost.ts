// Mattermost incoming webhooks: a message attachment (Slack-compatible). The
// URL is a secret.

import { renderTest } from "../render";
import { DeliveryError, type ChannelDriver, type MattermostConfig, type RenderedMattermost, type SendOptions, type SendResult, type TestOptions } from "../types";
import { checkUrl, postJson } from "./http";

export function validate(config: unknown): string[] {
  const c = config as Partial<MattermostConfig> | null;
  if (!c || typeof c !== "object") return ["config must be an object"];
  const errs = checkUrl(c.url);
  if (c.channel !== undefined && (typeof c.channel !== "string" || !/^[@\w.-]{1,64}$/.test(c.channel))) errs.push("channel must be a channel name");
  if (c.username !== undefined && (typeof c.username !== "string" || c.username.length > 64)) errs.push("username must be at most 64 characters");
  if (c.icon_url !== undefined) errs.push(...checkUrl(c.icon_url, "icon_url"));
  return errs;
}

export async function send(config: MattermostConfig, rendered: RenderedMattermost, opts: SendOptions = {}): Promise<SendResult> {
  const bad = validate(config);
  if (bad.length) throw new DeliveryError(`Mattermost: ${bad.join("; ")}`, { retryable: false, kind: "config" });
  const body = {
    ...rendered,
    ...(config.channel ? { channel: config.channel } : {}),
    ...(config.username ? { username: config.username } : {}),
    ...(config.icon_url ? { icon_url: config.icon_url } : {}),
  };
  return postJson(config.url, body, { ...opts, service: "Mattermost" });
}

export const test = (config: MattermostConfig, opts: TestOptions = {}) => send(config, renderTest("mattermost", opts), opts);

export const driver: ChannelDriver<"mattermost"> = { type: "mattermost", label: "Mattermost", validate, send, test };
