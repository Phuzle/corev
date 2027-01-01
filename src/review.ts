import { getWorkspace, type Workspace } from "./config";
import { ConnectorError, type Effort, type Usage } from "./connectors";
import { type Anchors, annotateDiff, findAnchor } from "./diff";
import { costOf, costOfRun, costOfSpend, estimate, type Estimate, type Price } from "./engine/history";
import { priceLookup } from "./prices/lookup";
import { outboundFetch, pickModel } from "./engine/models";
import { languagesOf } from "./engine/languages";
import { forecast, redactFromPolicy, runEngine, safeDiff } from "./engine/run";
import { acceptPending, catalog, editSetup, ensureSetup, repoExtras, repoKey, type RepoState, repoState, setupForRun } from "./engine/setup";
import type { RepoSetup } from "./engine/stack";
import { mergeFollowup, planFollowup, type PreviousRun } from "./engine/thread";
import type { Skill } from "./engine/skills";
import { checkApply, type DescribeSuggestion, runDescribe, suggestionComment } from "./engine/describe";
import { proposeFromRejections, selectMemory } from "./memory";
import { librarySkills, runSkills } from "./skills/store";
import type { AgentRun, Finding, RunEvent, RunOptions } from "./engine/types";
import { HttpError } from "./exec";
import { modelReviewer, type Reviewer, type ReviewModel } from "./skills/sources/review";
import { checkPost, orgInstruction } from "./policy/guardrails";
import { addUsage } from "./connectors";
import { resolveAll } from "./policy/resolve";
import { fetchChange, providerFor, resolveRef } from "./providers";
import type { Change, PostComment } from "./providers/types";
import { assertTenant, policy, policyLayers, tenant } from "./worker/context";
import { inUse, using } from "./worker/in-use";
import { began, forget, remember, type Waiting } from "./worker/queue";
import { attribution, budgetsOf, checkCustomAgents, checkModel, currentWho, grantedConnectors, grantedGroup, grantsOf, requireOn, runAs, visible } from "./auth/worker";
import { refRepoKey } from "./auth/repo";
import { personOf } from "./accounts/person";
import { EDITION } from "./edition";
import { type CiGathered, CiHistory, ciSettings, gatherCi, hostFor, waitForCi, wakeWaiting } from "./ci";
import { postCi } from "./ci/post";
import type { CiReport } from "./shared/ci";

export { CATEGORIES, SEVERITIES } from "./engine/types";
export type { Finding } from "./engine/types";

// A review job: one run of the engine over one or more changes, kept as one
// JSON document per review. Each run of the same PR shares a `thread`, so
// follow-up runs can find the earlier ones.

export interface JobChange {
  ref: string;
  provider: Change["provider"];
  repo: string;
  number: number | null;
  title: string;
  url: string | null;
  author: string;
  base_label: string;
  head_label: string;
  head_sha: string;
  base_sha: string;
  start_sha?: string;
  can_post: boolean;
  files: ReturnType<typeof annotateDiff>["files"];
  summary: string;
  /** body of the PR when fetched (already redacted), for the description diff. */
  body?: string;
  /** `ids`: finding id → the host's id of its inline comment, for "looks fixed" replies (M5). */
  posted?: { url: string | null; at: number; inline: number; failed: number; by: string; ids?: Record<string, string>; auto?: boolean };
  /** A post began then and corev doesn't know how it ended: it stopped in between. */
  posting?: number;
  /** The describe task's suggestion for this change's title and description. */
  description?: DescribeSuggestion & { model: string; posted?: { url: string | null; at: number; by: string }; applied?: { at: number; by: string } };
  /** CI on the head commit (§4a): checks, their class, the wait, and the CI doctor's suggestions. */
  ci?: CiReport;
}

export interface Job {
  id: string;
  ws: string;
  title: string;
  state: "queued" | "fetching" | "waiting_ci" | "reviewing" | "done" | "error" | "cancelled";
  created: number;
  finished?: number;
  progress: number;
  /** The main model used ("connector/model"); `models` lists all of them. */
  model: string;
  models?: string[];
  usage?: Usage | { input_tokens: number; output_tokens: number };
  prompt_chars?: number;
  notes: string[];
  error: string | null;
  changes: JobChange[];
  summary: string;
  findings: Finding[];
  /** Findings a verifier removed, with its reason: shown so a person can bring one back. */
  dropped?: { finding: Finding; reason: string; by: string }[];
  group?: string;
  effort?: Effort;
  options?: RunOptions;
  /** How it is posted, once known: what the run asked for, else the review.mode policy. */
  mode?: "review" | "approve" | "autopost";
  /** A trigger asked to post it once it's done (src/triggers/index.ts). Off again after that try. */
  post_when_done?: boolean;
  runs?: AgentRun[];
  stopped?: "budget" | "cancelled";
  /** `provider:repo#number` for a single PR; null for bundles and local diffs. */
  thread?: string | null;
  /** Enterprise: the member (or token, or corev itself) who started it; usage counts against their budgets. */
  by?: { id: string; name: string; kind: string };
  /**
   * Enterprise: only this member sees the review, until they post it as themselves. Everything that
   * reads reviews for others goes through `jobVisible`, and everything that reports them through `tell`.
   */
  private_to?: string;
  /** It was private until its owner posted it: issue rules leave it alone. */
  was_private?: true;
  /** Server-only: where comments may go. Stripped before the job reaches the UI. */
  anchors?: Anchors[];
  /** Server-only: each change's diff after never-send and redaction, for the next follow-up run. */
  diffs?: string[];
  /** Findings people rejected on this PR so far (carried from run to run). */
  rejected?: Finding[];
  /** How this run built on the previous one. */
  followup?: { from: string; mode: "incremental" | "full"; reason?: string; files: number; resolved: { finding: Finding; status: "fixed" | "outdated"; why: string }[]; suppressed: number; duplicates: number };
  /** Memory entries the agents were given. */
  memory_used?: { id: string; scope: string; tab_name: string }[];
}

// Reviews running in this worker; finished ones live in the tenant's database.
const running = new Map<string, { job: Job; abort: AbortController }>();
let active = 0;
const queue: { id: string; go: () => void }[] = [];
/** This replica is leaving: reviews that wait stay stored for the next one. */
let leaving = false;

/** Main stops this worker once it reports no reviews: while leaving, those that only wait don't count. */
const report = () => tenant().setBusy(leaving ? active + following.size : running.size);
/** Reviews that finished here, or were left by another replica, whose auto-post and replies aren't done yet. */
const following = new Set<string>();
export const isFollowing = (id: string) => following.has(id);

/** Finish what runs, begin nothing else. */
export function handOver() {
  leaving = true;
  report();
}

// Writes of one review run one at a time, in call order, so an older state never lands
// after a newer one. The event goes out once its state is stored (alerts read it back).
const saving = new Map<string, Promise<void>>();

/**
 * Reports an event of a review. A private one goes out as "private", which only the live updates of its
 * owner know (src/server.ts): alerts, rules, triggers and chats listen for the plain names.
 */
function tell(job: Pick<Job, "private_to">, name: "review" | "review.run", data: unknown) {
  if (job.private_to) tenant().emit("private", { to: job.private_to, name, data });
  else tenant().emit(name, data);
}

/** `create`: a new review. Otherwise it's an edit, refused when the review was deleted meanwhile. */
function save(job: Job, create = false): Promise<void> {
  const t = tenant();
  // The summary as of this call; a queued change's repo key needs the workspace, read below.
  const summary = summaryOf(job, null);
  const changes = job.changes.map((c) => ({ provider: c.provider, repo: c.repo, ref: c.ref }));
  const whose = { private_to: job.private_to };
  const next = (saving.get(job.id) ?? Promise.resolve()).then(async () => {
    if (create) await t.store.saveReview(job);
    else if (!(await t.store.updateReview(job))) throw new HttpError(404, "no such review");
    const w = await workspaceFor([{ changes }]);
    if (w) summary.repos = changes.map((c) => changeKey(c, w));
    tell(whose, "review", summary);
  });
  const settled = next.catch((e) => console.error(`[review] saving ${job.id}:`, (e as Error).message));
  saving.set(job.id, settled);
  void settled.then(() => {
    if (saving.get(job.id) === settled) saving.delete(job.id);
  });
  return next;
}

export async function getJob(ws: string, id: string): Promise<Job> {
  assertTenant(ws);
  const j = running.get(id)?.job ?? (await tenant().store.review<Job>(id));
  // A review of a repo outside the member's teams is "not there" for them.
  if (!j || !jobVisible(j, await workspaceFor([j]))) throw new HttpError(404, "no such review");
  return j;
}

/** The workspace, read only when a queued change (no repo yet) needs its ref parsed. */
async function workspaceFor(jobs: { changes: Pick<JobChange, "repo">[] }[]): Promise<Workspace | null> {
  return jobs.some((j) => j.changes.some((c) => !c.repo)) ? getWorkspace(tenant().id) : null;
}

/** The repo key of a job's change: from the fetched change, or from its ref while queued. */
function changeKey(c: Pick<JobChange, "provider" | "repo" | "ref">, w: Workspace | null): string {
  if (c.repo) return repoKey(c);
  try {
    if (w) return refRepoKey(w, c.ref);
  } catch {}
  return `?:${c.ref}`;
}

