import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { type CiHost, CiHistory, ciSettings, notifyCiFinished, waitForCi } from "../../src/ci";
import { waitForChecks, type WaitDeps } from "../../src/ci/wait";
import { HttpError } from "../../src/exec";
import type { CheckRun } from "../../src/providers/types";

const run = (name: string, state: CheckRun["state"]): CheckRun => ({ id: name, name, state, url: null });

/** A fake clock: sleeping moves time on at once. */
function fakeDeps(script: (sha: string, poll: number) => CheckRun[], heads: (poll: number) => string | null = () => null) {
  let now = 0;
  let polls = 0;
  const seen: string[] = [];
  const deps: WaitDeps = {
    checks: async (sha) => {
      seen.push(sha);
      return script(sha, polls++);
    },
    head: async () => heads(polls),
    sleep: async (ms) => {
      now += ms;
    },
    now: () => now,
  };
  return { deps, seen, time: () => now };
}

describe("waiting for CI", () => {
  test("waits until every check finishes", async () => {
    const f = fakeDeps((_, n) => [run("build", n < 3 ? "running" : "passed"), run("test", n < 1 ? "queued" : "failed")]);
    const updates: string[] = [];
    const r = await waitForChecks({ sha: "a1", timeoutMs: 30 * 60_000, skip: new Set(), onUpdate: (w) => updates.push(`${w.pending.join(",")}|${w.outcome ?? ""}`) }, f.deps);
    expect(r.wait.outcome).toBe("finished");
    expect(r.checks.map((c) => c.state)).toEqual(["passed", "failed"]);
    expect(updates).toEqual(["build,test|", "build|", "|", "|finished"]);
    // Backoff: 10 s, 15 s, 30 s.
    expect(f.time()).toBe(55_000);
  });

  test("times out into a review with what's done", async () => {
    const f = fakeDeps(() => [run("build", "passed"), run("slow", "running")]);
    const r = await waitForChecks({ sha: "a1", timeoutMs: 5 * 60_000, skip: new Set() }, f.deps);
    expect(r.wait.outcome).toBe("timeout");
    expect(r.wait.pending).toEqual(["slow"]);
    expect(f.time()).toBe(5 * 60_000);
  });

  test("a new push restarts the wait on the new head, with a fresh deadline", async () => {
    const f = fakeDeps((sha) => [run("test", sha === "b2" ? "passed" : "running")], (poll) => (poll >= 2 ? "b2" : "a1"));
    const r = await waitForChecks({ sha: "a1", timeoutMs: 60_000, skip: new Set() }, f.deps);
    expect(r.sha).toBe("b2");
    expect(r.wait).toMatchObject({ outcome: "finished", sha: "b2", restarts: 1 });
    expect(f.seen).toEqual(["a1", "a1", "b2"]);
  });

  test("known-failing checks aren't waited for", async () => {
    const f = fakeDeps(() => [run("lint", "running"), run("test", "passed")]);
    const r = await waitForChecks({ sha: "a1", timeoutMs: 60_000, skip: new Set(["lint"]) }, f.deps);
    expect(r.wait).toMatchObject({ outcome: "finished", pending: [], skipped: ["lint"] });
    expect(f.time()).toBe(0);
  });

  test("a host without CI (501) means no wait", async () => {
    const f = fakeDeps(() => {
      throw new HttpError(501, "gitea can't read CI checks yet");
    });
    const r = await waitForChecks({ sha: "a1", timeoutMs: 60_000, skip: new Set() }, f.deps);
    expect(r.wait.outcome).toBe("unavailable");
    expect(f.time()).toBe(0);
  });

  test("no checks after the grace period: nothing to wait for", async () => {
    const f = fakeDeps(() => []);
    const r = await waitForChecks({ sha: "a1", timeoutMs: 60 * 60_000, skip: new Set(), graceMs: 60_000 }, f.deps);
    expect(r.wait.outcome).toBe("finished");
    expect(f.time()).toBeGreaterThanOrEqual(60_000);
    expect(f.time()).toBeLessThan(2 * 60_000);
  });

  test("cancelling ends the wait", async () => {
    const abort = new AbortController();
    const f = fakeDeps((_, n) => {
      if (n === 1) abort.abort();
      return [run("test", "running")];
    });
    let last = "";
    await expect(waitForChecks({ sha: "a1", timeoutMs: 60_000, skip: new Set(), signal: abort.signal, onUpdate: (w) => (last = w.outcome ?? "") }, f.deps)).rejects.toMatchObject({ code: "aborted" });
    expect(last).toBe("cancelled");
  });
});

