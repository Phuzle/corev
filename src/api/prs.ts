import type { Context } from "hono";
import { getWorkspace, type Workspace } from "../config";
import { HttpError } from "../exec";
import { requireOn, visible } from "../auth/worker";
import { reply, resolve, review } from "../prs/act";
import { byAttention, overviewOf, progressOf, statusOf, suggestGroups } from "../prs/next";
import type { PrGroupRecord } from "../prs/store";
import { canonicalRef, gather, groupStore, hostGaps, panelRef, parseRefs, prPanel, prRepos, readRefs, rereadPr, trackableKey, views } from "../prs/source";
import { startReview } from "../review";
import type {
  PrGroupDetail,
  PrGroupsBulkResponse,
  PrGroupsResponse,
  PrGroupSuggestionsResponse,
  PrGroupSummary,
  PrListResponse,
  PrOverviewResponse,
  PrPanelResponse,
  PrReposResponse,
  PrState,
  PrView,
} from "../shared/prs";
import { tenant } from "../worker/context";
import { actorOf, type ApiArea, str } from "./types";

// T-02: the pull request pages (Overview, Pull requests, PR groups) and the PR group MCP
// tools. Reads come from the git hosts through their providers and never write to them;
// PR groups live in tenant.db (src/prs/store.ts). Enterprise: a member sees PRs of their
// teams' repos only; a group's PRs outside them are left out of its list and progress and
// only counted (`hidden`).

const READ_MS = 120_000;
const bool = (v: unknown) => v === true || v === "1" || v === "true";
const off = (v: unknown) => v === false || v === "0" || v === "false";
const STATES: PrState[] = ["open", "merged", "closed"];

