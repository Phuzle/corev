import { createHash } from "node:crypto";
import { getWorkspace, type GitHubApp, type Workspace } from "../../config";
import { HttpError } from "../../exec";
import { prRepos } from "../../prs/source";
import { appInstallations, appJwt, appReadToken, installationRepos, paged, rest, webBase, withScopedToken } from "../../providers/github";
import { pool } from "../../providers/host";
import type { EnforcedRepo, EnforcePlan, EnforcePreview, EnforceResponse, EnforceResult } from "../../shared/approvals";
import { tenant } from "../../worker/context";
import { contextOf, dropEnforcement, type Enforcement, enforcementOf, enforcements, inTurn, judge, nameOf, openPulls, refresh, saveEnforcement, shaOf } from "./check";
import { type People, people } from "./people";
import { branchMatches, coversRepo, listRules } from "./rules";

// Makes GitHub hold a merge back until corev's check is green: one ruleset for each branch pattern, called
// "corev approvals (main)", that requires the pattern's check from the workspace's own app. A green check
// belongs to a commit, not to a pull request, so the ruleset also wants a pull request and refuses force pushes
// and deleting: otherwise a commit could be pushed straight in. corev shows what it will write, writes it only when an
// admin says so, and touches no other rule. The token that can do this is made for one repo and one change,
// then cancelled.

export const rulesetName = (branch: string) => `corev approvals (${branch})`;
/** GitHub's limit for one repository. */
const MAX_RULESETS = 75;
const ADMIN = { administration: "write", metadata: "read" };
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The branches the rules cover in a repo, in a fixed order. */
async function branchesFor(key: string, who: People): Promise<{ names: string[]; branches: string[] }> {
  const rules = (await listRules()).filter((r) => coversRepo(r, key, who));
  return { names: rules.map((r) => r.name), branches: [...new Set(rules.flatMap((r) => r.branches))].sort() };
}

const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
const includesOf = (live: any): string[] => (live?.conditions?.ref_name?.include ?? []).map(String);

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
/** corev's check for `branch`, from one of `apps`: today's, and the one corev wrote the ruleset with. */
const isOurs = (check: any, branch: string, apps: number[]) => check?.context === contextOf(branch) && apps.includes(check.integration_id);
const hasOurs = (live: any, branch: string, apps: number[]) => (live.rules ?? []).some((r: any) => checksOf(r).some((c) => isOurs(c, branch, apps)));
/** Is a pull request rule stricter than corev's? Then someone changed it. */
const stricter = (p: any) =>
  !!p && (p.required_approving_review_count > 0 || Object.values(p).includes(true) || (p.required_reviewers ?? []).length > 0 || ((p.allowed_merge_methods ?? []).length > 0 && p.allowed_merge_methods.length < 3));

/** How many things in corev's ruleset are other people's: their rules, and their checks next to corev's. */
function theirs(live: any, branch: string, apps: number[]): number {
  let n = 0;
  for (const r of live.rules ?? []) {
    if (r.type === CHECKS) n += checksOf(r).filter((c) => !isOurs(c, branch, apps)).length;
    else if (!GUARDS.some((g) => g.type === r.type) || (r.type === PULL && stricter(r.parameters))) n++;
  }
  return n;
}

/** The rules as they should be: everything there stays, corev's check and guards are added where missing. */
function rulesWith(live: any | null, branch: string, app: number, apps: number[]): any[] {
  const check = { context: contextOf(branch), integration_id: app };
  const rules: any[] = live?.rules ?? [];
  const old = rules.filter((r) => r.type === CHECKS);
  const others = old.flatMap(checksOf).filter((c) => !isOurs(c, branch, apps));
  return [
    ...rules.filter((r) => r.type !== CHECKS),
    ...GUARDS.filter((g) => !rules.some((r) => r.type === g.type)),
    { type: CHECKS, parameters: { strict_required_status_checks_policy: false, do_not_enforce_on_create: true, ...old[0]?.parameters, required_status_checks: [...others, check] } },
  ];
}

