import { describe, expect, test } from "bun:test";
import { checkPost, dropForbidden, orgInstruction, type PostableFinding } from "../../src/policy/guardrails";

const f = (id: string, severity: PostableFinding["severity"], extra: Partial<PostableFinding> = {}): PostableFinding => ({ id, severity, ...extra });
const ok = { "posting.enabled": true };

describe("checkPost: blocking", () => {
  const findings = [f("a", "major"), f("b", "nit")];

  test("posting turned off for the repo blocks everything", () => {
    expect(checkPost({ repo: "acme/api", approved: true, findings, policy: { "posting.enabled": false } })).toEqual({
      allowed: false,
      blocked_by: "posting.enabled",
      kept: [],
      dropped: [
        { id: "a", reason: "posting.enabled", detail: "posting is off for this repository" },
        { id: "b", reason: "posting.enabled", detail: "posting is off for this repository" },
      ],
    });
  });

  test.each([
    [["acme"], "acme/api", true],
    [["acme"], "acme/team/svc", true],
    [["acme"], "acmecorp/api", false],
    [["ACME/api-*"], "acme/api-gateway", true],
    [["acme/api-*"], "acme/web", false],
    [["acme/team"], "acme/team/svc", true],
    [["acme/team"], "acme/other/svc", false],
    [["other", "acme/web"], "acme/web", true],
  ])("repo scope %j and %s → allowed %p", (scope, repo, allowed) => {
    const r = checkPost({ repo, approved: true, findings, policy: { ...ok, "guardrails.repo_scope": scope } });
    expect(r.allowed).toBe(allowed);
    if (!allowed) expect(r.blocked_by).toBe("guardrails.repo_scope");
  });

  test("an unapproved post needs auto-post chosen and allowed", () => {
    const base = { repo: "acme/api", approved: false, findings };
    expect(checkPost({ ...base, policy: ok }).blocked_by).toBe("review.mode");
    expect(checkPost({ ...base, policy: { ...ok, "review.mode": "approve" } }).blocked_by).toBe("review.mode");
    expect(checkPost({ ...base, policy: { ...ok, "review.mode": "autopost" } }).blocked_by).toBe("posting.autopost_allowed");
    expect(checkPost({ ...base, policy: { ...ok, "review.mode": "autopost", "posting.autopost_allowed": true } }).allowed).toBe(true);
    // An approved post doesn't care about auto-post.
    expect(checkPost({ ...base, approved: true, policy: ok }).allowed).toBe(true);
  });

  test("checks run in a fixed order: posting off wins over scope and approval", () => {
    const r = checkPost({ repo: "x/y", approved: false, findings, policy: { "posting.enabled": false, "guardrails.repo_scope": ["acme"] } });
    expect(r.blocked_by).toBe("posting.enabled");
  });
});

