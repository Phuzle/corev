import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { getWorkspace, updateWorkspace } from "../../src/config";
import { approvals } from "../../src/enterprise/approvals";
import { enforcementOf, forgetWatching, lookAt } from "../../src/enterprise/approvals/check";
import { rulesetName } from "../../src/enterprise/approvals/enforce";
import { githubHandlers } from "../../src/providers/github-app";
import { forgetAppTokens, githubToken } from "../../src/providers/github";
import { admin, APP, approvalsTest, sha, WEB } from "./fake";

// Making GitHub wait for corev's check, and keeping that check right. Run by approvals-ent.test.ts.

let t: Awaited<ReturnType<typeof approvalsTest>>;
beforeAll(async () => {
  t = await approvalsTest();
});
beforeEach(() => t.reset());
afterAll(() => t.done());

const A = sha("a");
const call = (m: string, p: Record<string, unknown> = {}) => t.as(admin, `approvals.enforce.${m}`, { repos: [WEB], ...p });
async function enforce() {
  const { hash } = await call("preview");
  const r = await call("apply", { hash });
  expect(r).toEqual({ done: [WEB], failed: [] });
}
const row = async () => (await call("list")).repos.find((r: any) => r.key === WEB);

test("it shows what it will write, then writes exactly that, with the check up first", async () => {
  await t.rule({ branches: ["main", "release/*"] });
  t.hub.open({ number: 7 });
  t.hub.open({ number: 8, head: sha("b") });
  t.hub.review(8, "maya");
  t.hub.open({ number: 9, head: sha("c"), base: "elsewhere" });
  t.hub.rulesets.push({ id: 1, name: "Theirs", source_type: "Repository", enforcement: "active", rules: [] });
  expect(await row()).toMatchObject({ state: "off", rules: ["Every change"] });
  const p = await call("preview");
  expect(p.plans).toEqual([{ key: WEB, name: "acme/web", branches: ["main", "release/*"], add: ["main", "release/*"], fix: [], drop: [], others: 1, kept: 0, waiting: 1 }]);
  expect(t.hub.writes()).toEqual([]);

  await call("apply", { hash: p.hash });
  expect([t.hub.check(sha("a")), t.hub.check(sha("b")), t.hub.check(sha("c")) ?? null]).toEqual(["pending", "success", null]);
  expect(t.hub.writes().map((x) => x.path.split("/")[4])).toEqual(["check-runs", "check-runs", "rulesets", "rulesets"]);
  for (const b of ["main", "release/*"]) expect(t.hub.rulesets.find((r) => r.name === `corev approvals (${b})`)).toMatchObject({
    target: "branch", enforcement: "active", bypass_actors: [], conditions: { ref_name: { include: [`refs/heads/${b}`], exclude: [] } },
    rules: [{ type: "deletion" }, { type: "non_fast_forward" }, { type: "pull_request", parameters: { required_approving_review_count: 0 } }, { type: "required_status_checks", parameters: { required_status_checks: [{ context: `corev/approvals (${b})`, integration_id: APP }] } }],
  });
  expect(await row()).toMatchObject({ state: "on" });
  expect((await t.store.auditLog(3)).find((a) => a.action === "approvals.enforced")).toMatchObject({ actor: admin.name, target: WEB });
  // What GitHub shows everyone names no rule and no person.
  expect(t.hub.statuses.map((s) => s.description).sort()).toEqual(["0 of 1 approval", "Approved as the rules ask"]);
});

test("nothing is written when the rules changed since the preview, or a token asks", async () => {
  const id = await t.rule();
  const { hash } = await call("preview");
  await t.as(admin, "approvals.rule.save", { id, rule: { name: "Every change", layer: "org", need: 1, who: { kind: "anyone" }, branches: ["main", "dev"] } });
  await expect(call("apply", { hash })).rejects.toMatchObject({ status: 412 });
  for (const m of ["preview", "apply", "stop"]) await expect(t.as({ ...admin, kind: "token" }, `approvals.enforce.${m}`, { repos: [WEB] })).rejects.toMatchObject({ status: 403 });
  expect(t.hub.writes()).toEqual([]);
});

test("corev's everyday token can't change rules or set checks; the ones that can are cancelled", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  await enforce();
  const token = await githubToken(await getWorkspace(t.store.id), "acme", "web");
  expect(t.hub.tokens.get(token)).toMatchObject({ checks: "read", pull_requests: "write" });
  expect(t.hub.tokens.get(token)).not.toHaveProperty("administration");
  for (const p of t.hub.tokens.values()) expect(["administration" in p, p.checks === "write"]).toEqual([false, false]);
  for (const w of t.hub.writes()) expect(Object.keys(w.permissions!).sort()).toEqual(w.path.includes("rulesets") ? ["administration", "metadata"] : ["checks", "metadata"]);
});

