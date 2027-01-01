import { repoMatches } from "../../auth/rbac";
import { HttpError } from "../../exec";
import { wildcard } from "../../engine/skills";
import { ruleMatches } from "../../policy/never-send";
import type { ApprovalRule, ApprovalRuleWrite, RuleLayer, RuleWho } from "../../shared/approvals";
import { tenant } from "../../worker/context";
import { type People, namesOf } from "./people";

// corev's own approval rules (T-21): who has to approve a pull request before it merges. Kept in
// tenant.db; which rules apply and what counts is decided here and in count.ts, never by an agent.

const PREFIX = "approvals.rule:";
export const MAX_NEED = 6;
const MAX_RULES = 200;
const LAYERS: RuleLayer[] = ["org", "team", "repo"];

export const listRules = async (): Promise<ApprovalRule[]> => (await tenant().store.entries<ApprovalRule>(PREFIX)).map((e) => e.value).sort((a, b) => a.name.localeCompare(b.name));
export const getRule = (id: string) => tenant().store.get<ApprovalRule>(PREFIX + id);
export const putRule = (r: ApprovalRule) => tenant().store.set(PREFIX + r.id, r);
export const dropRule = (id: string) => tenant().store.delete(PREFIX + id);

// ---------------------------------------------------------------- where a rule applies

/**
 * A branch pattern as GitHub's rulesets read it too: case counts, and "*" stays within one part of the
 * name. Anything else GitHub gives a meaning to is refused when a rule is saved.
 */
export function branchMatches(pattern: string, branch: string): boolean {
  const [want, have] = [pattern.split("/"), branch.split("/")];
  return want.length === have.length && want.every((p, i) => wildcard([...p], [...have[i]!], "*", (a, b) => a === b));
}

/** Could this rule apply to some pull request of the repo? */
export function coversRepo(r: ApprovalRule, key: string, people: People): boolean {
  if (!r.on) return false;
  if (r.layer === "org") return true;
  if (r.layer === "repo") return r.scope.toLowerCase() === key.toLowerCase();
  return !!people.teams.find((t) => t.id === r.scope)?.repos.some((p) => repoMatches(p, key));
}

export const coversBranch = (r: ApprovalRule, base: string) => r.branches.some((b) => branchMatches(b, base));

/** `files` null: corev couldn't read all of them, so the rule applies. */
export const coversFiles = (r: ApprovalRule, files: string[] | null) => !r.paths.length || !files || files.some((f) => r.paths.some((p) => ruleMatches(p, f)));

// ---------------------------------------------------------------- writing

const strings = (v: unknown, what: string, max: number): string[] => {
  if (!Array.isArray(v)) throw new HttpError(400, `${what} is a list`);
  const out = [...new Set(v.map((x) => String(x).trim()).filter(Boolean))];
  if (out.length > max) throw new HttpError(400, `at most ${max} ${what}`);
  const long = out.find((x) => x.length > 200);
  if (long) throw new HttpError(400, `too long: ${long.slice(0, 60)}…`);
  return out;
};

function checkBranch(b: string) {
  if (/[\s~^:?[\]{}\\!]|\*\*|\.\.|\/\/|^\/|\/$|^refs\//.test(b) || /[\u0000-\u001f\u007f]/.test(b)) throw new HttpError(400, `"${b}" isn't a branch name: write it like main or release/* (a * stands for any text without a /)`);
}

/** Checks what a person wrote. `repos`: the keys a rule may name. */
export function readRule(b: Record<string, unknown>, people: People, repos: Set<string>): ApprovalRuleWrite {
  const name = String(b.name ?? "").trim().slice(0, 80);
  if (!name) throw new HttpError(400, "give the rule a name");
  const layer = b.layer as RuleLayer;
  if (!LAYERS.includes(layer)) throw new HttpError(400, "layer is org, team or repo");
  const scope = layer === "org" ? "" : String(b.scope ?? "");
  if (layer === "team") {
    const t = people.teams.find((x) => x.id === scope);
    if (!t) throw new HttpError(400, "pick a team");
    if (!t.repos.length) throw new HttpError(400, `${t.name} has no repositories of its own: give the team some first, or make the rule for a repository`);
  }
  if (layer === "repo" && !repos.has(scope)) throw new HttpError(400, "pick a repository that corev reads");
  const need = Number(b.need);
  if (!Number.isInteger(need) || need < 1 || need > MAX_NEED) throw new HttpError(400, `approvals needed is 1 to ${MAX_NEED}`);
  const raw = (b.who ?? {}) as Partial<Extract<RuleWho, { kind: "set" }>> & { kind?: string };
  let who: RuleWho = { kind: "anyone" };
  if (raw.kind === "set") {
    who = { kind: "set", teams: strings(raw.teams, "teams", 50), people: strings(raw.people, "people", 200) };
    if (who.teams.some((t) => !people.teams.some((x) => x.id === t))) throw new HttpError(400, "one of these teams doesn't exist any more");
    if (who.people.some((p) => !people.people.some((x) => x.id === p))) throw new HttpError(400, "one of these people can't approve any more: they left, are suspended, or are viewers");
    const can = askedOf(who, people)!.size;
    if (!can) throw new HttpError(400, "pick at least one person or team");
    if (can < need) throw new HttpError(400, `only ${can} can approve, so ${need} can never be reached`);
  } else if (raw.kind !== "anyone") throw new HttpError(400, "who is anyone, or chosen teams and people");
  const branches = strings(b.branches, "branches", 20);
  if (!branches.length) throw new HttpError(400, "name at least one branch");
  branches.forEach(checkBranch);
  const paths = strings(b.paths ?? [], "file patterns", 50);
  for (const p of paths) {
    if (p.startsWith("!")) throw new HttpError(400, `"${p}": a pattern can't leave files out`);
    try {
      ruleMatches(p, "a/b.ts");
    } catch {
      throw new HttpError(400, `corev can't read the file pattern "${p}"`);
    }
  }
  return { name, on: b.on !== false, layer, scope, need, who, branches, paths, fresh: b.fresh !== false, author: b.author === true };
}

/** The members whose approval a rule asks for; null: anyone who can write to the repo. */
export function askedOf(who: RuleWho, people: People): Set<string> | null {
  if (who.kind === "anyone") return null;
  const can = new Set(people.people.map((p) => p.id));
  const out = [...who.people, ...who.teams.flatMap((t) => people.teams.find((x) => x.id === t)?.members ?? [])];
  return new Set(out.filter((id) => can.has(id)));
}

/** Why a rule that is on can't work as it is, or undefined. Such a rule still holds merges back. */
export function problemOf(r: ApprovalRule, people: People): string | undefined {
  if (r.layer === "team") {
    const t = people.teams.find((x) => x.id === r.scope);
    if (!t) return "Its team was deleted, so it applies nowhere";
    if (!t.repos.length) return `${t.name} has no repositories of its own now, so it applies nowhere`;
  }
  const can = askedOf(r.who, people);
  if (can && can.size < r.need) return can.size ? `Only ${can.size} of them can still approve, so ${r.need} can't be reached` : "Nobody it asks for can approve any more";
  return undefined;
}

export const fromText = (who: RuleWho, people: People): string => (who.kind === "anyone" ? "anyone who can write" : namesOf(who, people));

export { MAX_RULES };