/** What is different on GitHub from what corev writes for `branch`, or undefined. */
function drift(live: any, branch: string, app: number): string | undefined {
  const its = `corev's ruleset for ${branch}`;
  if (live.enforcement !== "active") return `${its} was turned off on GitHub`;
  if (!hasOurs(live, branch, [app])) return `${its} doesn't ask for its check any more`;
  if (GUARDS.some((g) => !(live.rules ?? []).some((r: any) => r.type === g.type))) return `${its} lets people get around its check now`;
  if (!same(includesOf(live), [`refs/heads/${branch}`]) || (live.conditions?.ref_name?.exclude ?? []).length) return `${its} covers other branches on GitHub`;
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

const mayEnforce = (p: Record<string, string> | undefined) => p?.administration === "write" && p.checks === "write";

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
  if (e.app !== w.github.app?.id) return changed("Another GitHub App made corev's rulesets there");
  const mine = Object.entries(e.rulesets);
  if (e.state === "turning_on" || mine.some(([, id]) => !id)) return changed("corev stopped while it was turning this on");
  try {
    const token = await appReadToken(w, o, r);
    const wrong = await pool(mine, 4, async ([branch, id]) => {
      const live = await rest(w.github.host, token, "GET", `/repos/${o}/${r}/rulesets/${id}`).catch((err) => {
        if (err instanceof HttpError && err.status === 404) return null;
        throw err;
      });
      return live ? drift(live, branch, e.app) : `corev's ruleset for ${branch} was deleted on GitHub`;
    });
    const why = wrong.find((x) => x);
    if (why) return changed(why);
  } catch (err) {
    if (lostAccess(err)) return changed(`corev has no access there now: ${(err as Error).message}`);
    return { ...row, state: "on", note: `corev couldn't look at it on GitHub: ${(err as Error).message}` };
  }
  if (!names.length) return { ...row, state: "on", note: "No rule is on for it, so nothing waits" };
  if (!same(branches, Object.keys(e.rulesets))) return changed("Your rules cover other branches now");
  return { ...row, state: "on" };
}

// ---------------------------------------------------------------- planning and writing

interface Planned {
  plan: Omit<EnforcePlan, "waiting">;
  /** corev's rulesets as they are on GitHub now, by branch pattern. */
  own: Map<string, any>;
}

/** corev's own rulesets there: the ones it noted, or made before it lost the note. */
async function ownRulesets(host: string, token: string, at: string, apps: number[], noted: Enforcement["rulesets"], branches: string[]): Promise<{ own: Map<string, any>; others: number; list: any[] }> {
  const list = await paged(host, token, `${at}/rulesets?includes_parents=true&per_page=100`);
  const here = list.filter((x) => x.source_type === "Repository");
  const own = new Map<string, any>();
  await pool(branches, 4, async (b) => {
    const found = here.find((x) => x.id === noted[b]) ?? here.find((x) => x.name === rulesetName(b));
    if (!found) return;
    const live = await rest(host, token, "GET", `${at}/rulesets/${found.id}`);
    if (live.id !== noted[b] && !hasOurs(live, b, apps)) throw new HttpError(409, `there is already a ruleset called "${rulesetName(b)}" that corev didn't make: rename it on GitHub first`);
    own.set(b, live);
  });
  return { own, others: list.length - own.size, list };
}

/** Deleting a ruleset would delete what other people added to it. */
function mayDelete(live: any, branch: string, apps: number[]) {
  const more = theirs(live, branch, apps);
  if (more) throw new HttpError(409, `someone added ${many(more, "other rule")} to corev's ruleset for ${branch}: move them to a ruleset of their own on GitHub first`);
}

