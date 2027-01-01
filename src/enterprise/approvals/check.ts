import { getWorkspace, type Workspace } from "../../config";
import { HttpError } from "../../exec";
import { pool } from "../../providers/host";
import { appReadToken, nextLink, rest, send, failure, withScopedToken } from "../../providers/github";
import { holdBackground } from "../../worker/background";
import { inWorker, tenant } from "../../worker/context";
import { countPull, githubSource, isMet, ownApprovals, type Pull, pullOf, refOf } from "./count";
import { people } from "./people";
import { branchMatches, listRules } from "./rules";

// corev's check on GitHub, "corev/approvals", for repos where an admin made GitHub ask for it
// (enforce.ts). It is a commit status: pending until every rule is met, then success. A commit without
// one can't merge, so corev being down, or an error here, holds a merge back and never lets one through.

export const CONTEXT = "corev/approvals";

/** What an admin turned on for one repo: kv "approvals.enforced:<repo key>". */
export interface Enforcement {
  key: string;
  /** turning_on: corev was writing the ruleset, and may not have finished. */
  state: "turning_on" | "on";
  ruleset_id: number | null;
  /** The GitHub App the ruleset takes the check from. */
  app: number;
  /** Branch patterns in the ruleset. */
  branches: string[];
  by: string;
  at: number;
}
const ENFORCED = "approvals.enforced:";
const POSTED = "approvals.posted:";

export const enforcements = async () => (await tenant().store.entries<Enforcement>(ENFORCED)).map((e) => e.value);
export const enforcementOf = (key: string) => tenant().store.get<Enforcement>(ENFORCED + key.toLowerCase());
export async function saveEnforcement(e: Enforcement) {
  await tenant().store.set(ENFORCED + e.key.toLowerCase(), e);
  holdBackground("approvals.check", true);
}
export async function dropEnforcement(key: string) {
  await tenant().store.delete(ENFORCED + key.toLowerCase());
  // What it posted stays noted: those commits are still green if the repo is enforced again.
  watch.delete(key.toLowerCase());
  holdBackground("approvals.check", (await enforcements()).length > 0);
}

export const nameOf = (key: string): [string, string] => key.slice(key.indexOf(":") + 1).split("/") as [string, string];

// ---------------------------------------------------------------- open pull requests

const PAGE = 100;
const MAX_PAGES = 30;

/** Every open PR. Throws past 3,000: a commit could then be in one corev hasn't seen. */
export async function openPulls(w: Workspace, key: string): Promise<Pull[]> {
  const first = await readOpen(w, key, "asc");
  if (first.length < PAGE) return first;
  // One that closes while corev reads moves the next page up, and another is skipped. Read from the other
  // end too. One that closed in between only asks for more, until the next look.
  const all = new Map(first.map((p) => [p.number, p]));
  for (const p of await readOpen(w, key, "desc")) all.set(p.number, p);
  return [...all.values()];
}

async function readOpen(w: Workspace, key: string, direction: "asc" | "desc"): Promise<Pull[]> {
  const [o, r] = nameOf(key);
  const token = await appReadToken(w, o, r);
  const out: Pull[] = [];
  let url: string | null = `/repos/${o}/${r}/pulls?state=open&sort=created&direction=${direction}&per_page=${PAGE}`;
  for (let i = 0; url; i++) {
    if (i >= MAX_PAGES) throw new Error(`${o}/${r} has more than ${MAX_PAGES * PAGE} open pull requests: corev can't check them all`);
    const res: Response = await send(w.github.host, token, "GET", url);
    if (!res.ok) throw await failure(res, "GET", url);
    for (const x of (await res.json()) as any[]) out.push(pullOf(o, r, key, x));
    url = nextLink(res.headers.get("link"));
  }
  return out;
}

interface Verdict {
  state: "success" | "pending";
  /** Shown on GitHub to everyone who sees the PR: counts only, no names of rules or people. */
  text: string;
}

const ofApprovals = (have: number, need: number) => `${have} of ${need} approval${need === 1 ? "" : "s"}`;

/** A PR's number, or a commit. */
type Spot = number | string;

const covered = (branches: string[], base: string) => branches.some((b) => branchMatches(b, base));

