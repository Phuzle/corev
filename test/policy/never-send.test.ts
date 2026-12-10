import { describe, expect, test } from "bun:test";
import { annotateDiff } from "../../src/diff";
import { neverSend, ruleMatches, stripNeverSend } from "../../src/policy/never-send";
import { fixtureDiff } from "./git";

describe("neverSend", () => {
  test.each([
    [".env", ".env*"],
    ["apps/api/.env.production", ".env*"],
    [".envrc", ".env*"],
    ["certs/server.pem", "*.pem"],
    ["deploy/TLS.KEY", "*.key"],
    ["home/.ssh/id_rsa", "id_rsa*"],
    ["home/.ssh/id_rsa.pub", "id_rsa*"],
    ["home/.ssh/id_ed25519", "id_ed25519*"],
    ["build/client.p12", "*.p12"],
    ["build/client.pfx", "*.pfx"],
    ["secrets/db.json", "secrets/**"],
    ["infra/secrets/prod/db.json", "secrets/**"],
    [".npmrc", ".npmrc"],
    ["pkg/.pypirc", ".pypirc"],
    ["terraform.tfstate", "*.tfstate*"],
    ["envs/prod/terraform.tfstate.backup", "*.tfstate*"],
    ["gcp/credentials-prod.json", "credentials*.json"],
    ["service-account.json", "service-account*.json"],
  ])("%s is left out by %s", (path, rule) => {
    expect(neverSend(path)).toBe(rule);
  });

  test.each(["src/app.ts", ".env.example", "config/.env.sample", "docs/env.md", "src/environment.ts", "keys.ts", "secret.ts", "src/secrets.ts", "credentials.ts", "README.md"])("%s may be sent", (path) => {
    expect(neverSend(path)).toBeNull();
  });

  test("policy patterns add to the built-in list", () => {
    expect(neverSend("config/prod.yaml", ["config/prod.yaml"])).toBe("config/prod.yaml");
    expect(neverSend("apps/x/config/prod.yaml", ["config/prod.yaml"])).toBe("config/prod.yaml");
    expect(neverSend("apps/x/config/prod.yaml", ["/config/prod.yaml"])).toBeNull();
    expect(neverSend("config/prod.yaml", ["/config/prod.yaml"])).toBe("/config/prod.yaml");
    expect(neverSend("vault/a/b.txt", ["vault/"])).toBe("vault/");
    expect(neverSend("x/y.sops.yaml", ["*.sops.{yaml,json}"])).toBe("*.sops.{yaml,json}");
    // The registry's own defaults use **/ prefixes.
    expect(neverSend("a/b/.env.local", ["**/.env.*"])).toBe(".env*");
    expect(neverSend("a/b/c.pem", ["**/*.pem"])).toBe("*.pem");
  });

  test("a pattern can't bring a file back", () => {
    expect(() => neverSend("a.ts", ["!.env"])).toThrow(/can only add files/);
  });

  test("a directory pattern covers what's inside", () => {
    expect(ruleMatches("secrets", "secrets/a/b.txt")).toBe(true);
    expect(ruleMatches("*.key", "foo.key/inner.txt")).toBe(true);
    expect(ruleMatches("secrets/**", "notsecrets/a")).toBe(false);
  });
});

