import { cannot, count, type HostPanel, type HostThread, hostOfUrl, listOf, ok, oneLine, part, rulesOf } from "../prs/panel";
import type { PanelPart, PanelRule, PanelRules, PrInfo } from "../shared/prs";
import { call, cloudRepo, dcRepoWeb, isDataCenter, nextPath, prPath, prRef, SCOPE } from "./bitbucket";
import type { Fetch, HostAccount, HostRef } from "./host";

// Bitbucket for the review panel. Reviewers come with the PR. Data Center says itself what
// holds a merge back; Cloud only lists the repository's merge checks, to admins, so corev
// matches them to the base branch. Threads are the comments on lines of the diff. Read only.

/** Pages of 100 comments (Data Center: activities) read. */
const PAGES = 3;

interface Threads {
  items: HostThread[];
  cut: boolean;
  /** Comments not resolved yet, those outside the diff too: Cloud's merge check counts them all. */
  open: number;
}

export async function bitbucketPanel(acc: HostAccount, pr: PrInfo, f: Fetch): Promise<HostPanel> {
  const r = prRef(acc, pr.ref);
  const dc = isDataCenter(acc);
  const reading = dc ? dcThreads(acc, r, f) : cloudThreads(acc, r, f);
  const [rules, threads] = await Promise.all([
    part(async () => {
      if (pr.state !== "open") return rulesOf("From Bitbucket's merge checks.", []);
      return dc ? dcRules(acc, r, f) : cloudRules(acc, r, pr, f, reading);
    }),
    part(async () => {
      const t = await reading;
      return ok(listOf(t.items, t.cut ? { total: null, cut: true } : {}));
    }),
  ]);
  return { people: ok(listOf(pr.review.reviewers)), rules, threads, link_hosts: hostOfUrl(acc.api_base) };
}

// ---------------------------------------------------------------- Data Center

async function dcRules(acc: HostAccount, r: HostRef, f: Fetch): Promise<PanelPart<PanelRules>> {
  const m = await call(acc, f, `${prPath(acc, r)}/merge`, { scope: SCOPE.dc.read, what: `pull request ${r.ref}` });
  if (typeof m?.canMerge !== "boolean") return cannot("This server doesn't say what its merge checks need.");
  const items: PanelRule[] = [];
  for (const v of m.vetoes ?? []) {
    const text = oneLine(v?.detailedMessage, 300) || oneLine(v?.summaryMessage, 300);
    if (text) items.push({ state: "needs", text });
  }
  if (m.conflicted) items.push({ state: "blocked", text: "Merge conflicts" });
  if (!items.length) items.push(m.canMerge ? { state: "met", text: "No merge check holds this back" } : { state: "unknown", text: "Bitbucket won't merge this yet and doesn't say why" });
  return rulesOf("From Bitbucket's merge checks, as they apply to the account corev uses.", items);
}

async function dcThreads(acc: HostAccount, r: HostRef, f: Fetch): Promise<Threads> {
  const items = new Map<string, HostThread>();
  let cut = false;
  // Newest first; a thread's first comment is the activity that added it.
  for (let start = 0, i = 0; ; i++) {
    const page = await call(acc, f, `${prPath(acc, r)}/activities?limit=100&start=${start}`, { scope: SCOPE.dc.read, what: `pull request ${r.ref}` });
    for (const a of page?.values ?? []) {
      const c = a?.comment;
      const at = a?.commentAnchor;
      if (a?.action !== "COMMENTED" || (a.commentAction && a.commentAction !== "ADDED") || !c?.id || !at?.path || items.has(String(c.id))) continue;
      items.set(String(c.id), {
        id: String(c.id),
        author: c.author?.slug ?? c.author?.name ?? "",
        file: at.path,
        line: at.line ?? null,
        text: c.text ?? "",
        state: typeof c.threadResolved === "boolean" ? (c.threadResolved ? "resolved" : "open") : c.state === "RESOLVED" ? "resolved" : "unknown",
        url: `${dcRepoWeb(acc, r.owner, r.repo)}/pull-requests/${r.number}/overview?commentId=${c.id}`,
      });
    }
    if (page?.isLastPage !== false || page?.nextPageStart == null) break;
    if (i + 1 >= PAGES) {
      cut = true;
      break;
    }
    start = page.nextPageStart;
  }
  const list = [...items.values()];
  return { items: list, cut, open: list.filter((t) => t.state !== "resolved").length };
}

// ---------------------------------------------------------------- Cloud

async function cloudThreads(acc: HostAccount, r: HostRef, f: Fetch): Promise<Threads> {
  const items: HostThread[] = [];
  let open = 0;
  let path: string | null = `${prPath(acc, r)}/comments?pagelen=100&sort=created_on`;
  for (let i = 0; path && i < PAGES; i++) {
    const page: any = await call(acc, f, path, { scope: SCOPE.cloud.read, what: `pull request ${r.ref}` });
    for (const c of page?.values ?? []) {
      if (!c?.id || c.parent || c.deleted || c.pending) continue;
      if (!c.resolution) open++;
      if (!c.inline?.path) continue;
      items.push({
        id: String(c.id),
        author: c.user?.nickname ?? c.user?.display_name ?? "",
        file: c.inline.path,
        line: c.inline.to ?? c.inline.from ?? null,
        text: c.content?.raw ?? "",
        state: c.resolution ? "resolved" : "open",
        url: c.links?.html?.href ?? null,
      });
    }
    path = nextPath(acc, page?.next);
  }
  return { items, cut: !!path, open };
}

