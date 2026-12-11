// Deterministic replies for the describe task (src/engine/describe.ts) on the mock connector.
// The generic schema filler answers `current_ok: true` with "mock" strings, which suggests
// nothing; this one reads the prompt's tags and writes a suggestion from the changed files.
//
//   - current_ok when the title has 10+ characters, the description 40+, and no mismatch;
//   - a mismatch for each `path/like.this` the description names that the diff doesn't change;
//   - testing only when a test file changed.

import type { ChatRequest } from "./types";

/** `output_name` the describe task sends (DESCRIBE_OUTPUT in src/engine/describe.ts). */
const OUTPUT = "pr_description";

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|specs|e2e)\/|[._-](test|spec)\.[a-z0-9]+$|_test\.go$/i;

function tag(text: string, name: string): string {
  const m = new RegExp(`<${name}>\\n?([\\s\\S]*?)\\n?</${name}>`).exec(text);
  return m ? m[1].trim() : "";
}

const userText = (req: ChatRequest) =>
  req.messages
    .filter((m) => m.role === "user")
    .map((m) => (typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n")))
    .join("\n");

/** The JSON text for a describe request, or null when `req` isn't one. */
export function describeReply(req: ChatRequest): string | null {
  if (req.output_name !== OUTPUT) return null;
  const text = userText(req);
  const title = tag(text, "pr_title");
  const rawBody = tag(text, "pr_description");
  const body = rawBody === "(empty)" ? "" : rawBody;
  const files = tag(text, "changed_files")
    .split("\n")
    .map((l) => l.replace(/ \((added|deleted|renamed)\)| \+\d+ -\d+/g, "").trim())
    .filter((l) => l && !l.startsWith("… and "));
  const changed = new Set(files);

  const named = [...body.matchAll(/`([\w.-]+(?:\/[\w.-]+)+\.\w+)`/g)].map((m) => m[1]);
  const mismatches = [...new Set(named)]
    .filter((p) => !changed.has(p))
    .map((p) => ({ claim: `changes \`${p}\``, actual: `the diff doesn't change ${p}`, path: null, line: null }));

  const ok = title.length >= 10 && body.length >= 40 && !mismatches.length;
  const first = files[0] ?? "the code";
  const more = files.length > 1 ? ` and ${files.length - 1} more file${files.length > 2 ? "s" : ""}` : "";
  const tests = files.filter((f) => TEST_PATH.test(f));
  const reply = {
    current_ok: ok,
    title: ok ? "" : `Update ${first}${more}`,
    sections: {
      summary: ok ? "" : `Changes ${files.map((f) => `\`${f}\``).join(", ") || "the code"}.`,
      testing: ok || !tests.length ? "" : `Updates ${tests.map((f) => `\`${f}\``).join(", ")}.`,
      risks: "",
      breaking: "",
      issues: "",
      checklist: "",
    },
    mismatches,
    confidence: "medium",
  };
  return JSON.stringify(reply);
}