/** Is it someone else's private review? Their own sign-in counts, not an API token of theirs. */
const hidden = (j: Pick<Job, "private_to">) => {
  const who = currentWho();
  return !!j.private_to && !(who?.kind === "user" && who.id === j.private_to);
};
/** May the current actor see this job: every repo of it, and the review itself? */
const jobVisible = (j: Job, w: Workspace | null) => !hidden(j) && j.changes.every((c) => visible(changeKey(c, w)));

export function publicJob(job: Job) {
  const { anchors: _a, diffs: _d, ...rest } = job;
  return rest;
}

export async function listJobs(ws: string) {
  assertTenant(ws);
  const live = [...running.values()].map((r) => r.job);
  const saved = (await tenant().store.reviews<Job>(200)).filter((j) => !running.has(j.id));
  const w = await workspaceFor([...live, ...saved]);
  const out = [...live, ...saved].filter((j) => jobVisible(j, w)).map((j) => summaryOf(j, w));
  return out.sort((a, b) => b.created - a.created);
}

/**
 * The reviews that covered one PR, newest first, with the PR's place in each: those of its own
 * thread (however old), and bundles among the latest 200. Only ones the current actor may see.
 */
export async function reviewsOfPr(threads: string[], match: (c: Pick<JobChange, "ref" | "repo">) => boolean): Promise<{ job: Job; change: number }[]> {
  const { store } = tenant();
  const byId = new Map<string, Job>();
  for (const t of threads) for (const j of await store.thread<Job>(t, 200)) byId.set(j.id, j);
  for (const j of await store.reviews<Job>(200)) byId.set(j.id, j);
  for (const r of running.values()) byId.set(r.job.id, r.job);
  const hits = [...byId.values()].flatMap((job) => {
    const change = job.changes.findIndex(match);
    return change < 0 ? [] : [{ job, change }];
  });
  const w = await workspaceFor(hits.map((h) => h.job));
  return hits.filter((h) => jobVisible(h.job, w)).sort((a, b) => b.job.created - a.job.created);
}

/** Is this review running, being posted or being edited in this worker now? (Its row can lag behind.) */
export const isRunning = (id: string) => running.has(id) || inUse(id);

export async function deleteJob(ws: string, id: string) {
  await getJob(ws, id); // 404 for a review the member can't see
  if (running.has(id)) throw new HttpError(409, "this review is still running");
  if (!(await tenant().store.deleteReview(id))) throw new HttpError(404, "no such review");
}

export async function cancelJob(ws: string, id: string) {
  assertTenant(ws);
  const r = running.get(id);
  if (!r || hidden(r.job)) throw new HttpError(409, "this review isn't running");
  const w = await workspaceFor([r.job]);
  for (const c of r.job.changes) requireOn("review.run", changeKey(c, w));
  r.abort.abort();
  // One that waits for its turn needn't wait to end; while leaving, its turn never comes.
  const at = queue.findIndex((q) => q.id === id);
  if (at >= 0) queue.splice(at, 1)[0]!.go();
  return r.job;
}

/**
 * On several replicas a review must end in the database too, or the next worker runs it again: when that
 * fails for a while, this worker ends, and the next one goes by what is stored.
 */
async function surely(what: string, write: () => Promise<void>) {
  for (let i = 0; ; i++) {
    try {
      return await write();
    } catch (e) {
      // A refusal (the review was deleted), not a database that is away.
      if (e instanceof HttpError && e.status === 404) return;
      if (!tenant().replicated) return console.error(`[review] ${what}:`, (e as Error).message);
      if (i === 5) return tenant().giveUp?.(`${what} failed: ${(e as Error).message}`);
      await Bun.sleep(250 * 2 ** i);
    }
  }
}

function summaryOf(j: Job, w: Workspace | null) {
  return {
    id: j.id,
    title: j.title,
    state: j.state,
    created: j.created,
    model: j.model,
    group: j.group ?? null,
    findings: j.findings?.length ?? 0,
    refs: j.changes.map((c) => c.ref),
    providers: j.changes.map((c) => c.provider),
    /** Repo keys ("github:acme/web"): live updates reach only members who may see them. */
    repos: j.changes.map((c) => changeKey(c, w)),
    posted: j.changes.filter((c) => c.posted).length,
    tokens: j.usage ? j.usage.input_tokens + j.usage.output_tokens : 0,
    ...(j.private_to ? { private: true } : {}),
  };
}

/** One thread per PR; a local repo's uncommitted changes or branch is its own thread too. */
const threadOf = (c: Pick<Change, "provider" | "repo" | "number" | "ref">) => (c.provider === "local" ? c.ref : c.number !== null ? `${c.provider}:${c.repo}#${c.number}` : null);

/** Resolved policy values for a repo, without a run layer. */
export async function policyValues(repo?: string): Promise<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(resolveAll(await policyLayers(repo))).map(([k, v]) => [k, v.value]));
}

/** Setup keys a policy lock holds, so stack proposals leave them alone. */
async function lockedSetupKeys(repo?: string): Promise<string[]> {
  const r = resolveAll(await policyLayers(repo));
  const out: string[] = [];
  if (r["review.group"]?.locked_by) out.push("group");
  if (r["review.effort"]?.locked_by || r["review.effort.min"]?.locked_by || r["review.effort.max"]?.locked_by) out.push("effort");
  for (const a of (r["review.agents.required"]?.value as string[] | undefined) ?? []) out.push(`agent:${a}`);
  for (const a of (r["review.agents.blocked"]?.value as string[] | undefined) ?? []) out.push(`agent:${a}`);
  return out;
}

/** Built-in skills plus the tenant's library (a tenant skill replaces a built-in of its name), minus the ones turned off. Repo skills from the base branch join when hosts can read it (M5). */
function tenantSkills(): Promise<Skill[]> {
  return librarySkills(tenant().store);
}

/** Detect (or re-detect) a repo's stack and keep its setup current. */
export async function detectRepo(ws: string, c: Change, force = false): Promise<RepoState | null> {
  assertTenant(ws);
  const t = tenant();
  const values = await policyValues(c.repo);
  const agentStore = t.store.agents;
  return ensureSetup(t.store, c, {
    mode: (values["repos.auto_setup"] as "apply" | "suggest" | "off") ?? "suggest",
    catalog: catalog(await agentStore.agentMap(), (await agentStore.groups()).map((g) => g.id), await tenantSkills()),
    locked: await lockedSetupKeys(c.repo),
    force,
  });
}

/**
 * The install review's model check for third-party skills (T-18): the workspace's default
 * model under the model policies, with the same redaction and never-send paths as a run.
 * Null when no model is set up, so the review says it was skipped.
 */
export const skillReviewer = (): Reviewer => modelReviewer({ choose: skillModel });

/** The workspace's default model, set up to read a skill. Null when there is none. */
export async function skillModel(): Promise<ReviewModel | null> {
  const w = await getWorkspace(tenant().id);
  const values = await policyValues();
  let m;
  try {
    m = (await picker(w, values))([(values["models.default"] as string) ?? ""]);
  } catch (e) {
    if (e instanceof HttpError && e.status === 400) return null;
    throw e;
  }
  return {
    cfg: m.cfg,
    model: m.model,
    ref: m.ref,
    redact: { secrets: values["guardrails.redact_secrets"] !== false, emails: values["guardrails.redact_emails"] === true, custom: (values["guardrails.redact_patterns"] as string[] | undefined) ?? [] },
    neverSend: (values["guardrails.never_send_paths"] as string[] | undefined) ?? [],
    opts: { fetch: outboundFetch(values) },
  };
}

/** Picks models for one run, from the connectors as they are when it starts. */
export async function picker(w: Workspace, values: Record<string, unknown>) {
  const t = tenant();
  const store = await t.store.connectors.view();
  return (refs: string[]) =>
    pickModel(w, store, t.hostCredentials, {
      refs,
      localOnly: !!values["models.local_only"],
      allowed: grantedConnectors((values["models.allowed_connectors"] as string[] | undefined) ?? []),
    });
}

function cleanOptions(o: any): RunOptions {
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 100) : undefined);
  const efforts = ["low", "medium", "high", "xhigh", "max"];
  return {
    group: typeof o?.group === "string" && o.group ? o.group : undefined,
    agents: arr(o?.agents),
    effort: efforts.includes(o?.effort) ? o.effort : undefined,
    model: typeof o?.model === "string" && o.model ? o.model : undefined,
    include: arr(o?.include),
    exclude: arr(o?.exclude),
    mode: ["review", "approve", "autopost"].includes(o?.mode) ? o.mode : undefined,
    budget_tokens: Number(o?.budget_tokens) > 0 ? Math.floor(Number(o.budget_tokens)) : undefined,
    notes: typeof o?.notes === "string" ? o.notes.slice(0, 4000) : undefined,
    skills: arr(o?.skills),
    fresh: o?.fresh === true ? true : undefined,
    ci_wait: typeof o?.ci_wait === "boolean" ? o.ci_wait : undefined,
    trigger: typeof o?.trigger === "string" && o.trigger ? o.trigger.slice(0, 40) : undefined,
  };
}