test("the check follows approvals, new commits and rule changes", async () => {
  const id = await t.rule();
  t.hub.open({ number: 7 });
  await enforce();
  t.hub.review(7, "maya");
  await lookAt(WEB);
  expect(t.hub.check(sha("a"))).toBe("success");
  t.hub.push(7, sha("b"));
  await lookAt(WEB);
  expect(t.hub.check(sha("b"))).toBe("pending");
  t.hub.review(7, "maya");
  await lookAt(WEB);
  expect(t.hub.check(sha("b"))).toBe("success");
  await t.as(admin, "approvals.rule.save", { id, rule: { name: "Every change", layer: "org", need: 2, who: { kind: "anyone" }, branches: ["main"] } });
  await lookAt(WEB);
  expect(t.hub.check(sha("b"))).toBe("pending");
  const before = t.hub.statuses.length;
  await lookAt(WEB);
  expect(t.hub.statuses.length).toBe(before);
});

test("one commit in two pull requests behind one pattern needs both met", async () => {
  await t.rule({ name: "Release", branches: ["release/*"] });
  await t.rule({ name: "Of Platform", branches: ["release/2"], who: { kind: "set", teams: ["t_platform"], people: [] } });
  t.hub.open({ number: 7, base: "release/1" });
  t.hub.open({ number: 8, base: "release/2" });
  await enforce();
  t.hub.review(7, "zoe");
  t.hub.review(8, "zoe");
  await lookAt(WEB);
  expect(t.hub.check(A, "release/*")).toBe("pending");
  t.hub.review(8, "maya");
  await lookAt(WEB);
  expect([t.hub.check(A, "release/*"), t.hub.check(A, "release/2")]).toEqual(["success", "success"]);
});

test("a commit that is green for one branch says nothing about another", async () => {
  await t.rule({ branches: ["main", "release/*"], paths: ["infra/**"] });
  // Nothing to approve in a branch the same person made, where the change already is.
  t.hub.open({ number: 7, base: "release/tmp", files: ["README.md"] });
  await enforce();
  expect([t.hub.check(A, "release/*"), t.hub.check(A, "main") ?? null]).toEqual(["success", null]);
  // The same commit into main, before corev looks: GitHub finds no check for main. Then it is one that waits.
  t.hub.open({ number: 8, head: A, files: ["infra/x.tf"] });
  expect(t.hub.check(A, "main") ?? null).toBe(null);
  await lookAt(WEB);
  expect([t.hub.check(A, "release/*"), t.hub.check(A, "main")]).toEqual(["success", "pending"]);
  // Nor when the PR itself moves.
  t.hub.close(8);
  Object.assign(t.hub.pulls[0]!, { base: "main", files: ["infra/x.tf"], updated: 500 });
  await lookAt(WEB);
  expect([t.hub.check(A, "release/*"), t.hub.check(A, "main")]).toEqual(["pending", "pending"]);
});

test("when GitHub can't be read, the check never turns green, and corev tries again", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  await enforce();
  t.hub.review(7, "maya");
  t.hub.fail.set("GET /repos/acme/web/pulls/7/reviews", () => Response.json({ message: "Server Error" }, { status: 500 }));
  await lookAt(WEB);
  expect(t.hub.check(sha("a"))).toBe("pending");
  t.hub.fail.clear();
  await lookAt(WEB);
  expect(t.hub.check(sha("a"))).toBe("success");
});

test("if the check can't be set, GitHub isn't asked to wait for it", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  const { hash } = await call("preview");
  t.hub.fail.set(`POST /repos/acme/web/check-runs ${sha("a")}`, () => Response.json({ message: "no" }, { status: 403 }));
  const r = await call("apply", { hash });
  expect(r.failed[0].why).toContain("nothing was written");
  expect([t.hub.rulesets, await enforcementOf(WEB)]).toEqual([[], undefined]);
});