const appsOf = (w: Workspace, e: Enforcement | undefined) => [...new Set([w.github.app?.id, e?.app, ...(e?.apps ?? [])].filter((x): x is number => x !== undefined))];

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
  // GitHub may ignore case in a check's name, so these two would share one check.
  const e = await enforcementOf(key);
  const named = [...new Set([...branches, ...Object.keys(e?.rulesets ?? {})])];
  for (const b of branches) {
    const twin = named.find((x) => x !== b && x.toLowerCase() === b.toLowerCase());
    if (twin) throw new HttpError(409, `GitHub can't tell the checks for ${b} and ${twin} apart: ${branches.includes(twin) ? "use one spelling in your rules" : `stop enforcing here first, or write ${twin} in your rules again`}`);
  }
  const apps = appsOf(w, e);
  const noted = e?.rulesets ?? {};
  const { own, others, list } = await ownRulesets(w.github.host, token, at, apps, noted, named);
  const queue = await queued(w.github.host, token, at, branches, list);
  if (queue) throw new HttpError(409, `${queue} uses GitHub's merge queue, which corev's check doesn't work with yet`);
  const add = branches.filter((b) => !own.has(b));
  if (add.length + list.filter((x) => x.source_type === "Repository").length > MAX_RULESETS) throw new HttpError(409, `GitHub allows ${MAX_RULESETS} rulesets in a repository, and corev needs ${add.length} more`);
  const fix = branches.filter((b) => own.has(b) && drift(own.get(b), b, w.github.app!.id));
  const drop = [...own.keys()].filter((b) => !branches.includes(b)).sort();
  for (const b of drop) mayDelete(own.get(b), b, apps);
  const kept = fix.reduce((n, b) => n + theirs(own.get(b), b, apps) + (own.get(b).bypass_actors ?? []).length, 0);
  return { plan: { key, name: `${o}/${r}`, branches, add, fix, drop, others, kept }, own };
}

const hashOf = (plans: Planned[]) =>
  createHash("sha256")
    .update(JSON.stringify(plans.map((p) => [p.plan, [...p.own].sort(([a], [b]) => a.localeCompare(b)).map(([b, x]) => [b, x.id, x.updated_at, x.enforcement, includesOf(x)])])))
    .digest("hex");

const inAdmin = <T>(w: Workspace, key: string, fn: (token: string) => Promise<T>) =>
  withScopedToken(w, ...nameOf(key), ADMIN, fn).catch((e) => {
    if (e instanceof HttpError && e.status === 422 && /permission/i.test(e.message)) throw new HttpError(403, "the GitHub App may not change this repository's rules: an owner has to accept its new permissions");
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
    return new Set([...[...verdicts].filter(([, v]) => v.state !== "success").map(([id]) => id), ...failed].map(shaOf)).size;
  });
  return { plans: plans.map((p, i) => ({ ...p.plan, waiting: waiting[i]! })), hash: hashOf(plans) };
}

/** Writes what previewEnforce showed. Refuses when GitHub or the rules changed since. */
export const applyEnforce = (v: unknown, hash: string, by: string) => inTurn(WRITING, () => applyNow(v, hash, by));
/** One write at a time: two at once would undo each other's notes. */
const WRITING = "enforce";

