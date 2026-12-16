import { randomBytes } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { HttpError } from "../exec";
import type { TenantStore } from "../store/tenant";
import type { IntegrationKind, IntegrationRecord, IntegrationStatus } from "./types";

// Tables on tenant.db (src/store/schema):
//   integrations:  one row per connection; secrets live in `secrets` as "integration:<id>:<field>"
//   chat_threads:  a chat message that started a review, to edit it live and reply in its thread
//   issue_links:   issues filed from findings (one per finding and integration)
//   mcp_calls:     corev's MCP server call log (Settings → Integrations → MCP)

type Stored = Omit<IntegrationRecord, "secrets" | "id" | "kind">;
const secretName = (id: string, field: string) => `integration:${id}:${field}`;

export class IntegrationStore {
  constructor(private store: TenantStore) {}

  private get o() {
    return this.store.orm;
  }

  private async row(r: { id: string; kind: string; data: string }, names?: string[]): Promise<IntegrationRecord> {
    const d = JSON.parse(r.data) as Stored;
    const prefix = `integration:${r.id}:`;
    const secrets = (names ?? (await this.store.secretNames())).filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length));
    return { id: r.id, kind: r.kind as IntegrationKind, ...d, secrets };
  }

  async list(kind?: IntegrationKind): Promise<IntegrationRecord[]> {
    const { db, t } = this.o;
    const i = t.integrations;
    const q = db.select({ id: i.id, kind: i.kind, data: i.data }).from(i);
    const rows = await (kind ? q.where(eq(i.kind, kind)).orderBy(asc(i.id)) : q.orderBy(asc(i.kind), asc(i.id)));
    const names = await this.store.secretNames();
    const out: IntegrationRecord[] = [];
    for (const r of rows) out.push(await this.row(r, names));
    return out;
  }

  async get(id: string): Promise<IntegrationRecord | undefined> {
    const { db, t } = this.o;
    const i = t.integrations;
    const [r] = await db.select({ id: i.id, kind: i.kind, data: i.data }).from(i).where(eq(i.id, id));
    return r ? this.row(r) : undefined;
  }

  async require(id: string): Promise<IntegrationRecord> {
    const r = await this.get(id);
    if (!r) throw new HttpError(404, `no integration "${id}"`);
    return r;
  }

  async create(kind: IntegrationKind, init: { name: string; enabled?: boolean; config?: Record<string, unknown>; created_by?: string }): Promise<IntegrationRecord> {
    const id = `${kind}-${randomBytes(4).toString("hex")}`;
    const now = Date.now();
    const d: Stored = { name: init.name, enabled: init.enabled ?? true, config: init.config ?? {}, status: { state: "off", at: now }, created_at: now, updated_at: now, ...(init.created_by ? { created_by: init.created_by } : {}) };
    await this.o.db.insert(this.o.t.integrations).values({ id, kind, data: JSON.stringify(d), updated_at: now });
    return (await this.get(id))!;
  }

  async update(id: string, patch: Partial<Pick<IntegrationRecord, "name" | "enabled" | "config">>): Promise<IntegrationRecord> {
    const cur = await this.require(id);
    const { id: _id, kind: _kind, secrets: _s, ...d } = { ...cur, ...patch, updated_at: Date.now() };
    const i = this.o.t.integrations;
    await this.o.db.update(i).set({ data: JSON.stringify(d), updated_at: d.updated_at }).where(eq(i.id, id));
    return (await this.get(id))!;
  }

  /** Status only: doesn't bump `updated_at` (that marks a person's change). */
  async setStatus(id: string, s: Omit<IntegrationStatus, "at">) {
    const cur = await this.get(id);
    if (!cur) return;
    const { id: _id, kind: _kind, secrets: _s, ...d } = { ...cur, status: { ...s, at: Date.now() } };
    const i = this.o.t.integrations;
    await this.o.db.update(i).set({ data: JSON.stringify(d) }).where(eq(i.id, id));
  }

  async remove(id: string) {
    const cur = await this.require(id);
    for (const f of cur.secrets) await this.store.setSecret(secretName(id, f), null);
    const { t } = this.o;
    await this.o.tx(async (db) => {
      await db.delete(t.integrations).where(eq(t.integrations.id, id));
      await db.delete(t.chat_threads).where(eq(t.chat_threads.integration, id));
    });
  }

  async secret(id: string, field: string): Promise<string | undefined> {
    return this.store.secret(secretName(id, field));
  }

  /** `null` clears the field; `undefined` keeps it. */
  async setSecret(id: string, field: string, value: string | null | undefined) {
    if (value === undefined) return;
    await this.store.setSecret(secretName(id, field), value);
  }
}
