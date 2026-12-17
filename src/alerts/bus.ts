// The alert bus: publish(event) matches subscriptions, renders the event once
// per channel type, stores a delivery job per channel and tries each at once.
// Failed tries are retried by the queue (call start(), or runDue() on a timer).

import { testChannel, type DriverMap } from "./channels/index";
import {
  channelLookup,
  createDeliveryQueue,
  type AlertStore,
  type ChannelSource,
  type DeliveryQueue,
  type DeliveryRecord,
  type LogQuery,
  type RetryPolicy,
} from "./deliver";
import { assertEvent, newId, type AlertEvent } from "./events";
import { renderAll, type RenderOptions } from "./render";
import { match, type MatchOptions, type Subscription } from "./subscriptions";
import type { Channel, ChannelType, Rendered, SendOptions, SendResult } from "./types";

type Awaitable<T> = T | Promise<T>;

export interface AlertBusOptions {
  store: AlertStore;
  /** Channels by id: a list, or a lookup that returns the config with secrets opened. */
  channels: ChannelSource;
  /** All subscriptions, or a lookup for one event (e.g. the tenant's, from tenant.db). */
  subscriptions: readonly Subscription[] | ((event: AlertEvent) => Awaitable<readonly Subscription[]>);
  /** Where corev is reached, for links in alerts: a URL, or a lookup read on each send. */
  baseUrl: string | (() => Awaitable<string>);
  now?: () => number;
  /** Instance name in footers. Default "corev". */
  instance?: string;
  /** The workspace this bus serves, for links in test messages. */
  tenant?: string;
  tenantName?: (tenant: string) => string | undefined;
  pathFor?: RenderOptions["pathFor"];
  canSee?: MatchOptions["canSee"];
  retry?: Partial<RetryPolicy>;
  random?: () => number;
  drivers?: Partial<DriverMap>;
  sendOptions?: SendOptions;
  concurrency?: number;
  onError?: (err: unknown) => void;
}

export interface PublishResult {
  event_id: string;
  /** Channels the subscriptions picked. */
  channels: string[];
  /** The first attempt for each delivery. */
  deliveries: DeliveryRecord[];
  /** Picked channels that got nothing, and why. */
  skipped: { channel_id: string; reason: "not_found" | "disabled" }[];
}

export interface AlertBus {
  publish(event: AlertEvent): Promise<PublishResult>;
  /** Retries due deliveries now. */
  runDue(limit?: number): Promise<DeliveryRecord[]>;
  /** Retries due deliveries every `intervalMs` (default 15 s). */
  start(intervalMs?: number): void;
  stop(): void;
  /** Resolves when nothing is being sent. */
  idle(): Promise<void>;
  /** The delivery log, newest first. */
  history(q?: LogQuery): Promise<DeliveryRecord[]>;
  /** Sends a channel's test message (the UI's "Send test"). Webhooks get `deliveryId` as X-Corev-Delivery. */
  test(channel: Channel, deliveryId?: string): Promise<SendResult>;
  readonly queue: DeliveryQueue;
}

export function createAlertBus(opts: AlertBusOptions): AlertBus {
  const now = opts.now ?? Date.now;
  const lookup = channelLookup(opts.channels);
  const queue = createDeliveryQueue({
    store: opts.store,
    channels: opts.channels,
    now,
    random: opts.random,
    retry: opts.retry,
    drivers: opts.drivers,
    sendOptions: opts.sendOptions,
    concurrency: opts.concurrency,
    onError: opts.onError,
  });
  // Fail fast on a bad fixed baseUrl rather than on the first alert.
  if (typeof opts.baseUrl === "string") new URL(opts.baseUrl);
  const baseUrl = async () => (typeof opts.baseUrl === "string" ? opts.baseUrl : opts.baseUrl());

  return {
    queue,

    async publish(input) {
      assertEvent(input);
      const event: AlertEvent = { ...input, id: input.id ?? newId("evt") };
      const subs = typeof opts.subscriptions === "function" ? await opts.subscriptions(event) : opts.subscriptions;
      const ids = match(event, subs, { canSee: opts.canSee });

      const targets: Channel[] = [];
      const skipped: PublishResult["skipped"] = [];
      for (const id of ids) {
        const ch = await lookup(id);
        if (!ch) skipped.push({ channel_id: id, reason: "not_found" });
        else if (ch.enabled === false) skipped.push({ channel_id: id, reason: "disabled" });
        else targets.push(ch);
      }
      if (!targets.length) return { event_id: event.id!, channels: ids, deliveries: [], skipped };

      const rendered = renderAll(event, new Set<ChannelType>(targets.map((c) => c.type)), {
        baseUrl: await baseUrl(),
        instance: opts.instance,
        tenantName: opts.tenantName?.(event.tenant),
        pathFor: opts.pathFor,
      });
      const jobs = [];
      for (const ch of targets)
        jobs.push(
          await queue.enqueue({
            tenant: event.tenant,
            event_id: event.id!,
            event_type: event.type,
            severity: event.severity,
            channel_id: ch.id,
            channel_type: ch.type,
            rendered: rendered[ch.type] as Rendered,
          }),
        );
      const deliveries = await queue.deliver(jobs);
      return { event_id: event.id!, channels: ids, deliveries, skipped };
    },

    runDue: (limit) => queue.runDue(limit),
    start: (ms) => queue.start(ms),
    stop: () => queue.stop(),
    idle: () => queue.idle(),
    history: async (q) => opts.store.listLog(q),
    test: async (channel, deliveryId) => testChannel(channel, { ...opts.sendOptions, deliveryId, baseUrl: await baseUrl(), instance: opts.instance, tenant: opts.tenant, now }),
  };
}
