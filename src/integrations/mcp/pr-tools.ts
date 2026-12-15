import { HttpError } from "../../exec";
import type { PrGroupDetail, PrGroupSummary, PrListResponse, PrView } from "../../shared/prs";
import type { McpCtx, Tool } from "./tools";

// T-02: pull requests and PR groups on corev's MCP server, like pr-dashboard's tools. A PR
// group is the PRs made for one change, often across repositories and hosts. Nothing here
// writes to a git host; the group tools change only corev's own PR groups. Each maps onto a
// prs.* worker method, so Enterprise team scopes apply as on the pages.

const S = (description: string, extra: Record<string, unknown> = {}) => ({ type: "string", description, ...extra });
const B = (description: string) => ({ type: "boolean", description });
const N = (description: string, min = 1, max = 200) => ({ type: "integer", description, minimum: min, maximum: max });
const A = (description: string, max = 200) => ({ type: "array", items: { type: "string" }, description, maxItems: max });

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
const need = (a: Record<string, unknown>, k: string) => {
  const v = str(a[k]).trim();
  if (!v) throw new HttpError(400, `${k} is required`);
  return v;
};
const refList = (v: unknown, what: string) => {
  const list = Array.isArray(v) ? v.map(String) : typeof v === "string" && v.trim() ? [v] : [];
  if (!list.length) throw new HttpError(400, `${what} is required: owner/repo#123, group/project!12 or pull request links`);
  return list;
};

const groupUrl = (ctx: McpCtx, id: string) => `${ctx.base}/w/${encodeURIComponent(ctx.ws)}/pr-groups/${encodeURIComponent(id)}`;

/** One PR, short. */
function prLine(p: PrView) {
  return {
    ref: p.ref,
    title: p.title,
    url: p.url,
    host: p.host,
    repo: p.repo,
    state: p.state,
    draft: p.draft,
    author: p.author,
    branch: p.head,
    base: p.base,
    ...(p.stacked_on ? { stacked_on: p.stacked_on } : {}),
    next_step: p.next,
    mine: p.mine,
    review_asked_of_me: p.asked_of_me,
    review: p.review.state,
    ci: p.ci.state,
    failing_checks: p.ci.checks.filter((c) => c.state === "failed").map((c) => c.name),
    unresolved_threads: p.threads ? p.threads.unresolved : "the host can't say",
    conflicts: p.mergeable === "conflicts",
    size: p.additions === null ? null : `+${p.additions} -${p.deletions} in ${p.files} files`,
    labels: p.labels,
    groups: p.groups,
    updated_at: p.updated,
    ...(p.merged_at ? { merged_at: p.merged_at } : {}),
    ...(p.corev ? { corev_review: p.corev } : {}),
  };
}

function groupOut(ctx: McpCtx, g: PrGroupSummary) {
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    archived: g.archived,
    url: groupUrl(ctx, g.id),
    status: g.status,
    progress: `${g.progress.merged} of ${g.progress.total} merged`,
    counts: g.progress,
    repositories: g.repos,
    whats_left: g.left.map((l) => `${l.ref}: ${l.next}`),
    ...(g.hidden ? { hidden: `${g.hidden} PR${g.hidden === 1 ? " is" : "s are"} in repositories your teams can't read, left out of this group's list and progress` } : {}),
    ...(g.last_review ? { last_bundle_review: g.last_review } : {}),
  };
}

function detailOut(ctx: McpCtx, g: PrGroupDetail) {
  const { whats_left: _w, ...rest } = groupOut(ctx, g);
  return { ...rest, pull_requests: g.prs.map(prLine), not_found: g.missing, created_at: g.created_at, updated_at: g.updated_at };
}

const GROUP = S("The PR group: its id or its name.");

