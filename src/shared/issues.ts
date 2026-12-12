// Issue trackers (plan §7) as the API and the web app see them: Jira, Linear, GitHub
// Issues and GitLab Issues turn review findings into tickets linked back to the review.
// Server side: src/integrations/issues/. Self-contained: no runtime imports.

export type IssueKind = "jira" | "linear" | "github_issues" | "gitlab_issues";
export const ISSUE_KINDS: readonly IssueKind[] = ["jira", "linear", "github_issues", "gitlab_issues"];
export const isIssueKind = (k: unknown): k is IssueKind => typeof k === "string" && (ISSUE_KINDS as readonly string[]).includes(k);

export type IssueSeverity = "critical" | "major" | "minor" | "nit";
export const ISSUE_SEVERITIES: readonly IssueSeverity[] = ["critical", "major", "minor", "nit"];

/** Automatic filing when a review finishes: findings that match go to this tracker. */
export interface IssueRule {
  id: string;
  name: string;
  enabled: boolean;
  /** This severity and above. */
  min_severity: IssueSeverity;
  /** Empty: any category. */
  categories: string[];
  /** "acme/*", "github:acme/api", "group/**"; empty: any repo. */
  repos: string[];
  /** One issue per finding, or one issue (a checklist) per review. */
  mode: "each" | "one";
  /** Where this rule files, instead of the integration's default (Jira project key, Linear team id, owner/repo, group/project). */
  target?: string;
}

/** Settings every tracker shares (inside IntegrationRecord.config). */
export interface IssueConfigBase {
  /** Labels on every issue (Jira, Linear label names, GitHub, GitLab). */
  labels?: string[];
  /** Severity → the tracker's priority (Jira priority name, Linear 0–4) or a label (GitHub, GitLab). Empty: not set. */
  severity_map?: Partial<Record<IssueSeverity, string | number>>;
  /** Add the code lines around the finding (default true). */
  include_snippet?: boolean;
  rules?: IssueRule[];
}

export interface JiraConfig extends IssueConfigBase {
  deployment: "cloud" | "datacenter";
  /** https://acme.atlassian.net, or the Data Center base URL. */
  url: string;
  /** Cloud: the Atlassian account email that owns the API token. */
  email?: string;
  project: string;
  issue_type: string;
  components?: string[];
}

export interface LinearConfig extends IssueConfigBase {
  team_id: string;
  /** For display: "ENG". */
  team_key?: string;
  project_id?: string;
}

export interface GitHubIssuesConfig extends IssueConfigBase {
  /** "reviewed": the repo of the review; "repo": always `repo`. */
  target: "reviewed" | "repo";
  repo?: string;
  assignees?: string[];
}

export interface GitLabIssuesConfig extends IssueConfigBase {
  target: "reviewed" | "project";
  /** "group/sub/project". */
  project?: string;
  assignee_ids?: number[];
}

/** What GET /api/w/:ws/issues/trackers lists for people who file issues (no secrets, no rules). */
export interface IssueTracker {
  id: string;
  kind: IssueKind;
  name: string;
  /** Where it files by default: "Jira SEC", "Linear ENG", "the reviewed repo", "acme/tracker". */
  target: string;
  /** The last test's or filing's outcome. */
  status: "connected" | "connecting" | "error" | "off";
}

/** One finding's issue. */
export interface IssueLink {
  review_id: string;
  finding_id: string;
  integration: string;
  kind: IssueKind | null;
  key: string;
  url: string;
  created_at: number;
  created_by: string | null;
  /** The rule that filed it, when one did. */
  rule?: string;
  /** Several findings filed as one issue share it. */
  grouped?: boolean;
}

/** POST /reviews/:id/issues/preview: what filing would send, without sending it. */
export interface IssuePreview {
  tracker: { id: string; kind: string; name: string };
  /** One per issue that would be filed. `body` is Markdown (Jira gets the same content as ADF or wiki markup). */
  issues: { title: string; body: string; target: string; findings: string[] }[];
  /** Findings that already have an issue in this tracker: filing returns their link. */
  existing: IssueLink[];
}

/** POST /reviews/:id/issues */
export interface IssueFileResult {
  filed: { key: string; url: string; findings: string[] }[];
  existing: IssueLink[];
  failed: { findings: string[]; error: string }[];
}

/** GET /integrations/issues/:id/options?what=… — choices for the setup form, read with the saved credentials. */
export interface IssueOption {
  id: string;
  name: string;
  detail?: string;
}

/** Default severity → priority per tracker. */
export const DEFAULT_SEVERITY_MAP: Record<IssueKind, Partial<Record<IssueSeverity, string | number>>> = {
  jira: { critical: "Highest", major: "High", minor: "Medium", nit: "Low" },
  linear: { critical: 1, major: 2, minor: 3, nit: 4 },
  github_issues: {},
  gitlab_issues: {},
};
