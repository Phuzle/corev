import { describe, expect, test } from "bun:test";
import { askedOfMe, ciOf, isMine, latestChecks, nextStep, overviewOf, progressOf, stackedOn, statusOf, suggestGroups, ticketKeys, viewsOf } from "../../src/prs/next";
import type { PrCheck, PrInfo } from "../../src/shared/prs";

// The pure PR logic (src/prs/next.ts): every next step, the latest run per check, the
// overview's buckets, group progress and suggested groups.

const NOW = Date.parse("2026-12-15T12:00:00Z");
const iso = (agoMs: number) => new Date(NOW - agoMs).toISOString();

function pr(o: Partial<PrInfo> & { n?: number } = {}): PrInfo {
  const n = o.n ?? 1;
  const repo = o.repo ?? "acme/api";
  return {
    ref: `github.com/${repo}#${n}`,
    key: `github:${repo}`,
    host: "github",
    host_name: "github.com",
    repo,
    number: n,
    title: "A change",
    url: null,
    author: "me",
    author_avatar: null,
    bot: false,
    draft: false,
    state: "open",
    created: iso(86_400_000),
    updated: iso(3_600_000),
    merged_at: null,
    closed_at: null,
    base: "main",
    head: `feat/${n}`,
    head_repo: null,
    head_sha: "a".repeat(40),
    labels: [],
    additions: 10,
    deletions: 2,
    files: 1,
    mergeable: "yes",
    review: { state: "approved", reviewers: [] },
    ci: { state: "passed", checks: [], superseded: 0 },
    comments: 0,
    threads: { total: 0, unresolved: 0 },
    ...o,
  };
}

const mine = { mine: true, asked: false };

describe("next step", () => {
  test("merged and closed", () => {
    expect(nextStep(pr({ state: "merged" }), mine)).toBe("merged");
    expect(nextStep(pr({ state: "closed" }), mine)).toBe("closed");
  });

  test("someone else's PR that asks for my review: review it, whatever its CI says", () => {
    expect(nextStep(pr({ author: "jo", ci: { state: "failed", checks: [], superseded: 0 } }), { mine: false, asked: true })).toBe("review-it");
    // Not while it's a draft.
    expect(nextStep(pr({ author: "jo", draft: true }), { mine: false, asked: true })).toBe("draft");
  });

  test("conflicts come first", () => {
    expect(nextStep(pr({ mergeable: "conflicts", ci: { state: "failed", checks: [], superseded: 0 }, review: { state: "changes", reviewers: [] } }), mine)).toBe("fix-conflicts");
  });

  test("failing CI before requested changes", () => {
    expect(nextStep(pr({ ci: { state: "failed", checks: [], superseded: 0 }, review: { state: "changes", reviewers: [] } }), mine)).toBe("fix-ci");
  });

  test("requested changes before open threads", () => {
    expect(nextStep(pr({ review: { state: "changes", reviewers: [] }, threads: { total: 3, unresolved: 2 } }), mine)).toBe("address-changes");
  });

  test("open threads; a host that can't say never blocks", () => {
    expect(nextStep(pr({ review: { state: "commented", reviewers: [] }, threads: { total: 3, unresolved: 2 } }), mine)).toBe("resolve-threads");
    expect(nextStep(pr({ threads: null }), mine)).toBe("ready");
  });

  test("a draft, before CI that is still running", () => {
    expect(nextStep(pr({ draft: true, ci: { state: "running", checks: [], superseded: 0 } }), mine)).toBe("draft");
  });

  test("wait for CI", () => {
    expect(nextStep(pr({ ci: { state: "running", checks: [], superseded: 0 }, review: { state: "required", reviewers: [] } }), mine)).toBe("wait-ci");
  });

  test("wait for review: required, asked and pending, or blocked by rules", () => {
    expect(nextStep(pr({ review: { state: "required", reviewers: [] } }), mine)).toBe("wait-review");
    expect(nextStep(pr({ review: { state: "none", reviewers: [{ login: "jo", state: "requested" }] } }), mine)).toBe("wait-review");
    expect(nextStep(pr({ merge_state: "blocked" }), mine)).toBe("wait-review");
  });

  test("ready: approved, CI passing or none, no open threads; cancelled CI doesn't block", () => {
    expect(nextStep(pr(), mine)).toBe("ready");
    expect(nextStep(pr({ ci: { state: "none", checks: [], superseded: 0 }, review: { state: "none", reviewers: [] } }), mine)).toBe("ready");
    expect(nextStep(pr({ ci: { state: "cancelled", checks: [], superseded: 0 } }), mine)).toBe("ready");
  });
});

describe("checks", () => {
  const c = (name: string, state: PrCheck["state"], started?: string): PrCheck => ({ name, state, url: null, ...(started ? { started } : {}) });

  test("only the latest run of each check counts: a re-run that passed wins", () => {
    const r = latestChecks([c("test", "failed", iso(600_000)), c("test", "passed", iso(60_000)), c("lint", "passed", iso(600_000))]);
    expect(r.checks.map((x) => [x.name, x.state])).toEqual([["lint", "passed"], ["test", "passed"]]);
    expect(r.superseded).toBe(1);
  });

  test("without times the more serious state wins", () => {
    expect(latestChecks([c("build", "passed"), c("build", "failed")]).checks[0].state).toBe("failed");
  });

  test("CI state from the latest runs", () => {
    expect(ciOf([]).state).toBe("none");
    expect(ciOf([c("a", "passed"), c("b", "failed")]).state).toBe("failed");
    expect(ciOf([c("a", "passed"), c("b", "queued")]).state).toBe("running");
    expect(ciOf([c("a", "passed"), c("b", "skipped")]).state).toBe("passed");
    expect(ciOf([c("a", "cancelled")]).state).toBe("cancelled");
  });
});