test("a change on GitHub is noticed and put back, and what others added stays", async () => {
  await t.rule();
  await enforce();
  const live = t.hub.rulesets[0];
  live.enforcement = "disabled";
  live.updated_at = "later";
  live.rules.unshift({ type: "required_signatures" });
  live.bypass_actors = [{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" }];
  expect(await row()).toMatchObject({ state: "changed", note: "corev's ruleset for main was turned off on GitHub" });
  expect((await call("preview")).plans[0]).toMatchObject({ add: [], fix: ["main"], kept: 2 });
  await enforce();
  expect(t.hub.rulesets.length).toBe(1);
  expect(t.hub.rulesets[0].enforcement).toBe("active");
  expect(t.hub.rulesets[0].rules.map((r: any) => r.type)).toEqual(["required_signatures", "deletion", "non_fast_forward", "pull_request", "required_status_checks"]);
  expect(t.hub.rulesets[0].bypass_actors.length).toBe(1);
  // Deleting it would delete their rule too.
  expect((await call("stop")).failed[0].why).toContain("1 other rule");
  live.rules = live.rules.slice(1);
  expect(await call("stop")).toEqual({ done: [WEB], failed: [] });
  expect([t.hub.rulesets, (await row()).state]).toEqual([[], "off"]);
});

test("a ruleset deleted on GitHub, rules for other branches, and one corev didn't make", async () => {
  const id = await t.rule();
  await enforce();
  await t.as(admin, "approvals.rule.save", { id, rule: { name: "Every change", layer: "org", need: 1, who: { kind: "anyone" }, branches: ["main", "dev"] } });
  expect(await row()).toMatchObject({ state: "changed", note: "Your rules cover other branches now" });
  t.hub.rulesets = [];
  expect(await row()).toMatchObject({ state: "changed", note: "corev's ruleset for main was deleted on GitHub" });
  expect(await call("stop")).toEqual({ done: [WEB], failed: [] });
  t.hub.rulesets = [{ id: 3, name: rulesetName("main"), source_type: "Repository", enforcement: "active", rules: [{ type: "deletion" }] }];
  await expect(call("preview")).rejects.toThrow("corev didn't make");
});

test("without the permission, or with a merge queue, it says what to do and writes nothing", async () => {
  await t.rule();
  t.hub.queue = true;
  await expect(call("preview")).rejects.toThrow("merge queue");
  t.hub.queue = false;
  const { administration: _, ...less } = t.hub.granted;
  t.hub.granted = less;
  expect(await call("list")).toMatchObject({ app: "no_permission", url: expect.stringContaining("/installations/4501"), repos: [{ state: "permission" }] });
  t.hub.appAsks = less;
  expect(await call("list")).toMatchObject({ app: "no_permission", url: "https://github.com/organizations/acme/settings/apps/corev-acme/permissions" });
  await expect(call("preview")).rejects.toMatchObject({ status: 403 });
  expect(t.hub.writes()).toEqual([]);
});

test("the app stays while GitHub waits for its check", async () => {
  await approvals.needsApp("remove the GitHub App");
  await t.rule();
  await enforce();
  await expect(approvals.needsApp("remove the GitHub App")).rejects.toThrow("acme/web: stop enforcing");
  // Every way to remove or replace it, also a setup that began before.
  for (const m of ["github.remove", "github.manifest", "github.finish"]) await expect(Promise.resolve().then(() => githubHandlers()[m]!({ code: "c", state: "s" }))).rejects.toThrow("stop enforcing");
});

// ---------------------------------------------------------------- what the security review found

const HOUR = 3_600_000;
async function later(ms: number, fn: () => Promise<void>) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    await fn();
  } finally {
    Date.now = real;
  }
}

test("a lost answer to a green check doesn't leave it green", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  await enforce();
  t.hub.review(7, "maya");
  t.hub.fail.set(`POST /repos/acme/web/check-runs ${A}`, () => {
    t.hub.statuses.push({ sha: A, state: "success", context: "corev/approvals (main)", description: "x" });
    throw new Error("socket closed");
  });
  await lookAt(WEB);
  t.hub.fail.clear();
  t.hub.pulls[0]!.reviews[0]!.state = "DISMISSED";
  await lookAt(WEB);
  expect(t.hub.check(A)).toBe("pending");
  // The same when the worker stopped before it heard back.
  t.hub.review(7, "maya");
  t.hub.fail.set(`POST /repos/acme/web/check-runs ${A}`, () => {
    t.hub.statuses.push({ sha: A, state: "success", context: "corev/approvals (main)", description: "x" });
    throw new Error("stopped");
  });
  await lookAt(WEB);
  t.hub.fail.clear();
  t.hub.pulls[0]!.reviews[1]!.state = "DISMISSED";
  forgetWatching();
  await lookAt(WEB);
  expect(t.hub.check(A)).toBe("pending");
});

test("a push while corev reads the files doesn't file them under the wrong commit", async () => {
  await t.rule({ paths: ["infra/**"] });
  const p = t.hub.open({ number: 7, files: ["infra/x.tf"] });
  await enforce();
  t.hub.push(7, sha("c"));
  t.hub.then = (path) => {
    if (!path.endsWith("/pulls/7")) return;
    t.hub.then = null;
    p.files = ["src/a.ts"];
    t.hub.push(7, sha("b"));
  };
  await lookAt(WEB);
  expect(t.hub.check(sha("c"))).not.toBe("success");
  p.files = ["infra/x.tf"];
  t.hub.push(7, sha("c"));
  await lookAt(WEB);
  expect(t.hub.check(sha("c"))).toBe("pending");
});