/** `*` stands for any characters, as in Bitbucket's branch patterns. Linear, since patterns come from outside. */
export function branchMatches(pattern: string, branch: string): boolean {
  let p = 0;
  let b = 0;
  let star = -1;
  let from = 0;
  while (b < branch.length) {
    if (pattern[p] === "*") {
      star = p++;
      from = b;
    } else if (p < pattern.length && pattern[p] === branch[b]) {
      p++;
      b++;
    } else if (star >= 0) {
      p = star + 1;
      b = ++from;
    } else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

/** The kind of branch the repository's branching model gives `branch`: development, production, feature… */
function kindsOf(model: any, branch: string): Set<string> {
  const out = new Set<string>();
  for (const k of ["development", "production"]) if ((model?.[k]?.branch?.name ?? model?.[k]?.name) === branch) out.add(k);
  for (const t of model?.branch_types ?? []) if (typeof t?.prefix === "string" && t.prefix && branch.startsWith(t.prefix)) out.add(String(t.kind));
  return out;
}

async function cloudRules(acc: HostAccount, r: HostRef, pr: PrInfo, f: Fetch, reading: Promise<Threads>): Promise<PanelPart<PanelRules>> {
  // One page: a repository with more than 100 restrictions says its list was cut.
  const got = await call(acc, f, `${cloudRepo(r)}/branch-restrictions?pagelen=100`, { scope: SCOPE.cloud.admin, what: `the merge checks of ${r.owner}/${r.repo}` });
  const rows: any[] = got?.values ?? [];
  const check = (x: any) => /^require_|^enforce_merge_checks$/.test(String(x?.kind));
  let kinds = new Set<string>();
  if (rows.some((x) => check(x) && x.branch_match_kind === "branching_model")) {
    kinds = kindsOf(await call(acc, f, `${cloudRepo(r)}/branching-model`, { scope: SCOPE.cloud.src, what: `the branching model of ${r.owner}/${r.repo}` }), pr.base);
  }
  // Several patterns can match the branch: the highest number asked for each check counts.
  const need = new Map<string, number>();
  for (const x of rows) {
    if (!check(x)) continue;
    const on = x.branch_match_kind === "branching_model" ? kinds.has(String(x.branch_type)) : typeof x.pattern === "string" && branchMatches(x.pattern, pr.base);
    if (on) need.set(x.kind, Math.max(need.get(x.kind) ?? 0, Number(x.value) || 0));
  }
  const blocks = need.delete("enforce_merge_checks");
  const source = blocks ? "From Bitbucket's merge checks." : "From Bitbucket's merge checks. Here they warn before a merge and don't block it.";
  if (!need.size) return rulesOf(source, [{ state: "none", text: "No merge check on this branch" }]);

  const approvals = pr.review.reviewers.filter((v) => v.state === "approved").length;
  const changes = pr.review.reviewers.some((v) => v.state === "changes");
  const passed = pr.ci.checks.filter((c) => c.state === "passed").length;
  const items: PanelRule[] = [];
  for (const [kind, n] of need) {
    switch (kind) {
      case "require_approvals_to_merge":
        items.push({ state: approvals >= n ? "met" : "needs", text: `${approvals} of ${count(n, "approval")}` });
        break;
      case "require_default_reviewer_approvals_to_merge":
        items.push({ state: approvals < n ? "needs" : "unknown", text: `${count(n, "approval")} from default reviewers. corev can't tell who they are.` });
        break;
      case "require_review_group_approvals_to_merge":
        items.push({ state: approvals ? "unknown" : "needs", text: "Approvals from a review group. corev can't tell who is in it." });
        break;
      case "require_no_changes_requested":
        items.push(changes ? { state: "blocked", text: "Changes requested" } : { state: "met", text: "No changes requested" });
        break;
      case "require_passing_builds_to_merge":
        items.push({ state: pr.ci.state !== "failed" && pr.ci.state !== "running" && passed >= Math.max(1, n) ? "met" : "needs", text: n > 1 ? `${n} passing builds, none failing` : "Passing builds" });
        break;
      case "require_all_comments_resolved": {
        const t = await reading.catch(() => null);
        if (t?.open) items.push({ state: "needs", text: `All comments resolved: ${t.open}${t.cut ? " or more" : ""} left` });
        else items.push({ state: t && !t.cut ? "met" : "unknown", text: "All comments resolved" });
        break;
      }
      case "require_tasks_to_be_completed":
        items.push({ state: "unknown", text: "All tasks completed. corev doesn't read tasks." });
        break;
      case "require_commits_behind":
        items.push({ state: "unknown", text: `At most ${count(n, "commit")} behind ${pr.base}. corev doesn't count them.` });
        break;
      case "require_all_dependencies_merged":
        items.push({ state: "unknown", text: "Pull requests it depends on are merged. corev doesn't read those." });
        break;
      default:
        items.push({ state: "unknown", text: oneLine(kind.replace(/_/g, " "), 100) });
    }
  }
  return ok({ ...listOf(items), source, cut: !!got?.next });
}
