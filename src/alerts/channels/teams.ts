// Microsoft Teams: an Adaptive Card POSTed to a Workflows webhook ("Post to a
// channel when a webhook request is received"). The URL is a secret.

import { renderTest } from "../render";
import { DeliveryError, type ChannelDriver, type RenderedTeams, type SendOptions, type SendResult, type TeamsConfig, type TestOptions } from "../types";
import { checkUrl, postJson } from "./http";

export function validate(config: unknown): string[] {
  const c = config as Partial<TeamsConfig> | null;
  if (!c || typeof c !== "object") return ["config must be an object"];
  return checkUrl(c.url);
}

export async function send(config: TeamsConfig, rendered: RenderedTeams, opts: SendOptions = {}): Promise<SendResult> {
  const bad = validate(config);
  if (bad.length) throw new DeliveryError(`Microsoft Teams: ${bad.join("; ")}`, { retryable: false, kind: "config" });
  return postJson(config.url, rendered, { ...opts, service: "Microsoft Teams" });
}

export const test = (config: TeamsConfig, opts: TestOptions = {}) => send(config, renderTest("teams", opts), opts);

export const driver: ChannelDriver<"teams"> = { type: "teams", label: "Microsoft Teams", validate, send, test };