/** Team grants on the asked-for run options: groups, custom agents and the model. */
function checkGrants(options: RunOptions, defaultGroup: string) {
  const g = grantedGroup(options.group, defaultGroup);
  if (g) options.group = g;
  checkCustomAgents(options.agents);
  checkModel(options.model);
}

/** A repo's setup may pick a group the member's teams don't allow: use an allowed one. */
function fitGroup(options: RunOptions, values: Record<string, unknown>) {
  const g = grantsOf().groups;
  if (g?.length && !g.includes(options.group ?? String(values["review.group"]))) options.group = g[0];
}

const startOfDay = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
const startOfMonth = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), 1).getTime();

/** This workspace's usage against its limits (tokens and reviews today, cost this month). */
export async function usageNow(ws: string) {
  assertTenant(ws);
  const t = tenant();
  const values = await policyValues();
  const today = await t.store.history.usageSince(startOfDay());
  const month = await t.store.history.usageSince(startOfMonth());
  const tokensToday = today.reduce((n, m) => n + m.input + m.output, 0);
  const reviewsToday = (await t.store.reviews<Job>(1000)).filter((j) => j.created >= startOfDay()).length;
  const priceOf = await priceLookup(t.store);
  const unpriced = new Set<string>();
  const costMonth = month.reduce((n, m) => {
    const cost = costOfSpend(m, priceOf);
    if (!cost.known) unpriced.add(m.model);
    return n + cost.usd;
  }, 0);
  const limit = (k: string) => (typeof values[k] === "number" ? (values[k] as number) : null);
  return {
    tokens_today: { used: tokensToday, limit: limit("limits.daily_tokens") },
    reviews_today: { used: reviewsToday, limit: limit("limits.reviews_per_day") },
    cost_month_usd: { used: Math.round(costMonth * 100) / 100, limit: limit("limits.monthly_cost_usd"), unpriced: [...unpriced] },
    /** Enterprise: the signed-in member's own and their teams' budgets. */
    budgets: await budgetUsage(),
    by_model: month.map((m) => {
      const cost = costOfSpend(m, priceOf);
      const { model, input, output, cache_read, cache_write, runs, reviews } = m;
      return { model, input, output, cache_read, cache_write, runs, reviews, cost_usd: cost.known ? Math.round(cost.usd * 10000) / 10000 : null };
    }),
  };
}

/** Tokens, cost and reviews of the runs some members started since a time (Enterprise budgets). */
function membersUsage(jobs: Job[], members: string[], since: number, priceOf: (ref: string) => Price | null) {
  const who = new Set(members);
  const out = { tokens: 0, cost: 0, reviews: 0 };
  for (const j of jobs) {
    if (j.created < since || !j.by || !who.has(j.by.id)) continue;
    out.reviews++;
    out.tokens += j.usage ? j.usage.input_tokens + j.usage.output_tokens : 0;
    for (const r of j.runs ?? []) out.cost += costOfRun(r, priceOf) ?? 0;
  }
  return out;
}

/** The current member's team and member budgets, with what they've used. Empty in Personal. */
export async function budgetUsage() {
  const budgets = budgetsOf();
  const jobs = budgets.length ? await tenant().store.reviews<Job>(1000) : [];
  const priceOf = await priceLookup(tenant().store);
  // Reviews data.retention_days deleted this month still count against its budget.
  const gone = budgets.length ? await tenant().store.history.keptByMember(startOfMonth()) : [];
  return budgets.map((b) => {
    const day = membersUsage(jobs, b.members, startOfDay(), priceOf);
    const month = membersUsage(jobs, b.members, startOfMonth(), priceOf);
    for (const g of gone) {
      if (!b.members.includes(g.member!)) continue;
      const p = g.cost_usd === null ? priceOf(g.model) : null;
      month.cost += g.cost_usd ?? (p ? costOf(g, p) : 0);
    }
    const lim = (v: unknown) => (typeof v === "number" ? v : null);
    return {
      scope: b.scope,
      id: b.id,
      name: b.name,
      tokens_today: { used: day.tokens, limit: lim(b.daily_tokens) },
      reviews_today: { used: day.reviews, limit: lim(b.reviews_per_day) },
      cost_month_usd: { used: Math.round(month.cost * 100) / 100, limit: lim(b.monthly_cost_usd) },
    };
  });
}

/**
 * Refuses a run over a hard limit and warns at 80%. Returns the tokens left for today, or null with no daily limit.
 * A PR description isn't a review: it counts tokens and cost, not reviews.
 */
export async function checkLimits(ws: string, what: "review" | "description" = "review"): Promise<number | null> {
  const u = await usageNow(ws);
  let left: number | null = null;
  // Enterprise: the member's own budget and each of their teams' budgets, beside the org's.
  for (const b of await budgetUsage()) {
    const whose = b.scope === "member" ? "you" : `the ${b.name} team`;
    const over = (x: { used: number; limit: number | null }) => x.limit !== null && x.used >= x.limit;
    if (what === "review" && over(b.reviews_today)) throw new HttpError(429, `${whose} reached the limit of ${b.reviews_today.limit} reviews today`);
    if (over(b.tokens_today)) throw new HttpError(429, `${whose} used all ${b.tokens_today.limit} tokens allowed today`);
    if (over(b.cost_month_usd)) throw new HttpError(429, `${whose} reached the monthly budget of ${b.cost_month_usd.limit} USD`);
    for (const [k, x] of [["reviews_per_day", b.reviews_today], ["daily_tokens", b.tokens_today], ["monthly_cost_usd", b.cost_month_usd]] as const) {
      if (x.limit && x.used >= x.limit * 0.8) tenant().emit("limit.warning", { key: `${b.scope}.${k}`, scope: b.scope, id: b.id, used: x.used, limit: x.limit });
    }
    if (b.tokens_today.limit !== null) left = Math.min(left ?? Infinity, b.tokens_today.limit - b.tokens_today.used);
  }
  const over = (x: { used: number; limit: number | null }) => x.limit !== null && x.used >= x.limit;
  if (what === "review" && over(u.reviews_today)) throw new HttpError(429, `this workspace reached its limit of ${u.reviews_today.limit} reviews today (limits.reviews_per_day)`);
  if (over(u.tokens_today)) throw new HttpError(429, `this workspace used all ${u.tokens_today.limit} tokens it may use today (limits.daily_tokens)`);
  if (over(u.cost_month_usd)) throw new HttpError(429, `this workspace reached its monthly budget of ${u.cost_month_usd.limit} USD (limits.monthly_cost_usd)`);
  const checks = [["limits.reviews_per_day", u.reviews_today], ["limits.daily_tokens", u.tokens_today], ["limits.monthly_cost_usd", u.cost_month_usd]] as const;
  for (const [k, x] of checks) {
    if (x.limit && x.used >= x.limit * 0.8) tenant().emit("limit.warning", { key: k, used: x.used, limit: x.limit });
  }
  const org = u.tokens_today.limit === null ? null : u.tokens_today.limit - u.tokens_today.used;
  return org === null ? left : left === null ? org : Math.min(org, left);
}

/** A review before anything was fetched. */
const blankJob = (id: string, ws: string, refs: string[], created: number): Job => ({
  id,
  ws,
  title: refs.length > 1 ? `Bundle of ${refs.length}` : refs[0]!,
  state: "queued",
  created,
  progress: 0,
  model: "",
  notes: [],
  error: null,
  changes: refs.map((ref) => ({ ref, provider: "github", repo: "", number: null, title: ref, url: null, author: "", base_label: "", head_label: "", head_sha: "", base_sha: "", can_post: false, files: [], summary: "" })),
  summary: "",
  findings: [],
});

/** The mode an admin locked for this repo's reviews, if any. */
async function lockedMode(repo?: string): Promise<string | undefined> {
  const m = resolveAll(await policyLayers(repo))["review.mode"];
  return m?.locked_by ? String(m.value) : undefined;
}

/** Throws unless the current actor and the policies allow posting to this repo ("github:acme/web") with nobody approving it. */
async function mayAutopost(key: string) {
  requireOn("review.autopost", key);
  const repo = key.slice(key.indexOf(":") + 1);
  if (!(await policy<boolean>("posting.autopost_allowed", repo))) throw new HttpError(403, "auto-post isn't allowed by policy");
  const locked = await lockedMode(repo);
  if (locked && locked !== "autopost") throw new HttpError(403, "auto-post isn't allowed: an admin locked what happens after a review (review.mode)");
}

