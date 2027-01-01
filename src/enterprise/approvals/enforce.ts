import { createHash } from "node:crypto";
import { getWorkspace, type GitHubApp, type Workspace } from "../../config";
import { HttpError } from "../../exec";
import { prRepos } from "../../prs/source";
import { appInstallations, appJwt, appReadToken, installationRepos, rest, webBase, withScopedToken } from "../../providers/github";
import { pool } from "../../providers/host";
import type { EnforcedRepo, EnforcePlan, EnforcePreview, EnforceResponse, EnforceResult } from "../../shared/approvals";
import { tenant } from "../../worker/context";
import { CONTEXT, dropEnforcement, type Enforcement, enforcementOf, enforcements, judge, nameOf, openPulls, refresh, saveEnforcement } from "./check";
import { type People, people } from "./people";
import { branchMatches, coversRepo, listRules } from "./rules";

// Makes GitHub hold a merge back until corev's check is green: one ruleset per repo, called "corev
// approvals", that requires the check from the workspace's own app. A green check belongs to a commit, not to
// a branch, so the ruleset also wants a pull request and refuses force pushes and deleting: otherwise a commit
// that is green elsewhere could be pushed straight in. corev shows what it will write, writes it only when an
// admin says so, and touches no other rule. The token that can do this is made for one repo and one change,
// then cancelled.

export const RULESET = "corev approvals";
const ADMIN = { administration: "write", metadata: "read" };
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The branches the rules cover in a repo, in a fixed order. */
async function branchesFor(key: string, who: People): Promise<{ names: string[]; branches: string[] }> {
  const rules = (await listRules()).filter((r) => coversRepo(r, key, who));
  return { names: rules.map((r) => r.name), branches: [...new Set(rules.flatMap((r) => r.branches))].sort() };
}

const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
const includesOf = (live: any): string[] => (live?.conditions?.ref_name?.include ?? []).map(String);
const refs = (branches: string[]) => branches.map((b) => `refs/heads/${b}`);

const CHECKS = "required_status_checks";
const PULL = "pull_request";
/** What keeps a commit from getting in without a pull request. */
const GUARDS = [
  { type: "deletion" },
  { type: "non_fast_forward" },
  {
    type: PULL,
    parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false },
  },
];
const checksOf = (rule: any): any[] => (rule?.type === CHECKS ? (rule.parameters?.required_status_checks ?? []) : []);
/** corev's check, from one of `apps`: today's, and the one corev wrote the ruleset with. */
const isOurs = (check: any, apps: number[]) => check?.context === CONTEXT && apps.includes(check.integration_id);
const hasOurs = (live: any, apps: number[]) => (live.rules ?? []).some((r: any) => checksOf(r).some((c) => isOurs(c, apps)));
/** Is a pull request rule stricter than corev's? Then someone changed it. */
const stricter = (p: any) =>
  !!p && (p.required_approving_review_count > 0 || Object.values(p).includes(true) || (p.required_reviewers ?? []).length > 0 || ((p.allowed_merge_methods ?? []).length > 0 && p.allowed_merge_methods.length < 3));

/** How many things in corev's ruleset are other people's: their rules, and their checks next to corev's. */
function theirs(live: any, apps: number[]): number {
  let n = 0;
  for (const r of live.rules ?? []) {
    if (r.type === CHECKS) n += checksOf(r).filter((c) => !isOurs(c, apps)).length;
    else if (!GUARDS.some((g) => g.type === r.type) || (r.type === PULL && stricter(r.parameters))) n++;
  }
  return n;
}

/** The rules as they should be: everything there stays, corev's check and guards are added where missing. */
function rulesWith(live: any | null, app: number, apps: number[]): any[] {
  const check = { context: CONTEXT, integration_id: app };
  const rules: any[] = live?.rules ?? [];
  const old = rules.filter((r) => r.type === CHECKS);
  const others = old.flatMap(checksOf).filter((c) => !isOurs(c, apps));
  return [
    ...rules.filter((r) => r.type !== CHECKS),
    ...GUARDS.filter((g) => !rules.some((r) => r.type === g.type)),
    { type: CHECKS, parameters: { strict_required_status_checks_policy: false, do_not_enforce_on_create: true, ...old[0]?.parameters, required_status_checks: [...others, check] } },
  ];
}

