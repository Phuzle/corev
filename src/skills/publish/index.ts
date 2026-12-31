import { createHash } from "node:crypto";
import { builtinSkills, parseSkill } from "../../engine/skills";
import { HttpError } from "../../exec";
import type { Resolved } from "../../policy/resolve";
import { type PublishAccount, type PublishChecks, type PublishDetails, type PublishedPr, type PublishFixture, publisherOf, type PublishPlan, type PublishState } from "../../shared/skill-publish";
import { type InstallReview, type ModelCheck, partlyChecked } from "../../shared/skill-sources";
import type { TenantStore } from "../../store/tenant";
import { type MarketIndex, type MarketPublisher, parseMarketIndex, RESERVED_PUBLISHERS, skillChecksum } from "../market";
import { type ReviewModel, type Reviewer, NO_MODEL, staticFindings } from "../sources/review";
import { libraryView, SkillStore } from "../store";
import { draftFixtures } from "./draft";
import { type Entries, entryOf, type GhUser, PublishGitHub, publishTarget, type Target } from "./github";
import { type BaseTree, changes, detailProblems, type Files, finalProblems, fixtureListProblems, nameProblems, normalize, prText, reviewBlocks, skillChecks, textWarnings, withReview } from "./prepare";

// Publishing a workspace skill to corev-skills as a pull request from the person's own GitHub
// account (T-25). Everything up to `open` only reads: `plan` says exactly what would be sent and
// names it with a digest, and `open` sends that plan or nothing.
//
// Tokens: a person's token is sealed in the tenant's secrets under their own id and only ever used
// for calls they make. The workspace's GitHub App and an organization's shared token are never used.

export interface Who {
  /** User id; "personal" in Personal. */
  id: string;
  name: string;
}

export interface PublishDeps {
  store: TenantStore;
  /** The resolved skills.publish_public policy. */
  policy: () => Promise<Resolved<boolean>>;
  /** Personal: the GitHub login or token this computer's one person connected. Null in Enterprise. */
  workspaceToken?: (host: string) => Promise<string | null>;
  reviewer?: Reviewer;
  model?: () => Promise<ReviewModel | null>;
  /** guardrails.redact_patterns. */
  secretPatterns?: () => Promise<string[]>;
  fetch?: typeof fetch;
  target?: Target;
  sleep?: (ms: number) => Promise<unknown>;
}

/** What is kept per skill between visits (kv). */
interface Saved {
  details?: Partial<PublishDetails>;
  fixtures?: PublishFixture[];
  pr?: Omit<PublishedPr, "state" | "checks"> & { body_hash: string };
  asked?: Record<string, number>;
  /** The last commit corev pushed for it. Another one at the branch's head is someone else's. */
  sent?: { repo: string; branch: string; sha: string };
}

const savedKey = (name: string) => `skill.publish:${name}`;
const secretName = (who: Who) => `publish.github:${who.id}`;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const DAY = 86_400_000;
/** GitHub makes a fork in the background; how long corev waits for it. */
const FORK_WAIT_MS = 45_000;

/** Drops what is kept about publishing a skill, when it is deleted. */
export const forgetPublish = (store: TenantStore, name: string) => store.set(savedKey(name), null);

// The model's answer about a skill's text, so opening the pull request doesn't ask twice. Per store
// and checksum, in memory: a restarted worker asks again.
const answers = new WeakMap<TenantStore, Map<string, ModelCheck>>();
// One publish of a skill at a time.
const opening = new WeakMap<TenantStore, Set<string>>();

/**
 * This publisher as index.json on the pull request's branch has it, or undefined. A maintainer may have
 * added it there, but it's the person's own fork: only main can say a publisher is verified.
 */
function publisherIn(text: string, publisher: string): MarketPublisher | undefined {
  try {
    const v = JSON.parse(text)?.publishers?.[publisher];
    if (typeof v?.name === "string" && v.name.length <= 100 && (v.url === null || (typeof v.url === "string" && v.url.length <= 300))) return { name: v.name, verified: false, url: v.url };
  } catch {}
  return undefined;
}