describe("who", () => {
  const me = new Set(["github:me"]);
  test("mine and asked of me, by host login (case ignored); team requests don't count", () => {
    expect(isMine(pr({ author: "Me" }), me)).toBe(true);
    expect(isMine(pr({ author: "me", host: "gitlab" }), me)).toBe(false);
    expect(askedOfMe(pr({ author: "jo", review: { state: "required", reviewers: [{ login: "ME", state: "requested" }] } }), me)).toBe(true);
    expect(askedOfMe(pr({ author: "jo", review: { state: "required", reviewers: [{ login: "me", state: "requested", team: true }] } }), me)).toBe(false);
    expect(askedOfMe(pr({ author: "jo", state: "merged", review: { state: "required", reviewers: [{ login: "me", state: "requested" }] } }), me)).toBe(false);
  });

  test("stacked on: the open PR in the same repo whose head is this base", () => {
    const parent = pr({ n: 1, head: "fix/a" });
    const child = pr({ n: 2, head: "feat/b", base: "fix/a" });
    const other = pr({ n: 3, repo: "acme/web", head: "feat/c", base: "fix/a" });
    expect(stackedOn(child, [parent, child, other])).toBe(1);
    expect(stackedOn(other, [parent, child, other])).toBeNull();
    expect(stackedOn(parent, [parent, child])).toBeNull();
  });
});

describe("overview", () => {
  test("buckets: needs you, asked of you, waiting, merged this week; repos at a glance", () => {
    const me = new Set(["github:me"]);
    const list = viewsOf(
      [
        pr({ n: 1, ci: { state: "failed", checks: [], superseded: 0 } }),
        pr({ n: 2, review: { state: "required", reviewers: [] } }),
        pr({ n: 3, author: "jo", review: { state: "required", reviewers: [{ login: "me", state: "requested" }] } }),
        pr({ n: 4, state: "merged", merged_at: iso(2 * 86_400_000) }),
        pr({ n: 5, state: "merged", merged_at: iso(9 * 86_400_000) }),
        pr({ n: 6, repo: "acme/web" }),
      ],
      me,
    );
    const o = overviewOf(list, NOW);
    expect(o.needs_you.map((p) => p.number)).toEqual([1, 6]);
    expect(o.asked_of_you.map((p) => p.number)).toEqual([3]);
    expect(o.waiting.map((p) => p.number)).toEqual([2]);
    expect(o.merged_this_week.map((p) => p.number)).toEqual([4]);
    expect(o.by_step).toEqual([
      { step: "fix-ci", count: 1 },
      { step: "wait-review", count: 1 },
      { step: "ready", count: 1 },
    ]);
    expect(o.repos.find((r) => r.repo === "acme/api")).toMatchObject({ open: 3, failing: 1, awaiting: 2, merged: 1 });
  });
});

describe("groups", () => {
  test("progress: merged out of those still meant to land; closed ones don't count", () => {
    const list = viewsOf([pr({ n: 1, state: "merged" }), pr({ n: 2, state: "closed" }), pr({ n: 3, ci: { state: "failed", checks: [], superseded: 0 } }), pr({ n: 4 })], new Set(["github:me"]));
    const p = progressOf(list);
    expect(p).toMatchObject({ merged: 1, total: 3, open: 2, closed: 1, failing: 1, ready: 1, need_you: 2 });
    expect(statusOf(4, p, 0)).toBe("to-fix");
    expect(statusOf(0, progressOf([]), 0)).toBe("empty");
    const shipped = progressOf(viewsOf([pr({ state: "merged" }), pr({ n: 2, state: "closed" })], new Set()));
    expect(statusOf(2, shipped, 0)).toBe("shipped");
    // A PR corev couldn't read keeps it from counting as shipped.
    expect(statusOf(3, shipped, 1)).toBe("in-progress");
  });

  test("ticket keys", () => {
    expect(ticketKeys("PAY-412: refunds, see abc-12 and UTF-8, v-2")).toEqual(["PAY-412", "ABC-12"]);
  });

  test("suggestions: shared branch or ticket key across repos, not bots, not grouped, not dismissed", () => {
    const a = pr({ n: 1, head: "feat/digest" });
    const b = pr({ n: 2, repo: "acme/web", head: "feat/digest" });
    const c = pr({ n: 3, title: "PAY-9 api", head: "lee/x" });
    const d = pr({ n: 4, repo: "acme/web", title: "PAY-9 ui", head: "lee/y" });
    const e = pr({ n: 5, repo: "acme/docs", head: "feat/digest", bot: true });
    const f = pr({ n: 6, head: "main" });
    const g = pr({ n: 7, repo: "acme/web", head: "main" });
    const s = suggestGroups([a, b, c, d, e, f, g], new Set(), new Set());
    expect(s.map((x) => [x.key, x.prs.map((p) => p.number)])).toEqual([
      ["t:PAY-9", [3, 4]],
      ["b:feat/digest", [1, 2]],
    ]);
    expect(suggestGroups([a, b], new Set([a.ref.toLowerCase()]), new Set())).toEqual([]);
    expect(suggestGroups([a, b], new Set(), new Set(["b:feat/digest"]))).toEqual([]);
    // Same repo twice isn't a cross-repo change.
    expect(suggestGroups([a, pr({ n: 9, head: "feat/digest" })], new Set(), new Set())).toEqual([]);
  });
});
