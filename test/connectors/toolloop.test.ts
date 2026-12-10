import { afterEach, describe, expect, test } from "bun:test";
import { addedLines, pickLines } from "../../src/connectors/mock";
import { resetOpenAIQuirks } from "../../src/connectors/openai";
import {
  ConnectorError,
  chat,
  chatJson,
  listModels,
  probe,
  runToolCall,
  testConnection,
  toolLoop,
  validateSchema,
  type ChatRequest,
  type ConnectorConfig,
  type LoopEvent,
  type ToolDef,
} from "../../src/connectors";
import { DIFF, fakeFetch, json, openaiError, openaiStream } from "./helpers";

const mock: ConnectorConfig = { id: "m", type: "mock", name: "Mock" };

// The same finding shape corev's review uses: strict, enums for severity / category / side.
const FINDING_SCHEMA = {
  type: "object",
  properties: {
    change: { type: "integer" },
    path: { type: "string" },
    side: { type: "string", enum: ["RIGHT", "LEFT"] },
    line: { type: "integer" },
    start_line: { type: "integer" },
    severity: { type: "string", enum: ["critical", "major", "minor", "nit"] },
    category: { type: "string", enum: ["correctness", "security", "performance", "tests", "style"] },
    title: { type: "string" },
    body: { type: "string" },
    suggestion: { type: "string" },
  },
  required: ["change", "path", "side", "line", "start_line", "severity", "category", "title", "body", "suggestion"],
  additionalProperties: false,
};

const REPORT: ToolDef = { name: "report_finding", description: "Report one finding", input_schema: FINDING_SCHEMA };
const GET_DIFF: ToolDef = {
  name: "get_diff",
  description: "Get the diff of one file, or all files",
  input_schema: { type: "object", properties: { path: { type: "string" } }, additionalProperties: false },
};

const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    changes: { type: "array", items: { type: "object", properties: { change: { type: "integer" }, summary: { type: "string" } }, required: ["change", "summary"], additionalProperties: false } },
    findings: { type: "array", items: FINDING_SCHEMA },
  },
  required: ["summary", "changes", "findings"],
  additionalProperties: false,
};

const reviewRequest = (model = "mock"): ChatRequest => ({
  model,
  system: "You review code. Report each problem with report_finding.",
  messages: [{ role: "user", content: `<change number="1">\n${DIFF}\n</change>` }],
  tools: [REPORT],
});

afterEach(() => {
  delete process.env.COREV_IN_DOCKER;
  resetOpenAIQuirks();
});

describe("mock diff parsing", () => {
  test("added lines from raw and annotated diffs", () => {
    const lines = addedLines(DIFF);
    expect(lines.map((l) => `${l.path}:${l.line}`)).toEqual(["src/app.ts:2", "src/app.ts:3", "src/app.ts:5", "src/app.ts:8", "src/util.ts:11"]);
    expect(pickLines(lines).map((l) => l.line)).toEqual([2, 3, 8]);
    const annotated = "diff --git a/x.go b/x.go\n--- a/x.go\n+++ b/x.go\n@@ -1,2 +1,3 @@\n 1    \nR2    +func f() {}\nL2    -old\n";
    expect(addedLines(annotated)).toEqual([{ path: "x.go", line: 2, text: "func f() {}", change: undefined }]);
  });
});