/** Whether two commits hold the same files. */
const sameFiles = (a: Entries, b: Entries) => a.size === b.size && [...a].every(([p, e]) => b.get(p) === e);

export class Publisher {
  private target: Target;

  constructor(private deps: PublishDeps) {
    this.target = deps.target ?? publishTarget();
  }

  // ---------------------------------------------------------------- the skill

  private async library(name: string): Promise<{ files: Files; description: string; languages: string[]; agents: string[]; ineligible: string | null; imported: string | null }> {
    const view = await libraryView(this.deps.store);
    const entry = view.entries.find((e) => e.skill.ref === name && e.row) ?? view.clashes.find((c) => c.skill.ref === name);
    const known = entry?.skill ?? builtinSkills().find((s) => s.ref === name);
    if (!known) throw new HttpError(404, `no skill "${name}"`);
    const about = { description: known.description, languages: known.languages, agents: known.agents };
    if (!entry) return { files: {}, ...about, ineligible: `${name} is Phuzle's: it comes from the marketplace already.`, imported: null };
    if (name.includes("/")) return { files: {}, ...about, ineligible: `${name} was installed from a source. Its author can publish it.`, imported: null };
    if ("forked" in entry && entry.forked) return { files: {}, ...about, ineligible: `${name} is an edited copy of Phuzle's skill. Save it under a new name first, and only publish what you wrote.`, imported: null };
    const { db, t } = this.deps.store.orm;
    const install = (await db.select({ ref: t.skill_installs.ref, kind: t.skill_installs.kind, source: t.skill_installs.source_id }).from(t.skill_installs)).find((i) => i.ref === name);
    if (install?.source) return { files: {}, ...about, ineligible: `${name} was installed from a source. Its author can publish it.`, imported: null };
    return { files: normalize(await new SkillStore(this.deps.store).files(name)), ...about, ineligible: null, imported: install?.kind ?? null };
  }

  private async mine(name: string) {
    const lib = await this.library(name);
    if (lib.ineligible) throw new HttpError(409, lib.ineligible);
    return lib;
  }

  private patterns = async () => (await this.deps.secretPatterns?.()) ?? [];

  private saved = async (name: string): Promise<Saved> => (await this.deps.store.get<Saved | null>(savedKey(name))) ?? {};

  private async allowed(): Promise<void> {
    if (!(await this.deps.policy()).value) throw new HttpError(403, "publishing skills to public registries is off here: an admin can turn it on in Policies");
  }

  // ---------------------------------------------------------------- the account

  /** The person's own token: one they connected, or Personal's own GitHub connection. Never the App's or an org's. */
  private async token(who: Who): Promise<{ token: string; source: PublishAccount["source"] } | null> {
    const own = await this.deps.store.secret(secretName(who));
    if (own) return { token: own, source: "own" };
    const ws = await this.deps.workspaceToken?.(this.target.host);
    return ws ? { token: ws, source: "workspace" } : null;
  }

  private github = (token: string) => new PublishGitHub(this.target, token, this.deps.fetch);

  private async connected(who: Who): Promise<{ gh: PublishGitHub; user: GhUser; source: PublishAccount["source"] }> {
    const t = await this.token(who);
    if (!t) throw new HttpError(409, "connect your GitHub account first");
    const gh = this.github(t.token);
    const user = await gh.user();
    if (user.problem) throw new HttpError(409, user.problem);
    return { gh, user, source: t.source };
  }

  async connect(who: Who, token: string): Promise<PublishAccount> {
    await this.allowed();
    const t = token.trim();
    if (!t || t.length > 500 || /\s/.test(t)) throw new HttpError(400, "paste a GitHub token: it's one word without spaces");
    const user = await this.github(t).user();
    if (user.problem) throw new HttpError(400, user.problem);
    await this.deps.store.setSecret(secretName(who), t);
    await this.deps.store.audit({ actor: who.name, action: "skill.publish.account.connected", target: user.login, detail: { host: this.target.host } });
    return { source: "own", login: user.login, problem: null, note: user.note };
  }

  async disconnect(who: Who): Promise<void> {
    if (!(await this.deps.store.hasSecret(secretName(who)))) return;
    await this.deps.store.setSecret(secretName(who), null);
    await this.deps.store.audit({ actor: who.name, action: "skill.publish.account.removed", target: who.name });
  }

