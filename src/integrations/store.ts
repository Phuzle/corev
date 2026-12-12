import { randomBytes } from "node:crypto";
import { HttpError } from "../exec";
import type { TenantStore } from "../store/tenant";
import type { IntegrationKind, IntegrationRecord, IntegrationStatus } from "./types";

// Tenant migration 7 (src/store/tenant.ts): every M7 table at once, so the parts of M7
// (chat bots, issue trackers, MCP) don't each need a migration slot.
//   integrations:  one row per connection; secrets live in `secrets` as "integration:<id>:<field>"
//   chat_threads:  a chat message that started a review, to edit it live and reply in its thread
//   issue_links:   issues filed from findings (one per finding and integration)
//   mcp_calls:     corev's MCP server call log (Settings → Integrations → MCP)
export const INTEGRATIONS_MIGRATION = `
  CREATE TABLE integrations (id TEXT PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE chat_threads (
    integration TEXT NOT NULL, conversation TEXT NOT NULL, thread TEXT NOT NULL,
    review_id TEXT, message TEXT, user TEXT, created_at INTEGER NOT NULL, data TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (integration, conversation, thread)
  );
  CREATE INDEX chat_threads_review ON chat_threads(review_id);
  CREATE TABLE issue_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT, review_id TEXT NOT NULL, finding_id TEXT NOT NULL,
    integration TEXT NOT NULL, key TEXT NOT NULL, url TEXT NOT NULL,
    created_at INTEGER NOT NULL, created_by TEXT, data TEXT NOT NULL DEFAULT '{}',
    UNIQUE (review_id, finding_id, integration)
  );
  CREATE INDEX issue_links_review ON issue_links(review_id);
  CREATE TABLE mcp_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL, client TEXT,
    tool TEXT NOT NULL, ok INTEGER NOT NULL, ms INTEGER NOT NULL, detail TEXT
  );
  CREATE INDEX mcp_calls_at ON mcp_calls(at DESC);`;

type Stored = Omit<IntegrationRecord, "secrets" | "id" | "kind">;
const secretName = (id: string, field: string) => `integration:${id}:${field}`;

export class IntegrationStore {
  constructor(private store: TenantStore) {}

  private get db() {
    return this.store.db;
  }

  private row(r: { id: string; kind: string; data: string }): IntegrationRecord {
    const d = JSON.parse(r.data) as Stored;
    const prefix = `integration:${r.id}:`;
    const secrets = this.store.secretNames().filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length));
    return { id: r.id, kind: r.kind as IntegrationKind, ...d, secrets };
  }

  list(kind?: IntegrationKind): IntegrationRecord[] {
    const rows = (kind ? this.db.query("SELECT id, kind, data FROM integrations WHERE kind = ? ORDER BY id").all(kind) : this.db.query("SELECT id, kind, data FROM integrations ORDER BY kind, id").all()) as { id: string; kind: string; data: string }[];
    return rows.map((r) => this.row(r));
  }

  get(id: string): IntegrationRecord | undefined {
    const r = this.db.query("SELECT id, kind, data FROM integrations WHERE id = ?").get(id) as { id: string; kind: string; data: string } | null;
    return r ? this.row(r) : undefined;
  }

  require(id: string): IntegrationRecord {
    const r = this.get(id);
    if (!r) throw new HttpError(404, `no integration "${id}"`);
    return r;
  }

  create(kind: IntegrationKind, init: { name: string; enabled?: boolean; config?: Record<string, unknown>; created_by?: string }): IntegrationRecord {
    const id = `${kind}-${randomBytes(4).toString("hex")}`;
    const now = Date.now();
    const d: Stored = { name: init.name, enabled: init.enabled ?? true, config: init.config ?? {}, status: { state: "off", at: now }, created_at: now, updated_at: now, ...(init.created_by ? { created_by: init.created_by } : {}) };
    this.db.query("INSERT INTO integrations (id, kind, data, updated_at) VALUES (?, ?, ?, ?)").run(id, kind, JSON.stringify(d), now);
    return this.get(id)!;
  }

  update(id: string, patch: Partial<Pick<IntegrationRecord, "name" | "enabled" | "config">>): IntegrationRecord {
    const cur = this.require(id);
    const { id: _id, kind: _kind, secrets: _s, ...d } = { ...cur, ...patch, updated_at: Date.now() };
    this.db.query("UPDATE integrations SET data = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(d), d.updated_at, id);
    return this.get(id)!;
  }

  /** Status only: doesn't bump `updated_at` (that marks a person's change). */
  setStatus(id: string, s: Omit<IntegrationStatus, "at">) {
    const cur = this.get(id);
    if (!cur) return;
    const { id: _id, kind: _kind, secrets: _s, ...d } = { ...cur, status: { ...s, at: Date.now() } };
    this.db.query("UPDATE integrations SET data = ? WHERE id = ?").run(JSON.stringify(d), id);
  }

  remove(id: string) {
    const cur = this.require(id);
    for (const f of cur.secrets) this.store.setSecret(secretName(id, f), null);
    this.db.query("DELETE FROM integrations WHERE id = ?").run(id);
    this.db.query("DELETE FROM chat_threads WHERE integration = ?").run(id);
  }

  secret(id: string, field: string): string | undefined {
    return this.store.secret(secretName(id, field));
  }

  /** `null` clears the field; `undefined` keeps it. */
  setSecret(id: string, field: string, value: string | null | undefined) {
    if (value === undefined) return;
    this.store.setSecret(secretName(id, field), value);
  }
}