test("a commit stops being green when its pull request closes, moves or is pushed over, unless it merged", async () => {
  await t.rule();
  for (const [n, c] of [[7, "a"], [8, "b"], [9, "c"], [10, "d"]] as const) {
    t.hub.open({ number: n, head: sha(c) });
    t.hub.review(n, "maya");
  }
  await enforce();
  const checks = () => ["a", "b", "c", "d"].map((c) => t.hub.check(sha(c)));
  expect(checks()).toEqual(["success", "success", "success", "success"]);
  t.hub.close(7);
  t.hub.close(8, true);
  t.hub.push(9, sha("e"));
  Object.assign(t.hub.pulls[3]!, { base: "elsewhere", updated: 999 });
  await lookAt(WEB);
  expect(checks()).toEqual(["pending", "success", "pending", "pending"]);
  // Opened again with its approval still there: green again.
  Object.assign(t.hub.pulls[0]!, { state: "open", updated: 1000 });
  await lookAt(WEB);
  expect(t.hub.check(A)).toBe("success");
});

test("when one of two pull requests on a commit closes, the other one is judged again", async () => {
  await t.rule({ name: "Release", branches: ["release/*"] });
  await t.rule({ name: "More", branches: ["release/2"], need: 2 });
  t.hub.open({ number: 7, base: "release/1" });
  t.hub.open({ number: 8, base: "release/2" });
  t.hub.review(7, "maya");
  await enforce();
  expect(t.hub.check(A, "release/*")).toBe("pending");
  t.hub.close(8);
  await lookAt(WEB);
  expect(t.hub.check(A, "release/*")).toBe("success");
});

test("rulesets follow the rules: one more branch, one less, and the others untouched", async () => {
  const save = (branches: string[]) => t.as(admin, "approvals.rule.save", { id, rule: { name: "Every change", layer: "org", need: 1, who: { kind: "anyone" }, branches } });
  const id = await t.rule({ branches: ["main", "dev"] });
  t.hub.open({ number: 7, base: "dev" });
  await enforce();
  const main = { ...t.hub.rulesets.find((r) => r.name === rulesetName("main")) };
  await save(["main", "release/*"]);
  expect(await row()).toMatchObject({ state: "changed", note: "Your rules cover other branches now" });
  expect((await call("preview")).plans[0]).toMatchObject({ add: ["release/*"], fix: [], drop: ["dev"] });
  await enforce();
  expect(t.hub.rulesets.map((r) => r.name).sort()).toEqual([rulesetName("main"), rulesetName("release/*")]);
  expect(t.hub.rulesets.find((r) => r.name === rulesetName("main"))).toEqual(main);
  expect(await row()).toMatchObject({ state: "on" });
  // A branch that is dropped doesn't take other people's rules with it.
  t.hub.rulesets.find((r) => r.name === rulesetName("release/*")).rules.push({ type: "required_signatures" });
  await save(["main"]);
  await expect(call("preview")).rejects.toThrow("1 other rule to corev's ruleset for release/*");
});

test("branches GitHub can't tell apart, or too many rulesets, are refused before anything is written", async () => {
  const id = await t.rule({ branches: ["Release/*", "release/*"] });
  await expect(call("preview")).rejects.toThrow("can't tell the checks for Release/* and release/* apart");
  await t.as(admin, "approvals.rule.save", { id, rule: { name: "Every change", layer: "org", need: 1, who: { kind: "anyone" }, branches: ["main", "dev"] } });
  for (let n = 1; n <= 74; n++) t.hub.rulesets.push({ id: n, name: `Theirs ${n}`, source_type: "Repository", enforcement: "active", rules: [] });
  await expect(call("preview")).rejects.toThrow("GitHub allows 75 rulesets");
  expect(t.hub.writes()).toEqual([]);
});

test("when only some rulesets could be written, it says so, and putting it right writes the rest", async () => {
  await t.rule({ branches: ["main", "release/*"] });
  const { hash } = await call("preview");
  t.hub.then = (path) => {
    if (t.hub.rulesets.length) t.hub.fail.set("POST /repos/acme/web/rulesets", () => Response.json({ message: "no" }, { status: 403 }));
  };
  expect((await call("apply", { hash })).failed).toHaveLength(1);
  expect(await row()).toMatchObject({ state: "changed", note: "corev stopped while it was turning this on" });
  t.hub.then = null;
  t.hub.fail.clear();
  expect((await call("preview")).plans[0]).toMatchObject({ add: ["release/*"], fix: [] });
  await enforce();
  expect(await row()).toMatchObject({ state: "on" });
  expect(await call("stop")).toEqual({ done: [WEB], failed: [] });
  expect(t.hub.rulesets).toEqual([]);
});

