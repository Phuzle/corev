import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { approvals } from "../../src/enterprise/approvals";
import { branchMatches } from "../../src/enterprise/approvals/rules";
import { admin, approvalsTest, idOf, member, sha, WEB } from "./fake";

// corev's own approval rules: who may change them, which apply, and what counts. Run by approvals-ent.test.ts.

let t: Awaited<ReturnType<typeof approvalsTest>>;
beforeAll(async () => {
  t = await approvalsTest();
});
beforeEach(() => t.reset());
afterAll(() => t.done());

const REF = { ref: "github.com/acme/web#7", key: WEB };
const platform = { kind: "set", teams: ["t_platform"], people: [] };
const have = async () => (await t.progress())?.rules.map((r) => [r.name, r.have, r.need]);

test("only approvals that stand count, one for each person", async () => {
  await t.rule({ need: 2 });
  t.hub.open({ number: 7 });
  expect(await have()).toEqual([["Every change", 0, 2]]);
  t.hub.review(7, "maya");
  t.hub.review(7, "maya");
  expect(await have()).toEqual([["Every change", 1, 2]]);
  t.hub.review(7, "maya", "COMMENTED");
  expect(await have()).toEqual([["Every change", 1, 2]]);
  t.hub.review(7, "ana");
  expect(await have()).toEqual([["Every change", 2, 2]]);
  t.hub.review(7, "ana", "CHANGES_REQUESTED");
  t.hub.review(7, "maya", "DISMISSED");
  expect(await have()).toEqual([["Every change", 0, 2]]);
});

test("a bot, the author, a reader and a deleted account don't count", async () => {
  await t.rule();
  const p = t.hub.open({ number: 7 });
  t.hub.review(7, "zoe", "APPROVED", undefined, "Bot");
  t.hub.review(7, "arjun");
  t.hub.review(7, "lee");
  p.reviews.push({ user: null, state: "APPROVED", commit_id: p.head });
  expect((await t.progress())!.rules[0]).toMatchObject({ have: 0, approved: [], ignored: [{ login: "lee", why: "no_write" }] });
});

test("an approval of an older commit counts only when the rule says so", async () => {
  await t.rule({ name: "Fresh" });
  await t.rule({ name: "Kept", fresh: false });
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  t.hub.push(7, sha("b"));
  expect(await have()).toEqual([["Fresh", 0, 1], ["Kept", 1, 1]]);
  expect((await t.progress())!.rules[0]!.ignored).toEqual([{ login: "maya", why: "old" }]);
});

test("chosen people are matched by GitHub's number, never by login", async () => {
  await t.rule({ who: platform });
  const p = t.hub.open({ number: 7 });
  // Someone else took the login "maya".
  p.reviews.push({ user: { id: 999, login: "maya", type: "User" }, state: "APPROVED", commit_id: p.head });
  t.hub.review(7, "zoe");
  expect((await t.progress())!.rules[0]).toMatchObject({ have: 0, from: "Platform" });
  t.hub.review(7, "maya");
  expect((await t.progress())!.rules[0]).toMatchObject({ have: 1, approved: ["maya"] });
});

test("two accounts of one member are one approval", async () => {
  t.org.people.find((x) => x.id === "u_maya")!.github.push(idOf("zoe"));
  await t.rule({ need: 2, who: platform });
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  t.hub.review(7, "zoe");
  expect(await have()).toEqual([["Every change", 1, 2]]);
});

test("a rule applies by branch, repo, team and files; a list GitHub cuts short counts as touching them", async () => {
  await t.rule({ name: "Database", paths: ["**/*.sql"] });
  await t.rule({ name: "Releases", branches: ["release/*"] });
  await t.rule({ name: "Team", layer: "team", scope: "t_platform" });
  await t.rule({ name: "Off", on: false });
  const p = t.hub.open({ number: 7 });
  expect((await have())!.map((r) => r[0])).toEqual(["Team"]);
  p.files = [{ filename: "docs/old.md", previous_filename: "db/drop.sql" }];
  t.hub.push(7, sha("b"));
  expect((await have())!.map((r) => r[0])).toEqual(["Database", "Team"]);
  p.files = ["src/a.ts"];
  p.changed_files = 5000;
  t.hub.push(7, sha("c"));
  expect((await have())!.map((r) => r[0])).toEqual(["Database", "Team"]);
  p.base = "release/1.2";
  p.changed_files = undefined;
  expect((await have())!.map((r) => r[0])).toEqual(["Releases"]);
});

test("branch patterns match as GitHub's do", () => {
  expect(["main", "Main", "mainline"].map((b) => branchMatches("main", b))).toEqual([true, false, false]);
  expect(["release/1", "release/1/x", "release/"].map((b) => branchMatches("release/*", b))).toEqual([true, false, true]);
  expect(branchMatches("v1.0", "v1x0")).toBe(false);
});