/** A filter's values: an array, or one string with commas. Lower-cased, empty ones dropped. */
export function values(v: unknown): string[] {
  const raw = Array.isArray(v) ? v.flatMap((x) => String(x ?? "").split(",")) : v === undefined || v === null ? [] : String(v).split(",");
  return [...new Set(raw.map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, 100);
}

function statesOf(v: unknown): PrState[] {
  const out = values(v);
  if (!out.length) return ["open"];
  const bad = out.filter((x) => !STATES.includes(x as PrState));
  if (bad.length) throw new HttpError(400, `state is one of ${STATES.join(", ")} (not ${bad.join(", ")})`);
  return out as PrState[];
}

const UPDATED: Record<string, number> = { "1d": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000 };

const SORTS: Record<string, (a: PrView, b: PrView) => number> = {
  attention: byAttention,
  updated: (a, b) => b.updated.localeCompare(a.updated),
  age: (a, b) => a.created.localeCompare(b.created),
  number: (a, b) => b.number - a.number,
  size: (a, b) => (b.additions ?? 0) + (b.deletions ?? 0) - ((a.additions ?? 0) + (a.deletions ?? 0)),
};

/** The filters of the Pull requests page (and list_pull_requests), applied to views. Every list filter matches any of its values. */
export function filter(list: PrView[], p: Record<string, unknown>): PrView[] {
  const states = statesOf(p.state);
  let out = list.filter((x) => states.includes(x.state));
  if (p.show === "mine") out = out.filter((x) => x.mine);
  else if (p.show === "asked") out = out.filter((x) => x.asked_of_me);
  if (off(p.drafts)) out = out.filter((x) => !x.draft);
  if (off(p.bots)) out = out.filter((x) => !x.bot);
  if (bool(p.ungrouped)) out = out.filter((x) => !x.groups.length);
  const any = (k: string, get: (x: PrView) => string | string[]) => {
    const want = values(p[k]);
    if (!want.length) return;
    out = out.filter((x) => {
      const have = get(x);
      return (Array.isArray(have) ? have : [have]).some((h) => want.includes(h.toLowerCase()));
    });
  };
  any("repo", (x) => [x.key, x.repo]);
  any("author", (x) => x.author);
  any("next", (x) => x.next);
  any("ci", (x) => x.ci.state);
  any("review", (x) => x.review.state);
  any("label", (x) => x.labels);
  any("host", (x) => x.host);
  const within = UPDATED[str(p.updated)];
  if (within) out = out.filter((x) => Date.parse(x.updated) >= Date.now() - within);
  const q = str(p.q).trim().toLowerCase();
  if (q) out = out.filter((x) => `${x.title} ${x.repo} ${x.ref} ${x.head} ${x.author}`.toLowerCase().includes(q));
  return out.sort(SORTS[str(p.sort)] ?? byAttention);
}

// ---------------------------------------------------------------- groups

/** A group as the asker sees it: their teams' repos only, the rest counted in `hidden`. */
async function groupViews(records: PrGroupRecord[], opts: { refresh?: boolean } = {}): Promise<{ summaries: PrGroupSummary[]; detail: Map<string, { prs: PrView[]; missing: { ref: string; why: string }[] }> }> {
  const refs = records.flatMap((g) => g.members.filter((m) => visible(m.repo_key)).map((m) => m.ref));
  const { found, missing } = refs.length ? await readRefs(refs, opts) : { found: new Map(), missing: new Map() };
  const { views: all } = await views([...found.values()]);
  const byRef = new Map(all.map((v) => [v.ref.toLowerCase(), v]));
  const summaries: PrGroupSummary[] = [];
  const detail = new Map<string, { prs: PrView[]; missing: { ref: string; why: string }[] }>();
  for (const g of records) {
    const shown = g.members.filter((m) => visible(m.repo_key));
    const prs = shown.map((m) => byRef.get(m.ref.toLowerCase())).filter((v): v is PrView => !!v);
    const gone = shown.filter((m) => !byRef.has(m.ref.toLowerCase())).map((m) => ({ ref: m.ref, why: missing.get(m.ref.toLowerCase()) ?? "not read" }));
    const progress = progressOf(prs);
    summaries.push({
      id: g.id,
      name: g.name,
      description: g.description,
      archived: g.archived,
      created_at: g.created_at,
      updated_at: g.updated_at,
      progress,
      status: statusOf(shown.length, progress, gone.length),
      repos: [...new Set(shown.map((m) => m.repo_key))],
      left: prs.filter((p) => p.state === "open").sort(byAttention).map((p) => ({ ref: p.ref, next: p.next })),
      hidden: g.members.length - shown.length,
      last_review: g.last_review,
    });
    detail.set(g.id, { prs: prs.sort(byAttention), missing: gone });
  }
  return { summaries, detail };
}

async function groupDetail(g: PrGroupRecord, refresh = false): Promise<PrGroupDetail> {
  const { summaries, detail } = await groupViews([g], { refresh });
  return { ...summaries[0], ...detail.get(g.id)! };
}

/** Refs to add, each in a repo the asker's teams can read. */
async function membersToAdd(list: unknown) {
  const w = await getWorkspace(tenant().id);
  const add = parseRefs(w, list);
  for (const m of add) requireOn("review.view", m.repo_key);
  return add;
}

/** Refs to remove: a group's own member by its stored ref and key (its host may have lost its connection since), else parsed. */
function membersToRemove(w: Workspace, g: PrGroupRecord, list: unknown) {
  const raw = (Array.isArray(list) ? list : typeof list === "string" ? list.split(/[\s,]+/) : [list]).map((x) => String(x ?? "").trim()).filter(Boolean);
  if (raw.length > 200) throw new HttpError(400, "remove: at most 200 at once");
  const own = new Map(g.members.map((m) => [m.ref.toLowerCase(), m]));
  const known = raw.flatMap((r) => own.get(r.toLowerCase()) ?? []);
  const rest = raw.filter((r) => !own.has(r.toLowerCase()));
  return [...known, ...(rest.length ? parseRefs(w, rest, "remove") : [])];
}

/** One action of the person calling on a PR they may see. What corev last read of it is out of date after. */
async function acting<T>(p: any, act: (p: any, pr: { ref: string; repo_key: string }) => Promise<T>): Promise<T> {
  const pr = await panelRef(str(p.ref));
  if (!visible(pr.repo_key)) throw new HttpError(404, `${pr.ref} isn't in your teams' repos`);
  try {
    return await act(p, pr);
  } finally {
    await rereadPr(pr.ref, pr.repo_key).catch((e) => console.error("[prs] reading a PR again:", (e as Error).message));
  }
}

// ---------------------------------------------------------------- area

export const prs: ApiArea = {
  routes(app, call) {
    const body = async (c: Context) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    // A repeated parameter (?repo=a&repo=b) arrives as a list; a single one as text.
    const q = (c: Context) => Object.fromEntries(Object.entries(c.req.queries() as Record<string, string[]>).map(([k, v]) => [k, v.length > 1 ? v : v[0]])) as Record<string, unknown>;
    app.get("/api/w/:ws/prs", async (c) => c.json(await call(c, "prs.list", q(c), READ_MS)));
    app.get("/api/w/:ws/prs/overview", async (c) => c.json(await call(c, "prs.overview", q(c), READ_MS)));
    app.get("/api/w/:ws/prs/pr", async (c) => c.json(await call(c, "prs.get", q(c), READ_MS)));
    app.get("/api/w/:ws/prs/pr/panel", async (c) => c.json(await call(c, "prs.panel", q(c), READ_MS)));
    // As the person calling, with their own account (src/prs/act.ts).
    app.post("/api/w/:ws/prs/pr/review", async (c) => c.json(await call(c, "prs.act.review", await body(c), READ_MS)));
    app.post("/api/w/:ws/prs/pr/threads/reply", async (c) => c.json(await call(c, "prs.act.reply", await body(c), READ_MS)));
    app.post("/api/w/:ws/prs/pr/threads/resolve", async (c) => c.json(await call(c, "prs.act.resolve", await body(c), READ_MS)));
    app.get("/api/w/:ws/prs/repos", async (c) => c.json(await call(c, "prs.repos.list")));
    app.post("/api/w/:ws/prs/repos", async (c) => c.json(await call(c, "prs.repos.add", await body(c)), 201));
    app.delete("/api/w/:ws/prs/repos", async (c) => c.json(await call(c, "prs.repos.remove", { key: c.req.query("key") })));
    app.get("/api/w/:ws/pr-groups", async (c) => c.json(await call(c, "prs.groups.list", q(c), READ_MS)));
    app.post("/api/w/:ws/pr-groups", async (c) => c.json(await call(c, "prs.groups.create", await body(c), READ_MS), 201));
    app.get("/api/w/:ws/pr-groups/suggestions", async (c) => c.json(await call(c, "prs.groups.suggestions", q(c), READ_MS)));
    app.post("/api/w/:ws/pr-groups/bulk", async (c) => c.json(await call(c, "prs.groups.bulk", await body(c))));
    app.post("/api/w/:ws/pr-groups/suggestions/dismiss", async (c) => c.json(await call(c, "prs.groups.suggestions.dismiss", await body(c))));
    app.get("/api/w/:ws/pr-groups/:id", async (c) => c.json(await call(c, "prs.groups.get", { ...q(c), id: c.req.param("id") }, READ_MS)));
    app.patch("/api/w/:ws/pr-groups/:id", async (c) => c.json(await call(c, "prs.groups.update", { ...(await body(c)), id: c.req.param("id") }, READ_MS)));
    app.delete("/api/w/:ws/pr-groups/:id", async (c) => c.json(await call(c, "prs.groups.delete", { id: c.req.param("id") })));
    app.post("/api/w/:ws/pr-groups/:id/review", async (c) => c.json(await call(c, "prs.groups.review", { ...(await body(c)), id: c.req.param("id") }, READ_MS), 202));
  },

  handlers: () => ({
    // ---- pull requests

    /** The Pull requests page: filters as in the page's address, sorted by "needs attention" unless `sort` says otherwise. */
    "prs.list": async (p): Promise<PrListResponse> => {
      const states = statesOf(p.state);
      const g = await gather({ refresh: bool(p.refresh), states: [...new Set<PrState>(["open", "merged", ...states])] });
      const { views: all, me } = await views(g.prs);
      return { prs: filter(all, p), me, gaps: hostGaps(all), errors: g.errors, fetched_at: g.fetched_at };
    },

    /** The Overview: what needs you, reviews asked of you, waiting on others, merged this week, PR groups in progress, repositories at a glance. */
    "prs.overview": async (p): Promise<PrOverviewResponse> => {
      const g = await gather({ refresh: bool(p.refresh) });
      const { views: seen, me } = await views(g.prs);
      const live = seen.filter((x) => !(off(p.drafts) && x.draft) && !(off(p.bots) && x.bot));
      const o = overviewOf(live);
      const active = (await groupStore().list()).filter((x) => !x.archived);
      const { summaries } = await groupViews(active);
      return { ...o, groups: summaries, me, gaps: hostGaps(seen), errors: g.errors, fetched_at: g.fetched_at };
    },

    /** One PR by ref (any state, any repo the asker's teams can read). */
    "prs.get": async (p) => {
      const { ref, repo_key } = canonicalRef(await getWorkspace(tenant().id), str(p.ref));
      if (!visible(repo_key)) throw new HttpError(404, `${ref} isn't in your teams' repos`);
      const { found, missing } = await readRefs([ref], { refresh: bool(p.refresh) });
      const info = found.get(ref.toLowerCase());
      if (!info) throw new HttpError(404, `can't read ${ref}: ${missing.get(ref.toLowerCase()) ?? "not found"}`);
      const { views: v } = await views([info]);
      return { pr: v[0], gaps: hostGaps([info]) };
    },

    /** The review panel of one PR (same access as prs.get): people, the host's rule, corev's runs, threads. Each part says itself when it can't be read. */
    "prs.panel": async (p): Promise<PrPanelResponse> => {
      const { ref, repo_key } = await panelRef(str(p.ref));
      if (!visible(repo_key)) throw new HttpError(404, `${ref} isn't in your teams' repos`);
      return prPanel(ref, repo_key, bool(p.refresh), p);
    },

    "prs.act.review": (p) => acting(p, review),
    "prs.act.reply": (p) => acting(p, reply),
    "prs.act.resolve": (p) => acting(p, resolve),

    "prs.repos.list": async (): Promise<PrReposResponse> => ({ repos: await prRepos() }),

    /** Adds a repository to the PR pages beyond the ones corev already reads. */
    "prs.repos.add": async (p) => {
      const key = await trackableKey(str(p.host), str(p.repo));
      requireOn("repos.manage", key);
      await groupStore().track(key, actorOf(p));
      await tenant().store.audit({ actor: actorOf(p), action: "prs.repo.add", target: key });
      return { repos: await prRepos() };
    },

    "prs.repos.remove": async (p) => {
      const key = str(p.key).trim();
      requireOn("repos.manage", key);
      if (!(await groupStore().untrack(key))) throw new HttpError(404, `${key} wasn't added to the PR pages`);
      await tenant().store.audit({ actor: actorOf(p), action: "prs.repo.remove", target: key });
      return { repos: await prRepos() };
    },

    // ---- PR groups

    /** Groups with progress. `archived`: "1" archived only, "all" both, otherwise in progress only. */
    "prs.groups.list": async (p): Promise<PrGroupsResponse> => {
      const all = await groupStore().list();
      const pick = p.archived === "all" ? all : all.filter((g) => g.archived === bool(p.archived));
      return { groups: (await groupViews(pick, { refresh: bool(p.refresh) })).summaries };
    },

    "prs.groups.get": async (p): Promise<PrGroupDetail> => groupDetail(await groupStore().find(str(p.id)), bool(p.refresh)),

    "prs.groups.create": async (p): Promise<PrGroupDetail> => {
      const members = await membersToAdd(p.prs);
      const g = await groupStore().create({ name: str(p.name), description: p.description === undefined ? "" : str(p.description), members, by: actorOf(p) });
      await tenant().store.audit({ actor: actorOf(p), action: "prs.group.create", target: g.id, detail: { name: g.name, prs: members.length } });
      return groupDetail(g);
    },

    /** Renames, describes, archives or brings back a group, and adds or removes PRs (`add`, `remove`). */
    "prs.groups.update": async (p): Promise<PrGroupDetail> => {
      const s = groupStore();
      const g = await s.find(str(p.id));
      const add = p.add === undefined ? [] : await membersToAdd(p.add);
      // A PR the asker can't see stays: they can only remove what they can read.
      const w = await getWorkspace(tenant().id);
      const remove = p.remove === undefined ? [] : membersToRemove(w, g, p.remove).filter((m) => visible(m.repo_key)).map((m) => m.ref);
      if (p.archived !== undefined && typeof p.archived !== "boolean") throw new HttpError(400, "archived is true or false");
      const next = await s.update(g.id, {
        ...(p.name !== undefined ? { name: str(p.name) } : {}),
        ...(p.description !== undefined ? { description: str(p.description) } : {}),
        ...(typeof p.archived === "boolean" ? { archived: p.archived } : {}),
        add,
        remove,
      });
      await tenant().store.audit({ actor: actorOf(p), action: "prs.group.update", target: g.id, detail: { added: add.length, removed: remove.length, ...(typeof p.archived === "boolean" ? { archived: p.archived } : {}), ...(p.name !== undefined ? { name: next.name } : {}) } });
      return groupDetail(next);
    },

    /** Deletes a group for good (archiving is usually better). Refused while it holds PRs the asker can't see. */
    "prs.groups.delete": async (p) => {
      const s = groupStore();
      const g = await s.find(str(p.id));
      const hidden = g.members.filter((m) => !visible(m.repo_key)).length;
      if (hidden) throw new HttpError(403, `this group has ${hidden} PR${hidden === 1 ? "" : "s"} in repositories your teams can't read: archive it instead, or ask someone who can see them`);
      await s.delete(g.id);
      await tenant().store.audit({ actor: actorOf(p), action: "prs.group.delete", target: g.id, detail: { name: g.name, prs: g.members.map((m) => m.ref) } });
      return { deleted: { id: g.id, name: g.name, description: g.description, archived: g.archived, prs: g.members.map((m) => m.ref) } };
    },

    /** Archives, brings back or deletes many groups at once; each one that can't be done is named with why. */
    "prs.groups.bulk": async (p): Promise<PrGroupsBulkResponse> => {
      const ids: string[] = (Array.isArray(p.ids) ? p.ids.map(String) : p.ids ? String(p.ids).split(",") : []).map((x: string) => x.trim()).filter(Boolean);
      if (!ids.length) throw new HttpError(400, "ids is required: the groups to change");
      if (ids.length > 200) throw new HttpError(400, "at most 200 groups at once");
      const action = str(p.action);
      if (!["archive", "unarchive", "delete"].includes(action)) throw new HttpError(400, "action is archive, unarchive or delete");
      const s = groupStore();
      const out: PrGroupsBulkResponse = { done: [], failed: [] };
      for (const id of [...new Set(ids)]) {
        const g = await s.get(id);
        if (!g) {
          out.failed.push({ id, why: "no such group" });
          continue;
        }
        if (action === "delete") {
          const hidden = g.members.filter((m) => !visible(m.repo_key)).length;
          if (hidden) {
            out.failed.push({ id, why: `it has ${hidden} PR${hidden === 1 ? "" : "s"} in repositories your teams can't read` });
            continue;
          }
          await s.delete(id);
        } else await s.update(id, { archived: action === "archive" });
        out.done.push(id);
      }
      await tenant().store.audit({ actor: actorOf(p), action: `prs.groups.${action}`, detail: out });
      return out;
    },

    /** Open PRs in different repositories that share a branch name or a ticket key, not in any group yet. */
    "prs.groups.suggestions": async (p): Promise<PrGroupSuggestionsResponse> => {
      const g = await gather({ refresh: bool(p.refresh) });
      const { views: seen } = await views(g.prs);
      const s = groupStore();
      const grouped = new Set((await s.groupsByRef()).keys());
      return { suggestions: suggestGroups(seen, grouped, await s.dismissed()) };
    },

    "prs.groups.suggestions.dismiss": async (p) => {
      const key = str(p.key);
      await groupStore().dismiss(key, actorOf(p));
      await tenant().store.audit({ actor: actorOf(p), action: "prs.suggestion.dismiss", target: key });
      return { ok: true };
    },

    /**
     * A corev bundle review of the group's open PRs (those the asker can read), through the
     * same path as New review: policy limits, team repos and grants all apply. Posts nothing.
     */
    "prs.groups.review": async (p) => {
      const s = groupStore();
      const g = await s.find(str(p.id));
      const d = await groupDetail(g);
      const refs = d.prs.filter((x) => x.state === "open").map((x) => x.ref);
      if (!refs.length) throw new HttpError(400, `${g.name} has no open pull requests to review`);
      const options = { ...(p.options && typeof p.options === "object" ? (p.options as Record<string, unknown>) : {}) };
      if (options.mode === "autopost") throw new HttpError(400, "a group review doesn't post by itself: post it from the review");
      const job = await startReview(tenant().id, refs, options);
      if (!job.private_to) await s.setLastReview(g.id, { id: job.id, at: job.created });
      await tenant().store.audit({ actor: actorOf(p), action: "review.start", target: job.id, detail: { refs, ...(job.private_to ? { private: true } : { group: g.id }) } });
      return { id: job.id, refs };
    },
  }),
};
