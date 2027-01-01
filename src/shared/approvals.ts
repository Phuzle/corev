// Payload types of corev's own approval rules and of enforcing them on GitHub (Enterprise).
// Self-contained: no imports, so the web build can include it.

export type RuleLayer = "org" | "team" | "repo";

/** Whose approvals count: anyone who can write to the repo, or the active members of these teams and these people. */
export type RuleWho = { kind: "anyone" } | { kind: "set"; teams: string[]; people: string[] };

/** What a person writes: POST /approvals/rules, PUT /approvals/rules/:id */
export interface ApprovalRuleWrite {
  name: string;
  on: boolean;
  layer: RuleLayer;
  /** "" for the org, a team id, or a repo key ("github:acme/web"). */
  scope: string;
  need: number;
  who: RuleWho;
  /** Branch names; "*" stands for any text without a "/". */
  branches: string[];
  /** Applies only when one of these files changes. Empty: every pull request. */
  paths: string[];
  /** Only approvals of the latest commit count. */
  fresh: boolean;
  /** The author's own approval counts. GitHub never takes one, so it exists in corev only. */
  author: boolean;
}

export interface ApprovalRule extends ApprovalRuleWrite {
  id: string;
  by: string;
  updated_at: number;
}

export interface ApprovalRuleView extends ApprovalRule {
  /** The org's, team's or repo's name. */
  scope_name: string;
  /** Whose approval is asked for, in words: "Payments or Ana Silva". */
  from: string;
  /** Why the rule can't be met, or applies nowhere. */
  problem?: string;
}

export interface ApprovalRulesResponse {
  rules: ApprovalRuleView[];
  org: string;
  /** Members who may approve, and the teams they are in. */
  people: { id: string; name: string }[];
  teams: { id: string; name: string; members: string[]; /** Has repo patterns, so a rule can be for its repos. */ repos: boolean }[];
  repos: { key: string; name: string }[];
}

/** POST /approvals/rules/bulk */
export interface ApprovalRulesBulk {
  ids: string[];
  action: "on" | "off" | "delete";
}

/**
 * on: GitHub asks for corev's check. off: it doesn't. changed: GitHub's rules aren't what corev wrote,
 * or what corev's rules ask for now. permission: the app may not change rules there. unsupported: not GitHub.
 */
export type Enforced = "on" | "off" | "changed" | "permission" | "unsupported";

export interface EnforcedRepo {
  key: string;
  name: string;
  host: "github" | "gitlab" | "gitea" | "bitbucket" | "azure";
  state: Enforced;
  /** Names of the rules that apply there. */
  rules: string[];
  note?: string;
  /** Where to grant what is missing. */
  url?: string;
}

/** GET /approvals/enforce */
export interface EnforceResponse {
  /** none: the workspace reads GitHub without its own app. no_permission: no repo lets the app change rules. */
  app: "ok" | "none" | "no_permission";
  /** Where an owner grants it. */
  url: string | null;
  repos: EnforcedRepo[];
}

/** What corev would write on one repo. */
export interface EnforcePlan {
  key: string;
  name: string;
  /** Branch patterns your rules name. Each has a ruleset and a check of its own. */
  branches: string[];
  /** Of those: where corev adds its ruleset, and where it corrects the one it has. */
  add: string[];
  fix: string[];
  /** Patterns no rule names any more: corev deletes its ruleset. */
  drop: string[];
  /** Rulesets there that corev didn't make and doesn't touch. */
  others: number;
  /** Rules and checks other people added to corev's own rulesets, and people who may skip it: both stay. */
  kept: number;
  /** Open pull requests that don't meet the rules now. */
  waiting: number;
}

/** POST /approvals/enforce/preview */
export interface EnforcePreview {
  plans: EnforcePlan[];
  /** Send back to apply exactly this. */
  hash: string;
}

/** POST /approvals/enforce/apply and /stop */
export interface EnforceResult {
  done: string[];
  /** lost (stop only): corev has no access there any more. Send `forget: true` to drop its record. */
  failed: { key: string; why: string; lost?: boolean }[];
}