describe("toolLoop with the mock connector", () => {
  test("reports a few added lines with rotating severities, validated, then ends", async () => {
    const findings: Array<Record<string, unknown>> = [];
    const events: LoopEvent[] = [];
    const r = await toolLoop(mock, reviewRequest(), { report_finding: (input) => (findings.push(input), "recorded") }, { onEvent: (e) => events.push(e) });

    expect(r.stop).toBe("end");
    expect(r.turns).toBe(2);
    expect(r.tool_calls).toBe(3);
    expect(r.text).toBe("Reported 3 finding(s).");
    expect(findings.map((f) => `${f.path}:${f.line}`)).toEqual(["src/app.ts:2", "src/app.ts:3", "src/app.ts:8"]);
    expect(findings.map((f) => f.severity)).toEqual(["critical", "major", "minor"]);
    expect(findings.every((f) => f.side === "RIGHT" && f.change === 1)).toBe(true);
    for (const f of findings) expect(validateSchema(FINDING_SCHEMA, f)).toEqual([]);

    // Usage is summed over turns.
    const turns = events.filter((e): e is Extract<LoopEvent, { type: "turn" }> => e.type === "turn");
    expect(turns).toHaveLength(2);
    expect(r.usage.input_tokens).toBe(turns[0]!.usage.input_tokens + turns[1]!.usage.input_tokens);
    expect(r.usage.output_tokens).toBe(turns[0]!.usage.output_tokens + turns[1]!.usage.output_tokens);
    expect(r.usage.input_tokens).toBeGreaterThan(0);

    // Event order: turn, the calls, their results, next turn.
    expect(events.map((e) => e.type)).toEqual(["turn", "tool_call", "tool_call", "tool_call", "tool_result", "tool_result", "tool_result", "turn"]);

    // All tool results of a turn go back in one user message.
    expect(r.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    const results = r.messages[2]!.content as Array<{ type: string; content: string; is_error?: boolean }>;
    expect(results.map((p) => [p.type, p.content, !!p.is_error])).toEqual([
      ["tool_result", "recorded", false],
      ["tool_result", "recorded", false],
      ["tool_result", "recorded", false],
    ]);
  });

  test("the mock is deterministic", async () => {
    const run = async () => {
      const out: unknown[] = [];
      await toolLoop(mock, reviewRequest(), { report_finding: (i) => void out.push(i) });
      return out;
    };
    expect(await run()).toEqual(await run());
  });

  test("one call per turn, and maxTurns stops the loop after running that turn's tools", async () => {
    const findings: unknown[] = [];
    const r = await toolLoop(mock, reviewRequest("mock-serial"), { report_finding: (i) => void findings.push(i) }, { maxTurns: 2 });
    expect(r.stop).toBe("max_turns");
    expect(r.turns).toBe(2);
    expect(findings).toHaveLength(2);

    const full = await toolLoop(mock, reviewRequest("mock-serial"), { report_finding: () => "ok" });
    expect(full.stop).toBe("end");
    expect(full.turns).toBe(4);
  });

  test("invalid tool input is answered with an error result and never reaches the handler", async () => {
    const seen: unknown[] = [];
    const events: LoopEvent[] = [];
    const r = await toolLoop(mock, reviewRequest("mock-invalid"), { report_finding: (i) => void seen.push(i) }, { onEvent: (e) => events.push(e) });
    expect(r.stop).toBe("end");
    expect(seen).toHaveLength(3);
    const firstResult = events.find((e) => e.type === "tool_result") as Extract<LoopEvent, { type: "tool_result" }>;
    expect(firstResult.is_error).toBe(true);
    expect(firstResult.content).toStartWith("invalid input for report_finding: change: required; path: required");
  });

  test("a handler that throws becomes an error result; an unhandled tool is reported as unknown", async () => {
    const r = await toolLoop(mock, reviewRequest(), {
      report_finding: (input: { line: number }) => {
        if (input.line === 3) throw new Error("db is locked");
        return { saved: true };
      },
    });
    const results = r.messages[2]!.content as Array<{ content: string; is_error?: boolean }>;
    expect(results.map((p) => p.content)).toEqual(['{"saved":true}', "report_finding failed: db is locked", '{"saved":true}']);
    expect(results[1]!.is_error).toBe(true);

    const unknown = await toolLoop(mock, reviewRequest(), {});
    const parts = unknown.messages[2]!.content as Array<{ content: string; is_error?: boolean }>;
    expect(parts[0]).toMatchObject({ is_error: true, content: "unknown tool report_finding; available: report_finding" });
  });

  test("bad JSON arguments go back as INVALID_JSON", async () => {
    const part = await runToolCall({ id: "c1", name: "report_finding", input: undefined, invalid_json: '{"path": "a' }, new Map([["report_finding", REPORT]]), { report_finding: () => "x" }, { turn: 1 });
    expect(part).toEqual({ type: "tool_result", tool_use_id: "c1", content: JSON.stringify({ INVALID_JSON: '{"path": "a' }), is_error: true });
  });

  test("calls get_diff first when the diff isn't in the prompt", async () => {
    const calls: string[] = [];
    const r = await toolLoop(
      mock,
      { model: "mock", messages: [{ role: "user", content: "Review change 1." }], tools: [GET_DIFF, REPORT] },
      {
        get_diff: () => (calls.push("get_diff"), DIFF),
        report_finding: (i: { path: string }) => void calls.push(i.path),
      },
    );
    expect(r.stop).toBe("end");
    expect(calls).toEqual(["get_diff", "src/app.ts", "src/app.ts", "src/app.ts"]);
  });

  test("refusal and cut-off stop the loop without running tools", async () => {
    let ran = 0;
    const refused = await toolLoop(mock, reviewRequest("mock-refuse"), { report_finding: () => void ran++ });
    expect(refused.stop).toBe("refusal");
    expect(refused.refusal?.explanation).toBeTruthy();
    const cut = await toolLoop(mock, reviewRequest("mock-truncate"), { report_finding: () => void ran++ });
    expect(cut.stop).toBe("max_tokens");
    expect(ran).toBe(0);
  });

  test("simulated errors and cancellation", async () => {
    const err = await toolLoop(mock, reviewRequest("mock-error-rate_limit"), {}).catch((e) => e);
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err.code).toBe("rate_limit");
    expect(err.status).toBe(429);
    expect((await chat(mock, { ...reviewRequest("mock-error-unreachable") }).catch((e) => e)).code).toBe("unreachable");

    const ac = new AbortController();
    const stopped = await toolLoop(mock, reviewRequest("mock-serial"), { report_finding: () => ac.abort() }, { signal: ac.signal }).catch((e) => e);
    expect(stopped.code).toBe("aborted");
  });

  test("streams the final text through onText", async () => {
    let text = "";
    await toolLoop(mock, reviewRequest(), { report_finding: () => "ok" }, { onText: (d) => (text += d) });
    expect(text).toBe("Reported 3 finding(s).");
  });
});

