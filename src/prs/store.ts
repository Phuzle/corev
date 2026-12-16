import { HttpError } from "../exec";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { Orm, OrmDb, TenantTables } from "../store/orm";
import type { pr_groups } from "../store/schema/sqlite/tenant";

// PR groups (T-02). Tables in src/store/schema/{sqlite,pg}/tenant.ts:
//   pr_groups:          one change followed across repositories and hosts (an API PR, the web PR, the docs PR)
//   pr_group_members:   its PRs by corev ref, any state; `repo_key` is the repo key team scopes match,
//                       so Enterprise can leave out (and count) PRs a member can't read without asking a host
//   pr_dismissed:       suggested groups someone dismissed ("b:<branch>", "t:<TICKET-1>")
//   pr_repos:           repositories added to the PR pages by hand, beyond the ones corev already reads

export interface PrGroupMember {
  /** corev's ref: "github.com/acme/api#12". */
  ref: string;
  /** "github:acme/api". */
  repo_key: string;
  added_at: number;
}

export interface PrGroupRecord {
  id: string;
  name: string;
  description: string;
  archived: boolean;
  created_at: number;
  updated_at: number;
  created_by: string | null;
  members: PrGroupMember[];
  last_review: { id: string; at: number } | null;
}

export interface GroupPatch {
  name?: string;
  description?: string;
  archived?: boolean;
  add?: { ref: string; repo_key: string }[];
  /** Refs to drop (case ignored). */
  remove?: string[];
}

export const MAX_GROUP_PRS = 200;
export const MAX_NAME = 120;
export const MAX_DESCRIPTION = 2000;

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "group";

type Row = typeof pr_groups.$inferSelect;

export class PrGroupStore {
  constructor(private store: { orm: Orm<TenantTables> }) {}

  private get o() {
    return this.store.orm;
  }

  private async members(db: OrmDb, id: string): Promise<PrGroupMember[]> {
    const m = this.o.t.pr_group_members;
    return db.select({ ref: m.ref, repo_key: m.repo_key, added_at: m.added_at }).from(m).where(eq(m.group_id, id)).orderBy(asc(m.added_at), asc(m.ref));
  }

