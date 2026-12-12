import { describe, expect, test } from "bun:test";
import { countFindings, failingFindings, failLevel, renderJson, renderText, toSarif } from "../../src/cli/format";
import { parseDuration, parseReviewArgs, redactor, toCodeQuality, UsageError } from "../../src/cli/review";
import type { Finding, Review } from "../../src/shared/api";

// `corev review`'s argument parsing and its output formats, without a server.

const finding = (id: string, over: Partial<Finding>): Finding => ({
  id, change: 0, path: "src/pay.ts", old_path: "src/pay.ts", side: "RIGHT", line: 10, start_line: 10, severity: "minor", category: "bug",
  title: `Finding ${id}`, body: "What's wrong.", suggestion: "", inline: true, snippet: [], agents: ["general"], ...over,
});

const review: Review = {
  id: "20261212-000000-abcde", ws: "acme", title: "Pay fees", state: "done", created: 0, progress: 1, model: "mock/mock", notes: [], error: null,
  summary: "Three findings.",
  changes: [{ ref: "github.com/acme/web#7", provider: "github", repo: "acme/web", number: 7, title: "Pay fees", url: "https://github.com/acme/web/pull/7", author: "dev", base_label: "main", head_label: "fees", head_sha: "a", base_sha: "b", can_post: true, files: [], summary: "" }],
  findings: [
    finding("f1", { severity: "critical", category: "security", title: "Token in code", start_line: 3, line: 5, suggestion: "const t = process.env.T;" }),
    finding("f2", { severity: "major", category: "bug", path: "src/cart.ts", line: 2, start_line: 2 }),
    finding("f3", { severity: "nit", category: "style", side: "LEFT", line: 7, start_line: 7, line_pair: { old: 7, new: 6 } }),
    finding("f4", { severity: "critical", category: "bug", state: "rejected" }),
  ],
};

describe("arguments", () => {
  test("flags as --flag value and --flag=value, refs anywhere", () => {
    const a = parseReviewArgs(["https://github.com/acme/web/pull/7", "--server=https://corev.example.com/", "--workspace", "acme", "--group=deep", "--effort", "max", "--post", "--fail-on", "high", "--format=sarif", "-o", "out.sarif", "--timeout", "90s", "--wait-ci", "gitlab.com/a/b!3"], {});
    expect(a).toMatchObject({ refs: ["https://github.com/acme/web/pull/7", "gitlab.com/a/b!3"], server: "https://corev.example.com", workspace: "acme", group: "deep", effort: "max", post: true, failOn: "major", format: "sarif", output: "out.sarif", timeoutMs: 90_000, waitCi: true });
  });

  test("the environment fills server, token and workspace; flags win", () => {
    const env = { COREV_SERVER: "https://a.example", COREV_TOKEN: "corev_abc_def", COREV_WORKSPACE: "acme" };
    expect(parseReviewArgs(["x"], env)).toMatchObject({ server: "https://a.example", token: "corev_abc_def", workspace: "acme", failOn: "critical", format: "text", post: false, timeoutMs: 30 * 60_000 });
    expect(parseReviewArgs(["x", "--server", "https://b.example", "-w", "other"], env)).toMatchObject({ server: "https://b.example", workspace: "other" });
  });

  test("bad input is a usage error", () => {
    for (const argv of [[], ["x", "--fail-on", "sometimes"], ["x", "--format", "pdf"], ["x", "--effort", "huge"], ["x", "--timeout", "soon"], ["x", "--server"], ["x", "--nope"], ["x", "--server", "corev.example.com"], ["x", "--check=1"]]) {
      expect(() => parseReviewArgs(argv, {}), argv.join(" ")).toThrow(UsageError);
    }
    expect(parseReviewArgs(["--check"], {}).check).toBe(true);
    expect(parseReviewArgs(["--help"], {}).help).toBe(true);
  });

  test("fail levels and durations", () => {
    expect(["critical", "high", "medium", "low", "none", "NIT", "off"].map(failLevel)).toEqual(["critical", "major", "minor", "nit", "none", "nit", "none"]);
    expect(failLevel("blocker")).toBeUndefined();
    expect([parseDuration("90"), parseDuration("2m"), parseDuration("1h"), parseDuration("500ms"), parseDuration("0"), parseDuration("x")]).toEqual([90_000, 120_000, 3_600_000, 500, undefined, undefined]);
  });

  test("the redactor hides every secret it knows", () => {
    const r = redactor(["corev_0123456789ab_secretsecretsecretsecret", "", "abc"]);
    expect(r("Bearer corev_0123456789ab_secretsecretsecretsecret failed")).toBe("Bearer *** failed");
    expect(r("abc stays (too short to be a secret)")).toBe("abc stays (too short to be a secret)");
  });
});

