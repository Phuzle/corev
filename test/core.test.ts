import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { annotateDiff, findAnchor } from "../src/diff";
import { parseGitHubRef } from "../src/providers/github";
import { parseGitLabRef } from "../src/providers/gitlab";
import { parseLocalRef } from "../src/providers/local";
import { agentLine, buildPost, type Job } from "../src/review";
import { allowedHosts } from "../src/server";
import { afterAll, beforeAll } from "bun:test";
import { tempHome, testInstance } from "./helpers";

const DIFF = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,5 +1,6 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 function f() {
   return a + b;
 }
diff --git a/README.md b/README.md
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/README.md
@@ -0,0 +1,2 @@
+# Hello
+world
`;

describe("annotateDiff", () => {
  const a = annotateDiff(DIFF);
  test("labels new and removed lines", () => {
    expect(a.text).toMatch(/^R2 +\+const b = 3;$/m);
    expect(a.text).toMatch(/^L2 +-const b = 2;$/m);
    expect(a.text).toMatch(/^R1 +const a = 1;$/m);
  });
  test("file stats", () => {
    expect(a.files).toEqual([
      expect.objectContaining({ path: "src/app.ts", status: "modified", additions: 2, deletions: 1 }),
      expect.objectContaining({ path: "README.md", status: "added", additions: 2, deletions: 0 }),
    ]);
  });
  test("anchors", () => {
    expect(findAnchor(a.anchors, "src/app.ts", "RIGHT", 3).ok).toBe(true);
    expect(findAnchor(a.anchors, "src/app.ts", "LEFT", 2).ok).toBe(true);
    expect(findAnchor(a.anchors, "src/app.ts", "RIGHT", 99).ok).toBe(false);
    expect(findAnchor(a.anchors, "nope.ts", "RIGHT", 1).ok).toBe(false);
    const multi = findAnchor(a.anchors, "src/app.ts", "RIGHT", 3, 2);
    expect(multi.start_line).toBe(2);
    expect(multi.snippet.some((l) => l.hit)).toBe(true);
  });
});

describe("refs", () => {
  test("GitHub", () => {
    expect(parseGitHubRef("https://github.com/o/r/pull/12", "github.com")).toEqual({ host: "github.com", owner: "o", repo: "r", number: 12 });
    expect(parseGitHubRef("o/r#7", "github.com")).toEqual({ host: "github.com", owner: "o", repo: "r", number: 7 });
    expect(parseGitHubRef("https://ghe.example.com/o/r/pull/3/files", "github.com")?.host).toBe("ghe.example.com");
    expect(parseGitHubRef("not a ref", "github.com")).toBeNull();
  });
  test("GitLab", () => {
    expect(parseGitLabRef("https://gitlab.com/g/sub/p/-/merge_requests/5", "gitlab.com")).toEqual({ host: "gitlab.com", project: "g/sub/p", iid: 5 });
    expect(parseGitLabRef("g/p!9", "gitlab.com")).toEqual({ host: "gitlab.com", project: "g/p", iid: 9 });
  });
  test("local", () => {
    expect(parseLocalRef("local:/tmp/x::uncommitted")).toEqual({ path: resolve("/tmp/x"), mode: "uncommitted" });
    expect(parseLocalRef("/tmp/x::branch:origin/dev")).toEqual({ path: resolve("/tmp/x"), mode: "branch", base: "origin/dev" });
    expect(parseLocalRef("relative/path")).toBeNull();
  });
});

describe("buildPost", () => {
  const a = annotateDiff(DIFF);
  const job = {
    id: "j", ws: "w", title: "t", state: "done", created: 0, progress: 0, model: "claude-opus-5-5", notes: [], error: null, summary: "s",
    changes: [
      { ref: "github.com/o/r#1", provider: "github", repo: "o/r", number: 1, url: "https://github.com/o/r/pull/1", can_post: true },
      { ref: "github.com/o/docs#2", provider: "github", repo: "o/docs", number: 2, url: "https://github.com/o/docs/pull/2", can_post: true },
    ],
    findings: [
      { id: "f1", change: 0, path: "src/app.ts", old_path: "src/app.ts", side: "RIGHT", line: 3, start_line: 0, severity: "major", category: "bug", title: "Wrong", body: "b1", suggestion: "const c = 5;", inline: true, snippet: [] },
      { id: "f2", change: 0, path: "src/app.ts", old_path: "src/app.ts", side: "RIGHT", line: 40, start_line: 0, severity: "minor", category: "bug", title: "Off", body: "b2", suggestion: "", inline: false, snippet: [] },
      { id: "f3", change: 1, path: "README.md", old_path: "README.md", side: "RIGHT", line: 1, start_line: 0, severity: "nit", category: "docs", title: "Docs", body: "b3", suggestion: "", inline: true, snippet: [] },
    ],
    anchors: [a.anchors, a.anchors],
  } as unknown as Job;

  test("agent line first, comment-only content, bundle links, loose findings in summary", () => {
    const p = buildPost(job, { change: 0, summary: "Overall fine.", findings: [{ id: "f1", body: "edited" }, { id: "f2", body: "b2" }, { id: "f3", body: "x" }] }, "me");
    expect(p.body.split("\n")[0]).toBe(agentLine("claude-opus-5-5", "me"));
    expect(p.body).toContain("never approves");
    expect(p.body).toContain("[o/docs#2](https://github.com/o/docs/pull/2)");
    expect(p.inline).toHaveLength(1); // f3 belongs to the other change
    expect(p.inline[0].body).toContain("edited");
    expect(p.inline[0].body).toContain("```suggestion\nconst c = 5;\n```");
    expect(p.loose.map((f) => f.id)).toEqual(["f2"]);
    expect(p.body).toContain("`src/app.ts:40`");
  });
});

describe("server guards", () => {
  const o = { port: 4985, publicPort: 4985, extraHosts: [] };
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let app: Awaited<ReturnType<typeof testInstance>>["app"];
  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance();
    app = inst.app;
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });
  test("host allowlist", async () => {
    expect(allowedHosts(o).has("corev.localhost:4985")).toBe(true);
    expect((await app.request("/api/meta", { headers: { host: "evil.example:4985" } })).status).toBe(403);
  });
  test("writes need X-Corev", async () => {
    const r = await app.request("/api/workspaces", { method: "POST", headers: { host: "corev.localhost:4985", "content-type": "application/json" }, body: "{}" });
    expect(r.status).toBe(403);
  });
  test("health is open", async () => {
    expect((await app.request("/healthz")).status).toBe(200);
  });
});