  private async record(r: Row, db: OrmDb = this.o.db): Promise<PrGroupRecord> {
    let data: { last_review?: { id: string; at: number } } = {};
    try {
      data = JSON.parse(r.data);
    } catch {}
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      archived: !!r.archived,
      created_at: r.created_at,
      updated_at: r.updated_at,
      created_by: r.created_by,
      members: await this.members(db, r.id),
      last_review: data.last_review ?? null,
    };
  }

  async list(): Promise<PrGroupRecord[]> {
    const g = this.o.t.pr_groups;
    const rows = await this.o.db.select().from(g).orderBy(asc(g.archived), desc(g.updated_at), asc(g.id));
    return Promise.all(rows.map((r) => this.record(r)));
  }

  async get(id: string, db: OrmDb = this.o.db): Promise<PrGroupRecord | null> {
    const g = this.o.t.pr_groups;
    const [r] = await db.select().from(g).where(eq(g.id, id));
    return r ? this.record(r, db) : null;
  }

  /** A group by id, or by name (case ignored); a 404 that lists the groups otherwise. */
  async find(key: string): Promise<PrGroupRecord> {
    const k = key.trim();
    if (!k) throw new HttpError(400, "say which group: its id or its name");
    const byId = await this.get(k);
    if (byId) return byId;
    const g = this.o.t.pr_groups;
    const [r] = await this.o.db
      .select()
      .from(g)
      .where(sql`lower(${g.name}) = lower(${k})`)
      .orderBy(asc(g.archived), desc(g.updated_at))
      .limit(1);
    if (r) return this.record(r);
    throw new HttpError(404, `no PR group "${key}"`);
  }

  /** Every group id a ref is in (ref compared case-insensitively). */
  async groupsByRef(): Promise<Map<string, string[]>> {
    const m = this.o.t.pr_group_members;
    const out = new Map<string, string[]>();
    for (const r of await this.o.db.select({ ref_key: m.ref_key, group_id: m.group_id }).from(m)) {
      out.set(r.ref_key, [...(out.get(r.ref_key) ?? []), r.group_id]);
    }
    return out;
  }

  async create(g: { name: string; description?: string; members?: { ref: string; repo_key: string }[]; by?: string | null }): Promise<PrGroupRecord> {
    const name = cleanName(g.name);
    const description = cleanDescription(g.description ?? "");
    let id = slug(name);
    while (await this.get(id)) id = `${slug(name)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    return this.o.tx(async (db) => {
      await db.insert(this.o.t.pr_groups).values({ id, name, description, archived: 0, created_at: now, updated_at: now, created_by: g.by ?? null, data: "{}" });
      await this.addMembers(db, id, g.members ?? [], now);
      return (await this.get(id, db))!;
    });
  }

  async update(id: string, patch: GroupPatch): Promise<PrGroupRecord> {
    const g = await this.get(id);
    if (!g) throw new HttpError(404, `no PR group "${id}"`);
    const now = Date.now();
    const t = this.o.t;
    return this.o.tx(async (db) => {
      await db
        .update(t.pr_groups)
        .set({
          name: patch.name !== undefined ? cleanName(patch.name) : g.name,
          description: patch.description !== undefined ? cleanDescription(patch.description) : g.description,
          archived: (patch.archived ?? g.archived) ? 1 : 0,
          updated_at: now,
        })
        .where(eq(t.pr_groups.id, id));
      const gone = (patch.remove ?? []).map((r) => r.toLowerCase());
      if (gone.length) await db.delete(t.pr_group_members).where(and(eq(t.pr_group_members.group_id, id), inArray(t.pr_group_members.ref_key, gone)));
      await this.addMembers(db, id, patch.add ?? [], now);
      return (await this.get(id, db))!;
    });
  }

  private async addMembers(db: OrmDb, id: string, list: { ref: string; repo_key: string }[], now: number) {
    const m = this.o.t.pr_group_members;
    const stored = new Set((await db.select({ ref_key: m.ref_key }).from(m).where(eq(m.group_id, id))).map((r) => r.ref_key));
    const fresh = list.filter((x, i) => list.findIndex((y) => y.ref.toLowerCase() === x.ref.toLowerCase()) === i && !stored.has(x.ref.toLowerCase()));
    if (stored.size + fresh.length > MAX_GROUP_PRS) throw new HttpError(400, `a PR group holds at most ${MAX_GROUP_PRS} pull requests`);
    if (fresh.length) await db.insert(m).values(fresh.map((x) => ({ group_id: id, ref: x.ref, ref_key: x.ref.toLowerCase(), repo_key: x.repo_key, added_at: now })));
  }

  async setLastReview(id: string, review: { id: string; at: number }) {
    const g = this.o.t.pr_groups;
    const [r] = await this.o.db.select({ data: g.data }).from(g).where(eq(g.id, id));
    if (!r) return;
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(r.data);
    } catch {}
    await this.o.db
      .update(g)
      .set({ data: JSON.stringify({ ...data, last_review: review }) })
      .where(eq(g.id, id));
  }

  async delete(id: string): Promise<boolean> {
    const g = this.o.t.pr_groups;
    return (await this.o.db.delete(g).where(eq(g.id, id)).returning({ id: g.id })).length > 0;
  }

  // ---- dismissed suggestions

  async dismissed(): Promise<Set<string>> {
    const d = this.o.t.pr_dismissed;
    return new Set((await this.o.db.select({ key: d.key }).from(d)).map((r) => r.key));
  }

  async dismiss(key: string, by: string | null) {
    if (!/^[bt]:.{1,200}$/.test(key)) throw new HttpError(400, `not a suggestion key: ${key}`);
    await this.o.db.insert(this.o.t.pr_dismissed).values({ key, at: Date.now(), dismissed_by: by }).onConflictDoNothing();
  }

  async undismiss(key: string): Promise<boolean> {
    const d = this.o.t.pr_dismissed;
    return (await this.o.db.delete(d).where(eq(d.key, key)).returning({ key: d.key })).length > 0;
  }

  // ---- tracked repositories

  async trackedRepos(): Promise<string[]> {
    const r = this.o.t.pr_repos;
    return (await this.o.db.select({ key: r.key }).from(r).orderBy(asc(r.key))).map((x) => x.key);
  }

  async track(key: string, by: string | null) {
    const r = this.o.t.pr_repos;
    const [{ n }] = (await this.o.db.select({ n: count() }).from(r)) as [{ n: number }];
    if (n >= 500) throw new HttpError(400, "at most 500 tracked repositories");
    await this.o.db.insert(r).values({ key, added_at: Date.now(), added_by: by }).onConflictDoNothing();
  }

  async untrack(key: string): Promise<boolean> {
    const r = this.o.t.pr_repos;
    return (await this.o.db.delete(r).where(sql`lower(${r.key}) = lower(${key})`).returning({ key: r.key })).length > 0;
  }
}

function cleanName(v: unknown): string {
  if (typeof v !== "string") throw new HttpError(400, "name must be text");
  const t = v.trim();
  if (!t) throw new HttpError(400, "name can't be empty");
  if (t.length > MAX_NAME) throw new HttpError(400, `name is longer than ${MAX_NAME} characters`);
  return t;
}

function cleanDescription(v: unknown): string {
  if (typeof v !== "string") throw new HttpError(400, "description must be text");
  if (v.length > MAX_DESCRIPTION) throw new HttpError(400, `description is longer than ${MAX_DESCRIPTION} characters`);
  return v.trim();
}