export async function startReview(ws: string, refs: string[], rawOptions: unknown = {}): Promise<Job> {
  const w = await getWorkspace(ws);
  // Draining (System → Maintenance): no new reviews; queued and running ones finish.
  // A main without the handler (older test harnesses) means not draining.
  if (await tenant().main.call<boolean>("system.draining", {}).catch(() => false)) {
    throw new HttpError(503, "corev is draining for a restart: new reviews are paused, running ones are finishing");
  }
  const options = cleanOptions(rawOptions);
  const mine = (rawOptions as { private?: unknown } | null)?.private === true ? privateTo(options) : undefined;
  if (mine && new Set(refs).size > 1) throw new HttpError(400, "a private review covers one pull request: start one for each");
  const uniq = [...new Set(refs.map((r) => r.trim()).filter(Boolean))];
  if (!uniq.length) throw new HttpError(400, "nothing to review");
  const maxBundle = await policy<number>("limits.max_bundle");
  if (uniq.length > maxBundle) throw new HttpError(400, `a bundle can hold at most ${maxBundle} changes`);
  const maxParallel = await policy<number>("limits.concurrent_reviews");
  for (const r of uniq) resolveRef(w, r); // fail fast on bad refs
  // Enterprise: every repo must be in the member's teams, and auto-post needs its own permission.
  const keys = uniq.map((r) => refRepoKey(w, r));
  for (const k of keys) requireOn("review.run", k);
  if (options.mode === "autopost") {
    try {
      for (const k of keys) await mayAutopost(k);
    } catch (e) {
      // A person asked for something they can't have. A trigger's review still runs, and waits for someone to post it.
      if (!options.trigger) throw e;
      options.mode = "approve";
    }
  }
  checkGrants(options, String(await policy<string>("review.group")));
  const tokensLeft = await checkLimits(ws);
  // A run may not spend past today's token limit.
  if (tokensLeft !== null) options.budget_tokens = Math.max(1000, Math.min(options.budget_tokens ?? Number.MAX_SAFE_INTEGER, tokensLeft));
  // Fail fast when no model is set up, before anything is queued.
  const pv = await policyValues();
  (await picker(w, pv))([options.model ?? "", (pv["models.default"] as string) ?? ""]);
  for (const { job: j } of running.values()) {
    if (j.ws === ws && j.private_to === mine && j.changes.length === uniq.length && uniq.every((r) => j.changes.some((c) => c.ref === r))) {
      // Started again while waiting for CI (a new push, say): look at the head again now.
      if (j.state === "waiting_ci") for (const c of j.changes) wakeWaiting(ws, c.ref);
      return j;
    }
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const job: Job = {
    ...blankJob(`${stamp}-${Math.random().toString(36).slice(2, 7)}`, ws, uniq, Date.now()),
    options,
    ...(attribution() ? { by: attribution() } : {}),
    ...(mine ? { private_to: mine } : {}),
    ...(options.mode === "autopost" ? { post_when_done: true } : {}),
  };
  const abort = new AbortController();
  running.set(job.id, { job, abort });
  report();
  const who = currentWho();
  try {
    await save(job, true);
    await remember(job.id, uniq, who);
  } catch (e) {
    running.delete(job.id);
    report();
    await save({ ...job, state: "error", error: "corev couldn't store this review, so it didn't start" }).catch(() => {});
    throw e;
  }
  launch(w, job, uniq, who, abort, maxParallel);
  return job;
}

/** Whose a private review will be. Only a person can ask for one, and it never posts by itself. */
function privateTo(options: RunOptions): string {
  if (EDITION !== "enterprise") throw new HttpError(400, "private reviews are for organizations: here every review is yours");
  const who = personOf({ who: currentWho() }, "start a private review");
  if (options.trigger || options.mode === "autopost") throw new HttpError(400, "a private review is posted by you, not by itself");
  left.delete(who.id);
  return who.id;
}

/** People who left while a private review of theirs ran: it is deleted once it ends. */
const left = new Set<string>();

/** Deletes the private reviews of someone who left: nobody else may ever see them. */
export async function forgetPrivate(person: string) {
  for (const { job, abort } of running.values()) {
    if (job.private_to !== person) continue;
    left.add(person);
    abort.abort();
  }
  const { store } = tenant();
  for (const { id } of await store.privateReviews(person)) if (!running.has(id)) await store.deleteReview(id);
}

function launch(w: Workspace, job: Job, refs: string[], who: ReturnType<typeof currentWho>, abort: AbortController, maxParallel: number) {
  // A queued run starts from another run's finish: it keeps running as whoever started it.
  const go = (pre?: Change[]) => {
    active++;
    report();
    runAs(who, async () => {
      // Only a count of tries: the review runs without it too.
      await began(job.id).catch((e) => console.error(`[review] ${job.id}: counting this try:`, (e as Error).message));
      await runJob(w, job, refs, abort, pre);
    })
      .catch((e) => console.error(`[review] ${job.id}:`, (e as Error).message))
      .finally(() => {
        active--;
        report();
        if (!leaving && active < maxParallel) queue.shift()?.go();
      });
  };
  // Waiting for CI holds no review slot: the run queues for one once the checks finish.
  const enqueue = (pre?: Change[]) => {
    if (abort.signal.aborted || (!leaving && active < maxParallel)) return go(pre);
    queue.push({ id: job.id, go: () => go(pre) });
    // It was fetched to look at its CI; now it waits its turn.
    job.state = "queued";
    save(job).catch(() => {}); // logged by save
  };
  void runAs(who, () => ciWaitFirst(w, job, refs, abort)).then(enqueue, () => enqueue());
}

/** Tries before a review that never ends counts as one that brings its worker down. */
const MAX_ATTEMPTS = 3;

/**
 * Reviews another replica left unfinished: they start again from the beginning, as whoever started them.
 * `after` starts what follows a finished review, for those that were done.
 */
export async function resumeReviews(ws: string, waiting: Waiting[], after: (id: string) => void) {
  // One that can't be read or stored now mustn't keep the others waiting.
  await Promise.all(waiting.map((r) => surely(`${r.id}: taking it over`, () => resume(ws, r, after))));
}

async function resume(ws: string, { id, refs, who, attempts }: Waiting, after: (id: string) => void) {
  const old = await tenant().store.review<Job>(id);
  // A private review has nothing that follows it.
  if (old?.state === "done" && !old.private_to) {
    following.add(id);
    report();
    return runAs(who, () => after(id));
  }
  if (!old || old.state === "done" || old.state === "error" || old.state === "cancelled") return forget(id);
  if (attempts >= MAX_ATTEMPTS) {
    await save({ ...old, state: "error", error: `corev stopped ${attempts} times while this review ran, so it wasn't tried again` });
    return forget(id);
  }
  const w = await getWorkspace(ws);
  const maxParallel = await policy<number>("limits.concurrent_reviews");
  const job: Job = { ...blankJob(id, ws, refs, old.created), options: old.options, by: old.by, post_when_done: old.post_when_done, ...(old.private_to ? { private_to: old.private_to } : {}) };
  if (attempts) job.notes.push("Started again from the beginning: the server it ran on stopped.");
  const abort = new AbortController();
  running.set(id, { job, abort });
  report();
  await save(job).catch(() => {}); // logged by save
  launch(w, job, refs, who, abort, maxParallel);
}

/** Nothing more follows this finished review: no post, no replies. `notes` are added to it. */
export async function settleReview(id: string, notes: string[] = []) {
  await surely(`${id}: noting that it's finished`, async () => {
    const job = await tenant().store.review<Job>(id);
    if (job?.post_when_done) await save({ ...job, notes: [...job.notes, ...notes], post_when_done: undefined });
  });
  await surely(`${id}: noting that it's finished`, () => forget(id));
  if (following.delete(id)) report();
}

/**
 * CI-aware reviews (§4a): fetches the changes and, when this run waits for CI, waits for
 * each PR's head checks (live as "waiting_ci", cancellable, restarted by a push, ended
 * early by a CI webhook, bounded by ci.wait_timeout_min). Returns the changes as fetched
 * at the end, or undefined to let the run fetch them itself.
 */
async function ciWaitFirst(w: Workspace, job: Job, refs: string[], abort: AbortController): Promise<Change[] | undefined> {
  if (job.options?.ci_wait === false && !job.options.trigger) return undefined;
  let fetched: Change[];
  try {
    job.state = "fetching";
    tell(job, "review", summaryOf(job, w));
    fetched = await Promise.all(refs.map((r) => fetchChange(w, r)));
  } catch {
    return undefined;
  }
  const prs = fetched.filter((c) => c.provider !== "local" && c.number !== null);
  if (!prs.length || abort.signal.aborted) return fetched;
  const layers = resolveAll(await policyLayers(fetched[0].repo));
  const values = Object.fromEntries(Object.entries(layers).map(([k, v]) => [k, v.value]));
  const settings = ciSettings(values, { option: job.options?.ci_wait, triggered: !!job.options?.trigger, locked: !!layers["ci.wait"]?.locked_by });
  if (!settings.wait) return fetched;
  fetched.forEach((c, i) => {
    job.changes[i] = { ...job.changes[i], ref: c.ref, provider: c.provider, repo: c.repo, number: c.number, title: c.title, url: c.url, author: c.author, base_label: c.base_label, head_label: c.head_label, head_sha: c.head_sha, base_sha: c.base_sha, can_post: c.can_post };
  });
  job.title = fetched.length === 1 ? fetched[0].title : fetched.map((c) => c.title).join(" + ");
  job.state = "waiting_ci";
  await save(job);
  const latest = new Map<string, Change>();
  const host = { ...hostFor(w), head: async (ref: string) => {
    const c = await fetchChange(w, ref);
    latest.set(ref, c);
    return c.head_sha || null;
  } };
  const r = await waitForCi(fetched, {
    ws: job.ws,
    host,
    history: new CiHistory(tenant().store.orm),
    settings,
    signal: abort.signal,
    onUpdate: (i, wait) => {
      const c = job.changes[i];
      c.ci = { ...(c.ci ?? { checks: [], suggestions: [], summary: "" }), sha: wait.sha, status: "ok", wait };
      if (wait.sha !== c.head_sha) c.head_sha = wait.sha;
      save(job).catch(() => {}); // logged by save
    },
  });
  const timedOut = r.waits.filter((x) => x?.outcome === "timeout").length;
  if (timedOut) job.notes.push(`CI didn't finish within ${settings.timeoutMin} minutes, so the review started with the checks that had finished.`);
  const moved = r.waits.reduce((n, x) => n + (x?.restarts ?? 0), 0);
  if (moved) job.notes.push(`New commits arrived while waiting for CI; the wait restarted on the latest head.`);
  job.state = "queued";
  await save(job);
  return fetched.map((c, i) => (r.heads[i] !== c.head_sha ? (latest.get(c.ref) ?? c) : c));
}

async function runJob(w: Workspace, job: Job, refs: string[], abort: AbortController, prefetched?: Change[]) {
  const t = tenant();
  try {
    if (abort.signal.aborted) throw new ConnectorError("aborted", "cancelled before it started");
    job.state = "fetching";
    tell(job, "review", summaryOf(job, w));
    const fetched = prefetched ?? (await Promise.all(refs.map((r) => fetchChange(w, r))));
    const ciWaits = job.changes.map((c) => c.ci?.wait);
    fetched.forEach((c, i) => {
      if (!c.diff.trim()) throw new HttpError(422, `${c.ref} has no changes to review`);
      job.changes[i] = {
        ref: c.ref, provider: c.provider, repo: c.repo, number: c.number, title: c.title, url: c.url, author: c.author,
        base_label: c.base_label, head_label: c.head_label, head_sha: c.head_sha, base_sha: c.base_sha, start_sha: c.start_sha,
        can_post: c.can_post, files: [], summary: "",
      };
    });
    job.title = fetched.length === 1 ? fetched[0].title : fetched.map((c) => c.title).join(" + ");
    job.thread = fetched.length === 1 ? threadOf(fetched[0]) : null;
    const total = fetched.reduce((n, c) => n + c.diff.length, 0);
    if (total > 3_000_000) throw new HttpError(422, `the diff is too large to review (${total.toLocaleString()} characters)`);

    const repo = fetched[0].repo;
    const agentStore = t.store.agents;
    const agents = await agentStore.agentMap();
    // Repo setup (§5c): detected from the base branch the first time, then applied as this run's defaults.
    let setup: RepoState | null = null;
    try {
      setup = await detectRepo(job.ws, fetched[0]);
    } catch (e) {
      job.notes.push(`Stack detection failed: ${(e as Error).message}`);
    }
    // Skills that are off in this workspace (turned off, revoked, default_on false), from skill_state and index.json.
    const offSkills = (await runSkills(t.store)).disabled;
    const tuned = setupForRun(setup?.setup, { ...(job.options ?? {}) }, await policyValues(repo), offSkills);
    const values = tuned.values;
    const options: RunOptions = tuned.options;
    fitGroup(options, values);
    job.mode = options.mode ?? (values["review.mode"] as Job["mode"]) ?? "review";
    job.diffs = fetched.map((c) => safeDiff(c.diff, values));

    // Follow-up (§5a): build on the last finished run of this PR. Never on a private one: what it says
    // would go out with this run once that is posted.
    const prevJob = job.thread && !options.fresh ? (await t.store.thread<Job>(job.thread)).find((j) => j.id !== job.id && !j.private_to && j.state === "done" && j.diffs?.[0] !== undefined) : undefined;
    const prev: PreviousRun | undefined = prevJob && {
      id: prevJob.id,
      head_sha: prevJob.changes[0].head_sha,
      base_sha: prevJob.changes[0].base_sha,
      diff: prevJob.diffs![0],
      summary: prevJob.summary,
      findings: prevJob.findings.filter((f) => f.state !== "rejected"),
      rejected: [...(prevJob.rejected ?? []), ...prevJob.findings.filter((f) => f.state === "rejected")],
    };
    const plan = prev && planFollowup(prev, { head_sha: fetched[0].head_sha, base_sha: fetched[0].base_sha, diff: job.diffs[0] }, { mode: values["review.followup"] === "full" ? "full" : "incremental", notes: options.notes });
    if (plan?.include?.length && !options.include?.length) options.include = plan.include;

    // Memory (§5d): workspace and repo notes that match the changed files. The repo's own
    // `.corev/memory/*.md` and skills come from the base branch only (M5), never the PR's head.
    const memory = t.store.memory(redactFromPolicy(values));
    const extras = await repoExtras(fetched[0], redactFromPolicy(values)).catch((e) => ({ memoryScope: "", memory: [], skills: [] as Skill[], notes: [`Couldn't read repo memory and skills from the base branch: ${(e as Error).message}`] }));
    job.notes.push(...extras.notes);
    const memoryScopes = [
      { scope: "tenant", budget: Number(values["memory.budget_tokens"] ?? 1500) },
      ...(fetched[0].provider !== "local" ? [{ scope: `repo:${fetched[0].provider}:${repo}`, budget: Number(values["memory.budget_tokens"] ?? 1500) }] : []),
      ...(fetched[0].provider === "local" && extras.memory.length ? [{ scope: extras.memoryScope, budget: Number(values["memory.budget_tokens"] ?? 1500) }] : []),
    ];
    const changedPaths = fetched.flatMap((c) => annotateDiff(safeDiff(c.diff, values)).files.map((f) => f.path));
    const selected = values["memory.enabled"] === false
      ? { text: "", used: [] }
      : selectMemory({
          scopes: await Promise.all(memoryScopes.map(async (m) => ({ scope: m.scope, entries: [...(await memory.entries({ scope: m.scope })), ...(m.scope === extras.memoryScope ? extras.memory : [])], budgetTokens: m.budget }))),
          changedPaths,
          languages: languagesOf(changedPaths),
        });

    // CI (§4a): the head commits' checks, classified, with redacted log tails for the agents and the CI doctor.
    let ci: CiGathered | undefined;
    if (fetched.some((c) => c.provider !== "local" && c.number !== null)) {
      try {
        const settings = ciSettings(values, { option: options.ci_wait, triggered: !!options.trigger, locked: false });
        ci = await gatherCi(fetched, { host: hostFor(w), history: new CiHistory(t.store.orm), settings, redact: redactFromPolicy(values), waits: ciWaits });
        ci.reports.forEach((r, i) => {
          if (r) job.changes[i].ci = r;
        });
      } catch (e) {
        job.notes.push(`CI results couldn't be read: ${(e as Error).message}`);
      }
    }

    job.state = "reviewing";
    tell(job, "review", summaryOf(job, w));
    const res = await runEngine({
      ci: ci?.reports.some((r) => r?.status === "ok") ? { block: ci.block, doctor: ci.doctor } : undefined,
      review: job.id,
      memory: selected.text,
      followup: plan?.memory ?? "",
      changes: fetched,
      options,
      policy: values,
      agents,
      groups: await agentStore.groups(),
      skills: (await runSkills(t.store, extras.skills)).skills,
      disabledSkills: tuned.disabledSkills,
      pick: await picker(w, values),
      signal: abort.signal,
      fetch: outboundFetch(values),
      emit: (e: RunEvent) => {
        if (e.type === "node") {
          const runs = (job.runs ??= []);
          const i = runs.findIndex((r) => r.node === e.run.node);
          if (i < 0) runs.push(e.run);
          else runs[i] = e.run;
          const finished = runs.filter((r) => r.state !== "queued" && r.state !== "running").length;
          job.progress = runs.length ? finished / runs.length : 0;
        }
        tell(job, "review.run", { ...e, repos: job.changes.map((c) => changeKey(c, w)) });
      },
    });
    job.changes.forEach((c, i) => {
      c.files = res.prepared[i].annotated.files;
      c.summary = res.changeSummaries[i] ?? "";
    });
    job.anchors = res.prepared.map((p) => p.annotated.anchors);
    job.prompt_chars = res.prepared.reduce((n, p) => n + p.annotated.text.length, 0);
    job.findings = res.findings;
    job.rejected = prev?.rejected ?? [];
    if (prev && plan) {
      const merged = mergeFollowup(prev, plan, res.findings);
      job.findings = merged.findings;
      job.followup = {
        from: prev.id,
        mode: plan.interdiff.mode,
        reason: plan.interdiff.mode === "full" ? plan.interdiff.reason : undefined,
        files: plan.include?.length ?? res.prepared[0].annotated.files.length,
        resolved: merged.resolved,
        suppressed: merged.suppressed.length,
        duplicates: merged.duplicates,
      };
      if (merged.suppressed.length) res.notes.push(`${merged.suppressed.length} finding(s) you rejected before were not raised again.`);
    }
    job.memory_used = selected.used.map((u) => ({ id: u.id, scope: u.scope, tab_name: u.tab_name }));
    if (selected.used.length) await memory.markUsed(selected.used.map((u) => u.id));
    job.dropped = res.dropped;
    job.summary = res.summary;
    job.runs = res.runs;
    job.usage = res.usage;
    job.models = res.models;
    job.model = mostUsedModel(res.runs) ?? res.models[0] ?? "";
    job.group = res.group;
    job.effort = res.effort;
    job.notes = [...job.notes, ...res.notes];
    job.stopped = res.stopped;
    // PR title and description suggestions (§5a): one cheap call per PR.
    const wantDescribe = options.describe ?? (res.group !== "quick" && values["review.describe"] !== false);
    if (wantDescribe && !res.stopped) {
      const usage = { ...res.usage };
      await Promise.all(
        fetched.map(async (c, i) => {
          if (c.number === null) return;
          try {
            const m = (await picker(w, values))([options.model ?? "", (values["models.default"] as string) ?? ""]);
            const d = await runDescribe(m.cfg, {
              title: res.texts[i].title,
              body: res.texts[i].body,
              diffText: res.prepared[i].annotated.text,
              files: res.prepared[i].annotated.files.map((f) => ({ path: f.path, status: f.status })),
              memoryBlock: plan?.memory,
              orgInstruction: orgInstruction(values),
            }, { model: m.model, signal: abort.signal, fetch: outboundFetch(values) });
            job.changes[i].description = { ...d.suggestion, model: m.ref };
            job.changes[i].body = res.texts[i].body;
            Object.assign(usage, addUsage(usage, d.usage));
          } catch (e) {
            if (!(e instanceof ConnectorError && e.code === "aborted")) res.notes.push(`The description check failed for ${c.ref}: ${(e as Error).message}`);
          }
        }),
      );
      job.usage = usage;
    }
    // The CI doctor's suggestions: their own thread, never findings.
    for (const { change, ...s } of res.ci?.suggestions ?? []) job.changes[change]?.ci?.suggestions.push(s);
    for (const c of job.changes) if (c.ci?.suggestions.length && res.ci) Object.assign(c.ci, { summary: res.ci.summary, model: res.ci.model });
    job.state = res.stopped === "cancelled" ? "cancelled" : "done";
    job.finished = Date.now();
    const redactions = res.redactions + (ci?.redactions ?? 0);
    if (redactions) await t.store.audit({ actor: "system", action: "guardrail.redacted", target: job.private_to ? null : job.id, detail: { count: redactions } });
    const kept = new Map<string, number>();
    for (const f of res.findings) for (const a of f.agents) kept.set(a, (kept.get(a) ?? 0) + 1);
    // Fixed now: a price that changes later doesn't change what this review cost.
    const priceOf = await priceLookup(t.store);
    for (const r of res.runs) if (r.state !== "queued" && r.state !== "running") r.cost_usd = costOfRun(r, priceOf);
    await t.store.history.record(job.id, repo, res.runs, new Map([...agents.values()].map((a) => [a.id, a.version])), kept);
  } catch (e) {
    if (e instanceof ConnectorError && e.code === "aborted") {
      job.state = "cancelled";
      job.error = null;
    } else {
      job.state = "error";
      job.error = e instanceof HttpError || e instanceof ConnectorError ? e.message : `${(e as Error).name}: ${(e as Error).message}`;
      if (!(e instanceof HttpError) && !(e instanceof ConnectorError)) console.error(e);
    }
  } finally {
    // A finished one goes on in src/triggers/index.ts (auto-post, replies), which settles it.
    const follows = job.state === "done" && !job.private_to;
    if (follows) following.add(job.id);
    await surely(`${job.id}: storing how it ended`, () => save(job));
    running.delete(job.id);
    if (job.private_to && left.has(job.private_to)) await t.store.deleteReview(job.id).catch((e) => console.error(`[review] deleting ${job.id}:`, (e as Error).message));
    if (!follows) await surely(`${job.id}: noting that it ended`, () => forget(job.id));
    await reportMetric(job);
  }
}

/** Tells main how a run ended, for /metrics: state, duration, tokens and cost by model. */
async function reportMetric(job: Job) {
  try {
    const by = new Map<string, { input: number; output: number; cache_read: number; cache_write: number }>();
    const add = (model: string, u: { input_tokens: number; output_tokens: number; cache_read_tokens?: number; cache_write_tokens?: number }) => {
      const m = by.get(model) ?? { input: 0, output: 0, cache_read: 0, cache_write: 0 };
      m.input += u.input_tokens;
      m.output += u.output_tokens;
      m.cache_read += u.cache_read_tokens ?? 0;
      m.cache_write += u.cache_write_tokens ?? 0;
      by.set(model, m);
    };
    for (const r of job.runs ?? []) if (r.usage) add(r.model || job.model || "unknown", r.usage);
    // Usage outside the agent runs (PR description suggestions) goes to the run's main model.
    if (job.usage) {
      const runs = [...by.values()].reduce((n, m) => ({ i: n.i + m.input, o: n.o + m.output }), { i: 0, o: 0 });
      const rest = { input_tokens: Math.max(0, job.usage.input_tokens - runs.i), output_tokens: Math.max(0, job.usage.output_tokens - runs.o) };
      if (rest.input_tokens || rest.output_tokens) add(job.model || "unknown", rest);
    }
    const priceOf = await priceLookup(tenant().store);
    const models = [...by].map(([model, u]) => {
      const p = priceOf(model);
      return { model, ...u, cost_usd: p ? costOf(u, p) : null };
    });
    const state = job.state === "done" || job.state === "cancelled" ? job.state : "error";
    tenant().metric?.("review", { state, seconds: ((job.finished ?? Date.now()) - job.created) / 1000, models });
  } catch (e) {
    console.error("[metrics] review:", (e as Error).message);
  }
}

function mostUsedModel(runs: AgentRun[]): string | undefined {
  const n = new Map<string, number>();
  for (const r of runs) if (r.model) n.set(r.model, (n.get(r.model) ?? 0) + r.usage.input_tokens + r.usage.output_tokens + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** What a run would cost, from each agent's history (or a static guess), before it starts. */
export async function estimateReview(ws: string, refs: string[], rawOptions: unknown = {}): Promise<Estimate & { group: string; effort: Effort; files: number; lines: number; agents: number }> {
  assertTenant(ws);
  const w = await getWorkspace(ws);
  const options = cleanOptions(rawOptions);
  const uniq = [...new Set(refs.map((r) => r.trim()).filter(Boolean))];
  if (!uniq.length) throw new HttpError(400, "nothing to estimate");
  for (const r of uniq) requireOn("review.run", refRepoKey(w, r));
  checkGrants(options, String(await policy<string>("review.group")));
  const changes = await Promise.all(uniq.map((r) => fetchChange(w, r)));
  const t = tenant();
  const tuned = setupForRun((await repoState(t.store, repoKey(changes[0])))?.setup, options, await policyValues(changes[0].repo), []);
  const values = tuned.values;
  fitGroup(tuned.options, values);
  const agentStore = t.store.agents;
  const agents = await agentStore.agentMap();
  const f = forecast({ changes, options: tuned.options, policy: values, agents, groups: await agentStore.groups() });
  const pick = await picker(w, values);
  const modelOf = new Map<string, string>();
  const model = (agent: string) => {
    if (!modelOf.has(agent)) {
      const a = agents.get(agent);
      try {
        modelOf.set(agent, pick([a?.model ?? "", options.model ?? "", (values["models.default"] as string) ?? ""]).ref);
      } catch {
        modelOf.set(agent, "");
      }
    }
    return modelOf.get(agent)!;
  };
  const est = estimate(f.runs, await t.store.history.recent(f.runs.map((r) => r.agent)), {
    model,
    version: (a) => agents.get(a)?.version ?? 1,
    price: await priceLookup(t.store),
  });
  return { ...est, group: f.group, effort: f.effort, files: f.files, lines: f.lines, agents: f.runs.filter((r) => r.task === "review").length };
}

// ---------------------------------------------------------------- posting

export function agentLine(model: string, by: string) {
  return `🤖 **AI agent review**: written by an AI model (${model}) with [corev](https://github.com/phuzle/corev) and posted by ${by}. It only leaves comments; it never approves or requests changes.`;
}

export function commentBody(f: Pick<Finding, "severity" | "category" | "title" | "body" | "suggestion" | "side">) {
  let body = `🤖 **${f.severity[0].toUpperCase()}${f.severity.slice(1)} · ${f.category}: ${f.title}**\n\n${f.body}`;
  if (f.suggestion && f.side === "RIGHT") body += "\n\n```suggestion\n" + f.suggestion.replace(/\n+$/, "") + "\n```";
  return body;
}

export interface PostRequest {
  change: number;
  summary: string;
  /** summaryOnly: goes in the summary instead of as a comment (set by the comment cap). */
  findings: { id: string; body: string; suggestion?: string; summaryOnly?: boolean }[];
}

/** Builds what gets posted for one change of a finished review. Pure, so it can be tested. */
export function buildPost(job: Job, req: PostRequest, by: string) {
  const c = job.changes[req.change];
  const anchors = job.anchors?.[req.change] ?? {};
  const inline: PostComment[] = [];
  const loose: Finding[] = [];
  for (const sel of req.findings) {
    const orig = job.findings.find((f) => f.id === sel.id && f.change === req.change);
    if (!orig) continue;
    const suggestion = sel.suggestion === undefined ? orig.suggestion : String(sel.suggestion);
    // Never post a masked secret placeholder as code.
    const f = { ...orig, body: String(sel.body ?? orig.body).trim(), suggestion: suggestion.includes("«redacted:") ? "" : suggestion };
    const a = findAnchor(anchors, f.path, f.side, f.line, f.start_line);
    if (a.ok && !sel.summaryOnly) inline.push({ path: f.path, old_path: f.old_path, side: f.side, line: f.line, start_line: a.start_line, line_pair: a.line_pair, body: commentBody(f), key: f.id });
    else loose.push(f);
  }
  let body = agentLine(job.model || "unknown model", by);
  const others = job.changes.filter((_, i) => i !== req.change);
  if (others.length) body += `\n\nReviewed as one bundle with ${others.map((o) => (o.url ? `[${o.repo}${o.number ? `#${o.number}` : ""}](${o.url})` : o.repo)).join(", ")}.`;
  if (req.summary.trim()) body += `\n\n${req.summary.trim()}`;
  if (loose.length) body += `\n\n**Other findings** (not on a changed line):\n${loose.map((f) => `- \`${f.path}:${f.line}\` **${f.severity} · ${f.title}**: ${f.body}`).join("\n")}`;
  return { change: c, inline, loose, body };
}

/** Changes with a post in flight, so two clicks can't post twice. One worker per tenant, so memory is enough. */
const posting = new Set<string>();

/** Posts a private review as its owner: with their own account, in `w`. */
export interface PostAs {
  w: Workspace;
  login: string;
}

/** `auto`: an auto-post after a triggered run, with no person approving: policy must allow it (checkPost). */
export async function postReview(ws: string, id: string, req: PostRequest, opts: { auto?: boolean; as?: PostAs } = {}) {
  const key = `${ws}/${id}/${req.change}`;
  if (posting.has(key)) throw new HttpError(409, "already posting this change");
  posting.add(key);
  try {
    return await using(id, () => postOnce(ws, id, req, opts.auto === true, opts.as));
  } finally {
    posting.delete(key);
  }
}

/** corev's own account never posts, files or suggests from a private review. */
export function onlyPublic(job: Pick<Job, "private_to">) {
  if (job.private_to) throw new HttpError(409, "only you can see this review: post it as yourself first");
}

/** Changes of one stored review take turns: each reads it, changes it and writes it whole. */
const turns = new Map<string, Promise<unknown>>();
function changing<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const next = (turns.get(id) ?? Promise.resolve()).then(fn, fn);
  const done = next.then(
    () => {},
    () => {},
  );
  turns.set(id, done);
  void done.then(() => {
    if (turns.get(id) === done) turns.delete(id);
  });
  return next;
}

/** Notes on the stored review that a post begins (or, undefined, that it surely didn't go out). */
const markPosting = (id: string, change: number, at: number | undefined) =>
  changing(id, async () => {
    const job = await getJob(tenant().id, id);
    job.changes[change]!.posting = at;
    await save(job);
  });

async function postOnce(ws: string, id: string, req: PostRequest, auto = false, as?: PostAs) {
  const w = as?.w ?? (await getWorkspace(ws));
  const job = await getJob(ws, id);
  if (!as) onlyPublic(job);
  else if (!job.private_to) throw new HttpError(409, "this review isn't private any more: reload it");
  if (job.state !== "done") throw new HttpError(409, "this review isn't finished");
  const c = job.changes[req.change];
  if (!c) throw new HttpError(400, "no such change in this review");
  if (!c.can_post) throw new HttpError(400, "local changes can't be posted: copy the review as Markdown instead");
  if (c.posted) throw new HttpError(409, `already posted: ${c.posted.url}`);
  if (c.posting) {
    // corev stopped in the middle of an earlier post. It never posts again by itself; a person who has looked may.
    if (!auto) await markPosting(id, req.change, undefined);
    throw new HttpError(409, `corev stopped while it was posting this. Look at ${c.ref} first: it may be there already. If it isn't, ${auto ? "post it from the review" : "post again"}`);
  }
  requireOn(auto ? "review.autopost" : as ? "review.act" : "review.post", repoKey(c));
  const provider = providerFor(c.provider, c.ref);
  if (!provider?.post) throw new HttpError(400, `posting to ${c.provider} isn't supported yet`);
  const who = as ?? (await provider.whoami(w));
  if (!who) throw new HttpError(401, `not signed in to ${c.provider} in this workspace`);
  // Posting guardrails: the person clicking Post is the approval; policy may still block or trim.
  const values = await policyValues(c.repo);
  const selected = req.findings.map((sel) => job.findings.find((f) => f.id === sel.id && f.change === req.change)).filter((f): f is Finding => !!f);
  const check = checkPost({ repo: c.repo, approved: !auto, findings: selected.map((f) => ({ id: f.id, severity: f.severity, suggestion: f.suggestion, inline: f.inline })), policy: auto ? { ...values, "review.mode": (await lockedMode(c.repo)) ?? job.options?.mode } : values });
  if (!check.allowed) {
    await tenant().store.audit({ actor: "system", action: "guardrail.post_blocked", target: job.private_to ? null : job.id, detail: { by: check.blocked_by } });
    throw new HttpError(403, `posting blocked by policy (${check.blocked_by}): ${check.dropped[0]?.detail ?? ""}`.trim());
  }
  const keep = new Set(check.kept.map((k) => k.id));
  const toSummary = new Set(check.dropped.filter((d) => d.reason === "posting.max_comments").map((d) => d.id));
  req = { ...req, findings: req.findings.filter((f) => keep.has(f.id) || toSummary.has(f.id)).map((f) => (toSummary.has(f.id) ? { ...f, summaryOnly: true } : f)) };
  const { inline, loose, body } = buildPost(job, req, who.login);
  if (!inline.length && !loose.length && !req.summary.trim()) throw new HttpError(400, "nothing to post");
  await markPosting(id, req.change, Date.now());
  tenant().current?.();
  const res = await provider.post!(w, { ref: c.ref, head_sha: c.head_sha, base_sha: c.base_sha, start_sha: c.start_sha, body, comments: inline }).catch(async (e) => {
    await markPosting(id, req.change, undefined).catch(() => {});
    throw e;
  });
  const posted = { url: res.url, at: Date.now(), inline: res.inline, failed: res.failed + loose.length, by: who.login, ...(res.ids && Object.keys(res.ids).length ? { ids: res.ids } : {}), ...(auto ? { auto: true } : {}) };
  await tenant().store.audit({ actor: who.login, action: "review.posted", target: job.id, detail: { change: req.change, inline: res.inline, summary_only: loose.length, trimmed: check.dropped.length, ...(auto ? { auto: true } : {}) } });
  // Re-read: the review may have been edited while the host was answering.
  const latest = await changing(id, async () => {
    const now = await getJob(ws, id);
    now.changes[req.change].posted = posted;
    delete now.changes[req.change].posting;
    // It is on the pull request now, for everyone who can read that.
    if (now.private_to) now.was_private = true;
    delete now.private_to;
    await save(now);
    return now;
  });
  // CI suggestions (§4a) go with the review by default, as their own comment. A failure
  // here leaves them on the CI tab to post by hand; the review is already posted.
  const ci = latest.changes[req.change].ci;
  if (!as && values["ci.post_suggestions"] === "with_review" && ci?.suggestions.length && !ci.posted) await postCiOnce(ws, id, req.change, true).catch(() => {});
  return posted;
}

