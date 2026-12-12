// The integration framework (plan §7): chat bots, issue trackers and other connected
// apps, one record per connection, kept in the tenant's own database. Secrets (bot
// tokens, API keys) are sealed in the tenant's `secrets` table and never returned.
//
// Each kind has a driver (src/integrations/registry.ts). A driver checks a config,
// tests a connection, and may start a long-lived connection in the tenant's worker
// (a Slack socket, a Discord gateway): `start()` returns a handle the framework stops
// when the record is disabled, changed or removed.

import type { IntegrationCategory, IntegrationKind, IntegrationRecord, IntegrationStatus, IntegrationTest } from "../shared/integrations";

export * from "../shared/integrations";

/** A running connection (socket, gateway); stopped on disable, change or removal. */
export interface IntegrationHandle {
  stop(): void | Promise<void>;
}

export interface IntegrationContext {
  record: IntegrationRecord;
  /** The record's secret by field name (decrypted in the worker only). */
  secret(field: string): string | undefined;
  setStatus(s: Omit<IntegrationStatus, "at">): void;
}

export interface IntegrationDriver {
  kind: IntegrationKind;
  /** Display name: "Slack", "Microsoft Teams", "Jira". */
  name: string;
  category: IntegrationCategory;
  /** Config fields that are secret (stored sealed, never returned). */
  secretFields: readonly string[];
  /** Problems with a config (empty when valid). `secrets` holds only the fields being set now. */
  validate(config: Record<string, unknown>, secrets: Record<string, string>): string[];
  /** Checks the connection with the saved settings. */
  test(ctx: IntegrationContext): Promise<IntegrationTest>;
  /** Long-lived connection while enabled; omit for request-only integrations (trackers). */
  start?(ctx: IntegrationContext): IntegrationHandle | Promise<IntegrationHandle>;
}