describe("waitForCi with real sleeps", () => {
  const history = () => {
    const d = new Database(":memory:");
    d.exec(`CREATE TABLE ci_history (repo TEXT NOT NULL, check_name TEXT NOT NULL, sha TEXT NOT NULL, branch TEXT, ref TEXT, state TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (repo, check_name, sha));`);
    return new CiHistory(d);
  };
  const change = { ref: "github.com/acme/web#7", provider: "github" as const, repo: "acme/web", number: 7, head_sha: "a1", head_label: "fix", base_label: "main" };
  const settings = ciSettings({}, { triggered: true, locked: false });

  test("a CI-finished webhook ends the wait early", async () => {
    let done = false;
    const host: CiHost = {
      checks: async () => [run("test", done ? "passed" : "running")],
      log: async () => null,
      branch: async () => [],
      head: async () => "a1",
    };
    const started = Date.now();
    const p = waitForCi([change], { ws: "ws1", host, history: history(), settings, backoffMs: [60_000] });
    await Bun.sleep(30);
    done = true;
    notifyCiFinished("ws1", "github.com/acme/web#7", "a1");
    const r = await p;
    expect(r.waits[0]?.outcome).toBe("finished");
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test("another workspace's webhook doesn't wake it", async () => {
    let done = false;
    const host: CiHost = { checks: async () => [run("test", done ? "passed" : "running")], log: async () => null, branch: async () => [], head: async () => "a1" };
    const abort = new AbortController();
    const p = waitForCi([change], { ws: "ws1", host, history: history(), settings, backoffMs: [60_000], signal: abort.signal });
    await Bun.sleep(20);
    done = true;
    notifyCiFinished("ws2", change.ref, "a1");
    const raced = await Promise.race([p.then(() => "ended"), Bun.sleep(80).then(() => "still waiting")]);
    expect(raced).toBe("still waiting");
    abort.abort();
    await expect(p).rejects.toMatchObject({ code: "aborted" });
  });

  test("base-branch failures are read first, so known-failing checks don't hold the wait", async () => {
    const host: CiHost = {
      checks: async () => [run("lint", "running"), run("test", "passed")],
      log: async () => null,
      branch: async () => ["c3", "c2", "c1"].map((sha) => ({ sha, checks: [run("lint", "failed"), run("test", "passed")] })),
      head: async () => "a1",
    };
    const r = await waitForCi([change], { ws: "ws1", host, history: history(), settings, backoffMs: [60_000] });
    expect(r.waits[0]).toMatchObject({ outcome: "finished", skipped: ["lint"] });
  });

  test("local changes never wait", async () => {
    const host: CiHost = { checks: async () => [], log: async () => null, branch: async () => [], head: async () => null };
    const r = await waitForCi([{ ...change, provider: "local", number: null }], { ws: "ws1", host, history: history(), settings });
    expect(r.waits).toEqual([undefined]);
  });
});

describe("whether a run waits", () => {
  test("triggered runs follow ci.wait; manual ones wait only when asked; a lock decides for all", () => {
    expect(ciSettings({}, { triggered: true, locked: false }).wait).toBe(true);
    expect(ciSettings({}, { triggered: false, locked: false }).wait).toBe(false);
    expect(ciSettings({}, { triggered: false, locked: false, option: true }).wait).toBe(true);
    expect(ciSettings({ "ci.wait": "off" }, { triggered: true, locked: false }).wait).toBe(false);
    expect(ciSettings({ "ci.wait": "off" }, { triggered: false, locked: true, option: true }).wait).toBe(false);
    expect(ciSettings({ "ci.wait": "wait" }, { triggered: false, locked: true, option: false }).wait).toBe(true);
  });

  test("defaults", () => {
    expect(ciSettings({}, { triggered: false, locked: false })).toEqual({ wait: false, timeoutMin: 30, after: 3, skipKnownFailing: true, post: "with_review" });
  });
});