/** Post the CI doctor's suggestions as their own PR comment, apart from the review. Once per change. */
export const postCiSuggestions = (ws: string, id: string, change: number) => postCiOnce(ws, id, change, false);

async function postCiOnce(ws: string, id: string, change: number, auto: boolean) {
  const key = `ci:${ws}/${id}/${change}`;
  if (posting.has(key)) throw new HttpError(409, "already posting these CI suggestions");
  posting.add(key);
  try {
    return await using(id, () => postCiNow(ws, id, change, auto));
  } finally {
    posting.delete(key);
  }
}

async function postCiNow(ws: string, id: string, change: number, auto: boolean) {
  const w = await getWorkspace(ws);
  const job = await getJob(ws, id);
  if (job.state !== "done") throw new HttpError(409, "this review isn't finished");
  onlyPublic(job);
  const c = job.changes[change];
  if (c) requireOn("review.post", repoKey(c));
  const mark = (at: number | undefined) =>
    changing(id, async () => {
      const now = await getJob(ws, id);
      const ci = now.changes[change]?.ci;
      if (!ci) return;
      ci.posting = at;
      await save(now);
    });
  if (c?.ci?.posting) {
    // As for the review itself: only a person who has looked posts again.
    if (!auto) await mark(undefined);
    throw new HttpError(409, `corev stopped while it was posting these. Look at ${c.ref} first: they may be there already. If they aren't, post again`);
  }
  await mark(Date.now());
  tenant().current?.();
  const posted = await postCi(w, `${ws}/${id}/${change}`, c, c && providerFor(c.provider, c.ref), await policyValues(c?.repo)).catch(async (e) => {
    await mark(undefined).catch(() => {});
    throw e;
  });
  // Re-read: the review may have changed while the host was answering.
  const latest = await changing(id, async () => {
    const now = await getJob(ws, id);
    now.changes[change].ci!.posted = posted;
    delete now.changes[change].ci!.posting;
    await save(now);
    return now;
  });
  await tenant().store.audit({ actor: posted.by, action: "review.ci_posted", target: id, detail: { change, suggestions: latest.changes[change].ci!.suggestions.length } });
  return posted;
}