describe("findings and exit levels", () => {
  test("rejected findings don't count", () => {
    expect(countFindings(review)).toEqual({ critical: 1, major: 1, minor: 0, nit: 1, total: 3 });
  });
  test("failing findings are those at or over the level", () => {
    expect(failingFindings(review, "critical").map((f) => f.id)).toEqual(["f1"]);
    expect(failingFindings(review, "major").map((f) => f.id)).toEqual(["f1", "f2"]);
    expect(failingFindings(review, "nit")).toHaveLength(3);
    expect(failingFindings(review, "none")).toHaveLength(0);
  });
});

describe("formats", () => {
  const url = "https://corev.example.com/w/acme/reviews/20261212-000000-abcde";

  test("text: a header with counts and the link, then one line per finding, worst first", () => {
    const t = renderText(review, url).split("\n");
    expect(t[0]).toBe("corev review 20261212-000000-abcde: done · 3 findings (1 critical, 1 major, 1 nit)");
    expect(t[1]).toBe(url);
    expect(t[3]).toContain("CRITICAL");
    expect(t[3]).toContain("src/pay.ts:3-5  Token in code");
    expect(t.at(-1)).toContain("NIT");
    expect(t.join("\n")).not.toContain("f4");
  });

  test("json: stable fields for scripts", () => {
    const j = renderJson(review, url, "major");
    expect(j).toMatchObject({ id: review.id, url, state: "done", fail_on: "major", failed: true, counts: { total: 3 } });
    expect(j.findings.map((f) => f.id)).toEqual(["f1", "f2", "f3"]);
    expect(j.findings[0]).toMatchObject({ severity: "critical", category: "security", path: "src/pay.ts", line: 5, start_line: 3, repo: "acme/web" });
    expect(j.changes[0]).toEqual({ ref: "github.com/acme/web#7", repo: "acme/web", url: "https://github.com/acme/web/pull/7", posted: null });
  });

  test("sarif: a 2.1.0 log code scanning accepts", () => {
    const s = toSarif(review, { version: "1.2.3", url });
    expect(s.version).toBe("2.1.0");
    expect(s.$schema).toContain("sarif-2.1.0");
    expect(s.runs).toHaveLength(1);
    const run = s.runs[0]!;
    expect(run.tool.driver).toMatchObject({ name: "corev", version: "1.2.3", informationUri: "https://corev.phuzle.com" });
    // One rule per category, ids from the category.
    expect(run.tool.driver.rules.map((r) => r.id)).toEqual(["corev/bug", "corev/security", "corev/style"]);
    for (const r of run.tool.driver.rules) {
      expect(r.shortDescription.text.length).toBeGreaterThan(0);
      expect(["none", "note", "warning", "error"]).toContain(r.defaultConfiguration.level);
    }
    expect(run.tool.driver.rules.find((r) => r.id === "corev/security")!.properties.tags).toContain("security");
    expect(run.results).toHaveLength(3);
    for (const res of run.results) {
      // Every result points at a rule that exists, at its index.
      expect(run.tool.driver.rules[res.ruleIndex]!.id).toBe(res.ruleId);
      expect(["note", "warning", "error"]).toContain(res.level);
      expect(res.message.text.length).toBeGreaterThan(0);
      const loc = res.locations[0]!.physicalLocation as any;
      expect(loc.artifactLocation.uriBaseId).toBe("%SRCROOT%");
      expect(loc.artifactLocation.uri).not.toStartWith("/");
      expect(loc.region.startLine).toBeGreaterThanOrEqual(1);
      expect(loc.region.endLine).toBeGreaterThanOrEqual(loc.region.startLine);
      expect(Object.values(res.partialFingerprints)[0]).toMatch(/^[a-f0-9]{32}$/);
    }
    const [crit, major, nit] = run.results;
    expect([crit!.level, major!.level, nit!.level]).toEqual(["error", "error", "note"]);
    expect((crit!.locations[0]!.physicalLocation as any).region).toEqual({ startLine: 3, endLine: 5 });
    expect(crit!.message.text).toContain("Suggested change:");
    // A finding on a removed line points at the head file's matching line.
    expect((nit!.locations[0]!.physicalLocation as any).region).toEqual({ startLine: 6, endLine: 6 });
    // A stable category, so later runs close fixed alerts.
    expect(run.automationDetails.id).toBe("corev/");
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  test("codequality: GitLab's report shape", () => {
    const q = toCodeQuality(review);
    expect(q).toHaveLength(3);
    expect(q[0]).toMatchObject({ check_name: "corev/security", severity: "critical", location: { path: "src/pay.ts", lines: { begin: 3 } } });
    expect(q.map((x) => x.severity)).toEqual(["critical", "major", "info"]);
    for (const x of q) expect(x.fingerprint).toMatch(/^[a-f0-9]{32}$/);
  });
});