export const PR_TOOLS: Tool[] = [
  {
    name: "list_pull_requests",
    title: "List pull requests",
    description:
      "Pull requests in the repositories corev reads, across git hosts, with each one's next step (fix-conflicts, fix-ci, address-changes, resolve-threads, review-it, wait-ci, wait-review, ready, draft), review, CI and unresolved threads. Sorted by what needs attention first.",
    perm: "review.view",
    writes: false,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    input: {
      state: S("Which PRs.", { enum: ["open", "merged", "closed"] }),
      who: S("mine: opened by me; asked: a review is asked of me; all (default).", { enum: ["mine", "asked", "all"] }),
      repo: A("Only these repositories (owner/repo, or a key like github:acme/api).", 50),
      next_step: A("Only PRs whose next step is one of these.", 11),
      search: S("Text in the title, repository, branch or author."),
      ungrouped: B("Only PRs in no PR group."),
      drafts: B("Include drafts (default true)."),
      bots: B("Include PRs by bots (default true)."),
      limit: N("At most this many (default 50)."),
    },
    async run(ctx, a) {
      const r = await ctx.call<PrListResponse>(
        "prs.list",
        { state: a.state, show: a.who, repo: a.repo, next: a.next_step, q: a.search, ungrouped: a.ungrouped === true, drafts: a.drafts !== false, bots: a.bots !== false },
        120_000,
      );
      const limit = Math.min(200, Math.max(1, Number(a.limit) || 50));
      return {
        total: r.prs.length,
        pull_requests: r.prs.slice(0, limit).map(prLine),
        ...(r.gaps.length ? { host_gaps: r.gaps } : {}),
        ...(r.errors.length ? { errors: r.errors } : {}),
      };
    },
  },
  {
    name: "list_repositories",
    title: "List repositories",
    description: "The repositories corev reads pull requests from, and why (set up on the Repositories page, has triggers, or added to the PR pages). The host accounts' own PRs and review requests are read too.",
    perm: "review.view",
    writes: false,
    annotations: { readOnlyHint: true, idempotentHint: true },
    input: {},
    async run(ctx) {
      return await ctx.call("prs.repos.list");
    },
  },
  {
    name: "list_pr_groups",
    title: "List PR groups",
    description: "PR groups (the pull requests made for one change, often across repositories) with status, progress (merged out of those still meant to land; closed ones don't count) and what each open PR needs next.",
    perm: "review.view",
    writes: false,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    input: { include_archived: B("Also list archived groups.") },
    async run(ctx, a) {
      const r = await ctx.call<{ groups: PrGroupSummary[] }>("prs.groups.list", { archived: a.include_archived === true ? "all" : "0" }, 120_000);
      return { groups: r.groups.map((g) => groupOut(ctx, g)) };
    },
  },
  {
    name: "get_pr_group",
    title: "Get a PR group",
    description: "One PR group in full: each PR's state, review, CI and next step, and refs corev couldn't read.",
    perm: "review.view",
    writes: false,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    input: { group: GROUP },
    required: ["group"],
    async run(ctx, a) {
      return { group: detailOut(ctx, await ctx.call<PrGroupDetail>("prs.groups.get", { id: need(a, "group") }, 120_000)) };
    },
  },
  {
    name: "create_pr_group",
    title: "Create a PR group",
    description: "A new PR group, optionally with PRs (any state, any repository or host corev can read).",
    perm: "review.run",
    writes: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    input: { name: S("The group's name.", { maxLength: 120 }), description: S("What the change is.", { maxLength: 2000 }), prs: A("owner/repo#123, group/project!12 or pull request links.") },
    required: ["name"],
    async run(ctx, a) {
      const g = await ctx.call<PrGroupDetail>("prs.groups.create", { name: need(a, "name"), description: str(a.description), prs: a.prs ?? [] }, 120_000);
      return { group: detailOut(ctx, g) };
    },
  },
  {
    name: "update_pr_group",
    title: "Update a PR group",
    description: "Rename a PR group, change its description, archive it when the change has shipped, or bring it back.",
    perm: "review.run",
    writes: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    input: { group: GROUP, name: S("New name.", { maxLength: 120 }), description: S("New description.", { maxLength: 2000 }), archived: B("Archive (true) or bring back (false).") },
    required: ["group"],
    async run(ctx, a) {
      const patch: Record<string, unknown> = { id: need(a, "group") };
      if (a.name !== undefined) patch.name = str(a.name);
      if (a.description !== undefined) patch.description = str(a.description);
      if (typeof a.archived === "boolean") patch.archived = a.archived;
      return { group: detailOut(ctx, await ctx.call<PrGroupDetail>("prs.groups.update", patch, 120_000)) };
    },
  },
  {
    name: "add_to_pr_group",
    title: "Add PRs to a PR group",
    description: "Adds pull requests to a PR group (any state; ones already in it are skipped).",
    perm: "review.run",
    writes: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    input: { group: GROUP, prs: { ...A("owner/repo#123, group/project!12 or pull request links."), minItems: 1 } },
    required: ["group", "prs"],
    async run(ctx, a) {
      return { group: detailOut(ctx, await ctx.call<PrGroupDetail>("prs.groups.update", { id: need(a, "group"), add: refList(a.prs, "prs") }, 120_000)) };
    },
  },
  {
    name: "remove_from_pr_group",
    title: "Remove PRs from a PR group",
    description: "Takes pull requests out of a PR group. The PRs themselves don't change.",
    perm: "review.run",
    writes: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    input: { group: GROUP, prs: { ...A("owner/repo#123, group/project!12 or pull request links."), minItems: 1 } },
    required: ["group", "prs"],
    async run(ctx, a) {
      return { group: detailOut(ctx, await ctx.call<PrGroupDetail>("prs.groups.update", { id: need(a, "group"), remove: refList(a.prs, "prs") }, 120_000)) };
    },
  },
  {
    name: "delete_pr_group",
    title: "Delete a PR group",
    description: "Deletes a PR group for good and returns what it held. It can't be undone: archiving (update_pr_group) is usually better. The PRs themselves don't change.",
    perm: "review.run",
    writes: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    input: { group: GROUP },
    required: ["group"],
    async run(ctx, a) {
      return await ctx.call("prs.groups.delete", { id: need(a, "group") });
    },
  },
  {
    name: "suggest_pr_groups",
    title: "Suggest PR groups",
    description: "Open PRs in different repositories that share a branch name or a ticket key like ABC-123 and are in no PR group yet: likely groups to create.",
    perm: "review.view",
    writes: false,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    input: {},
    async run(ctx) {
      const r = await ctx.call<{ suggestions: { key: string; why: string; name: string; prs: PrView[] }[] }>("prs.groups.suggestions", {}, 120_000);
      return { suggestions: r.suggestions.map((s) => ({ name: s.name, why: s.why === "ticket" ? "same ticket key" : "same branch name", prs: s.prs.map((p) => ({ ref: p.ref, title: p.title, next_step: p.next })) })) };
    },
  },
];