const repoScope = (c: Pick<JobChange, "provider" | "repo">) => (c.provider === "local" ? "tenant" : `repo:${c.provider}:${c.repo}`);

/**
 * A person accepts or rejects a finding. A rejection (with its reason) is kept
 * for the PR's later runs, and repeated reasons become memory proposals.
 */
export const setFindingState = (ws: string, id: string, findingId: string, state: "open" | "accepted" | "rejected", reason: string, actor: string) => using(id, () => setState(ws, id, findingId, state, reason, actor));

async function setState(ws: string, id: string, findingId: string, state: "open" | "accepted" | "rejected", reason: string, actor: string) {
  const { job, f } = await changing(id, async () => {
    const job = await getJob(ws, id);
    if (running.has(id)) throw new HttpError(409, "this review is still running");
    const f = job.findings.find((x) => x.id === findingId);
    if (!f) throw new HttpError(404, "no such finding");
    if (job.changes[f.change]) requireOn("review.run", repoKey(job.changes[f.change]));
    if (!["open", "accepted", "rejected"].includes(state)) throw new HttpError(400, "state is open, accepted or rejected");
    f.state = state;
    f.reason = state === "rejected" ? reason.trim().slice(0, 1000) || undefined : undefined;
    await save(job);
    return { job, f };
  });
  const t = tenant();
  // Of a private review the audit log says only that it was started and posted.
  if (!job.private_to) await t.store.audit({ actor, action: `finding.${state}`, target: `${id}/${findingId}`, detail: { reason: f.reason } });
  // What someone says in a private review proposes no memory for others.
  if (state === "rejected" && f.reason && !job.private_to) {
    const c = job.changes[f.change];
    const values = await policyValues(c.repo);
    if (values["memory.enabled"] !== false) {
      const recent = (await t.store.reviews<Job>(200)).filter((j) => !j.private_to && j.changes.some((x) => x.repo === c.repo && x.provider === c.provider));
      const rejections = recent.flatMap((j) => j.findings.filter((x) => x.state === "rejected" && x.reason).map((x) => ({ id: `${j.id}/${x.id}`, path: x.path, category: x.category, title: x.title, reason: x.reason! })));
      const memory = t.store.memory(redactFromPolicy(values));
      for (const draft of proposeFromRejections(rejections)) {
        const { proposal, created } = await memory.propose("corev", { ...draft, scope: repoScope(c) });
        if (created && values["memory.auto_accept"] === true) await memory.approveProposal("corev", proposal.id);
      }
    }
  }
  return f;
}