/** Where every open PR into `branches` stands, by commit; `failed`: the commits it couldn't count. One commit has one status, so all of its PRs have to be met. */
export async function judge(w: Workspace, pulls: Pull[], branches: string[], only?: Set<Spot>): Promise<{ verdicts: Map<string, Verdict>; failed: string[] }> {
  const [rules, who] = await Promise.all([listRules(), people(w, true)]);
  const from = githubSource(w, true);
  const shas = new Map<string, Pull[]>();
  for (const p of pulls) if (covered(branches, p.base)) shas.set(p.head_sha, [...(shas.get(p.head_sha) ?? []), p]);
  const verdicts = new Map<string, Verdict>();
  const failed: string[] = [];
  const todo = [...shas].filter(([sha, ps]) => !only || only.has(sha) || ps.some((p) => only.has(p.number)));
  await pool(todo, 6, async ([sha, ps]) => {
    try {
      const counted = (await Promise.all(ps.map(async (p) => countPull(p, rules, who, from, await ownApprovals(refOf(w.github.host, p), who))))).flat();
      const open = counted.filter((c) => c.have < c.need);
      verdicts.set(sha, {
        state: isMet(counted) ? "success" : "pending",
        text: !counted.length ? "No approval rule applies to this" : !open.length ? "Approved as the rules ask" : counted.length === 1 ? `${ofApprovals(open[0]!.have, open[0]!.need)}` : `${counted.length - open.length} of ${counted.length} approval rules met`,
      });
    } catch (e) {
      failed.push(sha);
      console.error(`[approvals] ${ps.map((p) => `${p.key}#${p.number}`).join(", ")}:`, (e as Error).message);
    }
  });
  return { verdicts, failed };
}

/** One look at a repo at a time: an older answer must not overwrite a newer one. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const k = `${tenant().id}|${key.toLowerCase()}`;
  const next = (turns.get(k) ?? Promise.resolve()).then(fn, fn);
  const done = next.then(
    () => {},
    () => {},
  );
  turns.set(k, done);
  void done.then(() => turns.get(k) === done && turns.delete(k));
  return next;
}

/** What corev last set on a commit, by commit. UNSURE: it asked, and doesn't know whether GitHub took it. */
type Posted = Record<string, string>;
const UNSURE = "?";
const postedOf = async (key: string) => (await tenant().store.get<Posted>(POSTED + key.toLowerCase())) ?? {};
/** With the app: GitHub takes the check from one app only, so what an earlier one set says nothing. */
const markOf = (app: number, v: Verdict) => `${app}|${v.state}|${v.text}`;
const maybeGreen = (mark: string) => !mark.includes("|pending|");

/** Since when corev can't count something: "<repo key>|<commit>", or "<repo key>|" for its open PRs. */
const missing = new Map<string, number>();
const PATIENCE_MS = 30_000;
/** Has this failed for a while, so that an old green check can't be trusted any more? */
function tooLong(id: string): boolean {
  const since = missing.get(id) ?? Date.now();
  if (missing.size > 5000) missing.clear();
  missing.set(id, since);
  return Date.now() - since >= PATIENCE_MS;
}
const UNCOUNTED: Verdict = { state: "pending", text: "corev couldn't count the approvals" };

/** Judges a repo's open PRs (or `only` these PRs and commits) and posts what changed. Returns the commits it couldn't judge or post; throws when it can't list the open PRs. */
export function refresh(key: string, only?: Set<Spot>): Promise<string[]> {
  return inTurn(key, async () => {
    const e = await enforcementOf(key);
    if (!e) return [];
    const w = await getWorkspace(tenant().id);
    const app = w.github.app?.id ?? 0;
    const id = `${w.id}|${key.toLowerCase()}|`;
    const { store } = tenant();
    const at = POSTED + key.toLowerCase();
    const posted = { ...(await postedOf(key)) };
    const [o, r] = nameOf(key);
    let unlisted: unknown;
    const pulls = await openPulls(w, key).catch((err) => {
      if (!tooLong(id)) throw err;
      unlisted = err;
      return null;
    });
    if (pulls) missing.delete(id);
    const { verdicts, failed } = pulls ? await judge(w, pulls, e.branches, only) : { verdicts: new Map<string, Verdict>(), failed: Object.keys(posted) };
    for (const sha of verdicts.keys()) missing.delete(id + sha);
    for (const sha of failed) if (maybeGreen(posted[sha] ?? UNSURE) && (!pulls || tooLong(id + sha))) verdicts.set(sha, UNCOUNTED);
    const todo = [...verdicts].filter(([sha, v]) => posted[sha] !== markOf(app, v));

    // A commit that left: closed, pushed over, or moved to another branch. Left green, it could be opened
    // again and merged before corev looks, whatever happened to its approvals in between.
    const heads = new Set(pulls?.filter((p) => covered(e.branches, p.base)).map((p) => p.head_sha));
    const left = pulls ? Object.keys(posted).filter((sha) => !heads.has(sha)) : [];
    for (const sha of left) if (!maybeGreen(posted[sha]!)) delete posted[sha];
    await pool(left.filter((sha) => posted[sha]), 4, async (sha) => {
      try {
        const now = await leftAs(w, o, r, sha, e.branches);
        if (now === "merged") delete posted[sha];
        else if (now === "open") failed.push(sha);
        else todo.push([sha, { state: "pending", text: "Not in an open pull request" }]);
      } catch (err) {
        failed.push(sha);
        console.error(`[approvals] ${key}@${sha.slice(0, 7)}:`, (err as Error).message);
      }
    });

    if (todo.length) {
      // Saved before asking: an answer that is lost, or a worker that stops here, must not leave a green
      // check that corev takes for the old one.
      for (const [sha] of todo) posted[sha] = UNSURE;
      await store.set(at, posted);
      await withScopedToken(w, o, r, { statuses: "write", metadata: "read" }, (token) =>
        pool(todo, 4, async ([sha, v]) => {
          try {
            await rest(w.github.host, token, "POST", `/repos/${o}/${r}/statuses/${sha}`, { body: { state: v.state, context: CONTEXT, description: v.text } });
            posted[sha] = markOf(app, v);
          } catch (err) {
            if (left.includes(sha) && noCommit(err)) {
              delete posted[sha];
              return;
            }
            failed.push(sha);
            console.error(`[approvals] posting the check on ${key}@${sha.slice(0, 7)}:`, (err as Error).message);
          }
        }),
      );
    }
    await store.set(at, posted);
    if (!pulls) throw unlisted;
    return [...new Set(failed)];
  });
}

/** GitHub doesn't have this commit any more. */
const noCommit = (e: unknown) => e instanceof HttpError && (e.status === 404 || e.status === 422);

/** What became of a commit that no open PR corev listed has as its head. */
async function leftAs(w: Workspace, o: string, r: string, sha: string, branches: string[]): Promise<"merged" | "open" | "gone"> {
  const list: any[] = await rest(w.github.host, await appReadToken(w, o, r), "GET", `/repos/${o}/${r}/commits/${sha}/pulls?per_page=100`).catch((e) => {
    if (noCommit(e)) return [];
    throw e;
  });
  const mine = list.filter((x) => x.head?.sha === sha && covered(branches, x.base?.ref ?? ""));
  // Opened again while corev was reading: for the next look.
  if (mine.some((x) => x.state === "open")) return "open";
  return mine.some((x) => x.merged_at) ? "merged" : "gone";
}

// ---------------------------------------------------------------- watching

interface Watched {
  etag?: string;
  /** PR number → its commit, and everything that says it changed. */
  seen: Map<number, { sha: string; now: string }>;
  /** To judge at the next look. */
  again: Set<Spot>;
  /** When every open PR was last judged. */
  full: number;
  /** When the green ones were. */
  green: number;
  /** The members, teams and rules at the last full look. */
  asked: string;
}
const watch = new Map<string, Watched>();
const FULL_MS = 3_600_000;
/** Losing access to a repo changes nothing on a PR, so what is green is counted again this often. */
const GREEN_MS = 600_000;
const TICK_MS = 45_000;

/** Looks that are running. `more`: something happened meanwhile, so one more follows, however often it did. */
const looking = new Map<string, { more: boolean; done: Promise<void> }>();

/** Looks for changed PRs. GitHub answers an unchanged list without counting it against the app. */
export function lookAt(key: string): Promise<void> {
  const k = key.toLowerCase();
  const on = looking.get(k);
  if (on) {
    on.more = true;
    return on.done;
  }
  const me = { more: false, done: Promise.resolve() };
  looking.set(k, me);
  me.done = (async () => {
    try {
      do {
        me.more = false;
        await look(key);
      } while (me.more);
    } finally {
      if (looking.get(k) === me) looking.delete(k);
    }
  })();
  return me.done;
}

async function look(key: string): Promise<void> {
  const k = key.toLowerCase();
  const w = await getWorkspace(tenant().id);
  const mine: Watched = watch.get(k) ?? { seen: new Map(), again: new Set(), full: 0, green: 0, asked: "" };
  watch.set(k, mine);
  const asked = JSON.stringify([await people(w), await listRules()]);
  const began = Date.now();
  let all = asked !== mine.asked || began - mine.full > FULL_MS;
  /** Changed in the second GitHub answered in: a later change in it would look the same. */
  const unsettled: number[] = [];
  // The list first: what changes while corev judges is then new to the next look. Closed ones too: their commits stop being green.
  const [o, r] = nameOf(key);
  const path = `/repos/${o}/${r}/pulls?state=all&sort=updated&direction=desc&per_page=${PAGE}`;
  const res = await send(w.github.host, await appReadToken(w, o, r), "GET", path, mine.etag ? { headers: { "If-None-Match": mine.etag } } : {});
  const blind = res.status !== 304 && !res.ok;
  if (blind) {
    // Judges every PR now and then instead. When the open ones can't be listed either, refresh takes green checks back.
    all ||= began - mine.full > GREEN_MS;
    mine.etag = undefined;
  } else if (res.status !== 304) {
    const list = (await res.json()) as any[];
    const answered = Date.parse(res.headers.get("date") ?? "");
    const posted = await postedOf(key);
    let changed = 0;
    for (const x of list) {
      const now = [x.updated_at, x.state, x.head.sha, x.base.ref].join("|");
      const was = mine.seen.get(x.number);
      if (answered - Date.parse(x.updated_at) < 2000) unsettled.push(x.number);
      if (was?.now === now) continue;
      changed++;
      // Its commits too: another PR can have the same one. A closed PR matters only for a commit corev has set its check on.
      const spots: Spot[] = [x.head.sha, ...(was ? [was.sha] : [])];
      if (x.state === "open" || spots.some((s) => posted[s])) for (const s of [x.number, ...spots]) mine.again.add(s);
      mine.seen.set(x.number, { sha: x.head.sha, now });
    }
    // A whole page of changes: there may be more behind it.
    if (changed >= PAGE) all = true;
    mine.etag = res.headers.get("etag") ?? undefined;
  }
  const green = began - mine.green > GREEN_MS;
  if (green && !all) for (const [sha, mark] of Object.entries(await postedOf(key))) if (maybeGreen(mark)) mine.again.add(sha);
  if (all || blind || mine.again.size) {
    const todo = mine.again;
    mine.again = new Set();
    try {
      for (const s of await refresh(key, all ? undefined : todo)) mine.again.add(s);
    } catch (e) {
      for (const s of todo) mine.again.add(s);
      // Checks may have been taken back: every PR at the next look.
      mine.full = 0;
      throw e;
    }
  }
  for (const n of unsettled) mine.again.add(n);
  if (green || all) mine.green = began;
  if (!all) return;
  mine.full = began;
  mine.asked = asked;
}

export async function tick(): Promise<void> {
  const all = await enforcements();
  holdBackground("approvals.check", all.length > 0);
  await pool(all, 6, async (e) => {
    // A slow one holds up no other.
    if (!looking.has(e.key.toLowerCase())) await lookAt(e.key).catch((err) => console.error(`[approvals] ${e.key}:`, (err as Error).message));
  });
}

/** Something may have changed in `key` (or everywhere): look soon, without making anyone wait. */
const soon = new Map<string, ReturnType<typeof setTimeout>>();
export function lookSoon(key?: string, pr?: number) {
  const id = key?.toLowerCase() ?? "";
  if (pr) watch.get(id)?.again.add(pr);
  if (soon.has(id)) return;
  const t = setTimeout(() => {
    soon.delete(id);
    void (async () => {
      if (!key) return tick();
      if (await enforcementOf(key)) await lookAt(key);
    })().catch((e) => console.error(`[approvals] ${key ?? "looking"}:`, (e as Error).message));
  }, 300);
  t.unref?.();
  soon.set(id, t);
}

let started = false;
/** Once per worker: keeps the check up to date, and the worker running, while any repo is enforced. */
export function startWatching() {
  if (started || !inWorker()) return;
  started = true;
  const look = () => void tick().catch((e) => console.error("[approvals]", (e as Error).message));
  setTimeout(look, 0).unref?.();
  setInterval(look, TICK_MS).unref?.();
}

/** Tests: a fresh worker. */
export function forgetWatching() {
  watch.clear();
  missing.clear();
  looking.clear();
  for (const t of soon.values()) clearTimeout(t);
  soon.clear();
}
