import type { IssueKind } from "../../shared/issues";
import { githubIssues, gitlabIssues } from "./github";
import { jira } from "./jira";
import { linear } from "./linear";
import type { IssueDriver } from "./types";

// Issue trackers: Jira (Cloud and Data Center), Linear, GitHub Issues, GitLab Issues.
// Each turns review findings into tickets (file.ts), by hand or by rules (rules.ts).

export const ISSUE_DRIVERS: IssueDriver[] = [jira, linear, githubIssues, gitlabIssues];

export const issueDriver = (kind: string): IssueDriver | undefined => ISSUE_DRIVERS.find((d) => d.kind === (kind as IssueKind));

export type { IssueDriver } from "./types";