async function describedChange(ws: string, id: string, change: number, perm: "review.post" | "review.edit_description") {
  const w = await getWorkspace(ws);
  const job = await getJob(ws, id);
  const c = job.changes[change];
  if (!c) throw new HttpError(400, "no such change in this review");
  requireOn(perm, repoKey(c));
  onlyPublic(job);
  if (!c.description || c.description.current_ok) throw new HttpError(409, "there is no suggested description for this change");
  if (!c.can_post) throw new HttpError(400, "local changes can't be updated: copy the suggestion instead");
  const provider = providerFor(c.provider, c.ref)!;
  const who = await provider?.whoami(w);
  if (!who) throw new HttpError(401, `not signed in to ${c.provider} in this workspace`);
  return { w, job, c, provider, who };
}

/** Post the suggested title and description as a comment on the PR. */
export const postDescription = (ws: string, id: string, change: number, edited?: { title?: string; description?: string }) => using(id, () => postDescriptionNow(ws, id, change, edited));

async function postDescriptionNow(ws: string, id: string, change: number, edited?: { title?: string; description?: string }) {
  const { w, job, c, provider, who } = await describedChange(ws, id, change, "review.post");
  if (c.description!.posted) throw new HttpError(409, `already posted: ${c.description!.posted.url}`);
  if (!provider.post) throw new HttpError(400, `posting to ${c.provider} isn't supported yet`);
  if ((await policyValues(c.repo))["posting.enabled"] === false) throw new HttpError(403, "posting is turned off by policy (posting.enabled)");
  const s = { ...c.description!, title: edited?.title ?? c.description!.title, description: edited?.description ?? c.description!.description };
  if (`${s.title}\n${s.description}`.includes("«redacted:")) throw new HttpError(400, "the suggestion contains a masked secret; edit it out first");
  const res = await provider.post(w, { ref: c.ref, head_sha: c.head_sha, base_sha: c.base_sha, start_sha: c.start_sha, body: suggestionComment(s, who.login, c.description!.model), comments: [] });
  c.description!.posted = { url: res.url, at: Date.now(), by: who.login };
  await save(job);
  await tenant().store.audit({ actor: who.login, action: "review.description_posted", target: job.id, detail: { change } });
  return c.description!.posted;
}