/** What is different on GitHub from what corev wrote there, or undefined. */
function drift(live: any, e: Enforcement): string | undefined {
  if (live.enforcement !== "active") return "corev's ruleset was turned off on GitHub";
  if (!hasOurs(live, [e.app])) return "corev's ruleset doesn't ask for its check any more";
  if (GUARDS.some((g) => !(live.rules ?? []).some((r: any) => r.type === g.type))) return "corev's ruleset lets people get around its check now";
  if (!same(includesOf(live), refs(e.branches)) || (live.conditions?.ref_name?.exclude ?? []).length) return "corev's ruleset covers other branches on GitHub";
  return undefined;
}

// ---------------------------------------------------------------- what is where

interface Installed {
  key: string;
  name: string;
  /** What the app's installation there is missing. */
  missing: boolean;
  url: string;
}

const mayEnforce = (p: Record<string, string> | undefined) => p?.administration === "write" && p.statuses === "write";

async function installed(w: Workspace): Promise<Installed[]> {
  const out: Installed[] = [];
  for (const i of await appInstallations(w)) {
    if (i.suspended_at) continue;
    const { repos } = await installationRepos(w, i.id, 10);
    for (const r of repos) out.push({ key: `github:${r.full_name}`, name: r.full_name, missing: !mayEnforce(i.permissions), url: i.html_url });
  }
  return out;
}

/** Where the app itself is given more permissions; its owner does that, then each installation accepts. */
async function permissionsUrl(w: Workspace, app: GitHubApp): Promise<{ asks: boolean; url: string }> {
  const me = await rest(w.github.host, appJwt(app), "GET", "/app");
  const at = me.owner?.type === "Organization" ? `/organizations/${encodeURIComponent(me.owner.login)}/settings/apps/` : "/settings/apps/";
  return { asks: mayEnforce(me.permissions), url: `${webBase(w.github.host)}${at}${encodeURIComponent(app.slug)}/permissions` };
}

export async function listEnforced(): Promise<EnforceResponse> {
  const w = await getWorkspace(tenant().id);
  const app = w.github.app;
  if (!app) return { app: "none", url: null, repos: [] };
  const [who, have, tracked, saved, perms] = await Promise.all([people(w), installed(w), prRepos(), enforcements(), permissionsUrl(w, app)]);
  const rows = new Map<string, Promise<EnforcedRepo>>();
  for (const e of saved) rows.set(e.key.toLowerCase(), state(w, e, who));
  for (const r of have) {
    const k = r.key.toLowerCase();
    if (rows.has(k)) continue;
    const { names } = await branchesFor(r.key, who);
    if (!names.length) continue;
    rows.set(
      k,
      Promise.resolve({
        key: r.key,
        name: r.name,
        host: "github",
        rules: names,
        ...(r.missing ? { state: "permission" as const, note: perms.asks ? "An owner there has to accept the app's new permissions" : "The app has to ask for the new permissions first", url: perms.asks ? r.url : perms.url } : { state: "off" as const }),
      }),
    );
  }
  for (const r of tracked) {
    if (r.host === "github" || rows.has(r.key.toLowerCase())) continue;
    const { names } = await branchesFor(r.key, who);
    if (names.length) rows.set(r.key.toLowerCase(), Promise.resolve({ key: r.key, name: r.repo, host: r.host, rules: names, state: "unsupported", note: "GitHub only for now" }));
  }
  const repos = (await Promise.all(rows.values())).sort((a, b) => a.name.localeCompare(b.name));
  const none = !have.some((r) => !r.missing) && !saved.length;
  return { app: none ? "no_permission" : "ok", url: none ? (perms.asks ? (have[0]?.url ?? perms.url) : perms.url) : null, repos };
}

