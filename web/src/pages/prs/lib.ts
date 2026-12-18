// Data, labels and actions shared by the pull request pages (Overview, Pull requests, PR
// groups, one PR group). T-02. The API is src/api/prs.ts; payloads are @shared/prs.
import type {
  CiState,
  HostGap,
  NextStep,
  PrGroupDetail,
  PrGroupsBulkResponse,
  PrGroupsResponse,
  PrGroupSuggestionsResponse,
  PrGroupSummary,
  PrHost,
  PrListResponse,
  PrOverviewResponse,
  PrState,
  PrView,
  ReviewState,
} from "@shared/prs";
import { NEEDS_YOU_STEPS, NEXT_STEPS, WAITING_STEPS } from "@shared/prs";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { CircleCheck, CircleDashed, CircleDot, Eye, GitMerge, GitPullRequestDraft, Hourglass, type LucideIcon, MessageSquareWarning, MessagesSquare, OctagonX, Swords } from "lucide-react";
import { toast } from "sonner";
import { hostMeta } from "@/components/kit";
import { api, qk, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { hostOf } from "@/lib/refs";

export type { PrView };
export const useWs = () => useParams({ from: "/w/$ws" }).ws;

// ---------------------------------------------------------------- labels

export const nextMeta: Record<NextStep, { label: string; short: string; icon: LucideIcon; tone: string; help: string; bar: string }> = {
  "fix-conflicts": {
    label: "Fix conflicts",
    short: "Conflicts",
    icon: Swords,
    tone: "bg-destructive/10 text-destructive",
    help: "The branch can't merge into its base until the conflicts are resolved.",
    bar: "bg-destructive",
  },
  "fix-ci": { label: "Fix CI", short: "CI failing", icon: OctagonX, tone: "bg-destructive/10 text-destructive", help: "A check failed on the latest commit.", bar: "bg-destructive" },
  "address-changes": {
    label: "Address changes",
    short: "Changes asked",
    icon: MessageSquareWarning,
    tone: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    help: "A reviewer asked for changes.",
    bar: "bg-amber-500",
  },
  "resolve-threads": {
    label: "Resolve threads",
    short: "Open threads",
    icon: MessagesSquare,
    tone: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    help: "Review threads are still unresolved.",
    bar: "bg-amber-500",
  },
  "review-it": { label: "Review it", short: "Your review", icon: Eye, tone: "bg-primary/10 text-primary", help: "Someone asked you to review this.", bar: "bg-primary" },
  "wait-ci": { label: "Wait for CI", short: "CI running", icon: Hourglass, tone: "bg-sky-500/15 text-sky-700 dark:text-sky-400", help: "Checks are still running.", bar: "bg-sky-500" },
  "wait-review": {
    label: "Wait for review",
    short: "Awaiting review",
    icon: CircleDot,
    tone: "bg-muted text-muted-foreground",
    help: "Nothing to do until a reviewer answers.",
    bar: "bg-muted-foreground/50",
  },
  ready: {
    label: "Merge it",
    short: "Ready",
    icon: GitMerge,
    tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    help: "Approved, CI passing, no open threads: ready to merge.",
    bar: "bg-emerald-500",
  },
  draft: {
    label: "Finish the draft",
    short: "Draft",
    icon: GitPullRequestDraft,
    tone: "bg-muted text-muted-foreground",
    help: "Still a draft. Mark it ready when it is.",
    bar: "bg-muted-foreground/30",
  },
  merged: { label: "Merged", short: "Merged", icon: GitMerge, tone: "bg-violet-500/15 text-violet-700 dark:text-violet-400", help: "Merged.", bar: "bg-violet-500" },
  closed: {
    label: "Closed",
    short: "Closed",
    icon: CircleDashed,
    tone: "bg-muted text-muted-foreground",
    help: "Closed without merging. It doesn't count toward a group's progress.",
    bar: "bg-muted-foreground/30",
  },
};

export const nextRank = (s: NextStep) => NEXT_STEPS.indexOf(s);

export const ciMeta: Record<CiState, { label: string; tone: string }> = {
  failed: { label: "Failing", tone: "text-destructive" },
  running: { label: "Running", tone: "text-sky-600 dark:text-sky-400" },
  passed: { label: "Passing", tone: "text-emerald-600 dark:text-emerald-400" },
  cancelled: { label: "Cancelled", tone: "text-muted-foreground" },
  none: { label: "No checks", tone: "text-muted-foreground" },
};
export const ciRank: Record<CiState, number> = { failed: 0, running: 1, cancelled: 2, none: 3, passed: 4 };

export const reviewMeta: Record<ReviewState, { label: string; tone: string; icon: LucideIcon }> = {
  approved: { label: "Approved", tone: "text-emerald-600 dark:text-emerald-400", icon: CircleCheck },
  changes: { label: "Changes asked", tone: "text-amber-600 dark:text-amber-400", icon: MessageSquareWarning },
  required: { label: "Review required", tone: "text-muted-foreground", icon: CircleDot },
  commented: { label: "Commented", tone: "text-muted-foreground", icon: MessagesSquare },
  none: { label: "No review", tone: "text-muted-foreground", icon: CircleDashed },
};
export const reviewRank: Record<ReviewState, number> = { changes: 0, required: 1, commented: 2, none: 3, approved: 4 };

export const STATES: PrState[] = ["open", "merged", "closed"];
export const stateLabel: Record<PrState, string> = { open: "Open", merged: "Merged", closed: "Closed" };

export const hostName = (h: PrHost) => hostMeta[h].name;

/** "acme/api#12" (GitLab: "acme/docs!7"), the short form the pages show. */
export const prRef = (p: Pick<PrView, "host" | "repo" | "number">) => `${p.repo}${p.host === "gitlab" ? "!" : "#"}${p.number}`;
/** "acme/api#12" from a full ref like "github.com/acme/api#12". */
export const shortPrRef = (ref: string) => ref.replace(/^[^/]+\//, "");

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ago(iso: string | number) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 2) return "yesterday";
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

/** "2m 14s" between two ISO times. */
export function took(started?: string, finished?: string) {
  if (!started || !finished) return "";
  const s = Math.max(0, Math.round((Date.parse(finished) - Date.parse(started)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

export const initialsOf = (login: string) =>
  login
    .replace(/\[bot\]$/, "")
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((x) => x[0]!.toUpperCase())
    .join("") || login.slice(0, 2).toUpperCase();

/** Where a PR lives on its host: the page, its files, checks and commits, where the host has them. */
export function hostLinks(p: PrView): { open: string | null; files?: string; checks?: string; commits?: string } {
  const u = p.url;
  if (!u) return { open: null };
  switch (p.host) {
    case "github":
      return { open: u, files: `${u}/files`, checks: `${u}/checks`, commits: `${u}/commits` };
    case "gitlab":
      return { open: u, files: `${u}/diffs`, checks: `${u}/pipelines`, commits: `${u}/commits` };
    case "gitea":
      return { open: u, files: `${u}/files`, commits: `${u}/commits` };
    case "bitbucket":
      return { open: u, files: `${u}/diff`, commits: `${u}/commits` };
    case "azure":
      return { open: u, files: `${u}?_a=files`, commits: `${u}?_a=commits` };
  }
}

/** A Markdown checklist of PRs: merged ones ticked, closed ones struck through. */
export function checklist(prs: PrView[], title?: string) {
  const line = (p: PrView) => {
    const link = p.url ? `[${prRef(p)}](${p.url})` : prRef(p);
    return p.state === "closed" ? `- [ ] ~~${link} ${p.title}~~ (closed)` : `- [${p.state === "merged" ? "x" : " "}] ${link} ${p.title}`;
  };
  return [...(title ? [`**${title}**`, ""] : []), ...prs.map(line)].join("\n");
}

export async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied", { description: what });
  } catch {
    toast.error("Couldn't copy: the browser refused the clipboard");
  }
}

/** What each host can't tell corev, by host, from a response's `gaps`. */
export const gapsByHost = (gaps: HostGap[] | undefined) => new Map((gaps ?? []).map((g) => [g.host, g.cannot]));

/** Enterprise: the line under a group that has PRs the member's teams can't read. */
export const hiddenText = (n: number, where: "list" | "detail") =>
  where === "list"
    ? `${plural(n, "PR")} in ${n === 1 ? "a repository" : "repositories"} your teams can't read ${n === 1 ? "is" : "are"} left out.`
    : `${n === 1 ? "1 more PR is" : `${n} more PRs are`} in ${n === 1 ? "a repository" : "repositories"} your teams can't read. ${n === 1 ? "It's" : "They're"} left out of this list and of the count.`;

// ---------------------------------------------------------------- the list's address

export type GroupBy = "none" | "repo" | "next" | "group";
export type Show = "mine" | "asked" | "all";

/** The Pull requests page's address. Several values in one filter are joined with commas: `?repo=acme/api,acme/web`. */
export interface PrsSearch {
  show?: "asked" | "all";
  state?: string;
  repo?: string;
  author?: string;
  next?: string;
  ci?: string;
  review?: string;
  label?: string;
  host?: string;
  updated?: "1d" | "7d" | "30d";
  drafts?: 0;
  bots?: 0;
  q?: string;
  group_by?: Exclude<GroupBy, "none">;
  /** A column id, "-" first for descending: "-updated". */
  sort?: string;
}

export const LIST_FILTERS = ["state", "repo", "author", "next", "ci", "review", "label", "host"] as const;
export type ListFilter = (typeof LIST_FILTERS)[number];

const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() || undefined : Array.isArray(v) ? v.map(String).join(",") || undefined : undefined);
const zero = (v: unknown) => (v === 0 || v === "0" || v === false ? (0 as const) : undefined);

export function validatePrsSearch(s: Record<string, unknown>): PrsSearch {
  const out: PrsSearch = {};
  if (s.show === "asked" || s.show === "all") out.show = s.show;
  for (const k of LIST_FILTERS) {
    const v = text(s[k]);
    if (v) out[k] = v;
  }
  // The server refuses other states, and a saved filter would bring a bad one back on every visit.
  const states = listOf(out.state).filter((x): x is PrState => (STATES as string[]).includes(x));
  if (states.length) out.state = states.join(",");
  else delete out.state;
  if (s.updated === "1d" || s.updated === "7d" || s.updated === "30d") out.updated = s.updated;
  if (zero(s.drafts) === 0) out.drafts = 0;
  if (zero(s.bots) === 0) out.bots = 0;
  const q = text(s.q);
  if (q) out.q = q;
  if (s.group_by === "repo" || s.group_by === "next" || s.group_by === "group") out.group_by = s.group_by;
  const sort = text(s.sort);
  if (sort) out.sort = sort;
  return out;
}

export const listOf = (v: string | undefined) => (v ? v.split(",").filter(Boolean) : []);
export const joinList = (v: string[]) => (v.length ? v.join(",") : undefined);

/** Next-step filter values that stand for several steps. */
export const STEP_SETS: Record<string, readonly NextStep[]> = { attention: NEEDS_YOU_STEPS, waiting: WAITING_STEPS };

const UPDATED_MS = { "1d": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000 } as const;

/** The scope: state and whose PRs. The tiles and the filter counts are worked out on it. */
export function inScope(p: PrView, s: PrsSearch) {
  const states = listOf(s.state);
  if (!(states.length ? states.includes(p.state) : p.state === "open")) return false;
  if (s.show === "asked") return p.asked_of_me;
  if (s.show === "all") return true;
  return p.mine;
}

/** Every filter but the scope, as the server's prs.list applies them (src/api/prs.ts filter). */
export function matches(p: PrView, s: PrsSearch, skip?: ListFilter) {
  const want = (k: ListFilter) => (k === skip ? [] : listOf(s[k]).map((x) => x.toLowerCase()));
  const any = (k: ListFilter, have: string | string[]) => {
    const w = want(k);
    return !w.length || (Array.isArray(have) ? have : [have]).some((h) => w.includes(h.toLowerCase()));
  };
  if (s.drafts === 0 && p.draft) return false;
  if (s.bots === 0 && p.bot) return false;
  if (!any("repo", [p.key, p.repo]) || !any("author", p.author) || !any("ci", p.ci.state) || !any("review", p.review.state) || !any("label", p.labels) || !any("host", p.host)) return false;
  const steps = want("next").flatMap((v) => STEP_SETS[v] ?? [v]);
  if (steps.length && !steps.includes(p.next)) return false;
  if (s.updated && Date.parse(p.updated) < Date.now() - UPDATED_MS[s.updated]) return false;
  const q = s.q?.toLowerCase();
  return !q || `${p.title} ${p.repo} ${p.ref} ${p.head} ${p.author}`.toLowerCase().includes(q);
}

// ---------------------------------------------------------------- reads

const READ = { staleTime: 30_000 };

/** Every PR in the given states (open by default); scope and filters are applied on the page. */
export function usePrList(ws: string, states: string[]) {
  const state = states.length ? [...states].sort().join(",") : "open";
  return useWsQuery<PrListResponse>(ws, `/prs?state=${encodeURIComponent(state)}`, { key: ["prs", "list", state], ...READ });
}

export const usePrOverview = (ws: string, drafts: boolean) => useWsQuery<PrOverviewResponse>(ws, `/prs/overview${drafts ? "" : "?drafts=0"}`, { key: ["prs", "overview", drafts], ...READ });

/** Every group, archived ones too; the pages split them. */
export const usePrGroups = (ws: string) => useWsQuery<PrGroupsResponse>(ws, "/pr-groups?archived=all", { key: ["pr-groups", "list"], ...READ });

export const usePrGroup = (ws: string, id: string) =>
  useWsQuery<PrGroupDetail>(ws, `/pr-groups/${encodeURIComponent(id)}`, { key: ["pr-groups", "one", id], ...READ, retry: (n, e) => (e as { status?: number }).status !== 404 && n < 2 });

export const useSuggestions = (ws: string) => useWsQuery<PrGroupSuggestionsResponse>(ws, "/pr-groups/suggestions", { key: ["pr-groups", "suggestions"], ...READ });

/** Reads the hosts again (past corev's cache), then refreshes every PR page. */
export function useRefresh(ws: string) {
  const qc = useQueryClient();
  return useWsMutation(
    ws,
    async () => {
      const r = await api<PrListResponse>(wsPath(ws, "/prs?refresh=1&state=open"));
      await Promise.all([qc.invalidateQueries({ queryKey: qk(ws, "prs") }), qc.invalidateQueries({ queryKey: qk(ws, "pr-groups") })]);
      return r;
    },
    {
      success: (r) => {
        const hosts = new Set(r.prs.map((p) => p.host)).size;
        return r.errors.length ? `Refreshed, but ${plural(r.errors.length, "source")} failed` : `Refreshed from ${plural(hosts, "host")}`;
      },
    },
  );
}

// ---------------------------------------------------------------- writes

const groupPath = (ws: string, id = "") => wsPath(ws, `/pr-groups${id ? `/${encodeURIComponent(id)}` : ""}`);
const TOUCHED = [["prs"], ["pr-groups"]];
/** Toasts that offer Undo stay long enough to reach it. */
const UNDO_MS = 10_000;

/**
 * Every PR group write, each with its toast. Archive, remove and add offer Undo; delete
 * asks first (the caller's dialog) and its Undo makes the group again from what the server
 * returned (a new id; the last bundle review link is not kept).
 */
export function useGroupActions(ws: string) {
  const qc = useQueryClient();
  const touched = () => Promise.all(TOUCHED.map((k) => qc.invalidateQueries({ queryKey: qk(ws, ...k) })));
  const run = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      const out = await fn();
      await touched();
      return out;
    } catch (e) {
      toast.error((e as Error).message);
      await touched();
      return undefined;
    }
  };
  const patch = (id: string, body: Record<string, unknown>) => api<PrGroupDetail>(groupPath(ws, id), { method: "PATCH", body });
  const bulk = (ids: string[], action: "archive" | "unarchive") => api<PrGroupsBulkResponse>(groupPath(ws, "bulk"), { body: { ids, action } });

  const failedNote = (r: PrGroupsBulkResponse) => (r.failed.length ? `${plural(r.failed.length, "group")} left as they were: ${r.failed.map((f) => f.why).join("; ")}` : undefined);

  const actions = {
    /** Adds PRs to a group. Undo takes out only the ones that weren't in it. */
    add: (g: Pick<PrGroupSummary, "id" | "name">, prs: PrView[]) =>
      run(async () => {
        const fresh = prs.filter((p) => !p.groups.includes(g.id)).map((p) => p.ref);
        if (!fresh.length) {
          toast.info(prs.length === 1 ? `Already in ${g.name}` : `All ${prs.length} are already in ${g.name}`);
          return;
        }
        await patch(g.id, { add: fresh });
        toast.success(`Added ${plural(fresh.length, "PR")} to ${g.name}`, {
          duration: UNDO_MS, action: { label: "Undo", onClick: () => void run(async () => (await patch(g.id, { remove: fresh }), toast.success(`Took ${plural(fresh.length, "PR")} out of ${g.name}`))) },
        });
      }),
    /** Adds refs typed by hand; errors come back to the caller's field. */
    addRefs: async (id: string, refs: string[]) => {
      const out = await patch(id, { add: refs });
      await touched();
      return out;
    },
    create: async (body: { name: string; description?: string; prs: string[] }) => {
      const g = await api<PrGroupDetail>(groupPath(ws), { body });
      await touched();
      return g;
    },
    edit: (id: string, body: { name?: string; description?: string }) => run(async () => (await patch(id, body), toast.success("Saved"))),
    remove: (g: Pick<PrGroupSummary, "id" | "name">, refs: string[]) =>
      run(async () => {
        await patch(g.id, { remove: refs });
        toast.success(`Removed ${plural(refs.length, "PR")} from ${g.name}`, {
          duration: UNDO_MS, action: { label: "Undo", onClick: () => void run(async () => (await patch(g.id, { add: refs }), toast.success(`Put ${plural(refs.length, "PR")} back in ${g.name}`))) },
        });
      }),
    archive: (groups: Pick<PrGroupSummary, "id" | "name">[]) =>
      run(async () => {
        const r = await bulk(
          groups.map((g) => g.id),
          "archive",
        );
        if (!r.done.length) return void toast.error(failedNote(r) ?? "Nothing was archived");
        const label = r.done.length === 1 ? `Archived ${groups.find((g) => g.id === r.done[0])?.name ?? "the group"}` : `Archived ${plural(r.done.length, "group")}`;
        toast.success(label, { description: failedNote(r), duration: UNDO_MS, action: { label: "Undo", onClick: () => void run(async () => (await bulk(r.done, "unarchive"), toast.success("Brought back"))) } });
      }),
    unarchive: (groups: Pick<PrGroupSummary, "id" | "name">[]) =>
      run(async () => {
        const r = await bulk(
          groups.map((g) => g.id),
          "unarchive",
        );
        if (!r.done.length) return void toast.error(failedNote(r) ?? "Nothing was brought back");
        toast.success(r.done.length === 1 ? `${groups.find((g) => g.id === r.done[0])?.name ?? "The group"} is back` : `Brought back ${plural(r.done.length, "group")}`, {
          description: failedNote(r),
        });
      }),
    /** Deletes one by one, so each answer carries what Undo needs to make the group again. */
    delete: (groups: Pick<PrGroupSummary, "id" | "name">[]) =>
      run(async () => {
        type Deleted = { deleted: { id: string; name: string; description: string; archived: boolean; prs: string[] } };
        const done: Deleted["deleted"][] = [];
        const failed: string[] = [];
        for (const g of groups) {
          try {
            done.push((await api<Deleted>(groupPath(ws, g.id), { method: "DELETE" })).deleted);
          } catch (e) {
            failed.push(`${g.name}: ${(e as Error).message}`);
          }
        }
        // The deleted groups' pages are gone: drop them rather than refetch a 404.
        for (const d of done) qc.removeQueries({ queryKey: qk(ws, "pr-groups", "one", d.id) });
        if (!done.length) return void toast.error(failed.join("; "));
        const undo = () =>
          void run(async () => {
            for (const d of done) {
              const g = await api<PrGroupDetail>(groupPath(ws), { body: { name: d.name, description: d.description, prs: d.prs } });
              if (d.archived) await patch(g.id, { archived: true });
            }
            toast.success(done.length === 1 ? `${done[0].name} is back` : `Brought back ${plural(done.length, "group")}`);
          });
        toast.success(done.length === 1 ? `Deleted ${done[0].name}` : `Deleted ${plural(done.length, "group")}`, {
          description: failed.length ? `Not deleted: ${failed.join("; ")}` : undefined,
          duration: UNDO_MS, action: { label: "Undo", onClick: undo },
        });
      }),
    /** A corev bundle review of the group's open PRs. */
    review: async (id: string) => {
      const r = await api<{ id: string; refs: string[] }>(wsPath(ws, `/pr-groups/${encodeURIComponent(id)}/review`), { body: {} });
      await touched();
      void qc.invalidateQueries({ queryKey: qk(ws, "reviews") });
      return r;
    },
    dismiss: (key: string, name: string) =>
      run(async () => {
        await api(wsPath(ws, "/pr-groups/suggestions/dismiss"), { body: { key } });
        toast.success(`Won't suggest ${name} again`);
      }),
  };
  return actions;
}