test("a reviewer who loses access stops counting within ten minutes or so", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  await enforce();
  await lookAt(WEB);
  t.hub.fail.set("GET /repos/acme/web/collaborators/maya/permission", () => Response.json({ permission: "read", user: { id: 101 } }));
  await later(HOUR / 5, () => lookAt(WEB));
  expect(t.hub.check(A)).toBe("pending");
});

test("other people's checks next to corev's stay, and aren't deleted with it", async () => {
  await t.rule();
  await enforce();
  const params = () => t.hub.rulesets[0].rules.find((r: any) => r.type === "required_status_checks").parameters;
  params().required_status_checks.push({ context: "ci/build" });
  params().strict_required_status_checks_policy = true;
  t.hub.rulesets[0].rules.find((r: any) => r.type === "pull_request").parameters.required_approving_review_count = 1;
  t.hub.rulesets[0].enforcement = "disabled";
  expect((await call("preview")).plans[0]).toMatchObject({ fix: ["main"], kept: 2 });
  await enforce();
  expect(params()).toMatchObject({ strict_required_status_checks_policy: true, required_status_checks: [{ context: "ci/build" }, { context: "corev/approvals (main)", integration_id: APP }] });
  expect(t.hub.rulesets[0].rules.find((r: any) => r.type === "pull_request").parameters.required_approving_review_count).toBe(1);
  expect((await call("stop")).failed[0]).toMatchObject({ why: expect.stringContaining("2 other rules") });
  expect(t.hub.rulesets.length).toBe(1);
});

test("without the rules that keep pushes out, it says so and puts them back", async () => {
  await t.rule();
  await enforce();
  t.hub.rulesets[0].rules = t.hub.rulesets[0].rules.filter((r: any) => r.type !== "pull_request");
  expect(await row()).toMatchObject({ state: "changed", note: "corev's ruleset for main lets people get around its check now" });
  await enforce();
  expect(await row()).toMatchObject({ state: "on" });
});

test("an edit made on GitHub while corev sets its checks isn't overwritten", async () => {
  await t.rule();
  await enforce();
  t.hub.open({ number: 7 });
  t.hub.rulesets[0].enforcement = "disabled";
  const { hash } = await call("preview");
  t.hub.then = (path) => {
    if (path.endsWith("/check-runs")) Object.assign(t.hub.rulesets[0], { updated_at: "later", name: "Renamed" });
  };
  expect((await call("apply", { hash })).failed[0].why).toContain("meanwhile");
  expect(t.hub.rulesets[0].name).toBe("Renamed");
  expect(await enforcementOf(WEB)).toMatchObject({ state: "on" });
});

test("when corev has no access there any more, its record can be dropped, and only when asked", async () => {
  await t.rule();
  await enforce();
  forgetAppTokens();
  t.hub.fail.set("GET /repos/acme/web/installation", () => Response.json({ message: "Not Found" }, { status: 404 }));
  expect(await row()).toMatchObject({ state: "changed", note: expect.stringContaining("no access there now") });
  expect((await call("stop")).failed[0]).toMatchObject({ lost: true });
  await expect(approvals.needsApp("remove the GitHub App")).rejects.toThrow("stop enforcing");
  expect(await call("stop", { forget: true })).toEqual({ done: [WEB], failed: [] });
  await approvals.needsApp("remove the GitHub App");
  expect((await t.store.auditLog(3)).find((a) => a.action === "approvals.enforce_stopped")?.detail).toMatchObject({ left_on_github: true });
});

test("forgetting is not a way around a ruleset corev can still reach", async () => {
  await t.rule();
  await enforce();
  t.hub.fail.set("GET /repos/acme/web/rulesets", () => Response.json({ message: "Server Error" }, { status: 500 }));
  const r = await call("stop", { forget: true });
  expect([r.done, r.failed[0].lost ?? false]).toEqual([[], false]);
  t.hub.fail.clear();
  expect(await call("stop", { forget: true })).toEqual({ done: [WEB], failed: [] });
  expect(t.hub.rulesets).toEqual([]);
});

test("after another app takes over, its check replaces the old one and is set again", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  await enforce();
  await updateWorkspace(t.store.id, (w) => {
    w.github.app!.id = 888;
  });
  expect(await row()).toMatchObject({ state: "changed" });
  const before = t.hub.statuses.length;
  await enforce();
  expect(t.hub.statuses.length).toBe(before + 1);
  expect(t.hub.rulesets[0].rules.at(-1).parameters.required_status_checks).toEqual([{ context: "corev/approvals (main)", integration_id: 888 }]);
  expect(await call("stop")).toEqual({ done: [WEB], failed: [] });
});

