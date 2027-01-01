// Made-up data for acting as yourself, approval rules and enforcing them on GitHub.
import { members, teams } from "../data";

/** The signed-in person's account on the git host. */
export const me = { login: "maya-chen", initials: "MC" };

export type Verdict = "comment" | "approve" | "changes";

/** One of corev's own approval rules, as it stands on a pull request. */
export interface RuleProgress {
  name: string;
  have: number;
  need: number;
  /** Who can approve: "anyone who can write", or a team or people by name. */
  from: string;
  approved: { login: string; initials: string }[];
  /** Approvals that don't count, and why. */
  ignored?: string;
}

export const progress = (approvedByMe: boolean): RuleProgress[] => [
  {
    name: "Platform code",
    have: approvedByMe ? 2 : 1,
    need: 2,
    from: "Platform",
    approved: [{ login: "arjun", initials: "AM" }, ...(approvedByMe ? [me] : [])],
    ignored: "@ana approved an older commit, so it doesn't count.",
  },
];

// ---------------------------------------------------------------- rules

export type Who = { kind: "anyone" } | { kind: "set"; teams: string[]; people: string[] };
export type Layer = "org" | "team" | "repo";

export interface ApprovalRule {
  id: string;
  name: string;
  layer: Layer;
  scope: string;
  need: number;
  who: Who;
  branches: string;
  /** Empty: every file. */
  paths: string[];
  /** New commits drop earlier approvals. */
  fresh: boolean;
  /** The author's own approval counts. */
  author: boolean;
  on: boolean;
  /** Repositories it applies to. */
  repos: number;
  openPrs: number;
  by: string;
}

export const rules: ApprovalRule[] = [
  { id: "r1", name: "Every change", layer: "org", scope: "Acme Inc.", need: 1, who: { kind: "anyone" }, branches: "main", paths: [], fresh: true, author: false, on: true, repos: 9, openPrs: 14, by: "Maya Chen" },
  { id: "r2", name: "Payments code", layer: "team", scope: "Payments", need: 2, who: { kind: "set", teams: ["payments"], people: [] }, branches: "main", paths: [], fresh: true, author: false, on: true, repos: 2, openPrs: 5, by: "Arjun Mehta" },
  { id: "r3", name: "Database changes", layer: "org", scope: "Acme Inc.", need: 1, who: { kind: "set", teams: [], people: ["u2", "u3", "u6"] }, branches: "main, release/*", paths: ["**/migrations/**", "**/*.sql"], fresh: true, author: false, on: true, repos: 9, openPrs: 1, by: "Maya Chen" },
  { id: "r4", name: "Design review", layer: "repo", scope: "acme/web", need: 1, who: { kind: "set", teams: ["web"], people: ["u7"] }, branches: "main", paths: ["src/components/**"], fresh: false, author: false, on: false, repos: 1, openPrs: 0, by: "Liam O'Brien" },
];

export const personOf = (id: string) => members.find((m) => m.id === id)!;
export const teamOf = (id: string) => teams.find((t) => t.id === id)!;

/** "2 of Payments", "1 of 3 people", "1 from anyone who can write" */
export function whoText(r: Pick<ApprovalRule, "need" | "who">): string {
  if (r.who.kind === "anyone") return `${r.need} from anyone who can write`;
  const names = r.who.teams.map((t) => teamOf(t).name);
  const n = r.who.people.length;
  const people = n ? (n === 1 ? personOf(r.who.people[0]!).name : `${n} people`) : "";
  return `${r.need} from ${[...names, people].filter(Boolean).join(" or ")}`;
}

// ---------------------------------------------------------------- enforcing on the host

export type Enforced = "on" | "off" | "changed" | "permission" | "unsupported";

export interface EnforcedRepo {
  name: string;
  host: "github" | "gitlab";
  state: Enforced;
  rules: string[];
  /** What changed on the host, or what is missing. */
  note?: string;
  /** Rules on the host that corev didn't make and never touches. */
  others: number;
}

export const enforced: EnforcedRepo[] = [
  { name: "acme/payments", host: "github", state: "on", rules: ["Every change", "Payments code", "Database changes"], others: 1 },
  { name: "acme/ledger", host: "github", state: "changed", rules: ["Every change", "Payments code", "Database changes"], note: "corev's ruleset was turned off on GitHub", others: 0 },
  { name: "acme/web", host: "github", state: "off", rules: ["Every change", "Database changes"], others: 2 },
  { name: "acme/design-system", host: "github", state: "off", rules: ["Every change", "Database changes"], others: 0 },
  { name: "acme/infra", host: "github", state: "permission", rules: ["Every change", "Database changes"], note: "An owner of the GitHub org has to accept the new permission", others: 0 },
  { name: "platform/gateway", host: "gitlab", state: "unsupported", rules: ["Every change", "Database changes"], note: "GitHub only for now", others: 0 },
];