describe("checkPost: what is kept", () => {
  test("defaults keep everything, most severe first and stable within a severity", () => {
    const findings = [f("n1", "nit"), f("c1", "critical"), f("m1", "minor"), f("c2", "critical"), f("j1", "major")];
    const r = checkPost({ repo: "acme/api", approved: true, findings, policy: {} });
    expect(r.allowed).toBe(true);
    expect(r.kept.map((x) => x.id)).toEqual(["c1", "c2", "j1", "m1", "n1"]);
    expect(r.dropped).toEqual([]);
  });

  test("minimum severity, then the comment cap on what's left", () => {
    const findings = [f("m1", "minor"), f("c1", "critical"), f("j1", "major"), f("n1", "nit"), f("c2", "critical"), f("j2", "major"), f("loose", "major", { inline: false })];
    const r = checkPost({ repo: "acme/api", approved: true, findings, policy: { "posting.min_severity": "major", "posting.max_comments": 3 } });
    expect(r.kept.map((x) => x.id)).toEqual(["c1", "c2", "j1", "loose"]);
    expect(r.dropped).toEqual([
      { id: "m1", reason: "posting.min_severity", detail: "minor is below major" },
      { id: "n1", reason: "posting.min_severity", detail: "nit is below major" },
      { id: "j2", reason: "posting.max_comments", detail: "over the cap of 3 comments" },
    ]);
  });

  test("findings that aren't comments (not on a changed line) don't count toward the cap", () => {
    const findings = [f("a", "critical", { inline: false }), f("b", "critical", { inline: false }), f("c", "minor")];
    const r = checkPost({ repo: "acme/api", approved: true, findings, policy: { "posting.max_comments": 1 } });
    expect(r.kept.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });

  test("forbidden suggestions are dropped before the cap counts", () => {
    const findings = [f("bad", "critical", { suggestion: "https.get(url, { rejectUnauthorized: false })" }), f("good", "major", { suggestion: "https.get(url)" })];
    const r = checkPost({ repo: "acme/api", approved: true, findings, policy: { "guardrails.forbidden_suggestions": ["rejectUnauthorized:\\s*false"], "posting.max_comments": 1 } });
    expect(r.kept.map((x) => x.id)).toEqual(["good"]);
    expect(r.dropped).toEqual([{ id: "bad", reason: "guardrails.forbidden_suggestions", detail: "rejectUnauthorized:\\s*false" }]);
  });

  test("findings keep their own fields", () => {
    const findings = [{ ...f("a", "major"), title: "t", path: "x.ts" }];
    expect(checkPost({ repo: "acme/api", approved: true, findings, policy: {} }).kept[0]).toBe(findings[0]);
  });
});

describe("dropForbidden", () => {
  const findings = [
    f("tls", "major", { suggestion: "requests.get(url, verify=False)" }),
    f("warns", "critical", { suggestion: "" }),
    f("md5", "minor", { suggestion: "hashlib.MD5(data)" }),
    f("fine", "minor", { suggestion: "hashlib.sha256(data)" }),
  ];

  test("matches the suggestion only, case-insensitively", () => {
    const r = dropForbidden(findings, ["verify\\s*=\\s*false", "\\bmd5\\b"]);
    expect(r.kept.map((x) => x.id)).toEqual(["warns", "fine"]);
    expect(r.dropped).toEqual([
      { id: "tls", reason: "guardrails.forbidden_suggestions", detail: "verify\\s*=\\s*false" },
      { id: "md5", reason: "guardrails.forbidden_suggestions", detail: "\\bmd5\\b" },
    ]);
  });

  test("no patterns, nothing dropped", () => {
    expect(dropForbidden(findings, [])).toEqual({ kept: findings, dropped: [] });
  });

  test("a broken pattern names itself", () => {
    expect(() => dropForbidden(findings, ["(oops"])).toThrow(/guardrails\.forbidden_suggestions: "\(oops"/);
  });
});

describe("orgInstruction", () => {
  test("defaults: only the redaction note (secrets are redacted by default)", () => {
    const text = orgInstruction({});
    expect(text).toContain("«redacted:<kind>:<n>»");
    expect(text).toContain("report it as a security finding");
    expect(text).not.toContain("regular expressions");
  });

  test("nothing to say: empty", () => {
    expect(orgInstruction({ "guardrails.redact_secrets": false })).toBe("");
  });

  test("admin text, forbidden patterns and the redaction note, in that order", () => {
    const text = orgInstruction({ "review.instructions": "Never suggest disabling TLS checks.", "guardrails.forbidden_suggestions": ["verify=False"] });
    const at = (s: string) => text.indexOf(s);
    expect(at("Never suggest disabling TLS checks.")).toBeGreaterThan(0);
    expect(at("- verify=False")).toBeGreaterThan(at("Never suggest disabling TLS checks."));
    expect(at("«redacted:")).toBeGreaterThan(at("- verify=False"));
    expect(text).toStartWith("Rules from the admins of this corev workspace.");
  });
});
