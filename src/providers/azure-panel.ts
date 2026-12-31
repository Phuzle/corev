import { cannot, count, type HostPanel, type HostThread, hostOfUrl, listOf, ok, oneLine, part, rulesOf } from "../prs/panel";
import type { PanelPart, PanelRule, PanelRules, PrInfo } from "../shared/prs";
import { API, call, enc, prParts, prRef, SCOPE } from "./azure";
import type { Fetch, HostAccount } from "./host";

// Azure DevOps for the review panel. Reviewers and votes come with the PR; the branch
// policies and the threads take three requests (the policies are filed under the project's
// id, which only the PR itself gives). Read only.

const SOURCE = "From the branch policies in Azure DevOps.";
const POLICY = {
  approvers: "fa4e907d-c16b-4a4c-9dfa-4906e5d171dd",
  reviewers: "fd2167ab-b0be-447a-8ec8-39368250530e",
};

export async function azurePanel(acc: HostAccount, pr: PrInfo, f: Fetch): Promise<HostPanel> {
  const r = prRef(acc, pr.ref);
  const { coll, project, prBase, web } = prParts(acc, r);
  const what = `pull request ${r.ref}`;
  const [rules, threads] = await Promise.all([
    part(async () => {
      if (pr.state !== "open") return rulesOf(SOURCE, []);
      const full = await call(acc, f, `${prBase}?${API}`, { scope: SCOPE.read, what });
      const id = full?.repository?.project?.id;
      if (!id) return cannot("Azure DevOps didn't give the project's id, which its policies are filed under.");
      const artifact = enc(`vstfs:///CodeReview/CodeReviewId/${id}/${r.number}`);
      const got = await call(acc, f, `${coll}/${enc(project)}/_apis/policy/evaluations?artifactId=${artifact}&$top=100&${API}-preview.1`, { scope: SCOPE.read, what: `the policies of ${r.ref}` });
      return rulesFor(got?.value ?? [], pr);
    }),
    part(async () => ok(listOf(threadsOf((await call(acc, f, `${prBase}/threads?${API}`, { scope: SCOPE.read, what }))?.value ?? [], web)))),
  ]);
  return { people: ok(listOf(pr.review.reviewers)), rules, threads, link_hosts: hostOfUrl(web) };
}

const STATE: Record<string, PanelRule["state"]> = { approved: "met", queued: "needs", running: "needs", rejected: "blocked", broken: "unknown" };

/** The policies that block a merge, in Azure's own words except for the two about reviewers. */
function rulesFor(rows: any[], pr: PrInfo): PanelPart<PanelRules> {
  const items: PanelRule[] = [];
  for (const e of rows) {
    const c = e?.configuration;
    if (!c?.isBlocking || c.isEnabled === false || c.isDeleted || e.status === "notApplicable") continue;
    const state = STATE[e.status] ?? "unknown";
    const type = String(c.type?.id ?? "").toLowerCase();
    const min = Number(c.settings?.minimumApproverCount) || 0;
    const waiting = pr.review.reviewers.filter((v) => v.required && v.state !== "approved").length;
    let text = oneLine(c.settings?.displayName, 120) || oneLine(c.type?.displayName, 120) || "A policy without a name";
    if (type === POLICY.approvers && min) text = `At least ${count(min, "approval")}`;
    else if (type === POLICY.reviewers) text = state === "met" ? "Required reviewers approved" : waiting ? `Waiting for ${count(waiting, "required reviewer")}` : "A required reviewer hasn't approved";
    if (!items.some((x) => x.text === text && x.state === state)) items.push({ state, text });
  }
  return rulesOf(SOURCE, items.length ? items : [{ state: "none", text: "No branch policy on this branch" }]);
}

const OPEN = new Set<unknown>(["active", "pending", 1, 6]);
const RESOLVED = new Set<unknown>(["fixed", "wontFix", "closed", "byDesign", 2, 3, 4, 5]);

/** Threads people wrote. One with neither a status nor a file is a plain comment, like corev's summary. */
function threadsOf(rows: any[], web: string): HostThread[] {
  const out: HostThread[] = [];
  for (const t of rows) {
    if (!t?.id || t.isDeleted) continue;
    const c = ((t.comments ?? []) as any[]).find((x) => !x?.isDeleted && (x?.commentType === "text" || x?.commentType === 1));
    const at = t.threadContext;
    const state = OPEN.has(t.status) ? "open" : RESOLVED.has(t.status) ? "resolved" : "unknown";
    if (!c || (state === "unknown" && !at?.filePath)) continue;
    out.push({
      id: `${t.id}/${c.id ?? 1}`,
      author: c.author?.uniqueName ?? c.author?.displayName ?? "",
      file: typeof at?.filePath === "string" ? at.filePath.replace(/^\/+/, "") : null,
      line: at?.rightFileStart?.line ?? at?.leftFileStart?.line ?? null,
      text: c.content ?? "",
      state,
      url: `${web}?_a=overview&discussionId=${t.id}`,
    });
  }
  return out;
}
