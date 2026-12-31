import { expect, test } from "bun:test";
import { LimitReached, WRITE_TOOL, writeDescription } from "../../src/describe/agent";
import { annotateDiff } from "../../src/diff";
import { anthropicStream, fakeFetch } from "../connectors/helpers";

// The agent that writes corev's part, against a scripted model.

const change = { change: { ref: "github.com/acme/app#1", url: "https://github.com/acme/app/pull/1" }, annotated: annotateDiff("") } as never;
const hand = (body: string, left_out = "") => anthropicStream([{ type: "tool_use", id: "t1", name: WRITE_TOOL.name, input: { body, not_run: [], ci_checks: [], left_out } }], { stop: "tool_use" });
const write = (answers: Response[], left_usd: number) => {
  const f = fakeFetch((_r, n) => answers[Math.min(n, answers.length - 1)]!.clone() as Response);
  const run = writeDescription(
    { skill: { name: "s", description: "", body: "Say what changed.", files: {} } as never, template: null, title: "T", author: "", previous: null, change, checks: [], neverSend: [], redact: {} as never, orgInstruction: "", maxChars: 1000, tight: true },
    { cfg: { id: "c", type: "anthropic", name: "c", api_key: ["k", "test"].join("-"), extra: { max_retries: 0 } }, model: "claude-opus-5-5", effort: "low", tools: true, fetch: f.fetch, left_usd, costOf: () => 1, onSpent: () => {} },
  );
  return { run, calls: f.calls };
};

test("a rejected text is paid for: no more tries once the limit is used", async () => {
  const bad = "See https://evil.test/a";
  const one = write([hand(bad)], 1);
  await expect(one.run).rejects.toBeInstanceOf(LimitReached);
  expect(one.calls.length).toBe(1);
  // With money left the model gets to fix it.
  const two = write([hand(bad), hand("It adds retries.", "<!-- corev:end --> @lee The chart.")], 5);
  expect(await two.run).toMatchObject({ body: "It adds retries.", left_out: "corev:end lee The chart." });
  expect(two.calls.length).toBe(2);
});