async function applyNow(v: unknown, hash: string, by: string): Promise<EnforceResult> {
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

async function write(w: Workspace, { plan, own }: Planned, by: string) {
  const app = w.github.app!.id;
  const [o, r] = nameOf(plan.key);
  const before = await enforcementOf(plan.key);
  const apps = appsOf(w, before);
  // Noted first: if corev stops halfway, the page says so, and the checks are already being kept. The
  // rulesets to delete stay noted until they are gone.
  const note: Enforcement = { key: plan.key, state: "turning_on", rulesets: Object.fromEntries([...plan.branches, ...plan.drop].map((b) => [b, own.get(b)?.id ?? null])), app, apps, by, at: Date.now() };
  await saveEnforcement(note);
  const undo = async () => (before ? saveEnforcement(before) : dropEnforcement(plan.key));
  // The checks go up before GitHub asks for them, so what is approved already doesn't wait.
  const { unset } = await refresh(plan.key, undefined, true).catch(async (e) => {
    await undo();
    throw e;
  });
  if (unset.length) {
    await undo();
    throw new HttpError(502, `corev couldn't set its check on ${many(unset.length, "open pull request")}, so nothing was written`);
  }
  const at = `/repos/${o}/${r}/rulesets`;
  let wrote = false;
  await inAdmin(w, plan.key, async (t) => {
    // Setting the checks can take a while: what someone wrote there meanwhile isn't overwritten.
    for (const b of [...plan.fix, ...plan.drop]) {
      const live = own.get(b);
      if ((await rest(w.github.host, t, "GET", `${at}/${live.id}`)).updated_at !== live.updated_at) throw new HttpError(412, "someone changed corev's ruleset on GitHub meanwhile: look again before you write it");
    }
    for (const b of [...plan.add, ...plan.fix]) {
      const live = own.get(b);
      const body = {
        name: live?.name ?? rulesetName(b),
        target: "branch",
        enforcement: "active",
        bypass_actors: live?.bypass_actors ?? [],
        conditions: { ...live?.conditions, ref_name: { include: [`refs/heads/${b}`], exclude: [] } },
        rules: rulesWith(live ?? null, b, app, apps),
      };
      const saved = await rest(w.github.host, t, live ? "PUT" : "POST", live ? `${at}/${live.id}` : at, { body });
      wrote = true;
      note.rulesets[b] = saved.id;
      await saveEnforcement(note);
    }
    for (const b of plan.drop) {
      await rest(w.github.host, t, "DELETE", `${at}/${own.get(b).id}`);
      wrote = true;
      delete note.rulesets[b];
      await saveEnforcement(note);
    }
  }).catch(async (e) => {
    // No answer (502), or some are written: the note stays, and the page offers to put it right.
    if (!wrote && e instanceof HttpError && e.status !== 502) await undo();
    throw e;
  });
  await saveEnforcement({ ...note, apps: undefined, state: "on" });
  await tenant().store.audit({ actor: by, action: before ? "approvals.enforce_updated" : "approvals.enforced", target: plan.key, detail: { branches: plan.branches, rulesets: Object.values(note.rulesets) } });
}

/** `forget`: drop corev's record of repos it has no access to any more, and leave GitHub as it is. */
export const stopEnforce = (v: unknown, by: string, forget = false) => inTurn(WRITING, () => stopNow(v, by, forget));

async function stopNow(v: unknown, by: string, forget: boolean): Promise<EnforceResult> {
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
    const apps = appsOf(w, e);
    const { own } = await ownRulesets(w.github.host, t, `/repos/${o}/${r}`, apps, e.rulesets, Object.keys(e.rulesets));
    for (const [b, live] of own) mayDelete(live, b, apps);
    for (const live of own.values()) await rest(w.github.host, t, "DELETE", `/repos/${o}/${r}/rulesets/${live.id}`);
  }).catch((err) => {
    if (!forget || !lostAccess(err)) throw err;
    left = true;
  });
  await dropEnforcement(key);
  await tenant().store.audit({ actor: by, action: "approvals.enforce_stopped", target: key, detail: { rulesets: Object.values(e.rulesets), ...(left ? { left_on_github: true } : {}) } });
}

/** An enforced repo needs the workspace's app: without it nobody could turn its check green. */
export async function needsApp(what: string) {
  const all = await enforcements();
  if (all.length) throw new HttpError(409, `GitHub waits for corev's check on ${all.slice(0, 3).map((e) => nameOf(e.key).join("/")).join(", ")}${all.length > 3 ? ` and ${all.length - 3} more` : ""}: stop enforcing the approval rules there before you ${what}`);
}
