// Discord webhooks: one embed per alert, with mentions disabled so event data
// can't ping @everyone. The URL is a secret.

import { renderTest } from "../render";
import { DeliveryError, type ChannelDriver, type DiscordConfig, type RenderedDiscord, type SendOptions, type SendResult, type TestOptions } from "../types";
import { checkUrl, postJson } from "./http";

export function validate(config: unknown): string[] {
  const c = config as Partial<DiscordConfig> | null;
  if (!c || typeof c !== "object") return ["config must be an object"];
  const errs = checkUrl(c.url);
  if (c.username !== undefined && (typeof c.username !== "string" || c.username.length > 80)) errs.push("username must be at most 80 characters");
  if (c.avatar_url !== undefined) errs.push(...checkUrl(c.avatar_url, "avatar_url"));
  if (c.thread_id !== undefined && !/^\d{1,25}$/.test(String(c.thread_id))) errs.push("thread_id must be a Discord id");
  return errs;
}

export async function send(config: DiscordConfig, rendered: RenderedDiscord, opts: SendOptions = {}): Promise<SendResult> {
  const bad = validate(config);
  if (bad.length) throw new DeliveryError(`Discord: ${bad.join("; ")}`, { retryable: false, kind: "config" });
  const url = new URL(config.url);
  if (config.thread_id) url.searchParams.set("thread_id", config.thread_id);
  const body = { ...rendered, ...(config.username ? { username: config.username } : {}), ...(config.avatar_url ? { avatar_url: config.avatar_url } : {}) };
  return postJson(url.href, body, { ...opts, service: "Discord" });
}

export const test = (config: DiscordConfig, opts: TestOptions = {}) => send(config, renderTest("discord", opts), opts);

export const driver: ChannelDriver<"discord"> = { type: "discord", label: "Discord", validate, send, test };