test("a merge queue on a branch behind a pattern is noticed", async () => {
  await t.rule({ branches: ["release/*"] });
  const queue = (include: string[], enforcement = "active") => (t.hub.rulesets = [{ id: 5, name: "Queue", source_type: "Organization", enforcement, conditions: { ref_name: { include, exclude: [] } }, rules: [{ type: "merge_queue" }] }]);
  for (const [include, says] of [[["refs/heads/release/120"], "release/120 uses"], [["~ALL"], "every branch uses"], [["refs/heads/rel*/*"], "rel*/* uses"]] as const) {
    queue([...include]);
    await expect(call("preview")).rejects.toThrow(says);
  }
  for (const [include, on] of [[["refs/heads/main"], "active"], [["~DEFAULT_BRANCH"], "active"], [["~ALL"], "disabled"]] as const) {
    queue([...include], on);
    expect((await call("preview")).plans[0]).toMatchObject({ add: ["release/*"], others: 1 });
  }
});

test("an unchanged list costs GitHub nothing, webhook or not", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  await enforce();
  await lookAt(WEB);
  // The look that saving a rule asks for.
  await Bun.sleep(400);
  const before = t.hub.seen.length;
  approvals.heard(WEB);
  await Bun.sleep(400);
  expect(t.hub.seen.slice(before).map((s) => s.path)).toEqual(["/repos/acme/web/pulls"]);
});

test("a green check is taken back when corev can't count for a while, and comes back after", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  await enforce();
  for (const path of ["/repos/acme/web/pulls/7/reviews", "/repos/acme/web/pulls"]) {
    await lookAt(WEB);
    expect(t.hub.check(A)).toBe("success");
    t.hub.fail.set(`GET ${path}`, () => Response.json({ message: "Server Error" }, { status: 500 }));
    t.hub.review(7, "zoe", "COMMENTED");
    // One hiccup changes nothing.
    await lookAt(WEB).catch(() => {});
    expect(t.hub.check(A)).toBe("success");
    await later(45_000, () => lookAt(WEB).catch(() => {}));
    expect(t.hub.statuses.at(-1)).toMatchObject({ state: "pending", description: "corev couldn't count the approvals" });
    t.hub.fail.clear();
    await lookAt(WEB);
    expect(t.hub.check(A)).toBe("success");
  }
});

test("a commit merged into a branch no rule covers doesn't stay green for one they do", async () => {
  await t.rule();
  t.hub.open({ number: 6, base: "dev" });
  t.hub.close(6, true);
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  await enforce();
  t.hub.close(7);
  await lookAt(WEB);
  expect(t.hub.check(A)).toBe("pending");
});

test("what was green before corev stopped is looked at when it starts again", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  await enforce();
  await call("stop");
  t.hub.close(7);
  await enforce();
  expect(t.hub.check(A)).toBe("pending");
});

test("a pull request that closes while corev reads the list doesn't hide another", async () => {
  await t.rule({ name: "Release", branches: ["release/*"] });
  await t.rule({ name: "More", branches: ["release/1"], need: 2 });
  for (let n = 1; n <= 102; n++) t.hub.open({ number: n, base: "elsewhere", head: sha("9") });
  Object.assign(t.hub.pulls[49]!, { base: "release/3", head: A });
  Object.assign(t.hub.pulls[100]!, { base: "release/1", head: A });
  t.hub.review(50, "maya");
  // Closing #3 after the first page moves #101 onto it.
  t.hub.then = (path) => {
    if (!path.endsWith("/pulls")) return;
    t.hub.then = null;
    t.hub.close(3);
  };
  const { hash } = await call("preview");
  await call("apply", { hash });
  expect(t.hub.check(A, "release/*")).toBe("pending");
});

test("a commit GitHub no longer has is let go of", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  await enforce();
  const no = () => Response.json({ message: "No commit found" }, { status: 422 });
  t.hub.fail.set(`GET /repos/acme/web/commits/${A}/pulls`, no);
  t.hub.fail.set(`POST /repos/acme/web/check-runs ${A}`, no);
  t.hub.push(7, sha("b"));
  await lookAt(WEB);
  const before = t.hub.seen.length;
  await lookAt(WEB);
  expect(t.hub.seen.slice(before).map((s) => s.path)).toEqual(["/repos/acme/web/pulls"]);
});

test("a change to a closed pull request corev never checked costs one request", async () => {
  await t.rule();
  const old = t.hub.open({ number: 5, head: sha("d") });
  t.hub.close(5);
  t.hub.open({ number: 7 });
  await enforce();
  await lookAt(WEB);
  const before = t.hub.seen.length;
  old.updated = 5000;
  await lookAt(WEB);
  expect(t.hub.seen.slice(before).map((s) => s.path)).toEqual(["/repos/acme/web/pulls"]);
});