  private publishers = async (gh: PublishGitHub, login: string) => {
    const names = [login, ...(await gh.orgs(login))].map(publisherOf).filter((p): p is string => !!p && p !== "phuzle" && !(RESERVED_PUBLISHERS as readonly string[]).includes(p));
    return [...new Set(names)];
  };

  // ---------------------------------------------------------------- reads

  async state(name: string, who: Who): Promise<PublishState> {
    const lib = await this.library(name);
    const policy = await this.deps.policy();
    const saved = await this.saved(name);
    const out: PublishState = {
      skill: { name, description: lib.description, languages: lib.languages, agents: lib.agents },
      policy: { allowed: policy.value, source: policy.source, locked: policy.locked_by ? { layer: policy.locked_by.layer, by: policy.locked_by.by ?? null } : null },
      ineligible: lib.ineligible,
      repo: { name: this.target.repo, url: this.target.web },
      account: null,
      account_error: null,
      publishers: [],
      last: {},
      repo_error: null,
      details: saved.details ?? {},
      fixtures: saved.fixtures ?? [],
      pr: null,
      asked_at: saved.asked?.[who.id] ?? null,
    };
    if (saved.pr) {
      const { body_hash: _, ...pr } = saved.pr;
      out.pr = { ...pr, state: null, checks: null };
    }
    // GitHub isn't asked about a skill that can't be published here.
    if (lib.ineligible || !policy.value) return out;
    const t = await this.token(who).catch((e) => ((out.account_error = (e as Error).message), null));
    if (!t) return out;
    const gh = this.github(t.token);
    let user: GhUser;
    try {
      user = await gh.user();
    } catch (e) {
      out.account_error = (e as Error).message;
      return out;
    }
    out.account = { source: t.source, login: user.login, problem: user.problem, note: user.note };
    const registry = async () => {
      if (user.problem) return;
      out.publishers = await this.publishers(gh, user.login);
      const index = parseMarketIndex(await gh.indexText(await gh.defaultBranch()));
      out.last = Object.fromEntries(index.skills.filter((e) => e.name === name && out.publishers.includes(e.publisher)).map((e) => [e.publisher, e.version]));
    };
    const pull = async () => {
      if (out.pr) Object.assign(out.pr, await gh.prState(out.pr.number));
    };
    await Promise.all([registry().catch((e) => (out.repo_error = (e as Error).message)), pull().catch(() => {})]);
    return out;
  }

  /** corev-skills' lint rules and the install review, on the library's copy. */
  async checks(name: string, opts: { fresh?: boolean } = {}): Promise<PublishChecks> {
    const lib = await this.mine(name);
    const list = skillChecks(name, lib.files, await this.patterns());
    if (lib.imported) list.push({ id: "origin", title: "You wrote it", detail: `It was imported (${lib.imported}). Only publish a skill you wrote or have the right to share.`, status: "warn" });
    return withReview(list, await this.review(name, lib.files, opts));
  }

  /** `keep`: the last answer counts even when the model failed, so opening sends what the plan said. */
  private async review(name: string, files: Files, { fresh = false, keep = false } = {}): Promise<InstallReview> {
    let mine = answers.get(this.deps.store);
    if (!mine) answers.set(this.deps.store, (mine = new Map()));
    const key = skillChecksum(files);
    let model = fresh ? undefined : mine.get(key);
    // A model that failed or wasn't there is asked again next time.
    if (!model || (model.state !== "done" && !keep)) {
      model = this.deps.reviewer ? await this.deps.reviewer({ name, files }) : NO_MODEL;
      if (mine.size > 50) mine.clear();
      mine.set(key, model);
    }
    return { findings: staticFindings({ files }), model };
  }

  async draft(name: string) {
    await this.allowed();
    const lib = await this.mine(name);
    return draftFixtures({ name, files: lib.files }, this.deps.model ?? (async () => null));
  }