/** Replace the PR's title and description: the one edit corev makes to a PR, off unless policy allows it. */
export const applyDescription = (ws: string, id: string, change: number, edited: { title?: string; description?: string }) => using(id, () => applyDescriptionNow(ws, id, change, edited));

async function applyDescriptionNow(ws: string, id: string, change: number, edited: { title?: string; description?: string }) {
  const { w, job, c, provider, who } = await describedChange(ws, id, change, "review.edit_description");
  const values = await policyValues(c.repo);
  const title = edited.title ?? c.description!.title;
  const body = edited.description ?? c.description!.description;
  const verdict = checkApply({ allowed: values["review.edit_description"] === true, permitted: true, can_post: c.can_post, title, body });
  if (!verdict.ok) throw new HttpError(403, verdict.reason);
  if (!provider.updateDescription) throw new HttpError(400, `${c.provider} doesn't support editing descriptions yet`);
  await provider.updateDescription(w, c.ref, { title: title.trim() || undefined, body });
  c.description!.applied = { at: Date.now(), by: who.login };
  await save(job);
  await tenant().store.audit({ actor: who.login, action: "review.description_applied", target: job.id, detail: { change, title_changed: !!title.trim() } });
  return c.description!.applied;
}

/** The review as Markdown (for local changes, or to paste anywhere). */
export function toMarkdown(job: Job) {
  const lines = [`# ${job.title}`, "", `_AI agent review by ${job.model} with corev._`, ""];
  if (job.summary) lines.push(job.summary, "");
  job.changes.forEach((c, i) => {
    if (job.changes.length > 1) lines.push(`## ${c.title}`, c.url ?? c.ref, "");
    if (c.summary && job.changes.length > 1) lines.push(c.summary, "");
    for (const f of job.findings.filter((x) => x.change === i)) {
      lines.push(`### ${f.severity.toUpperCase()} · ${f.category}: ${f.title}`, `\`${f.path}:${f.start_line ? `${f.start_line}-` : ""}${f.line}\``, "", f.body, "");
      if (f.suggestion) lines.push("```", f.suggestion.replace(/\n+$/, ""), "```", "");
    }
  });
  return lines.join("\n");
}


// ---------------------------------------------------------------- repo setup

/** The repo's detected stack and setup; detects it first when asked or when it's new. */
export async function repoSetup(ws: string, ref: string, detect: boolean) {
  requireOn("repos.manage", refRepoKey(await getWorkspace(ws), ref));
  const c = await fetchChange(await getWorkspace(ws), ref);
  const state = detect ? await detectRepo(ws, c, true) : (await repoState(tenant().store, repoKey(c)) ?? (await detectRepo(ws, c)));
  if (!state && c.provider !== "local") throw new HttpError(501, `stack detection needs the base branch's file list, which ${c.provider} can't give corev yet`);
  return state;
}

export async function acceptRepoSetup(ws: string, ref: string, keys: string[], actor: string) {
  requireOn("repos.manage", refRepoKey(await getWorkspace(ws), ref));
  const c = await fetchChange(await getWorkspace(ws), ref);
  try {
    const s = await acceptPending(tenant().store, repoKey(c), keys, await lockedSetupKeys(c.repo));
    await tenant().store.audit({ actor, action: "repo.setup.accept", target: s.key, detail: { keys } });
    return s;
  } catch (e) {
    throw new HttpError(409, (e as Error).message);
  }
}

export async function editRepoSetup(ws: string, ref: string, setup: RepoSetup, edited: string[], actor: string) {
  requireOn("repos.manage", refRepoKey(await getWorkspace(ws), ref));
  const c = await fetchChange(await getWorkspace(ws), ref);
  try {
    const s = await editSetup(tenant().store, repoKey(c), setup, edited);
    await tenant().store.audit({ actor, action: "repo.setup.edit", target: s.key, detail: { keys: edited } });
    return s;
  } catch (e) {
    throw new HttpError(409, (e as Error).message);
  }
}