test("a pull request that changed during an outage gets its check right after it", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  await enforce();
  await lookAt(WEB);
  t.hub.open({ number: 8, head: sha("b") });
  t.hub.review(8, "maya");
  t.hub.fail.set("GET /repos/acme/web/pulls", () => Response.json({ message: "Server Error" }, { status: 500 }));
  await expect(lookAt(WEB)).rejects.toThrow("Server Error");
  await later(45_000, async () => void (await expect(lookAt(WEB)).rejects.toThrow("Server Error")));
  t.hub.fail.clear();
  await lookAt(WEB);
  expect(t.hub.check(sha("b"))).toBe("success");
});

test("a green commit corev has no note of is taken back too when it can't be counted", async () => {
  await t.rule({ branches: ["main", "dev"] });
  t.hub.open({ number: 7, base: "dev" });
  t.hub.review(7, "maya");
  await enforce();
  t.hub.close(7, true);
  await lookAt(WEB);
  t.hub.open({ number: 8 });
  t.hub.fail.set("GET /repos/acme/web/pulls/8/reviews", () => Response.json({ message: "Server Error" }, { status: 500 }));
  await lookAt(WEB);
  await later(45_000, () => lookAt(WEB));
  expect(t.hub.check(A)).toBe("pending");
});

test("what happens during a look asks for one more, not one each", async () => {
  await t.rule();
  for (let n = 1; n <= 20; n++) t.hub.open({ number: n, head: sha("a").slice(2) + String(n).padStart(2, "0") });
  await enforce();
  const reviews = () => t.hub.seen.filter((s) => s.path.endsWith("/reviews")).length;
  forgetWatching();
  const before = reviews();
  await Promise.all([1, 2, 3, 4, 5].map(() => lookAt(WEB)));
  expect(reviews() - before).toBe(20);
});

test("while GitHub can't say what changed, corev doesn't count everything at every look", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  await enforce();
  await lookAt(WEB);
  const real = t.hub.fetch;
  globalThis.fetch = ((i: any, init: any) => (String(i).includes("state=all") ? Promise.resolve(Response.json({ message: "no" }, { status: 502 })) : real(i, init))) as typeof fetch;
  const reviews = () => t.hub.seen.filter((s) => s.path.endsWith("/reviews")).length;
  const before = reviews();
  for (let i = 0; i < 4; i++) await lookAt(WEB);
  expect(reviews()).toBe(before);
  t.hub.review(7, "maya");
  await later(HOUR / 5, () => lookAt(WEB));
  expect(t.hub.check(A)).toBe("success");
});

const rename = (id: string, branches: string[]) => t.as(admin, "approvals.rule.save", { id, rule: { name: "Every change", layer: "org", need: 1, who: { kind: "anyone" }, branches } });

test("an open pull request into a branch that was dropped holds up nothing", async () => {
  const id = await t.rule({ branches: ["main", "dev"] });
  t.hub.open({ number: 7, base: "dev" });
  t.hub.review(7, "maya");
  await enforce();
  await rename(id, ["main"]);
  await enforce();
  await lookAt(WEB);
  // Not green for when the branch is enforced again.
  expect(t.hub.check(A, "dev")).toBe("pending");
  await rename(id, ["main", "release/*"]);
  await enforce();
  await call("stop");
  await enforce();
  expect(await row()).toMatchObject({ state: "on" });
});

test("a branch whose spelling changes only in case has to be stopped first", async () => {
  const id = await t.rule({ branches: ["Release/*"] });
  t.hub.open({ number: 7, base: "release/1" });
  t.hub.open({ number: 8, base: "Release/1", head: sha("b") });
  t.hub.review(8, "maya");
  await enforce();
  await rename(id, ["release/*"]);
  await expect(call("preview")).rejects.toThrow("stop enforcing here first");
  await call("stop");
  await enforce();
  await lookAt(WEB);
  expect([t.hub.check(A, "release/*"), t.hub.check(sha("b"), "Release/*")]).toEqual(["pending", "success"]);
  const last = t.hub.statuses.findLast((x) => x.sha === sha("b"))!;
  expect(last).toMatchObject({ context: "corev/approvals (release/*)", state: "pending" });
});

