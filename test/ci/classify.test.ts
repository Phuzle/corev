import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { classify, knownFailing, pendingChecks } from "../../src/ci/classify";
import { type BaseRun, CiHistory, foldRuns } from "../../src/ci/history";
import { baseRuns, type CiHost } from "../../src/ci";
import type { CheckRun } from "../../src/providers/types";

const run = (name: string, state: CheckRun["state"], extra: Partial<CheckRun> = {}): CheckRun => ({ id: `${name}-${state}`, name, state, url: `https://ci.example/${name}`, ...extra });
const base = (...commits: Record<string, "passed" | "failed" | "flaky">[]): BaseRun[] =>
  commits.map((checks, i) => ({ sha: `base${i}`.padEnd(40, "0"), at: 100 - i, checks: new Map(Object.entries(checks)) }));
const opts = (b: BaseRun[], extra = {}) => ({ base: b, baseBranch: "main", after: 3, skipKnownFailing: true, ...extra });

describe("classification", () => {
  test("a check failing on the base's last 3 commits is known failing", () => {
    const b = base({ lint: "failed", test: "passed" }, { lint: "failed", test: "passed" }, { lint: "failed", test: "passed" });
    const [lint, test_] = classify([run("lint", "failed"), run("test", "failed")], opts(b));
    expect(lint).toMatchObject({ class: "known_failing", why: "failed on the last 3 commits of main too" });
    expect(test_).toMatchObject({ class: "new" });
    expect(test_.why).toContain("passes on main");
  });

  test("two base failures aren't enough, and a pass in between breaks the streak", () => {
    expect(knownFailing(base({ lint: "failed" }, { lint: "failed" }), 3).size).toBe(0);
    expect(knownFailing(base({ lint: "failed" }, { lint: "passed" }, { lint: "failed" }, { lint: "failed" }), 3).size).toBe(0);
    // Commits that didn't run the check don't count either way.
    expect(knownFailing(base({ lint: "failed" }, { other: "passed" }, { lint: "failed" }, { lint: "failed" }), 3).has("lint")).toBe(true);
  });

  test("a check whose latest base run failed isn't blamed on the change, even with too few runs to be known failing", () => {
    const why = (b: BaseRun[]) => classify([run("lint", "failed")], opts(b))[0];
    expect(why(base({ lint: "failed" }))).toMatchObject({ class: "failing_on_base", why: "failed on main at base000 too, 1 failed run seen there" });
    expect(why(base({ other: "passed" }, { lint: "failed" }, { lint: "failed" }, { lint: "passed" }))).toMatchObject({ class: "failing_on_base", why: "failed on main at base100 too, 2 failed runs seen there" });
    // It passes on the base again: the change broke it.
    expect(why(base({ lint: "passed" }, { lint: "failed" })).class).toBe("new");
    expect(classify([run("lint", "failed")], opts(base({ lint: "failed" }), { skipKnownFailing: false }))[0].class).toBe("new");
    // Not known failing, so a wait still holds for it.
    expect(knownFailing(base({ lint: "failed" }), 3).size).toBe(0);
  });

  test("skip_known_failing off: a known-failing check is blamed like any failure", () => {
    const b = base({ lint: "failed" }, { lint: "failed" }, { lint: "failed" });
    expect(classify([run("lint", "failed")], opts(b, { skipKnownFailing: false }))[0].class).toBe("new");
  });

  test("pass and fail on one commit is flaky: re-runs on the head, history, or a base commit", () => {
    const flipped = classify([run("e2e", "failed", { started: "2026-12-11T10:00:00Z" }), run("e2e", "passed", { started: "2026-12-11T09:00:00Z" })], opts([]));
    expect(flipped).toHaveLength(1);
    expect(flipped[0]).toMatchObject({ state: "failed", class: "flaky", why: "passed and failed on this commit" });
    expect(classify([run("e2e", "failed")], opts([], { headHistory: new Map([["e2e", "flaky"]]) }))[0].class).toBe("flaky");
    const onBase = classify([run("e2e", "failed")], opts(base({ e2e: "passed" }, { e2e: "flaky" })))[0];
    expect(onBase.class).toBe("flaky");
    expect(onBase.why).toContain("one base commit");
  });

  test("with no base history a failure is new; passing and running checks get no class", () => {
    const r = classify([run("build", "failed"), run("unit", "passed"), run("deploy", "running")], opts([]));
    expect(r[0]).toMatchObject({ class: "new", why: "no runs on main to compare with" });
    expect(r[1].class).toBeUndefined();
    expect(r[2].class).toBeUndefined();
  });

  test("pending checks leave out known-failing ones", () => {
    expect(pendingChecks([run("lint", "running"), run("test", "queued"), run("build", "passed")], new Set(["lint"]))).toEqual({ pending: ["test"], skipped: ["lint"] });
  });
});

