// Deterministic replies for the CI doctor (src/ci/doctor.ts) on the mock connector.
// The generic schema filler would answer with a check called "mock", which matches
// nothing; this one reads the prompt's <ci_check> tags and answers each check:
//
//   - cause: the first log line that looks like an error (or "no log" when empty);
//   - path and line: the first `file:line` in the log whose file the diff changes;
//   - known-failing checks get one line and no fix; flaky ones get a determinism fix.

import type { ChatRequest } from "./types";

/** `output_name` the CI doctor sends (CI_OUTPUT in src/ci/doctor.ts). */
const OUTPUT = "ci_doctor";
const PASSED = /^\s*(\S+\s+)?\((pass|skip|todo)\)/i;
const ERROR = /\b(error|fail(ed|ure)?|assert(ion)?|expected|exception|panic|cannot|not found)\b/i;

const userText = (req: ChatRequest) =>
  req.messages
    .filter((m) => m.role === "user")
    .map((m) => (typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n")))
    .join("\n");

/** The JSON text for a CI doctor request, or null when `req` isn't one. */
export function ciDoctorReply(req: ChatRequest): string | null {
  if (req.output_name !== OUTPUT) return null;
  const text = userText(req);
  const changed = new Set([...text.matchAll(/^diff --git a\/\S+ b\/(\S+)$/gm)].map((m) => m[1]));
  const checks = [...text.matchAll(/<ci_check change="\d+" name="([^"]*)" class="(new|failing_on_base|known_failing|flaky)"[^>]*>\n<log_tail>\n([\s\S]*?)\n<\/log_tail>/g)].map((m) => {
    const [, name, cls, log] = m;
    const lines = log === "(no log available)" ? [] : log.split("\n");
    // Test runners' "(pass)" and "(skip)" lines can name a failure ("a failed login says why") without being one.
    const error = lines.find((l) => ERROR.test(l) && !PASSED.test(l))?.trim().slice(0, 200) ?? "";
    let path: string | null = null;
    let line: number | null = null;
    for (const hit of log.matchAll(/([\w./-]+\.[a-z]{1,5})[:(](\d+)/gi)) {
      const p = hit[1].replace(/^\.\//, "");
      if (changed.has(p)) {
        path = p;
        line = Number(hit[2]);
        break;
      }
    }
    if (cls === "known_failing")
      return { check: name, cause: `Already fails on the base branch${error ? `: \`${error}\`` : ""}. Not caused by this change.`, fix: "", path: null, line: null, confidence: "medium" };
    if (cls === "failing_on_base")
      return { check: name, cause: `Also fails on the base branch${error ? `: \`${error}\`` : ""}. This change may not be the cause.`, fix: "", path: null, line: null, confidence: "low" };
    if (cls === "flaky")
      return { check: name, cause: `Flaky: it passed and failed on the same commit${error ? `; this run stopped at \`${error}\`` : ""}.`, fix: "Make the test deterministic: await the event instead of sleeping, and fake the clock.", path, line, confidence: "low" };
    return {
      check: name,
      cause: error ? `Fails at \`${error}\`.` : "The log doesn't show the error.",
      fix: path ? `Check the change at \`${path}:${line}\`: the failing test exercises it. Update the code or the test so they agree.` : error ? "Fix the failing step shown in the log, then re-run the check." : "",
      path,
      line,
      confidence: path ? "high" : error ? "medium" : "low",
    };
  });
  const broken = checks.filter((c) => !c.cause.startsWith("Already fails") && !c.cause.startsWith("Also fails") && !c.cause.startsWith("Flaky"));
  const others = checks.length - broken.length;
  const summary = broken.length
    ? `${broken.length} check${broken.length === 1 ? "" : "s"} broke in this change: ${broken.map((c) => c.check).join(", ")}. Fix ${broken[0].path ? `\`${broken[0].path}\`` : broken[0].check} first.${others ? ` ${others} other failure${others === 1 ? " is" : "s are"} also on the base branch or flaky, so not blamed on this change.` : ""}`
    : "No check broke because of this change: the failures are on the base branch too, or flaky.";
  return JSON.stringify({ summary, checks });
}