async function state(w: Workspace, e: Enforcement, who: People): Promise<EnforcedRepo> {
  const [o, r] = nameOf(e.key);
  const { names, branches } = await branchesFor(e.key, who);
  const row = { key: e.key, name: `${o}/${r}`, host: "github" as const, rules: names };
  const changed = (note: string): EnforcedRepo => ({ ...row, state: "changed", note });
  if (e.app !== w.github.app?.id) return changed("Another GitHub App made corev's ruleset there");
  if (e.state === "turning_on" || !e.ruleset_id) return changed("corev stopped while it was turning this on");
  try {
    const live = await rest(w.github.host, await appReadToken(w, o, r), "GET", `/repos/${o}/${r}/rulesets/${e.ruleset_id}`);
    const why = drift(live, e);
    if (why) return changed(why);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return changed("corev's ruleset was deleted on GitHub");
    if (lostAccess(err)) return changed(`corev has no access there now: ${(err as Error).message}`);
    return { ...row, state: "on", note: `corev couldn't look at it on GitHub: ${(err as Error).message}` };
  }
  if (!names.length) return { ...row, state: "on", note: "No rule is on for it, so nothing waits" };
  if (!same(branches, e.branches)) return changed("Your rules cover other branches now");
  return { ...row, state: "on" };
}

// ---------------------------------------------------------------- planning and writing

interface Planned {
  plan: Omit<EnforcePlan, "waiting">;
  /** corev's ruleset as it is on GitHub now. */
  live: any | null;
}

/** corev's own ruleset there: the one it noted, or one it made before it lost the note. */
async function ownRuleset(host: string, token: string, at: string, apps: number[], noted: number | null): Promise<{ live: any | null; others: number; list: any[] }> {
  const list: any[] = await rest(host, token, "GET", `${at}/rulesets?includes_parents=true&per_page=100`);
  const here = list.filter((x) => x.source_type === "Repository");
  const found = here.find((x) => x.id === noted) ?? here.find((x) => x.name === RULESET);
  const live = found ? await rest(host, token, "GET", `${at}/rulesets/${found.id}`) : null;
  if (live && live.id !== noted && !hasOurs(live, apps)) throw new HttpError(409, `there is already a ruleset called "${RULESET}" that corev didn't make: rename it on GitHub first`);
  return { live, others: list.length - (found ? 1 : 0), list };
}

const appsOf = (w: Workspace, e: Enforcement | undefined) => [...new Set([w.github.app?.id, e?.app].filter((x): x is number => x !== undefined))];