/** Starts one corev review per PR (the overview's "Review open PRs"). */
export async function reviewEach(ws: string, refs: string[]) {
  const started: string[] = [];
  const failed: string[] = [];
  for (const ref of refs) {
    try {
      started.push((await api<{ id: string }>(wsPath(ws, "/reviews"), { body: { refs: [ref], options: {} } })).id);
    } catch (e) {
      failed.push(`${shortPrRef(ref)}: ${(e as Error).message}`);
    }
  }
  return { started, failed };
}

/** A group's open PR ref → its host, from the group's repo keys ("gitea:git.acme.test/acme/w"). */
export function hostForRef(ref: string, repoKeys: string[]): PrHost {
  const path = ref.replace(/[#!]\d+$/, "").toLowerCase();
  for (const k of repoKeys) {
    const i = k.indexOf(":");
    const repo = k.slice(i + 1).toLowerCase();
    if (path === repo || path.endsWith(`/${repo}`)) return k.slice(0, i) as PrHost;
  }
  const h = hostOf(ref);
  return h === "local" ? "github" : h;
}

/** "api" from "acme/api#12": the repo's last part. */
export const repoTail = (ref: string) =>
  ref
    .replace(/[#!]\d+$/, "")
    .split("/")
    .pop() ?? ref;

/** Refs typed by hand, one per line (spaces and commas work too): "acme/api#12", links. */
export const splitRefs = (s: string) =>
  s
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