describe("ci_history", () => {
  const db = () => {
    const d = new Database(":memory:");
    d.exec(`CREATE TABLE ci_history (repo TEXT NOT NULL, check_name TEXT NOT NULL, sha TEXT NOT NULL, branch TEXT, ref TEXT, state TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (repo, check_name, sha));`);
    return d;
  };

  test("records finished checks only, and a flip on one commit becomes flaky", async () => {
    const h = new CiHistory(db());
    await h.record("github:acme/web", "abc", [run("test", "failed"), run("lint", "running")], { branch: "feature" });
    expect([...(await h.commit("github:acme/web", "abc"))]).toEqual([["test", "failed"]]);
    await h.record("github:acme/web", "abc", [run("test", "failed")]);
    expect((await h.commit("github:acme/web", "abc")).get("test")).toBe("failed");
    await h.record("github:acme/web", "abc", [run("test", "passed")]);
    expect((await h.commit("github:acme/web", "abc")).get("test")).toBe("flaky");
    // Cancelled doesn't turn a result into a flip.
    await h.record("github:acme/web", "abc", [run("lint", "passed")]);
    await h.record("github:acme/web", "abc", [run("lint", "cancelled")]);
    expect((await h.commit("github:acme/web", "abc")).get("lint")).toBe("passed");
  });

  test("a branch's commits come back newest first", async () => {
    const h = new CiHistory(db());
    await h.record("r", "old", [run("t", "passed")], { branch: "main", at: 1 });
    await h.record("r", "new", [run("t", "failed")], { branch: "main", at: 3 });
    await h.record("r", "pr", [run("t", "failed")], { branch: "feature", at: 5 });
    expect((await h.branch("r", "main", 10)).map((b) => b.sha)).toEqual(["new", "old"]);
  });

  test("same-named runs fold to one state", () => {
    expect([...foldRuns([run("a", "failed"), run("a", "passed"), run("b", "cancelled"), run("b", "failed")])]).toEqual([["a", "flaky"], ["b", "failed"]]);
  });
});

describe("base branch lookback", () => {
  const change = { ref: "github:acme/web#7", provider: "github" as const, repo: "acme/web", number: 7, head_sha: "h", head_label: "f", base_label: "main" };
  const history = () => {
    const d = new Database(":memory:");
    d.exec(`CREATE TABLE ci_history (repo TEXT NOT NULL, check_name TEXT NOT NULL, sha TEXT NOT NULL, branch TEXT, ref TEXT, state TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (repo, check_name, sha));`);
    return new CiHistory(d);
  };
  /** A branch whose commits have the given checks, newest first; `asked` notes how far each read went. */
  const branchOf = (commits: CheckRun[][]) => {
    const asked: number[] = [];
    const host = { branch: async (_p: unknown, _r: unknown, _b: unknown, n: number) => (asked.push(n), commits.slice(0, n).map((checks, i) => ({ sha: `c${i}`, checks }))) } as unknown as CiHost;
    return { host, asked };
  };
  const none = (n: number): CheckRun[][] => Array.from({ length: n }, () => []);

  test("ten commits from one push with one run: it reads further back until enough commits have results", async () => {
    const { host, asked } = branchOf([[run("lint", "failed")], ...none(10), [run("lint", "failed")], ...none(3), [run("lint", "failed")], ...none(10)]);
    const b = await baseRuns(host, history(), change, 3);
    expect(b.map((x) => x.sha)).toEqual(["c0", "c11", "c15"]);
    expect(asked).toEqual([10, 50]);
    expect(classify([run("lint", "failed")], opts(b))[0].class).toBe("known_failing");
  });

  test("it stops at the cap, and doesn't search a base without checks or when it has enough", async () => {
    const far = branchOf([[run("lint", "failed")], ...none(59), [run("lint", "failed")]]);
    const b = await baseRuns(far.host, history(), change, 3);
    expect(b.map((x) => x.sha)).toEqual(["c0"]);
    expect(classify([run("lint", "failed")], opts(b))[0].class).toBe("failing_on_base");
    const empty = branchOf(none(60));
    expect(await baseRuns(empty.host, history(), change, 3)).toEqual([]);
    expect(empty.asked).toEqual([10]);
    const enough = branchOf(Array.from({ length: 60 }, () => [run("lint", "passed")]));
    expect(await baseRuns(enough.host, history(), change, 3)).toHaveLength(10);
    expect(enough.asked).toEqual([10]);
  });

  test("a threshold over ten commits is reachable", async () => {
    const { host } = branchOf(Array.from({ length: 60 }, () => [run("lint", "failed")]));
    expect(knownFailing(await baseRuns(host, history(), change, 15), 15).has("lint")).toBe(true);
  });
});
