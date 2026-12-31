// Deterministic replies for the PR description writer (src/describe/agent.ts) on the mock
// connector: reads one changed file, then hands in a description built from the prompt.
import type { ChatRequest, ToolCall } from "./types";

const TOOL = "write_description";

const tag = (text: string, name: string) => new RegExp(`<${name}>\\n([\\s\\S]*?)\\n</${name}>`).exec(text)?.[1]?.trim() ?? "";

/** The tool call (or JSON text) for a writer request, or null when `req` isn't one. */
export function writerReply(req: ChatRequest, turn: number): { call?: ToolCall; text?: string } | null {
  const tools = req.tools?.some((t) => t.name === TOOL);
  if (!tools && req.output_name !== TOOL) return null;
  const first = req.messages.find((m) => m.role === "user");
  const text = typeof first?.content === "string" ? first.content : "";
  const files = tag(text, "changed_files").split("\n").map((l) => l.replace(/ \(\w+\) \+\d+ -\d+$/, "").trim()).filter(Boolean);
  if (tools && turn === 1 && files[0]) return { call: { id: `mock_${turn}_0`, name: "get_diff", input: { path: files[0] } } };
  const passed = tag(text, "ci_checks").split("\n").flatMap((l) => /^- (.+): passed$/.exec(l)?.[1] ?? []);
  const input = {
    body: [
      `This changes ${files.length === 1 ? "one file" : `${files.length} files`}.`,
      `## Changes\n\n${files.slice(0, 20).map((f) => `- \`${f}\``).join("\n") || "- Nothing"}`,
      "## How it moves\n\n```mermaid\nstateDiagram-v2\n  [*] --> Changed\n  Changed --> [*]\n```",
      ...(passed.length ? [`## Checked\n\nCI ran ${passed.map((c) => `${c}`).join(", ")}.`] : []),
    ].join("\n\n"),
    not_run: ["A load test"],
    ci_checks: passed,
    left_out: "",
  };
  return tools ? { call: { id: `mock_${turn}_0`, name: TOOL, input } } : { text: JSON.stringify(input) };
}