  /** What opening the pull request would send, to the last byte. Sends nothing. */
  async plan(name: string, who: Who, details: PublishDetails, fixtures: PublishFixture[]): Promise<PublishPlan> {
    return (await this.prepare(name, who, details, fixtures)).plan;
  }

  private async prepare(name: string, who: Who, details: PublishDetails, fixtures: PublishFixture[], sending = false) {
    await this.allowed();
    const lib = await this.mine(name);
    const { gh, user } = await this.connected(who);
    const patterns = await this.patterns();
    const saved = await this.saved(name);
    const [publishers, base, fork] = await Promise.all([this.publishers(gh, user.login), gh.defaultBranch(), gh.fork(user.login, saved.sent?.repo)]);
    const upstream = await gh.head(this.target.repo, base);
    if (!upstream) throw new HttpError(502, `${this.target.repo} has no ${base} branch`);
    // Everything is compared with, and built on, this commit of main.
    const main = await gh.tree(this.target.repo, upstream);
    const on = await this.base(gh, main.files, details.publisher, name);
    const last = on.index.skills.find((e) => e.publisher === details.publisher && e.name === name)?.version;
    const problems = [...detailProblems(details, publishers, last, patterns), ...fixtureListProblems(fixtures, patterns)];
    const checks = withReview(skillChecks(name, lib.files, patterns), await this.review(name, lib.files, { keep: sending }));
    for (const c of checks.checks) if (c.status === "fail") problems.push(`${c.title}: ${(c.items ?? [c.detail]).join("; ")}`);
    if (reviewBlocks(checks.review)) problems.push("the security review found text that steers the reviewer: fix it first");

    const prefix = `skill/${details.publisher}/${name}-`;
    const open = await gh.openPr(user.login, prefix);
    const branch = open?.branch ?? `${prefix}${details.version}`;
    const repo = open?.repo ?? fork;
    // A branch left by an earlier try: the commits on it stay, and the next one makes it main plus
    // exactly the files below, whatever else was on it.
    const mine = repo ? await gh.head(repo, branch) : null;
    const left = mine && repo ? { ...(await gh.tree(repo, mine)), since: await gh.compare(repo, upstream, mine) } : null;
    if (left && !on.index.publishers[details.publisher]) {
      const sha = left.files.get("index.json")?.split(" ")[2];
      if (sha) on.publisher = publisherIn(await gh.blob(repo!, sha), details.publisher);
    }
    let author: unknown;
    try {
      author = (parseSkill(lib.files["SKILL.md"], { source: "tenant" }).extra.metadata as Record<string, unknown> | undefined)?.author;
    } catch {} // the checks say so
    const listed = on.index.publishers[details.publisher] ?? on.publisher;
    problems.push(...nameProblems(details, listed, author, on.publisher));
    const text = prText({ details, name, fixtures, review: checks.review, last, knownPublisher: !!on.index.publishers[details.publisher] });
    // A description the person edited on GitHub stays theirs.
    const theirs = open && !(saved.pr?.number === open.number && saved.pr.body_hash === hash(open.body.replace(/\r\n/g, "\n").trim())) ? open.body : null;
    // Without sound details there are no paths to work out: the problems say what to fix.
    const diff: ReturnType<typeof changes> = problems.length ? { files: [], write: {}, remove: [] } : changes(on, details, name, lib.files, fixtures);
    if (!problems.length) problems.push(...finalProblems(diff.files, text, patterns));
    const want: Entries = new Map(main.files);
    for (const p of diff.remove) want.delete(p);
    for (const [p, t] of Object.entries(diff.write)) want.set(p, entryOf(t));
    const pushes = !left || !sameFiles(left.files, want);

    const notes = textWarnings(details, fixtures, patterns);
    if (user.note) notes.push(user.note);
    const model = checks.review.model;
    if (model.state !== "done") notes.push(`No model read the skill: ${model.state === "skipped" ? model.why : model.error}.`);
    else if (partlyChecked(model)) notes.push("The model read only part of the skill, and the description says so.");
    if (typeof author === "string" && author.trim() && author.trim().toLowerCase() !== user.login.toLowerCase()) notes.push(`corev-skills will show "${author.trim().slice(0, 80)}" as the author, from the skill's metadata.`);
    if (!problems.length && pushes && left) {
      if (saved.sent?.sha !== mine) {
        const gone = left.since?.changed.filter((f) => left.files.get(f) !== want.get(f) && !(f === "index.json" && on.publisher)) ?? [];
        if (gone.length || !left.since) notes.push(`corev didn't make the last commit on ${branch}. ${gone.length ? `What it changed in ${gone.slice(0, 5).join(", ")}${gone.length > 5 ? ` and ${gone.length - 5} more` : ""}` : "What it changed"} is replaced by the files here, but the commit stays in the pull request's history for anyone to read.`);
      }
      if (on.publisher) notes.push(`The branch's index.json lists ${details.publisher} as "${on.publisher.name.slice(0, 80)}": that is kept.`);
      if (left.since?.behind) notes.push(`${this.target.repo} has changed since: this merges its ${base} branch into yours.`);
    }
    if (theirs !== null) notes.push("The description was edited on GitHub, so it stays as it is there.");
    if (pushes && repo) notes.push(`If ${repo} is behind, corev updates its ${base} branch first.`);
    const plan: PublishPlan = {
      digest: hash(JSON.stringify([user.login, this.target.repo, base, repo, branch, mine, text, theirs, diff.write, diff.remove, open?.number ?? null])),
      login: user.login,
      repo: this.target.repo,
      base,
      fork: repo,
      branch,
      ...text,
      ...(theirs === null ? {} : { body: theirs }),
      keeps_body: theirs !== null,
      files: diff.files,
      pushes,
      updates: open ? { number: open.number, url: open.url } : null,
      problems,
      notes,
    };
    // Its own commits stay underneath; main joins them unless it is there already.
    const parents = mine ? (left?.since && !left.since.behind ? [mine] : [mine, upstream]) : [upstream];
    return { plan, body: text.body, gh, user, diff, tree: main.sha, parents, exists: !!mine, open, base };
  }