test("an approval given while the pull request pointed at another branch doesn't count", async () => {
  await t.rule();
  t.hub.open({ number: 7, base: "tmp", files: ["README.md"] });
  t.hub.review(7, "maya");
  t.hub.move(7, "main");
  await enforce();
  expect(t.hub.check(A)).toBe("pending");
  expect((await t.progress())!.rules[0]).toMatchObject({ have: 0, ignored: [{ login: "maya", why: "moved" }] });
  t.hub.review(7, "maya");
  await lookAt(WEB);
  expect(t.hub.check(A)).toBe("success");
  // Away and back: what was approved is what GitHub shows again, but corev can't tell, so it asks.
  t.hub.move(7, "dev");
  t.hub.move(7, "main");
  await lookAt(WEB);
  expect(t.hub.check(A)).toBe("pending");
});

test("a new app that was only half written in leaves nobody waiting for the old one", async () => {
  await t.rule({ branches: ["main", "release/*"] });
  await enforce();
  await updateWorkspace(t.store.id, (w) => void (w.github.app!.id = 888));
  const second = t.hub.rulesets.find((r) => r.name === rulesetName("release/*"));
  const { hash } = await call("preview");
  t.hub.fail.set(`PUT /repos/acme/web/rulesets/${second.id}`, () => Response.json({ message: "no" }, { status: 403 }));
  expect((await call("apply", { hash })).failed).toHaveLength(1);
  t.hub.fail.clear();
  await enforce();
  for (const r of t.hub.rulesets) expect(r.rules.at(-1).parameters.required_status_checks).toEqual([{ context: expect.any(String), integration_id: 888 }]);
  expect(await row()).toMatchObject({ state: "on" });
  expect((await call("stop")).failed).toEqual([]);
});

test("the same write twice at once: one goes through, and its record stays", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  const { hash } = await call("preview");
  const both = await Promise.allSettled([call("apply", { hash }), call("apply", { hash })]);
  expect(both.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await row()).toMatchObject({ state: "on" });
  expect(t.hub.rulesets.length).toBe(1);
});

test("corev finds its ruleset behind a hundred others", async () => {
  await t.rule();
  for (let n = 1; n <= 75; n++) t.hub.rulesets.push({ id: n, name: `Org ${n}`, source_type: "Organization", enforcement: "active", rules: [] });
  for (let n = 101; n <= 170; n++) t.hub.rulesets.push({ id: n, name: `Theirs ${n}`, source_type: "Repository", enforcement: "active", rules: [] });
  await enforce();
  await call("stop");
  expect(t.hub.rulesets.length).toBe(145);
});

test("a green check is taken back with a finished one, a first one waits", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  t.hub.open({ number: 8, head: sha("b") });
  t.hub.review(7, "maya");
  await enforce();
  t.hub.review(7, "maya", "DISMISSED");
  await lookAt(WEB);
  const of = (s: string) => t.hub.statuses.filter((x) => x.sha === s).map((x) => x.conclusion ?? null);
  expect([of(A), of(sha("b"))]).toEqual([["success", "action_required"], [null]]);
});

test("turning it on sets every check again, whatever corev noted", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  await enforce();
  await call("stop");
  t.hub.statuses = [];
  await enforce();
  expect(t.hub.check(A)).toBe("success");
});

test("a pull request corev can't count waits, and doesn't keep an admin from enforcing", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  t.hub.fail.set("GET /repos/acme/web/issues/7/events", () => Response.json({ message: "no" }, { status: 500 }));
  expect((await call("preview")).plans[0]).toMatchObject({ waiting: 1 });
  await enforce();
  expect(t.hub.statuses.at(-1)).toMatchObject({ state: "pending", description: "corev couldn't count the approvals" });
  t.hub.fail.clear();
  await lookAt(WEB);
  expect(t.hub.check(A)).toBe("success");
});

test("moved and approved for another branch while corev counts: not green for the first one", async () => {
  await t.rule();
  t.hub.open({ number: 7 });
  await enforce();
  t.hub.push(7, sha("b"));
  // The second list is the one corev judges.
  let lists = 0;
  t.hub.then = (path) => {
    if (path !== "/repos/acme/web/pulls" || ++lists !== 2) return;
    t.hub.move(7, "tmp");
    t.hub.review(7, "maya");
  };
  await lookAt(WEB);
  t.hub.then = null;
  expect(lists).toBe(2);
  t.hub.move(7, "main");
  expect(t.hub.statuses.some((x) => x.state === "success")).toBe(false);
  await lookAt(WEB);
  expect(t.hub.check(sha("b"))).toBe("pending");
});

test("a move GitHub lists late is counted at the next look", async () => {
  await t.rule();
  const p = t.hub.open({ number: 7, base: "tmp" });
  t.hub.review(7, "maya");
  await enforce();
  await lookAt(WEB);
  t.hub.move(7, "main");
  const late = p.moves.splice(0);
  await lookAt(WEB);
  expect(t.hub.check(A)).toBe("success");
  p.moves.push(...late);
  await lookAt(WEB);
  expect(t.hub.check(A)).toBe("pending");
});
