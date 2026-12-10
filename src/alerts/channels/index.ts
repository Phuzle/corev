// The channel registry: one driver per channel type.

import type { Channel, ChannelDriver, ChannelType, SendResult, TestOptions } from "../types";
import { isChannelType } from "../types";
import { driver as discord } from "./discord";
import { driver as googlechat } from "./googlechat";
import { driver as mattermost } from "./mattermost";
import { driver as slack } from "./slack";
import { driver as email } from "./smtp";
import { driver as teams } from "./teams";
import { driver as webhook } from "./webhook";

export type DriverMap = { [K in ChannelType]: ChannelDriver<K> };

export const DRIVERS: DriverMap = { email, webhook, slack, teams, discord, googlechat, mattermost };

/** A driver with its type erased, for code that switches on `channel.type` at runtime. */
export const driverFor = (type: ChannelType, drivers: Partial<DriverMap> = DRIVERS): ChannelDriver =>
  (drivers[type] ?? DRIVERS[type]) as unknown as ChannelDriver;

/** Problems with a channel's type and config (empty when valid). */
export function validateChannel(type: unknown, config: unknown): string[] {
  if (!isChannelType(type)) return [`unknown channel type "${String(type)}"`];
  return driverFor(type).validate(config);
}

/** The "Send test" button. */
export function testChannel(channel: Channel, opts: TestOptions = {}): Promise<SendResult> {
  return driverFor(channel.type).test(channel.config, opts);
}