  /** What corev-skills has now: index.json, and this skill's files. */
  private async base(gh: PublishGitHub, files: Entries, publisher: string, name: string): Promise<BaseTree> {
    const { repo } = this.target;
    const paths = [...files.keys()].filter((p) => p.startsWith(`skills/${publisher}/${name}/`) || p.startsWith(`fixtures/${publisher}/${name}/`));
    if (!files.has("index.json")) throw new HttpError(502, `${repo} has no index.json`);
    const [indexText, ...texts] = await Promise.all(["index.json", ...paths].map((p) => gh.blob(repo, files.get(p)!.split(" ")[2])));
    parseMarketIndex(indexText);
    // As it is written there, so nobody else's entry changes.
    return { files: Object.fromEntries(paths.map((p, i) => [p, texts[i]])), index: JSON.parse(indexText) as MarketIndex, indexText };
  }

  // ---------------------------------------------------------------- the one write

  /**
   * Opens the pull request, or updates the open one, as the person. `digest` is the plan they looked
   * at: if anything in it changed since, nothing is sent.
   */
  async open(name: string, who: Who, details: PublishDetails, fixtures: PublishFixture[], a: { digest: string; confirmed: boolean }): Promise<PublishedPr> {
    if (!a.confirmed) throw new HttpError(400, "confirm that you may publish it and that the fixtures are made up");
    let busy = opening.get(this.deps.store);
    if (!busy) opening.set(this.deps.store, (busy = new Set()));
    if (busy.has(name)) throw new HttpError(409, `${name} is being published already`);
    busy.add(name);
    try {
      return await this.send(name, who, details, fixtures, a.digest);
    } finally {
      busy.delete(name);
    }
  }

