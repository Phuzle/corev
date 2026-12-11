import { expect, test } from "bun:test";
import type { FollowupPlan, PreviousRun } from "../../src/engine/thread";
import { mergeFollowup } from "../../src/engine/thread";
import type { Finding } from "../../src/engine/types";

const finding = (id: string, path: string, line: number, title: string): Finding => ({
  id,
  change: 0,
  path,
  old_path: path,
  side: "RIGHT",
  line,
  start_line: line,
  severity: "major",
  category: "bug",
  title,
  body: title,
  suggestion: "",
  inline: true,
  snippet: [],
  agents: ["correctness"],
});

test("a follow-up's new findings never reuse an id kept from an earlier run", () => {
  const kept = finding("f1", "a.ts", 3, "Null deref in parse");
  const fixed = finding("f2", "b.ts", 9, "Off-by-one in loop");
  const rejected = finding("f3", "c.ts", 1, "Prefer const");
  const prev: PreviousRun = { id: "r1", head_sha: "a", base_sha: "b", diff: "", summary: "", findings: [kept, fixed], rejected: [rejected] };
  const plan = {
    interdiff: { mode: "incremental", files: {} },
    carried: [
      { status: "still_present", finding: kept, previous: { path: "a.ts", line: 3, start_line: 3 }, why: "" },
      { status: "fixed", finding: fixed, previous: { path: "b.ts", line: 9, start_line: 9 }, why: "" },
    ],
    memory: "",
  } as unknown as FollowupPlan;
  // This run numbers from f1 again.
  const fresh = [finding("f1", "d.ts", 20, "SQL built from user input"), finding("f2", "e.ts", 5, "Timer never cleared"), finding("f4", "f.ts", 7, "Missing await")];
  const out = mergeFollowup(prev, plan, fresh);
  const ids = out.findings.map((f) => f.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toContain("f1");
  expect(out.findings.find((f) => f.id === "f1")!.path).toBe("a.ts");
  for (const f of out.findings.filter((f) => f.path !== "a.ts")) expect(["f1", "f2", "f3"]).not.toContain(f.id);
  expect(out.findings.find((f) => f.path === "f.ts")!.id).toBe("f4");
});
