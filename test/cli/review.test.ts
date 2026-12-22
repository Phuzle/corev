import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EXIT, runReviewCli } from "../../src/cli/review";
import { tempHome } from "../helpers";
import { runEnterprise } from "../enterprise/orgs-helpers";
import { capture, dirtyRepo, served } from "./helpers";

// `corev review` against a real corev Personal on a local port, with the mock connector:
// the mock reports one critical, one major and one minor finding on the repo's changes.
// The Enterprise run (API tokens) is review.ent.ts, in a child process.

runEnterprise("../cli/review.ent.ts");

describe("corev review on corev Personal", () => {
  let home: ReturnType<typeof tempHome>;
  let s: Awaited<ReturnType<typeof served>>;
  let ws = "";
  let ref = "";

  const run = async (args: string[], env: Record<string, string> = {}) => {
    const c = capture();
    const code = await runReviewCli(args, { env: { COREV_PORT: String(s.port), ...env }, io: c.io, pollMs: 100 });
    return { code, ...c };
  };

  beforeAll(async () => {
    home = tempHome();
    s = await served();
    ws = ((await (await s.req("POST", "/api/workspaces", { name: "Shop" })).json()) as { id: string }).id;
    const repo = await dirtyRepo(home.dir);
    expect((await s.req("POST", `/api/w/${ws}/local`, { path: repo })).status).toBe(200);
    ref = `local:${repo}::uncommitted`;
    // Off by default; the tests below are about a workspace that turned it on.
    await failJobs(true);
  });
  afterAll(async () => {
    await s.close();
    home.done();
  });

  const failJobs = async (value: boolean | null) => expect((await s.req("PUT", `/api/w/${ws}/policy`, { layer: "tenant", key: "ci.fail_jobs", value })).status).toBe(200);

  test("findings don't fail a job until the workspace turns that on, and the log says so", async () => {
    await failJobs(null);
    try {
      const r = await run([ref, "--group", "quick", "--fail-on", "critical"]);
      expect(r.code).toBe(EXIT.ok);
      expect(r.out.join("\n")).toContain("3 findings (1 critical, 1 major, 1 minor)");
      expect(r.err.filter((l) => l.includes("failing"))).toEqual(['corev: not failing the job: failing jobs is off in this workspace. Turn on "Let CI fail jobs on findings" in Policies (ci.fail_jobs)']);
    } finally {
      await failJobs(true);
    }
  }, 60_000);

  test("without --server it uses the corev on this computer; critical findings exit 1", async () => {
    const r = await run([ref, "--group", "quick"]);
    expect(r.code).toBe(EXIT.findings);
    const lines = r.out.join("\n").split("\n");
    expect(lines[0]).toMatch(/^corev review \S+: done · 3 findings \(1 critical, 1 major, 1 minor\)$/);
    expect(lines[1]).toStartWith(`http://localhost:${s.port}/w/${ws}/reviews/`);
    expect(lines.slice(3)).toEqual([expect.stringMatching(/^  CRITICAL bug +src\/pay.ts:2  /), expect.stringMatching(/^  MAJOR +security/), expect.stringMatching(/^  MINOR +performance +src\/cart.ts:1/)]);
    expect(r.out.join("\n")).toContain(`/w/${ws}/reviews/`);
    // Progress goes to stderr, so stdout stays clean for json and sarif.
    expect(r.err[0]).toMatch(/^corev: started review /);
    expect(r.err).toContain("corev: done");
    expect(r.err.at(-1)).toBe("corev: failing: 1 finding at or over critical");
  }, 60_000);

  test("--fail-on none exits 0; json on stdout parses", async () => {
    const r = await run([ref, "--server", s.base, "--group", "quick", "--fail-on", "none", "--format", "json"]);
    expect(r.code).toBe(EXIT.ok);
    const j = JSON.parse(r.out.join("\n"));
    expect(j).toMatchObject({ state: "done", fail_on: "none", failed: false, counts: { critical: 1, major: 1, minor: 1, total: 3 } });
    expect(j.url).toBe(`${s.base}/w/${ws}/reviews/${j.id}`);
  }, 60_000);

  test("--fail-on minor counts everything at or over minor", async () => {
    const r = await run([ref, "--group", "quick", "--fail-on", "medium"]);
    expect(r.code).toBe(EXIT.findings);
    expect(r.err.at(-1)).toBe("corev: failing: 3 findings at or over minor");
  }, 60_000);

  test("--output writes the format to a file; the log gets the text summary", async () => {
    const sarif = join(home.dir, "corev.sarif");
    let r = await run([ref, "--group", "quick", "--fail-on", "none", "--format", "sarif", "--output", sarif]);
    expect(r.code).toBe(EXIT.ok);
    const log = JSON.parse(readFileSync(sarif, "utf8"));
    expect(log.version).toBe("2.1.0");
    expect(log.runs[0].results).toHaveLength(3);
    expect(log.runs[0].results.map((x: any) => x.locations[0].physicalLocation.artifactLocation.uri).sort()).toEqual(["src/cart.ts", "src/pay.ts", "src/pay.ts"]);
    expect(r.out[0]).toMatch(/^corev review \S+: done/);
    expect(r.err).toContain(`corev: wrote sarif to ${sarif}`);

    const cq = join(home.dir, "cq.json");
    r = await run([ref, "--group", "quick", "--fail-on", "none", "--format", "codequality", "-o", cq]);
    expect(r.code).toBe(EXIT.ok);
    expect(JSON.parse(readFileSync(cq, "utf8")).map((x: any) => x.severity).sort()).toEqual(["critical", "major", "minor"]);
  }, 60_000);

  test("markdown comes from the server's own export", async () => {
    const r = await run([ref, "--group", "quick", "--fail-on", "none", "--format", "markdown"]);
    expect(r.code).toBe(EXIT.ok);
    const md = r.out.join("\n");
    expect(md).toStartWith("# Uncommitted changes in shop");
    expect(md).toContain("### CRITICAL · ");
  }, 60_000);

  test("on GitHub Actions it sets step outputs and a job summary", async () => {
    const out = join(home.dir, "gh-output");
    const sum = join(home.dir, "gh-summary");
    const r = await run([ref, "--group", "quick"], { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: sum });
    expect(r.code).toBe(EXIT.findings);
    const kv = Object.fromEntries(readFileSync(out, "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
    expect(kv).toMatchObject({ findings: "3", critical: "1", major: "1", minor: "1", nit: "0", failed: "true" });
    expect(kv["review-url"]).toContain(`/w/${ws}/reviews/${kv["review-id"]}`);
    expect(readFileSync(sum, "utf8")).toContain("3 findings (1 critical, 1 major, 1 minor) · **failing**");
  }, 60_000);

  test("--post on a local change says it can't post and doesn't fail for it", async () => {
    const r = await run([ref, "--group", "quick", "--fail-on", "none", "--post"]);
    expect(r.code).toBe(EXIT.ok);
    expect(r.err.some((l) => l.includes("can't be posted to (a local change)"))).toBe(true);
  }, 60_000);

  test("--check reports what the caller may do", async () => {
    const r = await run(["--check"]);
    expect(r.code).toBe(EXIT.ok);
    expect(r.out[0]).toContain("(personal)");
    expect(r.out[1]).toBe(`workspace "${ws}" as you: run yes, post yes, view yes`);
  });

  test("errors exit 2 with a clear message", async () => {
    let r = await run([ref, "--format", "pdf"]);
    expect([r.code, r.err[0]]).toEqual([EXIT.error, "corev review: --format takes text, json, markdown, sarif, codequality"]);

    r = await run(["local:/nowhere/at/all::uncommitted", "--group", "quick"]);
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toStartWith("corev review: ");

    r = await run([ref, "--workspace", "nope"]);
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toBe(`corev review: no workspace "nope" for you (have: ${ws})`);

    // Nothing listening there.
    const dead = Bun.serve({ port: 0, fetch: () => new Response("") });
    const port = dead.port;
    dead.stop(true);
    r = await run([ref], { COREV_PORT: String(port) });
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toBe(`corev review: no corev is running on this computer (http://localhost:${port}): start it with \`corev up\`, or pass --server`);
    r = await run([ref, "--server", `http://127.0.0.1:${port}`]);
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toStartWith(`corev review: can't reach corev at http://127.0.0.1:${port}`);

    // A host name the server doesn't accept (what corev answers then).
    const proxy = Bun.serve({ port: 0, fetch: () => Response.json({ error: "open corev at http://corev.localhost:4985" }, { status: 403 }) });
    const pp = proxy.port;
    r = await run([ref, "--server", `http://localhost:${pp}`]);
    proxy.stop(true);
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toBe(`corev review: corev refused the host name localhost:${pp}: start the server with --allow-host=localhost (or COREV_ALLOWED_HOSTS)`);

    // Something that isn't corev.
    const other = Bun.serve({ port: 0, fetch: () => new Response("<html>hi</html>") });
    const op = other.port;
    r = await run([ref, "--server", `http://localhost:${op}`]);
    other.stop(true);
    expect(r.err.at(-1)).toBe(`corev review: http://localhost:${op} didn't answer like a corev server (HTTP 200)`);

    // A review that is still running at the deadline. The mock can finish within the first poll,
    // so a proxy in front of the server keeps reporting it as reviewing.
    const slow = Bun.serve({
      port: 0,
      async fetch(req) {
        const u = new URL(req.url);
        const headers = new Headers(req.headers);
        headers.delete("host");
        const res = await fetch(s.base + u.pathname + u.search, { method: req.method, headers, body: req.body, redirect: "manual" });
        if (req.method !== "GET" || !/^\/api\/w\/[^/]+\/reviews\/[^/]+$/.test(u.pathname) || !res.ok) return res;
        return Response.json({ ...((await res.json()) as object), state: "reviewing" });
      },
    });
    r = await run([ref, "--server", `http://localhost:${slow.port}`, "--group", "quick", "--timeout", "1ms"]);
    slow.stop(true);
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toContain("gave up waiting after 0 s; the review keeps running on the server");
  }, 60_000);

  test("the token is never printed, from a flag or the environment", async () => {
    const token = ["corev", "0123456789ab", "Zx9secretSecretSecretSecret01"].join("_");
    const out = join(home.dir, "out.json");
    let r = await run([ref, "--group", "quick", "--token", token, "--format", "json", "--output", out]);
    expect(r.code).toBe(EXIT.findings);
    expect(r.err).toContain("corev: this server is corev Personal, which doesn't use API tokens; ignoring the token");
    expect(r.all()).not.toContain(token);
    expect(readFileSync(out, "utf8")).not.toContain(token);
    // A usage error repeats nothing it was given.
    r = await run([ref, "--token", token, "--bogus"]);
    expect(r.code).toBe(EXIT.error);
    expect(r.all()).not.toContain(token);
    r = await run([ref, "--server", "http://127.0.0.1:1", "--token", token]);
    expect(r.all()).not.toContain(token);
  }, 60_000);

  test("a corev with a passphrase needs COREV_PASSPHRASE, which is never printed", async () => {
    const pass = "correct horse battery";
    await s.vault.setPassphrase(pass);
    let r = await run([ref, "--group", "quick"]);
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toBe("corev review: this corev has a passphrase: unlock it in the browser, or set COREV_PASSPHRASE for this command");
    r = await run([ref, "--group", "quick", "--fail-on", "none"], { COREV_PASSPHRASE: "wrong but long enough" });
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toContain("wrong passphrase");
    r = await run([ref, "--group", "quick", "--fail-on", "none"], { COREV_PASSPHRASE: pass });
    expect(r.code).toBe(EXIT.ok);
    expect(r.all()).not.toContain(pass);
    expect(existsSync(home.dir)).toBe(true);
  }, 60_000);
});