  private async send(name: string, who: Who, details: PublishDetails, fixtures: PublishFixture[], digest: string): Promise<PublishedPr> {
    const p = await this.prepare(name, who, details, fixtures, true);
    if (p.plan.problems.length) throw new HttpError(409, p.plan.problems.join("; "));
    if (p.plan.digest !== digest) throw new HttpError(409, "something changed since you looked at the files: look at them again, then open the pull request");
    const { gh, user, plan } = p;
    let saved = await this.saved(name);
    const ref = `${details.publisher}/${name}`;
    let step = "make the fork";
    try {
      const fork = plan.fork ?? (await gh.makeFork(user.login));
      if (!plan.fork) {
        await this.forkReady(gh, fork, p.base);
        if (await gh.head(fork, plan.branch)) throw new HttpError(409, `${fork} has a branch ${plan.branch} already: look at the files again, then open the pull request`);
      }
      if (plan.pushes && plan.files.length) {
        step = "commit the files";
        const makeTree = () => gh.makeTree(fork, p.tree, p.diff.write, p.diff.remove);
        const tree = await makeTree().catch(async (e) => {
          // A fork that is behind may not have the commit corev builds on yet.
          if (!(e instanceof HttpError) || ![404, 409, 422].includes(e.status)) throw e;
          await gh.syncFork(fork, p.base);
          return makeTree();
        });
        const sha = await gh.commit(fork, { message: plan.title, tree, parents: p.parents, user });
        step = `push ${plan.branch}`;
        await gh.setBranch(fork, plan.branch, sha, p.exists);
        saved = { ...saved, sent: { repo: fork, branch: plan.branch, sha } };
        await this.deps.store.set(savedKey(name), saved);
      } else if (!p.exists) throw new HttpError(409, `${this.target.repo} has exactly this already`);
      step = p.open ? "update the pull request" : "open the pull request";
      let pr: { number: number; url: string };
      if (p.open) {
        await gh.editPr(p.open.number, { title: plan.title, ...(plan.keeps_body ? {} : { body: plan.body }) });
        pr = p.open;
      } else pr = await gh.createPr({ title: plan.title, body: plan.body, head: `${user.login}:${plan.branch}`, base: p.base });
      const done = { number: pr.number, url: pr.url, branch: plan.branch, version: details.version, publisher: details.publisher, login: user.login, by: who.name, at: Date.now() };
      await this.deps.store.set(savedKey(name), { ...saved, details, fixtures, pr: { ...done, body_hash: hash(p.body.trim()) } } satisfies Saved);
      await this.deps.store.audit({ actor: who.name, action: "skill.publish", target: ref, detail: { version: details.version, repo: this.target.repo, pr: pr.url, updated: !!p.open, branch: plan.branch, github: user.login, files: plan.files.length } });
      return { ...done, state: "open", checks: "none" };
    } catch (e) {
      const why = (e as Error).message;
      // Part of it may be on GitHub: say how far it got, there and in the audit log.
      await this.deps.store.audit({ actor: who.name, action: "skill.publish.failed", target: ref, detail: { version: details.version, repo: this.target.repo, step, error: why.slice(0, 300), github: user.login } });
      const status = e instanceof HttpError ? e.status : 502;
      const hint = status === 403 || status === 404 ? " Your token may be missing access: use a classic token with only the public_repo scope." : "";
      throw new HttpError(status === 401 ? 409 : status, `couldn't ${step}: ${why}.${hint} You can try again: corev goes on where it stopped`);
    }
  }

  private async forkReady(gh: PublishGitHub, fork: string, branch: string) {
    const sleep = this.deps.sleep ?? ((ms: number) => Bun.sleep(ms));
    for (let waited = 0; ; waited += 1500) {
      if (await gh.head(fork, branch).catch(() => null)) return;
      if (waited >= FORK_WAIT_MS) throw new HttpError(502, "GitHub is still copying the repo");
      await sleep(1500);
    }
  }

  // ---------------------------------------------------------------- asking

  /** Records that someone wants the policy changed. False when they asked about this skill within a day. */
  async ask(name: string, who: Who, reason: string): Promise<boolean> {
    await this.mine(name);
    if ((await this.deps.policy()).value) throw new HttpError(409, "publishing is on already");
    const saved = await this.saved(name);
    if ((saved.asked?.[who.id] ?? 0) > Date.now() - DAY) return false;
    await this.deps.store.set(savedKey(name), { ...saved, asked: { ...saved.asked, [who.id]: Date.now() } } satisfies Saved);
    await this.deps.store.audit({ actor: who.name, action: "skill.publish.asked", target: name, detail: { reason: reason.slice(0, 500) } });
    return true;
  }
}
