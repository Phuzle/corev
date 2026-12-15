import { HttpError } from "../exec";
import type { TenantStore } from "../store/tenant";

// PR groups (T-02). Tables in src/store/schema/{sqlite,pg}/tenant.ts:
//   pr_groups:          one change followed across repositories and hosts (an API PR, the web PR, the docs PR)
//   pr_group_members:   its PRs by corev ref, any state; `repo_key` is the repo key team scopes match,
//                       so Enterprise can leave out (and count) PRs a member can't read without asking a host
//   pr_dismissed:       suggested groups someone dismissed ("b:<branch>", "t:<TICKET-1>")
//   pr_repos:           repositories added to the PR pages by hand, beyond the ones corev already reads
// Queries here are plain SQL both SQLite and Postgres run; phase 2 moves them to the ORM handle.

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

interface Row {
  id: string;
  name: string;
  description: string;
  archived: number;
  created_at: number;
  updated_at: number;
  created_by: string | null;
  data: string;
}

export class PrGroupStore {
  constructor(private store: TenantStore) {}

  private get db() {
    return this.store.db;
  }

  private members(id: string): PrGroupMember[] {
    return this.db.query("SELECT ref, repo_key, added_at FROM pr_group_members WHERE group_id = ? ORDER BY added_at, ref").all(id) as PrGroupMember[];
  }

  private record(r: Row): PrGroupRecord {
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
      members: this.members(r.id),
      last_review: data.last_review ?? null,
    };
  }

  list(): PrGroupRecord[] {
    return (this.db.query("SELECT * FROM pr_groups ORDER BY archived, updated_at DESC, id").all() as Row[]).map((r) => this.record(r));
  }

  get(id: string): PrGroupRecord | null {
    const r = this.db.query("SELECT * FROM pr_groups WHERE id = ?").get(id) as Row | null;
    return r ? this.record(r) : null;
  }

  /** A group by id, or by name (case ignored); a 404 that lists the groups otherwise. */
  find(key: string): PrGroupRecord {
    const k = key.trim();
    if (!k) throw new HttpError(400, "say which group: its id or its name");
    const byId = this.get(k);
    if (byId) return byId;
    const r = this.db.query("SELECT * FROM pr_groups WHERE lower(name) = lower(?) ORDER BY archived, updated_at DESC LIMIT 1").get(k) as Row | null;
    if (r) return this.record(r);
    throw new HttpError(404, `no PR group "${key}"`);
  }

  /** Every group id a ref is in (ref compared case-insensitively). */
  groupsByRef(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const r of this.db.query("SELECT ref_key, group_id FROM pr_group_members").all() as { ref_key: string; group_id: string }[]) {
      out.set(r.ref_key, [...(out.get(r.ref_key) ?? []), r.group_id]);
    }
    return out;
  }

  create(g: { name: string; description?: string; members?: { ref: string; repo_key: string }[]; by?: string | null }): PrGroupRecord {
    const name = cleanName(g.name);
    const description = cleanDescription(g.description ?? "");
    let id = slug(name);
    while (this.get(id)) id = `${slug(name)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    this.db.transaction(() => {
      this.db.query("INSERT INTO pr_groups (id, name, description, archived, created_at, updated_at, created_by, data) VALUES (?, ?, ?, 0, ?, ?, ?, '{}')").run(id, name, description, now, now, g.by ?? null);
      this.addMembers(id, g.members ?? [], now);
    })();
    return this.get(id)!;
  }

  update(id: string, patch: GroupPatch): PrGroupRecord {
    const g = this.get(id);
    if (!g) throw new HttpError(404, `no PR group "${id}"`);
    const now = Date.now();
    this.db.transaction(() => {
      this.db
        .query("UPDATE pr_groups SET name = ?, description = ?, archived = ?, updated_at = ? WHERE id = ?")
        .run(patch.name !== undefined ? cleanName(patch.name) : g.name, patch.description !== undefined ? cleanDescription(patch.description) : g.description, (patch.archived ?? g.archived) ? 1 : 0, now, id);
      for (const ref of patch.remove ?? []) this.db.query("DELETE FROM pr_group_members WHERE group_id = ? AND ref_key = ?").run(id, ref.toLowerCase());
      this.addMembers(id, patch.add ?? [], now);
    })();
    return this.get(id)!;
  }

  private addMembers(id: string, list: { ref: string; repo_key: string }[], now: number) {
    const have = (this.db.query("SELECT COUNT(*) AS n FROM pr_group_members WHERE group_id = ?").get(id) as { n: number }).n;
    const fresh = list.filter((m, i) => list.findIndex((x) => x.ref.toLowerCase() === m.ref.toLowerCase()) === i && !this.db.query("SELECT 1 FROM pr_group_members WHERE group_id = ? AND ref_key = ?").get(id, m.ref.toLowerCase()));
    if (have + fresh.length > MAX_GROUP_PRS) throw new HttpError(400, `a PR group holds at most ${MAX_GROUP_PRS} pull requests`);
    for (const m of fresh) this.db.query("INSERT INTO pr_group_members (group_id, ref, ref_key, repo_key, added_at) VALUES (?, ?, ?, ?, ?)").run(id, m.ref, m.ref.toLowerCase(), m.repo_key, now);
  }

  setLastReview(id: string, review: { id: string; at: number }) {
    const r = this.db.query("SELECT data FROM pr_groups WHERE id = ?").get(id) as { data: string } | null;
    if (!r) return;
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(r.data);
    } catch {}
    this.db.query("UPDATE pr_groups SET data = ? WHERE id = ?").run(JSON.stringify({ ...data, last_review: review }), id);
  }

  delete(id: string): boolean {
    return this.db.query("DELETE FROM pr_groups WHERE id = ?").run(id).changes > 0;
  }

  // ---- dismissed suggestions

  dismissed(): Set<string> {
    return new Set((this.db.query("SELECT key FROM pr_dismissed").all() as { key: string }[]).map((r) => r.key));
  }

  dismiss(key: string, by: string | null) {
    if (!/^[bt]:.{1,200}$/.test(key)) throw new HttpError(400, `not a suggestion key: ${key}`);
    this.db.query("INSERT INTO pr_dismissed (key, at, dismissed_by) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING").run(key, Date.now(), by);
  }

  undismiss(key: string): boolean {
    return this.db.query("DELETE FROM pr_dismissed WHERE key = ?").run(key).changes > 0;
  }

  // ---- tracked repositories

  trackedRepos(): string[] {
    return (this.db.query("SELECT key FROM pr_repos ORDER BY key").all() as { key: string }[]).map((r) => r.key);
  }

  track(key: string, by: string | null) {
    const n = (this.db.query("SELECT COUNT(*) AS n FROM pr_repos").get() as { n: number }).n;
    if (n >= 500) throw new HttpError(400, "at most 500 tracked repositories");
    this.db.query("INSERT INTO pr_repos (key, added_at, added_by) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING").run(key, Date.now(), by);
  }

  untrack(key: string): boolean {
    return this.db.query("DELETE FROM pr_repos WHERE lower(key) = lower(?)").run(key).changes > 0;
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
