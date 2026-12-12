import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseReviewArgs } from "../../src/cli/review";

// The GitHub Action, its example workflows and the GitLab template: they parse, reference
// only inputs and outputs that exist, pass only flags `corev review` knows, and follow the
// lang-ci skill's rules (no expressions in scripts, pull_request only, pinned actions,
// least-privilege permissions, timeouts).

const CI = join(import.meta.dir, "..", "..", "ci");
const load = (p: string) => Bun.YAML.parse(readFileSync(join(CI, p), "utf8")) as any;
/** The outputs `corev review` writes on GitHub Actions (src/cli/review.ts githubOutputs). */
const CLI_OUTPUTS = ["review-id", "review-url", "findings", "critical", "major", "minor", "nit", "failed"];

/** Every --flag in a script is one `corev review` accepts. */
function checkFlags(script: string) {
  const flags = [...new Set(script.match(/(?<![\w-])--[a-z][a-z-]*/g) ?? [])].filter((f) => !["--noprofile", "--norc", "--no-install-recommends"].includes(f));
  expect(flags.length).toBeGreaterThan(0);
  for (const f of flags) {
    const value = f === "--post" || f === "--wait-ci" ? [] : [f === "--timeout" ? "30m" : f === "--fail-on" ? "critical" : f === "--format" ? "sarif" : f === "--effort" ? "high" : f === "--server" ? "https://x.example" : "x"];
    expect(() => parseReviewArgs(["ref", f, ...value], {}), f).not.toThrow();
  }
  return flags;
}

describe("GitHub Action", () => {
  const action = load("github-action/action.yml");

  test("a composite action with bash steps and no expressions inside scripts", () => {
    expect(action.runs.using).toBe("composite");
    for (const step of action.runs.steps) {
      expect(step.shell).toBe("bash");
      expect(step.run).not.toContain("${{");
    }
  });

  test("expressions reference only declared inputs and step outputs", () => {
    const text = readFileSync(join(CI, "github-action/action.yml"), "utf8");
    const inputs = new Set(Object.keys(action.inputs));
    for (const m of text.matchAll(/\$\{\{\s*inputs\.([\w-]+)\s*\}\}/g)) expect(inputs.has(m[1]!), m[1]).toBe(true);
    // Every declared input is used.
    for (const i of inputs) expect(text, i).toContain(`inputs.${i} }}`);
    const ids = new Set(action.runs.steps.map((s: any) => s.id));
    for (const m of text.matchAll(/steps\.([\w-]+)\.outputs\.([\w-]+)/g)) expect(ids.has(m[1]), m[1]).toBe(true);
    // The action's outputs are the ones the CLI writes.
    for (const [name, o] of Object.entries<any>(action.outputs)) {
      expect(o.value).toBe(`\${{ steps.review.outputs.${name} }}`);
      expect(CLI_OUTPUTS).toContain(name);
    }
    expect(action.runs.steps[0].run).toContain('echo "bin=$bin" >> "$GITHUB_OUTPUT"');
    expect(action.inputs.server.required).toBe(true);
    expect(action.inputs.token.required).toBe(true);
    expect(action.inputs.ref.default).toBe("${{ github.event.pull_request.html_url }}");
  });

  test("the review step passes only flags corev review knows, and secrets only through the environment", () => {
    const review = action.runs.steps.find((s: any) => s.id === "review");
    expect(checkFlags(review.run).sort()).toEqual(["--effort", "--fail-on", "--format", "--group", "--output", "--post", "--timeout"]);
    expect(review.run).not.toContain("--token");
    expect(review.run).not.toContain("--server");
    expect(review.env.COREV_TOKEN).toBe("${{ inputs.token }}");
    expect(review.run).toContain('echo "::add-mask::$COREV_TOKEN"');
  });

  for (const file of readdirSync(join(CI, "github-action/examples"))) {
    test(`example ${file}: pull_request only, least privilege, pinned, inputs that exist`, () => {
      const wf = load(`github-action/examples/${file}`);
      const on = wf.on ?? wf[true as any];
      expect(Object.keys(on)).toEqual(["pull_request"]);
      expect(readFileSync(join(CI, "github-action/examples", file), "utf8")).not.toMatch(/^\s*pull_request_target\s*:/m);
      expect(wf.permissions).toEqual({ contents: "read" });
      for (const job of Object.values<any>(wf.jobs)) {
        expect(job["timeout-minutes"]).toBeGreaterThan(0);
        for (const p of Object.values(job.permissions ?? {})) expect(["read", "write", "none"]).toContain(p as string);
        if (job.permissions) expect(Object.keys(job.permissions).filter((k) => job.permissions[k] === "write")).toEqual(["security-events"]);
        for (const step of job.steps) {
          if (step.run) expect(step.run).not.toContain("${{");
          if (!step.uses) continue;
          if (step.uses.startsWith("phuzle/corev/ci/github-action@")) {
            // corev has no release to pin yet: the example names the placeholder to replace.
            expect(step.uses).toBe("phuzle/corev/ci/github-action@COREV_COMMIT_SHA");
            const inputs = action.inputs;
            for (const k of Object.keys(step.with)) expect(Object.keys(inputs), k).toContain(k);
            for (const [k, v] of Object.entries<any>(inputs)) if (v.required) expect(Object.keys(step.with), k).toContain(k);
            expect(step.with.token).toBe("${{ secrets.COREV_TOKEN }}");
          } else expect(step.uses, step.uses).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
        }
      }
    });
  }
});