test("an author's own approval counts only where a rule says so, for the commit they saw", async () => {
  const id = await t.rule();
  t.hub.open({ number: 7 });
  const mine = { person: "u_arjun", login: "arjun", github_id: idOf("arjun"), sha: sha("a") };
  expect((await t.progress())!.own_counts).toBe(false);
  await expect(approvals.approveOwn(REF, mine)).rejects.toMatchObject({ status: 409 });
  await t.as(admin, "approvals.rule.save", { id, rule: { name: "Every change", layer: "org", need: 1, who: { kind: "anyone" }, branches: ["main"], author: true } });
  expect((await t.progress())!.own_counts).toBe(true);
  // Someone else's account, or a commit that isn't the head any more.
  await expect(approvals.approveOwn(REF, { ...mine, person: "u_maya", login: "maya", github_id: idOf("maya") })).rejects.toMatchObject({ status: 409 });
  await expect(approvals.approveOwn(REF, { ...mine, sha: sha("b") })).rejects.toMatchObject({ status: 412 });
  await approvals.approveOwn(REF, mine);
  expect(await have()).toEqual([["Every change", 1, 1]]);
  t.hub.push(7, sha("b"));
  expect(await have()).toEqual([["Every change", 0, 1]]);
  t.hub.push(7, sha("a"));
  expect(await have()).toEqual([["Every change", 1, 1]]);
  // Pointed at another branch since.
  t.hub.pulls[0]!.moves = [new Date(Date.now() + 1000).toISOString()];
  expect(await have()).toEqual([["Every change", 0, 1]]);
  t.hub.pulls[0]!.moves = [];
  // They left: what they said doesn't count any more.
  t.org.people = t.org.people.filter((p) => p.id !== "u_arjun");
  await t.as(admin, "approvals.rule.save", { id, rule: { name: "Every change", layer: "org", need: 1, who: { kind: "anyone" }, branches: ["main"], author: true } });
  expect(await have()).toEqual([["Every change", 0, 1]]);
});

test("a rule whose people are gone still holds, and says so", async () => {
  await t.rule({ who: { kind: "set", teams: [], people: ["u_maya"] } });
  t.hub.open({ number: 7 });
  t.hub.review(7, "maya");
  expect(await have()).toEqual([["Every change", 1, 1]]);
  t.org.people = t.org.people.filter((p) => p.id !== "u_maya");
  await t.rule({ name: "Another", on: false, branches: ["x"] }); // reads the members again
  expect(await have()).toEqual([["Every change", 0, 1]]);
  expect((await t.as(admin, "approvals.rules")).rules.find((r: any) => r.name === "Every change").problem).toBe("Nobody it asks for can approve any more");
});

test("only a signed-in person changes rules, and each change is on record", async () => {
  const rule = { name: "R", layer: "org", need: 1, who: { kind: "anyone" }, branches: ["main"] };
  await expect(t.as({ ...admin, kind: "token" }, "approvals.rule.save", { rule })).rejects.toMatchObject({ status: 403 });
  const { id } = await t.as(admin, "approvals.rule.save", { rule });
  await expect(t.as({ ...admin, kind: "token" }, "approvals.rules.bulk", { ids: [id], action: "delete" })).rejects.toMatchObject({ status: 403 });
  await t.as(admin, "approvals.rules.bulk", { ids: [id], action: "off" });
  expect(await t.as(admin, "approvals.rules.bulk", { ids: [id], action: "off" })).toEqual({ done: 0 });
  await t.as(admin, "approvals.rules.bulk", { ids: [id, "rule_gone"], action: "delete" });
  const log = (await t.store.auditLog(20)).filter((a) => a.action.startsWith("approval_rule.") && (a.detail as any).id === id);
  expect(log.map((a) => a.action).reverse()).toEqual(["approval_rule.created", "approval_rule.turned_off", "approval_rule.deleted"]);
  expect(log.every((a) => a.actor === admin.name)).toBe(true);
  await expect(t.as(admin, "approvals.rule.save", { id, rule })).rejects.toMatchObject({ status: 404 });
});

test("a rule that can't work is refused", async () => {
  const bad: [Record<string, unknown>, string][] = [
    [{ name: " " }, "name"],
    [{ need: 0 }, "1 to 6"],
    [{ need: 1.5 }, "1 to 6"],
    [{ branches: [] }, "at least one branch"],
    [{ branches: ["release/**"] }, "isn't a branch name"],
    [{ branches: ["refs/heads/main"] }, "isn't a branch name"],
    [{ branches: ["~ALL"] }, "isn't a branch name"],
    [{ paths: ["!src/**"] }, "can't leave files out"],
    [{ need: 3, who: platform }, "only 2 can approve"],
    [{ who: { kind: "set", teams: [], people: ["u_viewer"] } }, "can't approve any more"],
    [{ who: { kind: "set", teams: [], people: [] } }, "at least one person"],
    [{ who: {} }, "who is anyone"],
    [{ layer: "team", scope: "t_bare" }, "no repositories of its own"],
    [{ layer: "repo", scope: "github:other/repo" }, "pick a repository"],
  ];
  for (const [r, why] of bad) await expect(t.rule(r)).rejects.toThrow(why);
  expect((await t.as(admin, "approvals.rules")).rules).toEqual([]);
});

test("a member sees the rules, without those of repos outside their teams", async () => {
  await t.rule({ name: "Web only", layer: "repo", scope: WEB });
  await t.rule();
  const names = async (repos?: string[]) => (await t.as({ ...member("u_lee", "viewer"), ...(repos ? { repos } : {}) }, "approvals.rules")).rules.map((r: any) => r.name);
  expect(await names()).toEqual(["Every change", "Web only"]);
  expect(await names(["github:acme/api"])).toEqual(["Every change"]);
});

test("an author's other account is still the author", async () => {
  t.org.people.find((p) => p.id === "u_arjun")!.github.push(idOf("zoe"));
  await t.rule();
  t.hub.open({ number: 7 });
  t.hub.review(7, "zoe");
  expect(await have()).toEqual([["Every change", 0, 1]]);
});

test("a line break in a file name doesn't hide it from a rule", async () => {
  await t.rule({ paths: ["infra/**"], need: 2 });
  t.hub.open({ number: 7, head: sha("f"), files: ["infra/a\nb.tf"] });
  expect(await have()).toEqual([["Every change", 0, 2]]);
});