describe("chatJson", () => {
  test("the mock fills the output schema from the diff", async () => {
    const { value } = await chatJson<{ summary: string; changes: unknown[]; findings: Array<{ path: string; line: number; severity: string }> }>(mock, {
      model: "mock",
      messages: [{ role: "user", content: `<change number="1">\n${DIFF}\n</change>` }],
      output_schema: REVIEW_SCHEMA,
    });
    expect(value.summary).toBe("Mock review: 3 finding(s) in 1 file(s).");
    expect(value.findings.map((f) => `${f.severity} ${f.path}:${f.line}`)).toEqual(["critical src/app.ts:2", "major src/app.ts:3", "minor src/app.ts:8"]);
    expect(value.changes).toEqual([{ change: 1, summary: "Mock review: 3 finding(s) in 1 file(s)." }]);
  });

  test("refusal, cut-off and non-JSON replies throw typed errors", async () => {
    const req: ChatRequest = { model: "mock-refuse", messages: [{ role: "user", content: "x" }], output_schema: REVIEW_SCHEMA };
    expect((await chatJson(mock, req).catch((e) => e)).code).toBe("refusal");
    expect((await chatJson(mock, { ...req, model: "mock-truncate" }).catch((e) => e)).code).toBe("cut_off");

    const prose = fakeFetch(() => openaiStream({ text: "Sorry, here is my review in prose." }));
    const err = await chatJson({ id: "c", type: "openai-compatible", name: "c", base_url: "http://localhost:9/v1" }, { model: "m", messages: [{ role: "user", content: "x" }], output_schema: REVIEW_SCHEMA }, { fetch: prose.fetch }).catch((e) => e);
    expect(err.code).toBe("invalid_output");

    const wrong = fakeFetch(() => openaiStream({ text: '{"summary": 1}' }));
    const err2 = await chatJson({ id: "c", type: "openai-compatible", name: "c", base_url: "http://localhost:9/v1" }, { model: "m", messages: [{ role: "user", content: "x" }], output_schema: REVIEW_SCHEMA }, { fetch: wrong.fetch }).catch((e) => e);
    expect(err2.code).toBe("invalid_output");
    expect(err2.message).toContain("summary: expected string");
  });
});

