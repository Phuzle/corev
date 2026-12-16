import type { Database } from "bun:sqlite";
import { and, asc, count, desc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { type Orm, type OrmDb, type TenantTables, tenantOrm } from "../store/orm";
import type { memory_proposals } from "../store/schema/sqlite/tenant";
import { randomBytes } from "node:crypto";
import { redactText, type RedactHit, type RedactOptions } from "../policy/redact";
import {
  checkBody,
  checkEvidence,
  checkId,
  checkLanguages,
  checkPaths,
  checkTabName,
  checkTags,
  checkTime,
  MEMORY_LIMITS,
  MEMORY_SOURCES,
  MemoryError,
  PROPOSAL_SOURCES,
  scopeKind,
  type Evidence,
  type MemoryAuditEvent,
  type MemoryEntry,
  type MemoryLimits,
  type MemoryProposal,
  type MemoryScope,
  type MemorySource,
  type MemoryTab,
  type ProposalSource,
  type ProposalState,
} from "./types";

/**
 * Appended to the tenant migrations by the store that owns tenant.db.
 * JSON lists are TEXT; times are epoch milliseconds.
 */
export const MEMORY_MIGRATION = `CREATE TABLE memory_tabs (
     id TEXT PRIMARY KEY, scope TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     UNIQUE (scope, name)
   );
   CREATE TABLE memory_entries (
     id TEXT PRIMARY KEY, tab TEXT NOT NULL REFERENCES memory_tabs(id), scope TEXT NOT NULL,
     body TEXT NOT NULL, bytes INTEGER NOT NULL,
     paths TEXT NOT NULL, languages TEXT NOT NULL, tags TEXT NOT NULL,
     author TEXT, source TEXT NOT NULL,
     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     last_used INTEGER, use_count INTEGER NOT NULL DEFAULT 0, review_by INTEGER
   );
   CREATE INDEX memory_entries_scope ON memory_entries(scope);
   CREATE INDEX memory_entries_tab ON memory_entries(tab);
   CREATE TABLE memory_proposals (
     id TEXT PRIMARY KEY, scope TEXT NOT NULL, tab_name TEXT NOT NULL,
     body TEXT NOT NULL, paths TEXT NOT NULL, languages TEXT NOT NULL, tags TEXT NOT NULL,
     source TEXT NOT NULL, evidence TEXT NOT NULL, proposer TEXT NOT NULL, proposal_key TEXT,
     state TEXT NOT NULL, created_at INTEGER NOT NULL,
     decided_at INTEGER, decided_by TEXT, entry TEXT
   );
   CREATE INDEX memory_proposals_scope ON memory_proposals(scope, state);
   CREATE INDEX memory_proposals_key ON memory_proposals(scope, proposal_key);`;

export interface MemoryStoreOptions {
  /** Called inside the change's transaction, so a throwing hook rolls the change back. */
  onAudit?: (event: MemoryAuditEvent) => void | Promise<void>;
  limits?: Partial<MemoryLimits>;
  /** From the guardrail policy (redact_secrets, redact_emails, custom patterns). Secrets are masked by default. */
  redact?: RedactOptions;
  now?: () => number;
}

/** What redaction masked in a saved body: kind and 1-based line, never the value. */
export type Masked = Pick<RedactHit, "kind" | "line">[];

export interface EntryInput {
  tab: string;
  body: string;
  paths?: string[];
  languages?: string[];
  tags?: string[];
  review_by?: number | null;
}

export interface ProposalInput {
  scope: MemoryScope;
  tab_name: string;
  body: string;
  paths?: string[];
  languages?: string[];
  tags?: string[];
  source: ProposalSource;
  evidence: Evidence;
  key?: string | null;
}

export interface ApproveEdits {
  /** An existing tab in the proposal's scope. Default: the tab named `tab_name`, created if missing. */
  tab?: string;
  tab_name?: string;
  body?: string;
  paths?: string[];
  languages?: string[];
  tags?: string[];
  review_by?: number | null;
}

export interface ScopeSize {
  scope: MemoryScope;
  tabs: number;
  entries: number;
  bytes: number;
  limit: number;
  pending: number;
}

export const MEMORY_EXPORT_FORMAT = "corev.memory";

export interface MemoryExport {
  format: typeof MEMORY_EXPORT_FORMAT;
  version: 1;
  exported: number;
  tabs: MemoryTab[];
  entries: Omit<MemoryEntry, "tab_name">[];
}

export type ImportAction = "create" | "merge" | "unchanged" | "overwrite" | "conflict" | "invalid";

export interface ImportItem {
  kind: "tab" | "entry";
  id: string;
  scope: MemoryScope | null;
  /** merge: a tab with this name already exists in the scope, and its entries go there. conflict: differs from what is stored; pass overwrite to replace it. */
  action: ImportAction;
  reason?: string;
  /** For merge: the stored tab the entries go to. */
  into?: string;
  masked?: Masked;
}

const MAX_IMPORT_ITEMS = 20_000;

interface EntryRow {
  id: string;
  tab: string;
  tab_name: string;
  scope: string;
  body: string;
  bytes: number;
  paths: string;
  languages: string;
  tags: string;
  author: string | null;
  source: string;
  created_at: number;
  updated_at: number;
  last_used: number | null;
  use_count: number;
  review_by: number | null;
}

/** SUM of an integer column, 0 when there are no rows (Postgres SUM is numeric, a string through the driver). */
const total = (c: Parameters<typeof sql>[1]) => sql<number>`COALESCE(SUM(${c}), 0)`.mapWith(Number);

const toEntry = (r: EntryRow): MemoryEntry => ({
  id: r.id,
  tab: r.tab,
  tab_name: r.tab_name,
  scope: r.scope,
  body: r.body,
  paths: JSON.parse(r.paths),
  languages: JSON.parse(r.languages),
  tags: JSON.parse(r.tags),
  author: r.author,
  source: r.source as MemorySource,
  created: r.created_at,
  updated: r.updated_at,
  last_used: r.last_used,
  use_count: r.use_count,
  review_by: r.review_by,
});

const toProposal = (r: typeof memory_proposals.$inferSelect): MemoryProposal => ({
  id: r.id,
  scope: r.scope,
  tab_name: r.tab_name,
  body: r.body,
  paths: JSON.parse(r.paths),
  languages: JSON.parse(r.languages),
  tags: JSON.parse(r.tags),
  source: r.source as ProposalSource,
  evidence: JSON.parse(r.evidence),
  proposer: r.proposer,
  key: r.proposal_key,
  state: r.state as ProposalState,
  created: r.created_at,
  decided: r.decided_at,
  decided_by: r.decided_by,
  entry: r.entry,
});

const newId = (prefix: string) => `${prefix}_${randomBytes(6).toString("hex")}`;
const utf8 = (s: string) => Buffer.byteLength(s, "utf8");
const kb = (n: number) => `${Math.ceil(n / 1024)} KB`;
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

export class MemoryStore {
  readonly limits: MemoryLimits;
  private onAudit?: (event: MemoryAuditEvent) => void | Promise<void>;
  private redact: RedactOptions;
  private now: () => number;
  private o: Orm<TenantTables>;

  constructor(db: Database | Orm<TenantTables>, opts: MemoryStoreOptions = {}) {
    this.o = tenantOrm(db);
    this.limits = { ...MEMORY_LIMITS, ...opts.limits, scopeBytes: { ...MEMORY_LIMITS.scopeBytes, ...opts.limits?.scopeBytes } };
    this.onAudit = opts.onAudit;
    this.redact = opts.redact ?? {};
    this.now = opts.now ?? Date.now;
  }

  private get t() {
    return this.o.t;
  }

  private tx<T>(fn: (db: OrmDb) => Promise<T>): Promise<T> {
    return this.o.tx(fn);
  }

  private async audit(event: MemoryAuditEvent) {
    await this.onAudit?.(event);
  }

  /** Validates, redacts, then checks the length again: a placeholder can be longer than the value it replaced. */
  private cleanBody(raw: unknown): { body: string; masked: Masked } {
    const { text, hits } = redactText(checkBody(raw, this.limits), this.redact);
    return { body: checkBody(text, this.limits), masked: hits.map(({ kind, line }) => ({ kind, line })) };
  }

  scopeLimit(scope: MemoryScope): number {
    return this.limits.scopeBytes[scopeKind(scope)];
  }

  private async scopeBytes(scope: MemoryScope, db = this.o.db): Promise<number> {
    const e = this.t.memory_entries;
    const [r] = await db.select({ n: total(e.bytes) }).from(e).where(eq(e.scope, scope));
    return r?.n ?? 0;
  }

  private async checkRoom(db: OrmDb, scope: MemoryScope, adding: number, freeing = 0) {
    const used = await this.scopeBytes(scope, db);
    const limit = this.scopeLimit(scope);
    if (used - freeing + adding > limit) {
      throw new MemoryError(413, `${scope} holds ${kb(used)} of memory; this would take it past its ${kb(limit)} limit. Remove or shorten entries first.`);
    }
  }

  private tabCols() {
    const t = this.t.memory_tabs;
    return { id: t.id, scope: t.scope, name: t.name, position: t.position };
  }

  // ---------------------------------------------------------------- tabs

  async tabs(scope: MemoryScope, db = this.o.db): Promise<MemoryTab[]> {
    scopeKind(scope);
    const t = this.t.memory_tabs;
    return db.select(this.tabCols()).from(t).where(eq(t.scope, scope)).orderBy(asc(t.position), asc(t.name));
  }

  async tab(id: string, db = this.o.db): Promise<MemoryTab | null> {
    const t = this.t.memory_tabs;
    const [r] = await db.select(this.tabCols()).from(t).where(eq(t.id, id));
    return r ?? null;
  }

  private async mustTab(db: OrmDb, id: string): Promise<MemoryTab> {
    const t = await this.tab(id, db);
    if (!t) throw new MemoryError(404, `no memory tab ${id}`);
    return t;
  }

  private async tabByName(db: OrmDb, scope: MemoryScope, name: string): Promise<MemoryTab | null> {
    const t = this.t.memory_tabs;
    const [r] = await db.select(this.tabCols()).from(t).where(and(eq(t.scope, scope), eq(t.name, name)));
    return r ?? null;
  }

  private async insertTab(db: OrmDb, scope: MemoryScope, name: string, id = newId("tab")): Promise<MemoryTab> {
    const t = this.t.memory_tabs;
    const [have] = await db.select({ n: count(), last: sql<number>`COALESCE(MAX(${t.position}), -1)`.mapWith(Number) }).from(t).where(eq(t.scope, scope));
    if (have!.n >= this.limits.tabsPerScope) throw new MemoryError(413, `${scope} already has ${have!.n} tabs, the limit`);
    if (await this.tabByName(db, scope, name)) throw new MemoryError(409, `${scope} already has a tab named ${JSON.stringify(name)}`);
    const at = this.now();
    const position = have!.last + 1;
    await db.insert(t).values({ id, scope, name, position, created_at: at, updated_at: at });
    return { id, scope, name, position };
  }

  async createTab(actor: string, input: { scope: MemoryScope; name: string }): Promise<MemoryTab> {
    scopeKind(input.scope);
    const name = checkTabName(input.name, this.limits);
    return this.tx(async (db) => {
      const tab = await this.insertTab(db, input.scope, name);
      await this.audit({ action: "memory.tab.create", actor, scope: tab.scope, target: tab.id, detail: { name } });
      return tab;
    });
  }

  async renameTab(actor: string, id: string, name: string): Promise<MemoryTab> {
    const n = checkTabName(name, this.limits);
    return this.tx(async (db) => {
      const tab = await this.mustTab(db, id);
      if (tab.name === n) return tab;
      if (await this.tabByName(db, tab.scope, n)) throw new MemoryError(409, `${tab.scope} already has a tab named ${JSON.stringify(n)}`);
      const t = this.t.memory_tabs;
      await db.update(t).set({ name: n, updated_at: this.now() }).where(eq(t.id, id));
      await this.audit({ action: "memory.tab.update", actor, scope: tab.scope, target: id, detail: { from: tab.name, to: n } });
      return { ...tab, name: n };
    });
  }

  /** `ids` lists every tab of the scope, in the new order. */
  async reorderTabs(actor: string, scope: MemoryScope, ids: string[]): Promise<MemoryTab[]> {
    return this.tx(async (db) => {
      const current = (await this.tabs(scope, db)).map((t) => t.id);
      if (ids.length !== current.length || new Set(ids).size !== ids.length || !ids.every((id) => current.includes(id))) {
        throw new MemoryError(400, `list every tab of ${scope} exactly once`);
      }
      const t = this.t.memory_tabs;
      for (const [i, id] of ids.entries()) await db.update(t).set({ position: i }).where(eq(t.id, id));
      await this.audit({ action: "memory.tab.reorder", actor, scope, target: scope, detail: { order: ids } });
      return this.tabs(scope, db);
    });
  }

  /** Refuses a tab that still has entries unless `withEntries`, which deletes them too. */
  async deleteTab(actor: string, id: string, opts: { withEntries?: boolean } = {}): Promise<void> {
    await this.tx(async (db) => {
      const tab = await this.mustTab(db, id);
      const e = this.t.memory_entries;
      const [{ n }] = (await db.select({ n: count() }).from(e).where(eq(e.tab, id))) as [{ n: number }];
      if (n && !opts.withEntries) throw new MemoryError(409, `tab ${JSON.stringify(tab.name)} has ${n} entries; move or delete them first`);
      await db.delete(e).where(eq(e.tab, id));
      await db.delete(this.t.memory_tabs).where(eq(this.t.memory_tabs.id, id));
      await this.audit({ action: "memory.tab.delete", actor, scope: tab.scope, target: id, detail: { name: tab.name, entries_deleted: n } });
    });
  }

  // ---------------------------------------------------------------- entries

  private entrySelect(db: OrmDb) {
    const e = this.t.memory_entries;
    const t = this.t.memory_tabs;
    return db
      .select({ ...getTableColumns(e), tab_name: t.name })
      .from(e)
      .innerJoin(t, eq(t.id, e.tab));
  }

  async entries(filter: { scope?: MemoryScope; tab?: string } = {}, db = this.o.db): Promise<MemoryEntry[]> {
    const e = this.t.memory_entries;
    const where = [];
    if (filter.scope !== undefined) {
      scopeKind(filter.scope);
      where.push(eq(e.scope, filter.scope));
    }
    if (filter.tab !== undefined) where.push(eq(e.tab, filter.tab));
    const rows = await this.entrySelect(db)
      .where(where.length ? and(...where) : undefined)
      .orderBy(asc(this.t.memory_tabs.position), asc(e.created_at), asc(e.id));
    return rows.map(toEntry);
  }

  async entry(id: string, db = this.o.db): Promise<MemoryEntry | null> {
    const [r] = await this.entrySelect(db).where(eq(this.t.memory_entries.id, id));
    return r ? toEntry(r) : null;
  }

  private async mustEntry(db: OrmDb, id: string): Promise<MemoryEntry> {
    const e = await this.entry(id, db);
    if (!e) throw new MemoryError(404, `no memory entry ${id}`);
    return e;
  }

  private async insertEntry(db: OrmDb, e: Omit<MemoryEntry, "tab_name">) {
    await db.insert(this.t.memory_entries).values({
      id: e.id,
      tab: e.tab,
      scope: e.scope,
      body: e.body,
      bytes: utf8(e.body),
      paths: JSON.stringify(e.paths),
      languages: JSON.stringify(e.languages),
      tags: JSON.stringify(e.tags),
      author: e.author,
      source: e.source,
      created_at: e.created,
      updated_at: e.updated,
      last_used: e.last_used,
      use_count: e.use_count,
      review_by: e.review_by,
    });
  }

  /** A note written by a person: source `person`, author `actor`. */
  async createEntry(actor: string, input: EntryInput): Promise<{ entry: MemoryEntry; masked: Masked }> {
    const { body, masked } = this.cleanBody(input.body);
    const fields = {
      paths: checkPaths(input.paths, this.limits),
      languages: checkLanguages(input.languages),
      tags: checkTags(input.tags, this.limits),
      review_by: checkTime(input.review_by, "review_by"),
    };
    return this.tx(async (db) => {
      const tab = await this.mustTab(db, input.tab);
      await this.checkRoom(db, tab.scope, utf8(body));
      const at = this.now();
      const id = newId("mem");
      await this.insertEntry(db, { id, tab: tab.id, scope: tab.scope, body, ...fields, author: actor, source: "person", created: at, updated: at, last_used: null, use_count: 0 });
      await this.audit({ action: "memory.entry.create", actor, scope: tab.scope, target: id, detail: { tab: tab.id, bytes: utf8(body), ...(masked.length && { masked: masked.map((h) => h.kind) }) } });
      return { entry: await this.mustEntry(db, id), masked };
    });
  }

  /** Moves stay inside the entry's scope. */
  async updateEntry(actor: string, id: string, patch: Partial<EntryInput>): Promise<{ entry: MemoryEntry; masked: Masked }> {
    const cleaned = patch.body !== undefined ? this.cleanBody(patch.body) : undefined;
    const next = {
      ...(patch.paths !== undefined && { paths: checkPaths(patch.paths, this.limits) }),
      ...(patch.languages !== undefined && { languages: checkLanguages(patch.languages) }),
      ...(patch.tags !== undefined && { tags: checkTags(patch.tags, this.limits) }),
      ...(patch.review_by !== undefined && { review_by: checkTime(patch.review_by, "review_by") }),
    };
    return this.tx(async (db) => {
      const old = await this.mustEntry(db, id);
      let tab = old.tab;
      if (patch.tab !== undefined && patch.tab !== old.tab) {
        const to = await this.mustTab(db, patch.tab);
        if (to.scope !== old.scope) throw new MemoryError(400, `entries can't move from ${old.scope} to ${to.scope}; create one there instead`);
        tab = to.id;
      }
      const body = cleaned?.body ?? old.body;
      if (cleaned) await this.checkRoom(db, old.scope, utf8(body), utf8(old.body));
      const merged = { ...old, ...next, tab, body };
      const changed = (["tab", "body", "paths", "languages", "tags", "review_by"] as const).filter((k) => JSON.stringify(merged[k]) !== JSON.stringify(old[k]));
      if (!changed.length) return { entry: old, masked: cleaned?.masked ?? [] };
      const e = this.t.memory_entries;
      await db
        .update(e)
        .set({ tab, body, bytes: utf8(body), paths: JSON.stringify(merged.paths), languages: JSON.stringify(merged.languages), tags: JSON.stringify(merged.tags), review_by: merged.review_by, updated_at: this.now() })
        .where(eq(e.id, id));
      const masked = cleaned?.masked ?? [];
      await this.audit({ action: "memory.entry.update", actor, scope: old.scope, target: id, detail: { changed, ...(masked.length && { masked: masked.map((h) => h.kind) }) } });
      return { entry: await this.mustEntry(db, id), masked };
    });
  }

  async deleteEntry(actor: string, id: string): Promise<void> {
    await this.tx(async (db) => {
      const old = await this.mustEntry(db, id);
      await db.delete(this.t.memory_entries).where(eq(this.t.memory_entries.id, id));
      await this.audit({ action: "memory.entry.delete", actor, scope: old.scope, target: id, detail: { tab: old.tab } });
    });
  }

  /**
   * Records that a run used these entries (selectMemory's `used`). Ids of repo
   * files, or of entries deleted since, are ignored. Usage isn't audited: it
   * changes no content.
   */
  async markUsed(ids: readonly string[], at = this.now()): Promise<number> {
    const list = [...new Set(ids)];
    if (!list.length) return 0;
    const e = this.t.memory_entries;
    const rows = await this.o.db
      .update(e)
      .set({ use_count: sql`${e.use_count} + 1`, last_used: at })
      .where(inArray(e.id, list))
      .returning({ id: e.id });
    return rows.length;
  }

  /** Per-scope totals for every scope with tabs, or just `scope`. */
  async sizes(scope?: MemoryScope): Promise<ScopeSize[]> {
    if (scope !== undefined) scopeKind(scope);
    const { db, t } = this.o;
    const scopes =
      scope !== undefined
        ? [scope]
        : [
            ...new Set([
              ...(await db.selectDistinct({ scope: t.memory_tabs.scope }).from(t.memory_tabs)).map((r) => r.scope),
              ...(await db.selectDistinct({ scope: t.memory_proposals.scope }).from(t.memory_proposals).where(eq(t.memory_proposals.state, "pending"))).map((r) => r.scope),
            ]),
          ].sort();
    const out: ScopeSize[] = [];
    for (const s of scopes) {
      const [e] = await db.select({ n: count(), bytes: total(t.memory_entries.bytes) }).from(t.memory_entries).where(eq(t.memory_entries.scope, s));
      const [tabs] = await db.select({ n: count() }).from(t.memory_tabs).where(eq(t.memory_tabs.scope, s));
      const [pending] = await db
        .select({ n: count() })
        .from(t.memory_proposals)
        .where(and(eq(t.memory_proposals.scope, s), eq(t.memory_proposals.state, "pending")));
      out.push({ scope: s, tabs: tabs!.n, entries: e!.n, bytes: e!.bytes, limit: this.scopeLimit(s), pending: pending!.n });
    }
    return out;
  }

  // ---------------------------------------------------------------- proposals

  async proposals(filter: { scope?: MemoryScope; state?: ProposalState } = {}): Promise<MemoryProposal[]> {
    const p = this.t.memory_proposals;
    const where = [];
    if (filter.scope !== undefined) {
      scopeKind(filter.scope);
      where.push(eq(p.scope, filter.scope));
    }
    if (filter.state !== undefined) where.push(eq(p.state, filter.state));
    const rows = await this.o.db
      .select()
      .from(p)
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(p.created_at), asc(p.id));
    return rows.map(toProposal);
  }

  async proposal(id: string, db = this.o.db): Promise<MemoryProposal | null> {
    const p = this.t.memory_proposals;
    const [r] = await db.select().from(p).where(eq(p.id, id));
    return r ? toProposal(r) : null;
  }

  private async mustProposal(db: OrmDb, id: string): Promise<MemoryProposal> {
    const p = await this.proposal(id, db);
    if (!p) throw new MemoryError(404, `no memory proposal ${id}`);
    return p;
  }

  /**
   * Adds a proposal to the scope's inbox. Only the engine calls this, from
   * reviewer actions or a Cori chat; never from PR content. A proposal whose
   * `key` the scope has already seen (pending, approved or dismissed) is not
   * added again: `created` is false and the earlier one is returned.
   */
  async propose(proposer: string, input: ProposalInput): Promise<{ proposal: MemoryProposal; created: boolean; masked: Masked }> {
    scopeKind(input.scope);
    if (!PROPOSAL_SOURCES.includes(input.source)) throw new MemoryError(400, `a proposal's source is one of ${PROPOSAL_SOURCES.join(", ")}`);
    const tabName = checkTabName(input.tab_name, this.limits);
    const { body, masked } = this.cleanBody(input.body);
    const evidence = checkEvidence(input.evidence, this.limits);
    evidence.text = redactText(evidence.text, this.redact).text;
    const fields = { paths: checkPaths(input.paths, this.limits), languages: checkLanguages(input.languages), tags: checkTags(input.tags, this.limits) };
    const key = input.key ? String(input.key).slice(0, 300) : null;
    const p = this.t.memory_proposals;
    return this.tx(async (db) => {
      if (key) {
        const [seen] = await db
          .select()
          .from(p)
          .where(and(eq(p.scope, input.scope), eq(p.proposal_key, key)))
          .orderBy(desc(p.created_at))
          .limit(1);
        if (seen) return { proposal: toProposal(seen), created: false, masked: [] };
      }
      const [{ n: pending }] = (await db
        .select({ n: count() })
        .from(p)
        .where(and(eq(p.scope, input.scope), eq(p.state, "pending")))) as [{ n: number }];
      if (pending >= this.limits.pendingPerScope) throw new MemoryError(413, `${input.scope} has ${pending} proposals waiting; approve or dismiss some first`);
      const id = newId("prop");
      await db.insert(p).values({
        id,
        scope: input.scope,
        tab_name: tabName,
        body,
        paths: JSON.stringify(fields.paths),
        languages: JSON.stringify(fields.languages),
        tags: JSON.stringify(fields.tags),
        source: input.source,
        evidence: JSON.stringify(evidence),
        proposer,
        proposal_key: key,
        state: "pending",
        created_at: this.now(),
      });
      await this.audit({ action: "memory.proposal.create", actor: proposer, scope: input.scope, target: id, detail: { source: input.source, ...(masked.length && { masked: masked.map((h) => h.kind) }) } });
      return { proposal: await this.mustProposal(db, id), created: true, masked };
    });
  }

  /** pending → approved: the proposal, with any edits, becomes an entry authored by `actor`. */
  async approveProposal(actor: string, id: string, edits: ApproveEdits = {}): Promise<{ entry: MemoryEntry; proposal: MemoryProposal; masked: Masked }> {
    const cleaned = edits.body !== undefined ? this.cleanBody(edits.body) : undefined;
    return this.tx(async (db) => {
      const p = await this.mustProposal(db, id);
      if (p.state !== "pending") throw new MemoryError(409, `proposal ${id} was already ${p.state}`);
      let tab: MemoryTab;
      if (edits.tab !== undefined) {
        tab = await this.mustTab(db, edits.tab);
        if (tab.scope !== p.scope) throw new MemoryError(400, `tab ${tab.id} is in ${tab.scope}, not ${p.scope}`);
      } else {
        const name = checkTabName(edits.tab_name ?? p.tab_name, this.limits);
        tab = (await this.tabByName(db, p.scope, name)) ?? (await this.insertTab(db, p.scope, name));
      }
      const body = cleaned?.body ?? p.body;
      await this.checkRoom(db, p.scope, utf8(body));
      const at = this.now();
      const entryId = newId("mem");
      await this.insertEntry(db, {
        id: entryId,
        tab: tab.id,
        scope: p.scope,
        body,
        paths: edits.paths !== undefined ? checkPaths(edits.paths, this.limits) : p.paths,
        languages: edits.languages !== undefined ? checkLanguages(edits.languages) : p.languages,
        tags: edits.tags !== undefined ? checkTags(edits.tags, this.limits) : p.tags,
        author: actor,
        source: p.source,
        created: at,
        updated: at,
        last_used: null,
        use_count: 0,
        review_by: checkTime(edits.review_by, "review_by"),
      });
      const mp = this.t.memory_proposals;
      await db.update(mp).set({ state: "approved", decided_at: at, decided_by: actor, entry: entryId }).where(eq(mp.id, id));
      const editedFields = Object.keys(edits).filter((k) => k !== "tab" && k !== "tab_name");
      await this.audit({ action: "memory.proposal.approve", actor, scope: p.scope, target: id, detail: { entry: entryId, tab: tab.id, edited: editedFields } });
      return { entry: await this.mustEntry(db, entryId), proposal: await this.mustProposal(db, id), masked: cleaned?.masked ?? [] };
    });
  }

  /** pending → dismissed. Its key stays, so the same proposal doesn't come back. */
  async dismissProposal(actor: string, id: string, reason?: string): Promise<MemoryProposal> {
    return this.tx(async (db) => {
      const p = await this.mustProposal(db, id);
      if (p.state !== "pending") throw new MemoryError(409, `proposal ${id} was already ${p.state}`);
      const mp = this.t.memory_proposals;
      await db.update(mp).set({ state: "dismissed", decided_at: this.now(), decided_by: actor }).where(eq(mp.id, id));
      await this.audit({ action: "memory.proposal.dismiss", actor, scope: p.scope, target: id, detail: reason ? { reason: reason.slice(0, 500) } : undefined });
      return this.mustProposal(db, id);
    });
  }

  // ---------------------------------------------------------------- export / import

  /** Tabs and entries, for moving a workspace. Proposals stay behind. */
  async exportJson(scopes?: MemoryScope[]): Promise<MemoryExport> {
    const wanted = scopes ? new Set(scopes.map((s) => (scopeKind(s), s))) : null;
    const t = this.t.memory_tabs;
    const tabs = (await this.o.db.select(this.tabCols()).from(t).orderBy(asc(t.scope), asc(t.position))).filter((t) => !wanted || wanted.has(t.scope));
    const entries = (await this.entries())
      .filter((e) => !wanted || wanted.has(e.scope))
      .map(({ tab_name: _, ...e }) => e);
    return { format: MEMORY_EXPORT_FORMAT, version: 1, exported: this.now(), tabs, entries };
  }

  /** What importJson would do with each item. Changes nothing. */
  async previewImport(data: unknown, opts: { overwrite?: boolean } = {}): Promise<ImportItem[]> {
    return (await this.planImport(this.o.db, data, !!opts.overwrite)).items;
  }

  /**
   * Applies the plan previewImport shows, in one transaction. Items that differ
   * from what's stored are skipped (`conflict`) unless `overwrite` is set;
   * invalid items are always skipped.
   */
  async importJson(actor: string, data: unknown, opts: { overwrite?: boolean } = {}): Promise<ImportItem[]> {
    return this.tx(async (db) => {
      const plan = await this.planImport(db, data, !!opts.overwrite);
      for (const run of plan.ops) await run(db);
      const byScope = new Map<string, Record<string, number>>();
      for (const it of plan.items) {
        if (!it.scope) continue;
        const counts = byScope.get(it.scope) ?? {};
        const k = `${it.kind}_${it.action}`;
        counts[k] = (counts[k] ?? 0) + 1;
        byScope.set(it.scope, counts);
      }
      for (const [scope, counts] of byScope) await this.audit({ action: "memory.import", actor, scope, target: scope, detail: { ...counts, overwrite: !!opts.overwrite } });
      return plan.items;
    });
  }

  private async planImport(db: OrmDb, data: unknown, overwrite: boolean): Promise<{ items: ImportItem[]; ops: ((db: OrmDb) => Promise<unknown>)[] }> {
    const d = data as Partial<MemoryExport> | null;
    if (!d || typeof d !== "object" || d.format !== MEMORY_EXPORT_FORMAT || d.version !== 1 || !Array.isArray(d.tabs) || !Array.isArray(d.entries)) {
      throw new MemoryError(400, `not a memory export: expected { format: "${MEMORY_EXPORT_FORMAT}", version: 1, tabs: [], entries: [] }`);
    }
    if (d.tabs.length + d.entries.length > MAX_IMPORT_ITEMS) throw new MemoryError(413, `an import holds at most ${MAX_IMPORT_ITEMS} tabs and entries`);

    const items: ImportItem[] = [];
    const ops: ((db: OrmDb) => Promise<unknown>)[] = [];
    /** Imported tab id → the stored tab its entries go to, and its scope. */
    const tabMap = new Map<string, { id: string; scope: string }>();
    const tabsAdded = new Map<string, number>();
    const bytes = new Map<string, number>();
    const usedBytes = async (scope: string) => {
      if (!bytes.has(scope)) bytes.set(scope, await this.scopeBytes(scope, db));
      return bytes.get(scope)!;
    };
    const fail = (kind: ImportItem["kind"], raw: any, scope: string | null, e: unknown): ImportItem => ({
      kind,
      id: typeof raw?.id === "string" ? raw.id.slice(0, 64) : "",
      scope,
      action: "invalid",
      reason: e instanceof MemoryError ? e.message : String(e),
    });
    const mt = this.t.memory_tabs;
    const me = this.t.memory_entries;

    for (const raw of d.tabs as any[]) {
      let scope: string | null = null;
      try {
        const id = checkId(raw?.id, "tab");
        if (typeof raw.scope !== "string") throw new MemoryError(400, "scope is missing");
        scopeKind(raw.scope);
        scope = raw.scope;
        const name = checkTabName(raw.name, this.limits);
        if (tabMap.has(id)) throw new MemoryError(400, "this tab id appears twice in the file");
        const byId = await this.tab(id, db);
        const byName = await this.tabByName(db, raw.scope, name);
        if (byId) {
          if (byId.scope !== raw.scope) throw new MemoryError(409, `tab ${id} exists in ${byId.scope}`);
          tabMap.set(id, { id, scope: raw.scope });
          if (byId.name === name) items.push({ kind: "tab", id, scope, action: "unchanged" });
          else if (byName) items.push({ kind: "tab", id, scope, action: "invalid", reason: `can't rename to ${JSON.stringify(name)}: another tab has that name` });
          else if (!overwrite) items.push({ kind: "tab", id, scope, action: "conflict", reason: `stored as ${JSON.stringify(byId.name)}` });
          else {
            items.push({ kind: "tab", id, scope, action: "overwrite" });
            ops.push((db) => db.update(mt).set({ name, updated_at: this.now() }).where(eq(mt.id, id)));
          }
        } else if (byName) {
          tabMap.set(id, { id: byName.id, scope: raw.scope });
          items.push({ kind: "tab", id, scope, action: "merge", into: byName.id });
        } else {
          const added = (tabsAdded.get(raw.scope) ?? 0) + 1;
          if ((await this.tabs(raw.scope, db)).length + added > this.limits.tabsPerScope) throw new MemoryError(413, `${raw.scope} would pass ${this.limits.tabsPerScope} tabs`);
          tabsAdded.set(raw.scope, added);
          tabMap.set(id, { id, scope: raw.scope });
          items.push({ kind: "tab", id, scope, action: "create" });
          ops.push((db) => this.insertTab(db, raw.scope, name, id));
        }
      } catch (e) {
        items.push(fail("tab", raw, scope, e));
      }
    }

    const seen = new Set<string>();
    for (const raw of d.entries as any[]) {
      let scope: string | null = null;
      try {
        const id = checkId(raw?.id, "entry");
        if (seen.has(id)) throw new MemoryError(400, "this entry id appears twice in the file");
        seen.add(id);
        const tabId = checkId(raw.tab, "tab");
        const stored = tabMap.has(tabId) ? null : await this.tab(tabId, db);
        const target = tabMap.get(tabId) ?? (stored && { id: stored.id, scope: stored.scope });
        if (!target) throw new MemoryError(400, `tab ${tabId} is neither in the file nor stored`);
        scope = target.scope;
        if (raw.scope !== target.scope) throw new MemoryError(400, `entry says ${raw.scope} but its tab is in ${target.scope}`);
        if (!MEMORY_SOURCES.includes(raw.source) || raw.source === "repo_file") throw new MemoryError(400, `source ${JSON.stringify(raw.source)} can't be imported`);
        if (raw.author !== null && raw.author !== undefined && (typeof raw.author !== "string" || raw.author.length > 200)) throw new MemoryError(400, "author must be text up to 200 characters");
        const useCount = raw.use_count ?? 0;
        if (!Number.isSafeInteger(useCount) || useCount < 0) throw new MemoryError(400, "use_count must be a whole number");
        const { body, masked } = this.cleanBody(raw.body);
        const at = this.now();
        const entry: Omit<MemoryEntry, "tab_name"> = {
          id,
          tab: target.id,
          scope: target.scope,
          body,
          paths: checkPaths(raw.paths, this.limits),
          languages: checkLanguages(raw.languages),
          tags: checkTags(raw.tags, this.limits),
          author: raw.author ?? null,
          source: raw.source,
          created: checkTime(raw.created, "created") ?? at,
          updated: checkTime(raw.updated, "updated") ?? at,
          last_used: checkTime(raw.last_used, "last_used"),
          use_count: useCount,
          review_by: checkTime(raw.review_by, "review_by"),
        };
        const item: ImportItem = { kind: "entry", id, scope, action: "create", ...(masked.length && { masked }) };
        const old = await this.entry(id, db);
        if (old) {
          if (old.scope !== entry.scope) throw new MemoryError(409, `entry ${id} exists in ${old.scope}`);
          const same = old.tab === entry.tab && old.body === entry.body && old.source === entry.source && old.review_by === entry.review_by && sameList(old.paths, entry.paths) && sameList(old.languages, entry.languages) && sameList(old.tags, entry.tags);
          if (same) item.action = "unchanged";
          else if (!overwrite) Object.assign(item, { action: "conflict", reason: "differs from the stored entry" });
          else {
            const next = (await usedBytes(scope)) - utf8(old.body) + utf8(body);
            if (next > this.scopeLimit(scope)) throw new MemoryError(413, `${scope} would pass its ${kb(this.scopeLimit(scope))} limit`);
            bytes.set(scope, next);
            item.action = "overwrite";
            ops.push(async (db) => {
              await db.delete(me).where(eq(me.id, id));
              await this.insertEntry(db, entry);
            });
          }
        } else {
          const next = (await usedBytes(scope)) + utf8(body);
          if (next > this.scopeLimit(scope)) throw new MemoryError(413, `${scope} would pass its ${kb(this.scopeLimit(scope))} limit`);
          bytes.set(scope, next);
          ops.push((db) => this.insertEntry(db, entry));
        }
        items.push(item);
      } catch (e) {
        items.push(fail("entry", raw, scope, e));
      }
    }
    return { items, ops };
  }
}
