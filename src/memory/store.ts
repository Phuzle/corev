import type { Database } from "bun:sqlite";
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
  onAudit?: (event: MemoryAuditEvent) => void;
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

const ENTRY_SELECT = `SELECT e.*, t.name AS tab_name FROM memory_entries e JOIN memory_tabs t ON t.id = e.tab`;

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

const toProposal = (r: any): MemoryProposal => ({
  id: r.id,
  scope: r.scope,
  tab_name: r.tab_name,
  body: r.body,
  paths: JSON.parse(r.paths),
  languages: JSON.parse(r.languages),
  tags: JSON.parse(r.tags),
  source: r.source,
  evidence: JSON.parse(r.evidence),
  proposer: r.proposer,
  key: r.proposal_key,
  state: r.state,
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
  private onAudit?: (event: MemoryAuditEvent) => void;
  private redact: RedactOptions;
  private now: () => number;

  constructor(private db: Database, opts: MemoryStoreOptions = {}) {
    this.limits = { ...MEMORY_LIMITS, ...opts.limits, scopeBytes: { ...MEMORY_LIMITS.scopeBytes, ...opts.limits?.scopeBytes } };
    this.onAudit = opts.onAudit;
    this.redact = opts.redact ?? {};
    this.now = opts.now ?? Date.now;
  }

  private tx<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  private audit(event: MemoryAuditEvent) {
    this.onAudit?.(event);
  }

  /** Validates, redacts, then checks the length again: a placeholder can be longer than the value it replaced. */
  private cleanBody(raw: unknown): { body: string; masked: Masked } {
    const { text, hits } = redactText(checkBody(raw, this.limits), this.redact);
    return { body: checkBody(text, this.limits), masked: hits.map(({ kind, line }) => ({ kind, line })) };
  }

  scopeLimit(scope: MemoryScope): number {
    return this.limits.scopeBytes[scopeKind(scope)];
  }

  private scopeBytes(scope: MemoryScope): number {
    return (this.db.query("SELECT COALESCE(SUM(bytes), 0) AS n FROM memory_entries WHERE scope = ?").get(scope) as { n: number }).n;
  }

  private checkRoom(scope: MemoryScope, adding: number, freeing = 0) {
    const used = this.scopeBytes(scope);
    const limit = this.scopeLimit(scope);
    if (used - freeing + adding > limit) {
      throw new MemoryError(413, `${scope} holds ${kb(used)} of memory; this would take it past its ${kb(limit)} limit. Remove or shorten entries first.`);
    }
  }

  // ---------------------------------------------------------------- tabs

  tabs(scope: MemoryScope): MemoryTab[] {
    scopeKind(scope);
    return this.db.query("SELECT id, scope, name, position FROM memory_tabs WHERE scope = ? ORDER BY position, name").all(scope) as MemoryTab[];
  }

  tab(id: string): MemoryTab | null {
    return (this.db.query("SELECT id, scope, name, position FROM memory_tabs WHERE id = ?").get(id) as MemoryTab | null) ?? null;
  }

  private mustTab(id: string): MemoryTab {
    const t = this.tab(id);
    if (!t) throw new MemoryError(404, `no memory tab ${id}`);
    return t;
  }

  private tabByName(scope: MemoryScope, name: string): MemoryTab | null {
    return (this.db.query("SELECT id, scope, name, position FROM memory_tabs WHERE scope = ? AND name = ?").get(scope, name) as MemoryTab | null) ?? null;
  }

  private insertTab(scope: MemoryScope, name: string, id = newId("tab")): MemoryTab {
    const count = (this.db.query("SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS last FROM memory_tabs WHERE scope = ?").get(scope) as { n: number; last: number });
    if (count.n >= this.limits.tabsPerScope) throw new MemoryError(413, `${scope} already has ${count.n} tabs, the limit`);
    if (this.tabByName(scope, name)) throw new MemoryError(409, `${scope} already has a tab named ${JSON.stringify(name)}`);
    const at = this.now();
    this.db.query("INSERT INTO memory_tabs (id, scope, name, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, scope, name, count.last + 1, at, at);
    return { id, scope, name, position: count.last + 1 };
  }

  createTab(actor: string, input: { scope: MemoryScope; name: string }): MemoryTab {
    scopeKind(input.scope);
    const name = checkTabName(input.name, this.limits);
    return this.tx(() => {
      const tab = this.insertTab(input.scope, name);
      this.audit({ action: "memory.tab.create", actor, scope: tab.scope, target: tab.id, detail: { name } });
      return tab;
    });
  }

  renameTab(actor: string, id: string, name: string): MemoryTab {
    const n = checkTabName(name, this.limits);
    return this.tx(() => {
      const tab = this.mustTab(id);
      if (tab.name === n) return tab;
      if (this.tabByName(tab.scope, n)) throw new MemoryError(409, `${tab.scope} already has a tab named ${JSON.stringify(n)}`);
      this.db.query("UPDATE memory_tabs SET name = ?, updated_at = ? WHERE id = ?").run(n, this.now(), id);
      this.audit({ action: "memory.tab.update", actor, scope: tab.scope, target: id, detail: { from: tab.name, to: n } });
      return { ...tab, name: n };
    });
  }

  /** `ids` lists every tab of the scope, in the new order. */
  reorderTabs(actor: string, scope: MemoryScope, ids: string[]): MemoryTab[] {
    return this.tx(() => {
      const current = this.tabs(scope).map((t) => t.id);
      if (ids.length !== current.length || new Set(ids).size !== ids.length || !ids.every((id) => current.includes(id))) {
        throw new MemoryError(400, `list every tab of ${scope} exactly once`);
      }
      const set = this.db.query("UPDATE memory_tabs SET position = ? WHERE id = ?");
      ids.forEach((id, i) => set.run(i, id));
      this.audit({ action: "memory.tab.reorder", actor, scope, target: scope, detail: { order: ids } });
      return this.tabs(scope);
    });
  }

  /** Refuses a tab that still has entries unless `withEntries`, which deletes them too. */
  deleteTab(actor: string, id: string, opts: { withEntries?: boolean } = {}): void {
    this.tx(() => {
      const tab = this.mustTab(id);
      const n = (this.db.query("SELECT COUNT(*) AS n FROM memory_entries WHERE tab = ?").get(id) as { n: number }).n;
      if (n && !opts.withEntries) throw new MemoryError(409, `tab ${JSON.stringify(tab.name)} has ${n} entries; move or delete them first`);
      this.db.query("DELETE FROM memory_entries WHERE tab = ?").run(id);
      this.db.query("DELETE FROM memory_tabs WHERE id = ?").run(id);
      this.audit({ action: "memory.tab.delete", actor, scope: tab.scope, target: id, detail: { name: tab.name, entries_deleted: n } });
    });
  }

  // ---------------------------------------------------------------- entries

  entries(filter: { scope?: MemoryScope; tab?: string } = {}): MemoryEntry[] {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.scope !== undefined) {
      scopeKind(filter.scope);
      where.push("e.scope = ?");
      args.push(filter.scope);
    }
    if (filter.tab !== undefined) {
      where.push("e.tab = ?");
      args.push(filter.tab);
    }
    const sql = `${ENTRY_SELECT}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY t.position, e.created_at, e.id`;
    return (this.db.query(sql).all(...args) as EntryRow[]).map(toEntry);
  }

  entry(id: string): MemoryEntry | null {
    const r = this.db.query(`${ENTRY_SELECT} WHERE e.id = ?`).get(id) as EntryRow | null;
    return r ? toEntry(r) : null;
  }

  private mustEntry(id: string): MemoryEntry {
    const e = this.entry(id);
    if (!e) throw new MemoryError(404, `no memory entry ${id}`);
    return e;
  }

  private insertEntry(e: Omit<MemoryEntry, "tab_name">) {
    this.db
      .query(
        `INSERT INTO memory_entries (id, tab, scope, body, bytes, paths, languages, tags, author, source, created_at, updated_at, last_used, use_count, review_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(e.id, e.tab, e.scope, e.body, utf8(e.body), JSON.stringify(e.paths), JSON.stringify(e.languages), JSON.stringify(e.tags), e.author, e.source, e.created, e.updated, e.last_used, e.use_count, e.review_by);
  }

  /** A note written by a person: source `person`, author `actor`. */
  createEntry(actor: string, input: EntryInput): { entry: MemoryEntry; masked: Masked } {
    const { body, masked } = this.cleanBody(input.body);
    const fields = {
      paths: checkPaths(input.paths, this.limits),
      languages: checkLanguages(input.languages),
      tags: checkTags(input.tags, this.limits),
      review_by: checkTime(input.review_by, "review_by"),
    };
    return this.tx(() => {
      const tab = this.mustTab(input.tab);
      this.checkRoom(tab.scope, utf8(body));
      const at = this.now();
      const id = newId("mem");
      this.insertEntry({ id, tab: tab.id, scope: tab.scope, body, ...fields, author: actor, source: "person", created: at, updated: at, last_used: null, use_count: 0 });
      this.audit({ action: "memory.entry.create", actor, scope: tab.scope, target: id, detail: { tab: tab.id, bytes: utf8(body), ...(masked.length && { masked: masked.map((h) => h.kind) }) } });
      return { entry: this.mustEntry(id), masked };
    });
  }

  /** Moves stay inside the entry's scope. */
  updateEntry(actor: string, id: string, patch: Partial<EntryInput>): { entry: MemoryEntry; masked: Masked } {
    const cleaned = patch.body !== undefined ? this.cleanBody(patch.body) : undefined;
    const next = {
      ...(patch.paths !== undefined && { paths: checkPaths(patch.paths, this.limits) }),
      ...(patch.languages !== undefined && { languages: checkLanguages(patch.languages) }),
      ...(patch.tags !== undefined && { tags: checkTags(patch.tags, this.limits) }),
      ...(patch.review_by !== undefined && { review_by: checkTime(patch.review_by, "review_by") }),
    };
    return this.tx(() => {
      const old = this.mustEntry(id);
      let tab = old.tab;
      if (patch.tab !== undefined && patch.tab !== old.tab) {
        const to = this.mustTab(patch.tab);
        if (to.scope !== old.scope) throw new MemoryError(400, `entries can't move from ${old.scope} to ${to.scope}; create one there instead`);
        tab = to.id;
      }
      const body = cleaned?.body ?? old.body;
      if (cleaned) this.checkRoom(old.scope, utf8(body), utf8(old.body));
      const merged = { ...old, ...next, tab, body };
      const changed = (["tab", "body", "paths", "languages", "tags", "review_by"] as const).filter((k) => JSON.stringify(merged[k]) !== JSON.stringify(old[k]));
      if (!changed.length) return { entry: old, masked: cleaned?.masked ?? [] };
      this.db
        .query("UPDATE memory_entries SET tab = ?, body = ?, bytes = ?, paths = ?, languages = ?, tags = ?, review_by = ?, updated_at = ? WHERE id = ?")
        .run(tab, body, utf8(body), JSON.stringify(merged.paths), JSON.stringify(merged.languages), JSON.stringify(merged.tags), merged.review_by, this.now(), id);
      const masked = cleaned?.masked ?? [];
      this.audit({ action: "memory.entry.update", actor, scope: old.scope, target: id, detail: { changed, ...(masked.length && { masked: masked.map((h) => h.kind) }) } });
      return { entry: this.mustEntry(id), masked };
    });
  }

  deleteEntry(actor: string, id: string): void {
    this.tx(() => {
      const old = this.mustEntry(id);
      this.db.query("DELETE FROM memory_entries WHERE id = ?").run(id);
      this.audit({ action: "memory.entry.delete", actor, scope: old.scope, target: id, detail: { tab: old.tab } });
    });
  }

  /**
   * Records that a run used these entries (selectMemory's `used`). Ids of repo
   * files, or of entries deleted since, are ignored. Usage isn't audited: it
   * changes no content.
   */
  markUsed(ids: readonly string[], at = this.now()): number {
    const bump = this.db.query("UPDATE memory_entries SET use_count = use_count + 1, last_used = ? WHERE id = ?");
    return this.tx(() => [...new Set(ids)].reduce((n, id) => n + bump.run(at, id).changes, 0));
  }

  /** Per-scope totals for every scope with tabs, or just `scope`. */
  sizes(scope?: MemoryScope): ScopeSize[] {
    if (scope !== undefined) scopeKind(scope);
    const scopes =
      scope !== undefined
        ? [scope]
        : (this.db.query("SELECT scope FROM memory_tabs UNION SELECT scope FROM memory_proposals WHERE state = 'pending' ORDER BY scope").all() as { scope: string }[]).map((r) => r.scope);
    return scopes.map((s) => {
      const e = this.db.query("SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS bytes FROM memory_entries WHERE scope = ?").get(s) as { n: number; bytes: number };
      const tabs = (this.db.query("SELECT COUNT(*) AS n FROM memory_tabs WHERE scope = ?").get(s) as { n: number }).n;
      const pending = (this.db.query("SELECT COUNT(*) AS n FROM memory_proposals WHERE scope = ? AND state = 'pending'").get(s) as { n: number }).n;
      return { scope: s, tabs, entries: e.n, bytes: e.bytes, limit: this.scopeLimit(s), pending };
    });
  }

  // ---------------------------------------------------------------- proposals

  proposals(filter: { scope?: MemoryScope; state?: ProposalState } = {}): MemoryProposal[] {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.scope !== undefined) {
      scopeKind(filter.scope);
      where.push("scope = ?");
      args.push(filter.scope);
    }
    if (filter.state !== undefined) {
      where.push("state = ?");
      args.push(filter.state);
    }
    const sql = `SELECT * FROM memory_proposals${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, id`;
    return this.db.query(sql).all(...args).map(toProposal);
  }

  proposal(id: string): MemoryProposal | null {
    const r = this.db.query("SELECT * FROM memory_proposals WHERE id = ?").get(id);
    return r ? toProposal(r) : null;
  }

  private mustProposal(id: string): MemoryProposal {
    const p = this.proposal(id);
    if (!p) throw new MemoryError(404, `no memory proposal ${id}`);
    return p;
  }

  /**
   * Adds a proposal to the scope's inbox. Only the engine calls this, from
   * reviewer actions or a Cori chat; never from PR content. A proposal whose
   * `key` the scope has already seen (pending, approved or dismissed) is not
   * added again: `created` is false and the earlier one is returned.
   */
  propose(proposer: string, input: ProposalInput): { proposal: MemoryProposal; created: boolean; masked: Masked } {
    scopeKind(input.scope);
    if (!PROPOSAL_SOURCES.includes(input.source)) throw new MemoryError(400, `a proposal's source is one of ${PROPOSAL_SOURCES.join(", ")}`);
    const tabName = checkTabName(input.tab_name, this.limits);
    const { body, masked } = this.cleanBody(input.body);
    const evidence = checkEvidence(input.evidence, this.limits);
    evidence.text = redactText(evidence.text, this.redact).text;
    const fields = { paths: checkPaths(input.paths, this.limits), languages: checkLanguages(input.languages), tags: checkTags(input.tags, this.limits) };
    const key = input.key ? String(input.key).slice(0, 300) : null;
    return this.tx(() => {
      if (key) {
        const seen = this.db.query("SELECT * FROM memory_proposals WHERE scope = ? AND proposal_key = ? ORDER BY created_at DESC LIMIT 1").get(input.scope, key);
        if (seen) return { proposal: toProposal(seen), created: false, masked: [] };
      }
      const pending = (this.db.query("SELECT COUNT(*) AS n FROM memory_proposals WHERE scope = ? AND state = 'pending'").get(input.scope) as { n: number }).n;
      if (pending >= this.limits.pendingPerScope) throw new MemoryError(413, `${input.scope} has ${pending} proposals waiting; approve or dismiss some first`);
      const id = newId("prop");
      this.db
        .query(
          `INSERT INTO memory_proposals (id, scope, tab_name, body, paths, languages, tags, source, evidence, proposer, proposal_key, state, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .run(id, input.scope, tabName, body, JSON.stringify(fields.paths), JSON.stringify(fields.languages), JSON.stringify(fields.tags), input.source, JSON.stringify(evidence), proposer, key, this.now());
      this.audit({ action: "memory.proposal.create", actor: proposer, scope: input.scope, target: id, detail: { source: input.source, ...(masked.length && { masked: masked.map((h) => h.kind) }) } });
      return { proposal: this.mustProposal(id), created: true, masked };
    });
  }

  /** pending → approved: the proposal, with any edits, becomes an entry authored by `actor`. */
  approveProposal(actor: string, id: string, edits: ApproveEdits = {}): { entry: MemoryEntry; proposal: MemoryProposal; masked: Masked } {
    const cleaned = edits.body !== undefined ? this.cleanBody(edits.body) : undefined;
    return this.tx(() => {
      const p = this.mustProposal(id);
      if (p.state !== "pending") throw new MemoryError(409, `proposal ${id} was already ${p.state}`);
      let tab: MemoryTab;
      if (edits.tab !== undefined) {
        tab = this.mustTab(edits.tab);
        if (tab.scope !== p.scope) throw new MemoryError(400, `tab ${tab.id} is in ${tab.scope}, not ${p.scope}`);
      } else {
        const name = checkTabName(edits.tab_name ?? p.tab_name, this.limits);
        tab = this.tabByName(p.scope, name) ?? this.insertTab(p.scope, name);
      }
      const body = cleaned?.body ?? p.body;
      this.checkRoom(p.scope, utf8(body));
      const at = this.now();
      const entryId = newId("mem");
      this.insertEntry({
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
      this.db.query("UPDATE memory_proposals SET state = 'approved', decided_at = ?, decided_by = ?, entry = ? WHERE id = ?").run(at, actor, entryId, id);
      const editedFields = Object.keys(edits).filter((k) => k !== "tab" && k !== "tab_name");
      this.audit({ action: "memory.proposal.approve", actor, scope: p.scope, target: id, detail: { entry: entryId, tab: tab.id, edited: editedFields } });
      return { entry: this.mustEntry(entryId), proposal: this.mustProposal(id), masked: cleaned?.masked ?? [] };
    });
  }

  /** pending → dismissed. Its key stays, so the same proposal doesn't come back. */
  dismissProposal(actor: string, id: string, reason?: string): MemoryProposal {
    return this.tx(() => {
      const p = this.mustProposal(id);
      if (p.state !== "pending") throw new MemoryError(409, `proposal ${id} was already ${p.state}`);
      this.db.query("UPDATE memory_proposals SET state = 'dismissed', decided_at = ?, decided_by = ? WHERE id = ?").run(this.now(), actor, id);
      this.audit({ action: "memory.proposal.dismiss", actor, scope: p.scope, target: id, detail: reason ? { reason: reason.slice(0, 500) } : undefined });
      return this.mustProposal(id);
    });
  }

  // ---------------------------------------------------------------- export / import

  /** Tabs and entries, for moving a workspace. Proposals stay behind. */
  exportJson(scopes?: MemoryScope[]): MemoryExport {
    const wanted = scopes ? new Set(scopes.map((s) => (scopeKind(s), s))) : null;
    const tabs = (this.db.query("SELECT id, scope, name, position FROM memory_tabs ORDER BY scope, position").all() as MemoryTab[]).filter((t) => !wanted || wanted.has(t.scope));
    const entries = this.entries()
      .filter((e) => !wanted || wanted.has(e.scope))
      .map(({ tab_name: _, ...e }) => e);
    return { format: MEMORY_EXPORT_FORMAT, version: 1, exported: this.now(), tabs, entries };
  }

  /** What importJson would do with each item. Changes nothing. */
  previewImport(data: unknown, opts: { overwrite?: boolean } = {}): ImportItem[] {
    return this.planImport(data, !!opts.overwrite).items;
  }

  /**
   * Applies the plan previewImport shows, in one transaction. Items that differ
   * from what's stored are skipped (`conflict`) unless `overwrite` is set;
   * invalid items are always skipped.
   */
  importJson(actor: string, data: unknown, opts: { overwrite?: boolean } = {}): ImportItem[] {
    return this.tx(() => {
      const plan = this.planImport(data, !!opts.overwrite);
      for (const run of plan.ops) run();
      const byScope = new Map<string, Record<string, number>>();
      for (const it of plan.items) {
        if (!it.scope) continue;
        const counts = byScope.get(it.scope) ?? {};
        const k = `${it.kind}_${it.action}`;
        counts[k] = (counts[k] ?? 0) + 1;
        byScope.set(it.scope, counts);
      }
      for (const [scope, counts] of byScope) this.audit({ action: "memory.import", actor, scope, target: scope, detail: { ...counts, overwrite: !!opts.overwrite } });
      return plan.items;
    });
  }

  private planImport(data: unknown, overwrite: boolean): { items: ImportItem[]; ops: (() => void)[] } {
    const d = data as Partial<MemoryExport> | null;
    if (!d || typeof d !== "object" || d.format !== MEMORY_EXPORT_FORMAT || d.version !== 1 || !Array.isArray(d.tabs) || !Array.isArray(d.entries)) {
      throw new MemoryError(400, `not a memory export: expected { format: "${MEMORY_EXPORT_FORMAT}", version: 1, tabs: [], entries: [] }`);
    }
    if (d.tabs.length + d.entries.length > MAX_IMPORT_ITEMS) throw new MemoryError(413, `an import holds at most ${MAX_IMPORT_ITEMS} tabs and entries`);

    const items: ImportItem[] = [];
    const ops: (() => void)[] = [];
    /** Imported tab id → the stored tab its entries go to, and its scope. */
    const tabMap = new Map<string, { id: string; scope: string }>();
    const tabsAdded = new Map<string, number>();
    const bytes = new Map<string, number>();
    const usedBytes = (scope: string) => bytes.get(scope) ?? bytes.set(scope, this.scopeBytes(scope)).get(scope)!;
    const fail = (kind: ImportItem["kind"], raw: any, scope: string | null, e: unknown): ImportItem => ({
      kind,
      id: typeof raw?.id === "string" ? raw.id.slice(0, 64) : "",
      scope,
      action: "invalid",
      reason: e instanceof MemoryError ? e.message : String(e),
    });

    for (const raw of d.tabs as any[]) {
      let scope: string | null = null;
      try {
        const id = checkId(raw?.id, "tab");
        if (typeof raw.scope !== "string") throw new MemoryError(400, "scope is missing");
        scopeKind(raw.scope);
        scope = raw.scope;
        const name = checkTabName(raw.name, this.limits);
        if (tabMap.has(id)) throw new MemoryError(400, "this tab id appears twice in the file");
        const byId = this.tab(id);
        const byName = this.tabByName(raw.scope, name);
        if (byId) {
          if (byId.scope !== raw.scope) throw new MemoryError(409, `tab ${id} exists in ${byId.scope}`);
          tabMap.set(id, { id, scope: raw.scope });
          if (byId.name === name) items.push({ kind: "tab", id, scope, action: "unchanged" });
          else if (byName) items.push({ kind: "tab", id, scope, action: "invalid", reason: `can't rename to ${JSON.stringify(name)}: another tab has that name` });
          else if (!overwrite) items.push({ kind: "tab", id, scope, action: "conflict", reason: `stored as ${JSON.stringify(byId.name)}` });
          else {
            items.push({ kind: "tab", id, scope, action: "overwrite" });
            ops.push(() => this.db.query("UPDATE memory_tabs SET name = ?, updated_at = ? WHERE id = ?").run(name, this.now(), id));
          }
        } else if (byName) {
          tabMap.set(id, { id: byName.id, scope: raw.scope });
          items.push({ kind: "tab", id, scope, action: "merge", into: byName.id });
        } else {
          const added = (tabsAdded.get(raw.scope) ?? 0) + 1;
          if (this.tabs(raw.scope).length + added > this.limits.tabsPerScope) throw new MemoryError(413, `${raw.scope} would pass ${this.limits.tabsPerScope} tabs`);
          tabsAdded.set(raw.scope, added);
          tabMap.set(id, { id, scope: raw.scope });
          items.push({ kind: "tab", id, scope, action: "create" });
          ops.push(() => this.insertTab(raw.scope, name, id));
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
        const stored = tabMap.has(tabId) ? null : this.tab(tabId);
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
        const old = this.entry(id);
        if (old) {
          if (old.scope !== entry.scope) throw new MemoryError(409, `entry ${id} exists in ${old.scope}`);
          const same = old.tab === entry.tab && old.body === entry.body && old.source === entry.source && old.review_by === entry.review_by && sameList(old.paths, entry.paths) && sameList(old.languages, entry.languages) && sameList(old.tags, entry.tags);
          if (same) item.action = "unchanged";
          else if (!overwrite) Object.assign(item, { action: "conflict", reason: "differs from the stored entry" });
          else {
            const next = usedBytes(scope) - utf8(old.body) + utf8(body);
            if (next > this.scopeLimit(scope)) throw new MemoryError(413, `${scope} would pass its ${kb(this.scopeLimit(scope))} limit`);
            bytes.set(scope, next);
            item.action = "overwrite";
            ops.push(() => {
              this.db.query("DELETE FROM memory_entries WHERE id = ?").run(id);
              this.insertEntry(entry);
            });
          }
        } else {
          const next = usedBytes(scope) + utf8(body);
          if (next > this.scopeLimit(scope)) throw new MemoryError(413, `${scope} would pass its ${kb(this.scopeLimit(scope))} limit`);
          bytes.set(scope, next);
          ops.push(() => this.insertEntry(entry));
        }
        items.push(item);
      } catch (e) {
        items.push(fail("entry", raw, scope, e));
      }
    }
    return { items, ops };
  }
}