describe("listModels, probe and testConnection", () => {
  test("mock", async () => {
    const models = await listModels(mock);
    expect(models.map((m) => m.id)).toContain("mock");
    const p = await probe(mock, "mock");
    expect(p).toMatchObject({ model: "mock", checked: "static", capabilities: { tools: true, json_schema: true, local: true }, context_window: 200_000 });
    expect(await testConnection(mock)).toMatchObject({ ok: true, models: models.length });
  });

  test("live probe of an OpenAI-compatible model that supports both", async () => {
    const lm: ConnectorConfig = { id: "s", type: "lmstudio", name: "LM Studio", extra: { max_retries: 0 } };
    const { fetch, calls } = fakeFetch((req) => {
      if (req.url.endsWith("/models")) return json(200, { object: "list", data: [{ id: "qwen3-8b", object: "model", max_context_length: 32768 }] });
      if (req.body.tools) return openaiStream({ tool_calls: [{ id: "c", name: "ping", args: '{"ok":true}' }] });
      return openaiStream({ text: '{"ok":true}' });
    });
    const p = await probe(lm, "qwen3-8b", { fetch });
    expect(p).toMatchObject({ checked: "live", context_window: 32768, capabilities: { tools: true, json_schema: true, local: true }, notes: [] });
    expect(calls.find((c) => !c.body?.tools && c.body?.response_format)?.body.response_format.type).toBe("json_schema");
  });

  test("live probe of a model without tools or schema output", async () => {
    const box: ConnectorConfig = { id: "v", type: "vllm", name: "vLLM", extra: { max_retries: 0 } };
    const { fetch } = fakeFetch((req) => {
      if (req.url.endsWith("/models")) return json(200, { object: "list", data: [{ id: "m", object: "model", max_model_len: 8192 }] });
      if (req.body.tools) return openaiError(400, '"auto" tool choice requires --enable-auto-tool-choice');
      if (req.body.response_format?.type === "json_schema") return openaiError(400, "guided decoding backend unavailable for json_schema");
      return openaiStream({ text: '{"ok": true}' });
    });
    const p = await probe(box, "m", { fetch });
    expect(p.capabilities).toEqual({ tools: false, json_schema: false, local: true });
    expect(p.context_window).toBe(8192);
    expect(p.notes[0]).toStartWith("tool calling:");
  });

  test("auth errors from a probe propagate", async () => {
    const { fetch } = fakeFetch(() => openaiError(401, "bad key"));
    expect((await probe({ id: "o", type: "openai", name: "o", api_key: "k", extra: { max_retries: 0 } }, "gpt-5", { fetch }).catch((e) => e)).code).toBe("auth");
  });

  test("testConnection reports failures with a hint, and the Docker hint for localhost", async () => {
    const down = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const lm: ConnectorConfig = { id: "s", type: "lmstudio", name: "LM Studio", extra: { max_retries: 0 } };
    process.env.COREV_IN_DOCKER = "0";
    const r = await testConnection(lm, { fetch: down.fetch });
    expect(r).toMatchObject({ ok: false, error: { code: "unreachable", status: 502 } });
    expect(r.hint).toContain("http://localhost:1234/v1");

    process.env.COREV_IN_DOCKER = "1";
    const inDocker = await testConnection(lm, { fetch: down.fetch });
    expect(inDocker.hint).toContain("http://host.docker.internal:1234/v1");

    const denied = fakeFetch(() => openaiError(401, "bad key"));
    const auth = await testConnection({ id: "o", type: "openai", name: "OpenAI", api_key: "k", extra: { max_retries: 0 } }, { fetch: denied.fetch });
    expect(auth).toMatchObject({ ok: false, error: { code: "auth" } });
    expect(auth.hint).toContain("API key");
  });

  test("testConnection sends one tiny request where models can't be listed", async () => {
    const { fetch, calls } = fakeFetch(() => openaiStream({ text: "OK" }));
    const azure: ConnectorConfig = { id: "a", type: "azure-openai", name: "Azure", base_url: "https://x.openai.azure.com", api_key: "k", extra: { deployment: "gpt5", max_retries: 0 } };
    expect(await testConnection(azure, { fetch })).toMatchObject({ ok: true, model: "gpt5" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body.max_completion_tokens).toBe(16);
  });
});
