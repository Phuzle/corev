import type { Workspace } from "../config";
import { broken, cannot, count, type HostPanel, type HostReviewer, type HostThread, LIMITS, listOf, ok, oneLine, part, rulesOf } from "../prs/panel";
import type { PanelRules, PanelPart, PrInfo } from "../shared/prs";
import { api, forRef, glPaged } from "./gitlab";

// GitLab for the review panel: approvals, reviewers and discussions, three requests plus one
// for every further 100 discussions up to the limit. Read only.

const SOURCE = "From GitLab's approval rules.";
/** GitLab's state of a reviewer. The others (unreviewed, review_started, unapproved) still owe one. */
const STATE: Record<string, HostReviewer["state"]> = { approved: "approved", requested_changes: "changes", reviewed: "commented" };

export async function gitlabPanel(w: Workspace, pr: PrInfo): Promise<HostPanel> {
  const { ws, p } = forRef(w, pr.ref);
  // An answer or its error: both parts below read the approvals, and each fails on its own.
  const settle = (x: Promise<any>) => x.then((value) => ({ value }) as { value?: any; error?: unknown }, (error: unknown) => ({ error }) as { value?: any; error?: unknown });
  const approvals = settle(api(ws, "GET", `${p}/approvals`));
  const [people, rules, threads] = await Promise.all([
    part(async () => {
      const [a, r] = await Promise.all([approvals, settle(api(ws, "GET", `${p}/reviewers`))]);
      if (a.error && r.error) return broken(r.error);
      const by = new Map<string, HostReviewer>();
      // Without one of the two answers, what the PR page read a moment ago fills in.
      if (a.error || r.error) for (const v of pr.review.reviewers) by.set(v.login, { login: v.login, state: v.state });
      for (const v of r.value ?? []) if (v?.user?.username) by.set(v.user.username, { login: v.user.username, state: STATE[v.state] ?? "requested" });
      for (const v of a.value?.approved_by ?? []) {
        const login = v?.user?.username;
        // Someone who approved and then asked for changes wants changes.
        if (login && by.get(login)?.state !== "changes") by.set(login, { login, state: "approved" });
      }
      return ok(listOf([...by.values()], r.error ? { note: "GitLab didn't say who asked for changes or only commented." } : {}));
    }),
    part(async () => {
      if (pr.state !== "open") return rulesOf(SOURCE, []);
      const a = await approvals;
      return a.error ? broken(a.error) : rulesFor(pr, a.value);
    }),
    part(async () => {
      const { rows, more } = await glPaged(ws, `${p}/discussions?per_page=100`, LIMITS.threads / 100);
      return ok(listOf(threadsOf(pr, rows), more ? { total: null, cut: true } : {}));
    }),
  ]);
  return { people, rules, threads };
}

function rulesFor(pr: PrInfo, a: any): PanelPart<PanelRules> {
  const changes = pr.review.state === "changes" ? [{ state: "blocked" as const, text: "Changes requested" }] : [];
  const left = a?.approvals_left;
  const required = a?.approvals_required;
  if (typeof left !== "number") {
    if (changes.length) return rulesOf(SOURCE, changes);
    return cannot("This GitLab doesn't report approval rules. GitLab Community Edition has none.");
  }
  if (left > 0) {
    const names = ((a.approval_rules_left ?? []) as any[]).map((r) => oneLine(r?.name, 60)).filter(Boolean).slice(0, 5);
    return rulesOf(SOURCE, [...changes, { state: "needs", text: `${count(left, "more approval")} needed${names.length ? ` (${names.join(", ")})` : ""}` }]);
  }
  if (required === 0) return rulesOf(SOURCE, changes.length ? changes : [{ state: "none", text: "No approval rule on this branch" }]);
  return rulesOf(SOURCE, [...changes, { state: "met", text: typeof required === "number" ? `${required} of ${count(required, "approval")}` : "Approved" }]);
}

/** Discussions that can be resolved: plain notes, corev's summary and GitLab's own notes aren't threads. */
function threadsOf(pr: PrInfo, rows: any[]): HostThread[] {
  const out: HostThread[] = [];
  for (const d of rows) {
    const notes = ((d?.notes ?? []) as any[]).filter((n) => n?.resolvable && !n.system);
    const first = notes[0];
    if (!first) continue;
    out.push({
      id: String(d.id ?? first.id),
      author: first.author?.username ?? "",
      file: first.position?.new_path ?? first.position?.old_path ?? null,
      line: first.position?.new_line ?? first.position?.old_line ?? null,
      text: first.body ?? "",
      state: notes.every((n) => n.resolved) ? "resolved" : "open",
      url: pr.url && first.id ? `${pr.url}#note_${first.id}` : null,
    });
  }
  return out;
}
