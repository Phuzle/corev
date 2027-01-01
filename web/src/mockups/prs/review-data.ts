// Made-up reviews for the review panel: who reviewed, what the host still asks for, corev's runs, threads.
import { type HostId, hostMeta, type Severity } from "../data";
import { type PR, prs, type Reviewer } from "../prs-data";

export interface PanelReviewer extends Reviewer {
  /** The host's rule names this person. */
  required?: boolean;
  /** Approved, then new commits came. */
  stale?: boolean;
}

export interface Rule {
  state: "met" | "needs" | "blocked" | "unknown";
  text: string;
  /** Where the host keeps this rule. */
  source: string;
}

export interface CorevRun {
  n: number;
  when: string;
  commit: string;
  state: "done" | "running" | "failed";
  findings: Partial<Record<Severity, number>>;
  /** A run one person started for themselves. Nobody else sees it until they post it. */
  private?: boolean;
}

export interface Thread {
  id: string;
  /** "corev" for corev's own comments. */
  author: string;
  initials?: string;
  file: string;
  line: number;
  text: string;
  resolved: boolean;
  /** Replies written in this mockup. */
  replies?: string[];
}

export interface PrReview {
  host: HostId;
  reviewers: PanelReviewer[];
  rules: Rule[];
  runs: CorevRun[];
  threads: Thread[];
  /** False when the host doesn't say which threads are resolved. */
  knowsResolved: boolean;
}

const sources: Partial<Record<HostId, string>> = {
  github: "From GitHub's branch rules. GitHub says if a review is still required, not how many.",
  gitlab: "From GitLab's approval rules.",
  azure: "From the branch policies in Azure DevOps.",
  gitea: "From Gitea's branch protection.",
  bitbucket: "From Bitbucket's merge checks.",
};
const rule = (host: HostId, state: Rule["state"], text: string): Rule => ({ state, text, source: sources[host] ?? "" });

function rulesFor(pr: PR): Rule[] {
  const { host, review } = pr;
  const name = hostMeta[host].name;
  const waiting = pr.reviewers.filter((r) => r.state !== "approved");
  if (pr.state !== "open") return [];
  if (review === "changes") return [rule(host, "blocked", "Changes requested")];
  if (host === "azure") {
    if (review === "approved") return [rule(host, "met", "Required reviewers approved")];
    return [rule(host, "needs", waiting.length ? `Waiting for ${waiting.length} required ${waiting.length === 1 ? "reviewer" : "reviewers"}` : "A required reviewer is missing")];
  }
  if (host === "bitbucket") return [rule(host, "unknown", `${name} doesn't say which merge checks apply`)];
  if (review === "approved") return [rule(host, "met", host === "gitea" ? "2 of 2 approvals" : "Approved")];
  if (review === "none") return [rule(host, "unknown", "No review rule on this branch")];
  if (host === "gitlab") return [rule(host, "needs", "1 more approval needed")];
  if (host === "gitea") return [rule(host, "needs", `${pr.reviewers.length - waiting.length} of 2 approvals`)];
  return [rule(host, "needs", "A review is still required")];
}

const notes: Omit<Thread, "id" | "resolved" | "author" | "initials">[] = [
  { file: "src/webhooks/retry.ts", line: 42, text: "This retries on 4xx too, so a bad request is sent six times." },
  { file: "src/webhooks/sign.ts", line: 18, text: "Compare the signature in constant time." },
  { file: "src/jobs/digest.ts", line: 97, text: "What happens when the queue is empty here?" },
  { file: "README.md", line: 12, text: "The new setting isn't in the docs yet." },
  { file: "src/webhooks/retry.test.ts", line: 8, text: "Could this cover the timeout case as well?" },
  { file: "src/api/events.ts", line: 131, text: "Nit: this name says the opposite of what it does." },
];

/** The panel's data for any pull request of the mockups. */
export function reviewFor(pr: PR): PrReview {
  const reviewers: PanelReviewer[] = pr.reviewers.map((r) => ({ ...r, required: pr.host === "azure" }));
  const knowsResolved = pr.threads !== null;
  const open = pr.threads ?? 2;
  const total = Math.min(notes.length, open + (knowsResolved ? 2 : 0));
  const people = reviewers.filter((r) => r.state !== "requested");
  const threads = notes.slice(0, total).map((n, i): Thread => {
    const person = people.length && i % 2 ? people[i % people.length] : undefined;
    return { ...n, id: `${pr.id}-${i}`, author: person?.login ?? "corev", initials: person?.initials, resolved: knowsResolved && i >= open };
  });
  const found = pr.corev?.findings ?? 0;
  const split = (n: number): CorevRun["findings"] => (n ? { major: 1, ...(n > 1 ? { minor: n - 1 } : {}) } : {});
  const runs: CorevRun[] = pr.corev
    ? [
        { n: 2, when: pr.corev.state === "running" ? "now" : (pr.corev.when ?? "1 h ago"), commit: "9f3c1ab", state: pr.corev.state === "reviewed" ? "done" : "running", findings: split(found) },
        { n: 1, when: "yesterday", commit: "41d07e2", state: "done", findings: { critical: 1, ...split(found) } },
      ]
    : [];
  return { host: pr.host, reviewers, rules: rulesFor(pr), runs, threads: pr.corev || people.length ? threads : [], knowsResolved };
}

const pick = (host: HostId): PR => ({ ...prs.find((p) => p.host === host)!, state: "open", author: "sam", mine: false });
const person = (login: string, initials: string, state: Reviewer["state"], more: Partial<PanelReviewer> = {}): PanelReviewer => ({ login, initials, state, ...more });

/** One pull request per host for the panel's own screen, busy enough to show every part. */
export function samplePr(host: HostId, mood: "normal" | "approved" | "empty"): { pr: PR; review: PrReview } {
  const base = pick(host);
  if (mood === "empty") {
    const pr: PR = { ...base, reviewers: [], corev: undefined, review: "required", next: "wait-review" };
    return { pr, review: { ...reviewFor(pr), threads: [] } };
  }
  const reviewers = [person("ana", "AR", "approved", { stale: mood === "normal" }), person("lee", "LW", mood === "approved" ? "approved" : host === "gitlab" ? "requested" : "changes"), person("mira", "MK", mood === "approved" ? "commented" : "requested")];
  const changes = mood === "normal" && host === "github";
  const pr: PR = {
    ...base,
    reviewers,
    review: mood === "approved" ? "approved" : changes ? "changes" : "required",
    next: mood === "approved" ? "ready" : changes ? "address-changes" : "wait-review",
    threads: host === "gitea" || host === "bitbucket" ? null : mood === "approved" ? 0 : 3,
    corev: { state: "reviewed", findings: mood === "approved" ? 0 : 3, when: "2 h ago" },
  };
  const review = reviewFor(pr);
  review.reviewers = reviewers.map((r) => ({ ...r, required: host === "azure" && r.login !== "mira" }));
  if (host === "azure" && mood === "normal") review.rules = [rule(host, "needs", "Waiting for 1 required reviewer")];
  if (host === "github" && mood === "normal") review.rules = [rule(host, "blocked", "Changes requested")];
  return { pr, review };
}