describe("GitLab template", () => {
  const tpl = load("gitlab/corev.gitlab-ci.yml");
  const text = readFileSync(join(CI, "gitlab/corev.gitlab-ci.yml"), "utf8");

  test("runs only in merge request pipelines, with rules and no only/except", () => {
    const job = tpl[".corev-review"];
    expect(tpl["corev-review"]).toEqual({ extends: ".corev-review" });
    expect(job.only).toBeUndefined();
    expect(job.except).toBeUndefined();
    expect(job.rules.at(-1)).toEqual({ if: '$CI_PIPELINE_SOURCE == "merge_request_event"' });
    expect(job.rules[0].when).toBe("never");
    expect(job.timeout).toBe("40m");
    expect(job.artifacts.reports.codequality).toBe("corev-codequality.json");
    expect(job.artifacts.expire_in).toBeTruthy();
    expect(job.image).toMatch(/:[\w.-]+$/);
    expect(job.image).not.toMatch(/:latest$/);
  });

  test("the script passes only flags corev review knows; the MR comes from CI_MERGE_REQUEST_* variables", () => {
    const script = tpl[".corev-review"].script.join("\n");
    expect(checkFlags(script).sort()).toEqual(["--effort", "--fail-on", "--format", "--group", "--output", "--post", "--timeout"]);
    expect(script).toContain('MR_URL="${CI_MERGE_REQUEST_PROJECT_URL}/-/merge_requests/${CI_MERGE_REQUEST_IID}"');
    expect(script).not.toContain("--token");
  });

  test("every COREV_ variable it reads has a default or is documented for the project to set", () => {
    const used = new Set([...text.matchAll(/\$\{?(COREV_[A-Z_]+)/g)].map((m) => m[1]!));
    const defaults = new Set(Object.keys(tpl.variables));
    for (const v of used) {
      if (defaults.has(v)) continue;
      // Set by the project (settings or its own variables:), named in the header.
      expect(["COREV_TOKEN", "COREV_SERVER", "COREV_WORKSPACE", "COREV_INSTALL_DIR"], v).toContain(v);
      expect(text.split("\nvariables:")[0], v).toContain(v);
    }
    for (const v of defaults) expect(used.has(v), v).toBe(true);
  });
});