describe("stripNeverSend on a real git diff", () => {
  const { diff, secrets } = fixtureDiff();
  const r = stripNeverSend(diff);

  test("lists what it left out, with the rule", () => {
    expect(r.left_out.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: ".env", pattern: ".env*" },
      // A pure rename out of a never-send name: the old name matched.
      { path: ".env.staging", pattern: ".env*" },
      { path: "certs/server.pem", pattern: "*.pem" },
      // git quotes non-ASCII names: "b/docs/cl\303\251.pem".
      { path: "docs/clé.pem", pattern: "*.pem" },
      { path: "keys/deploy.p12", pattern: "*.p12" },
      // A mode-only change.
      { path: "scripts/id_rsa_helper.sh", pattern: "id_rsa*" },
      { path: "secrets/prod.json", pattern: "secrets/**" },
    ]);
  });

  test("keeps a header and a note for each, and none of the content", () => {
    expect(r.diff).toContain("diff --git a/.env b/.env\n# corev: left out by never-send rule .env*\n");
    expect(r.diff).toContain("diff --git a/.env.staging b/staging.txt\nsimilarity index 100%\nrename from .env.staging\nrename to staging.txt\n# corev: left out by never-send rule .env*");
    expect(r.diff).toContain("diff --git a/scripts/id_rsa_helper.sh b/scripts/id_rsa_helper.sh\nold mode 100644\nnew mode 100755\n# corev: left out by never-send rule id_rsa*");
    expect(r.diff).toContain('diff --git "a/docs/cl\\303\\251.pem" "b/docs/cl\\303\\251.pem"\nnew file mode 100644\n# corev: left out by never-send rule *.pem');
    for (const v of [secrets.envPassword, secrets.prodSecret, ...secrets.pemFileBody]) expect(r.diff).not.toContain(v);
    expect(r.diff).not.toContain("Binary files /dev/null and b/keys/deploy.p12 differ");
  });

  test("other files come through untouched, binary ones included", () => {
    const before = annotateDiff(diff);
    const after = annotateDiff(r.diff);
    const kept = ["README.md", "assets/logo.png", "config/app.yaml", "src/app.ts"];
    expect(after.files.map((f) => f.path).sort()).toEqual(kept);
    for (const p of kept) {
      expect(after.anchors[p]).toEqual(before.anchors[p]);
      expect(after.files.find((f) => f.path === p)).toEqual(before.files.find((f) => f.path === p)!);
    }
    expect(r.diff).toContain("Binary files a/assets/logo.png and b/assets/logo.png differ");
    expect(r.diff.endsWith("\n")).toBe(diff.endsWith("\n"));
  });

  test("a diff with nothing to leave out is returned as is", () => {
    const only = diff.split(/(?=^diff --git )/m).find((s) => s.startsWith("diff --git a/src/app.ts"))!;
    expect(stripNeverSend(only)).toEqual({ diff: only, left_out: [] });
  });
});

describe("stripNeverSend edge cases", () => {
  test("renaming a file into a never-send name leaves it out too", () => {
    const d = ["diff --git a/notes.txt b/prod.key", "similarity index 90%", "rename from notes.txt", "rename to prod.key", "--- a/notes.txt", "+++ b/prod.key", "@@ -1 +1 @@", "-a", "+b", ""].join("\n");
    const r = stripNeverSend(d);
    expect(r.left_out).toEqual([{ path: "prod.key", pattern: "*.key" }]);
    expect(r.diff).toBe("diff --git a/notes.txt b/prod.key\nsimilarity index 90%\nrename from notes.txt\nrename to prod.key\n# corev: left out by never-send rule *.key\n");
  });

  test("names with spaces", () => {
    const d = ["diff --git a/my dir/b x.pem b/my dir/b x.pem", "--- a/my dir/b x.pem", "+++ b/my dir/b x.pem", "@@ -1 +1 @@", "-a", "+b"].join("\n");
    expect(stripNeverSend(d).left_out).toEqual([{ path: "my dir/b x.pem", pattern: "*.pem" }]);
  });

  test("a removed line that reads like a header doesn't start a new file", () => {
    const d = ["diff --git a/q.sql b/q.sql", "--- a/q.sql", "+++ b/q.sql", "@@ -1,3 +1,1 @@", "--- a/.env", "-+++ b/.env", " select 1;"].join("\n");
    expect(stripNeverSend(d)).toEqual({ diff: d, left_out: [] });
  });

  test("plain diff -u output, without diff --git lines, still loses the file", () => {
    // corev's providers all write diff --git headers (and annotateDiff only reads those); this is the fallback.
    const d = ["--- a/app.ts", "+++ b/app.ts", "@@ -1 +1 @@", "-a", "+b", "--- a/.env", "+++ b/.env", "@@ -1 +1 @@", "-X=1", "+X=2"].join("\n");
    expect(stripNeverSend(d)).toEqual({
      diff: ["--- a/app.ts", "+++ b/app.ts", "@@ -1 +1 @@", "-a", "+b", "--- a/.env", "+++ b/.env", "# corev: left out by never-send rule .env*"].join("\n"),
      left_out: [{ path: ".env", pattern: ".env*" }],
    });
  });

  test("text before the first file is kept", () => {
    const d = ["From: someone", "Subject: x", "", "diff --git a/.env b/.env", "--- a/.env", "+++ b/.env", "@@ -1 +1 @@", "-X=1", "+X=2"].join("\n");
    expect(stripNeverSend(d).diff).toBe(["From: someone", "Subject: x", "", "diff --git a/.env b/.env", "# corev: left out by never-send rule .env*"].join("\n"));
  });

  test("policy patterns apply", () => {
    const d = ["diff --git a/deploy/prod.yaml b/deploy/prod.yaml", "--- a/deploy/prod.yaml", "+++ b/deploy/prod.yaml", "@@ -1 +1 @@", "-a: 1", "+a: 2"].join("\n");
    expect(stripNeverSend(d, ["deploy/prod.*"]).left_out).toEqual([{ path: "deploy/prod.yaml", pattern: "deploy/prod.*" }]);
  });
});