/** Branches with GitHub's merge queue that `patterns` cover. The queue builds commits of its own, which never get corev's check. */
async function queued(host: string, token: string, at: string, patterns: string[], rulesets: any[]): Promise<string | undefined> {
  const main = String((await rest(host, token, "GET", at)).default_branch ?? "");
  const names = new Set([...patterns.filter((p) => !p.includes("*")), ...(patterns.some((p) => branchMatches(p, main)) ? [main] : [])]);
  for (const b of names) {
    const rules: any[] = await rest(host, token, "GET", `${at}/rules/branches/${encodeURIComponent(b)}?per_page=100`);
    if (rules.some((x) => x.type === "merge_queue")) return b;
  }
  if (!patterns.some((p) => p.includes("*"))) return undefined;
  // For the branches behind a pattern: what the rulesets with a queue name. One that names a pattern itself could be any of them.
  const full: any[] = await pool(rulesets.filter((x) => x.enforcement !== "disabled"), 6, (x) => rest(host, token, "GET", `${at}/rulesets/${x.id}`));
  for (const x of full) {
    if (!(x.rules ?? []).some((r: any) => r.type === "merge_queue")) continue;
    for (const ref of includesOf(x)) {
      const name = ref.replace(/^refs\/heads\//, "");
      if (ref === "~ALL" || /[*?[]/.test(name) || patterns.some((p) => branchMatches(p, name))) return ref === "~ALL" ? "every branch" : name;
    }
  }
  return undefined;
}

async function planFor(w: Workspace, token: string, key: string, who: People): Promise<Planned> {
  const [o, r] = nameOf(key);
  const at = `/repos/${o}/${r}`;
  const { branches } = await branchesFor(key, who);
  if (!branches.length) throw new HttpError(409, "no approval rule is on for this repository");
  const e = await enforcementOf(key);
  const apps = appsOf(w, e);
  const { live, others, list } = await ownRuleset(w.github.host, token, at, apps, e?.ruleset_id ?? null);
  const queue = await queued(w.github.host, token, at, branches, list);
  if (queue) throw new HttpError(409, `${queue} uses GitHub's merge queue, which corev's check doesn't work with yet`);
  const kept = live ? theirs(live, apps) + (live.bypass_actors ?? []).length : 0;
  return { plan: { key, name: `${o}/${r}`, action: live ? "update" : "create", branches, others, kept }, live };
}

const hashOf = (plans: Planned[]) =>
  createHash("sha256")
    .update(JSON.stringify(plans.map((p) => [p.plan, p.live && [p.live.id, p.live.updated_at, p.live.enforcement, includesOf(p.live)]])))
    .digest("hex");

const inAdmin = <T>(w: Workspace, key: string, fn: (token: string) => Promise<T>) =>
  withScopedToken(w, ...nameOf(key), ADMIN, fn).catch((e) => {
    if (e instanceof HttpError && e.status === 422) throw new HttpError(403, "the GitHub App may not change this repository's rules: an owner has to accept its new permissions");
    throw e;
  });

async function keysOf(v: unknown, w: Workspace): Promise<string[]> {
  if (!w.github.app) throw new HttpError(409, "this needs a GitHub App of the workspace's own: create one in Git hosts");
  const keys = Array.isArray(v) ? [...new Set(v.map(String))] : [];
  if (!keys.length || keys.length > 50) throw new HttpError(400, "pick 1 to 50 repositories");
  for (const k of keys) if (!/^github:[\w.-]+\/[\w.-]+$/.test(k) || k.slice(7).split("/").some((x) => /^\.+$/.test(x))) throw new HttpError(400, `not a GitHub repository: ${k.slice(0, 100)}`);
  return keys;
}

export async function previewEnforce(v: unknown): Promise<EnforcePreview> {
  const w = await getWorkspace(tenant().id);
  const keys = await keysOf(v, w);
  const who = await people(w, true);
  const named = (key: string) => (e: unknown) => {
    if (e instanceof HttpError && keys.length > 1) throw new HttpError(e.status, `${nameOf(key).join("/")}: ${e.message}`);
    throw e;
  };
  const plans = await pool(keys, 4, (key) => inAdmin(w, key, (t) => planFor(w, t, key, who)).catch(named(key)));
  const waiting = await pool(plans, 2, async ({ plan }) => {
    const { verdicts, failed } = await judge(w, await openPulls(w, plan.key), plan.branches);
    return [...verdicts.values()].filter((x) => x.state !== "success").length + failed.length;
  });
  return { plans: plans.map((p, i) => ({ ...p.plan, waiting: waiting[i]! })), hash: hashOf(plans) };
}

/** Writes what previewEnforce showed. Refuses when GitHub or the rules changed since. */
export async function applyEnforce(v: unknown, hash: string, by: string): Promise<EnforceResult> {
  const w = await getWorkspace(tenant().id);
  const keys = await keysOf(v, w);
  const who = await people(w, true);
  const plans = await pool(keys, 4, (key) => inAdmin(w, key, (t) => planFor(w, t, key, who)));
  if (hashOf(plans) !== hash) throw new HttpError(412, "the rules changed since you looked: look again before you write them");
  const out: EnforceResult = { done: [], failed: [] };
  for (const p of plans) {
    try {
      await write(w, p, by);
      out.done.push(p.plan.key);
    } catch (e) {
      out.failed.push({ key: p.plan.key, why: (e as Error).message });
    }
  }
  return out;
}

async function write(w: Workspace, { plan, live }: Planned, by: string) {
  const app = w.github.app!.id;
  const [o, r] = nameOf(plan.key);
  const before = await enforcementOf(plan.key);
  // Noted first: if corev stops halfway, the page says so, and the check is already being kept.
  const note: Enforcement = { key: plan.key, state: "turning_on", ruleset_id: live?.id ?? null, app, branches: plan.branches, by, at: Date.now() };
  await saveEnforcement(note);
  const undo = async () => (before ? saveEnforcement(before) : dropEnforcement(plan.key));
  // The check goes up before GitHub asks for it, so what is approved already doesn't wait.
  const failed = await refresh(plan.key).catch(async (e) => {
    await undo();
    throw e;
  });
  if (failed.length) {
    await undo();
    throw new HttpError(502, `corev couldn't set its check on ${many(failed.length, "open pull request")}, so nothing was written`);
  }
  const body = {
    name: live?.name ?? RULESET,
    target: "branch",
    enforcement: "active",
    bypass_actors: live?.bypass_actors ?? [],
    conditions: { ...live?.conditions, ref_name: { include: refs(plan.branches), exclude: [] } },
    rules: rulesWith(live, app, appsOf(w, before)),
  };
  const at = `/repos/${o}/${r}/rulesets`;
  const saved = await inAdmin(w, plan.key, async (t) => {
    // Setting the check can take a while: what someone wrote there meanwhile isn't overwritten.
    if (live && (await rest(w.github.host, t, "GET", `${at}/${live.id}`)).updated_at !== live.updated_at) throw new HttpError(412, "someone changed corev's ruleset on GitHub meanwhile: look again before you write it");
    return rest(w.github.host, t, live ? "PUT" : "POST", live ? `${at}/${live.id}` : at, { body });
  }).catch(async (e) => {
    // No answer (502): it may be there. The note stays, and the page offers to put it right.
    if (e instanceof HttpError && e.status !== 502) await undo();
    throw e;
  });
  await saveEnforcement({ ...note, state: "on", ruleset_id: saved.id });
  await tenant().store.audit({ actor: by, action: live ? "approvals.enforce_updated" : "approvals.enforced", target: plan.key, detail: { branches: plan.branches, ruleset: saved.id } });
}

/** `forget`: drop corev's record of repos it has no access to any more, and leave GitHub as it is. */
export async function stopEnforce(v: unknown, by: string, forget = false): Promise<EnforceResult> {
  const w = await getWorkspace(tenant().id);
  const keys = await keysOf(v, w);
  const out: EnforceResult = { done: [], failed: [] };
  for (const key of keys) {
    try {
      await stopOne(w, key, by, forget);
      out.done.push(key);
    } catch (e) {
      out.failed.push({ key, why: (e as Error).message, ...(lostAccess(e) ? { lost: true } : {}) });
    }
  }
  return out;
}

/** The repo or the app is gone, or the app may not change rules there: trying again won't help. */
const lostAccess = (e: unknown) => e instanceof HttpError && [401, 403, 404].includes(e.status) && !/rate limit/i.test(e.message);

async function stopOne(w: Workspace, key: string, by: string, forget: boolean) {
  const e = await enforcementOf(key);
  if (!e) return;
  const [o, r] = nameOf(key);
  let left = false;
  await inAdmin(w, key, async (t) => {
    const { live } = await ownRuleset(w.github.host, t, `/repos/${o}/${r}`, appsOf(w, e), e.ruleset_id);
    if (!live) return;
    const more = theirs(live, appsOf(w, e));
    if (more) throw new HttpError(409, `someone added ${many(more, "other rule")} to corev's ruleset: move them to a ruleset of their own on GitHub first`);
    await rest(w.github.host, t, "DELETE", `/repos/${o}/${r}/rulesets/${live.id}`);
  }).catch((err) => {
    if (!forget || !lostAccess(err)) throw err;
    left = true;
  });
  await dropEnforcement(key);
  await tenant().store.audit({ actor: by, action: "approvals.enforce_stopped", target: key, detail: { ruleset: e.ruleset_id, ...(left ? { left_on_github: true } : {}) } });
}

/** An enforced repo needs the workspace's app: without it nobody could turn its check green. */
export async function needsApp(what: string) {
  const all = await enforcements();
  if (all.length) throw new HttpError(409, `GitHub waits for corev's check on ${all.slice(0, 3).map((e) => nameOf(e.key).join("/")).join(", ")}${all.length > 3 ? ` and ${all.length - 3} more` : ""}: stop enforcing the approval rules there before you ${what}`);
}
