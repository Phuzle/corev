import { beforeEach, describe, expect, test } from "bun:test";
import { buildOpenAIRequest, openaiQuirks, resetOpenAIQuirks } from "../../src/connectors/openai";
import { chat, listModels, type ChatRequest, type ConnectorConfig } from "../../src/connectors";
import { fakeFetch, json, openaiError, openaiStream } from "./helpers";

const openai: ConnectorConfig = { id: "o", type: "openai", name: "OpenAI", api_key: "sk-test", extra: { max_retries: 0 } };
const ollama: ConnectorConfig = { id: "l", type: "ollama", name: "Ollama", extra: { max_retries: 0 } };
const custom: ConnectorConfig = { id: "c", type: "openai-compatible", name: "Custom box", base_url: "http://10.0.0.7:8000/v1", extra: { max_retries: 0 } };
const vllm: ConnectorConfig = { id: "v", type: "vllm", name: "vLLM box", base_url: "http://10.0.0.7:8000/v1", extra: { max_retries: 0 } };

const STRICT = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };
const LOOSE = { type: "object", properties: { ok: { type: "boolean" }, note: { type: "string" } }, required: ["ok"] };
const TOOL = { name: "read_file", description: "Read a file", input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } };

const conversation: ChatRequest["messages"] = [
  { role: "user", content: "Review this." },
  { role: "assistant", content: [{ type: "text", text: "Reading." }, { type: "tool_use", id: "call_1", name: "read_file", input: { path: "a.ts" } }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: "const a = 1;" }, { type: "tool_result", tool_use_id: "call_2", content: "no such file", is_error: true }, { type: "text", text: "Continue." }] },
];

beforeEach(() => resetOpenAIQuirks());

describe("OpenAI request mapping", () => {
  test("messages, tools, tool_choice, strict json_schema, max_completion_tokens, reasoning_effort", () => {
    const body = buildOpenAIRequest(openai, {
      model: "gpt-5",
      system: "You review code.",
      messages: conversation,
      tools: [TOOL],
      tool_choice: { name: "read_file" },
      output_schema: STRICT,
      output_name: "review result",
      effort: "high",
      max_tokens: 2000,
    });
    expect(body.messages).toEqual([
      { role: "system", content: "You review code." },
      { role: "user", content: "Review this." },
      { role: "assistant", content: "Reading.", tool_calls: [{ id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } }] },
      { role: "tool", tool_call_id: "call_1", content: "const a = 1;" },
      { role: "tool", tool_call_id: "call_2", content: "Error: no such file" },
      { role: "user", content: "Continue." },
    ]);
    expect(body.tools).toEqual([{ type: "function", function: { name: "read_file", description: "Read a file", parameters: TOOL.input_schema } }]);
    expect(body.tool_choice).toEqual({ type: "function", function: { name: "read_file" } });
    expect(body.response_format).toEqual({ type: "json_schema", json_schema: { name: "review_result", schema: STRICT, strict: true } });
    expect(body.max_completion_tokens).toBe(2000);
    expect(body.max_tokens).toBeUndefined();
    expect(body.reasoning_effort).toBe("high");
    expect(body.stream_options).toEqual({ include_usage: true });
  });

  test("non-reasoning models get no reasoning_effort; loose schemas aren't strict", () => {
    const body = buildOpenAIRequest(openai, { model: "gpt-4o", messages: [{ role: "user", content: "x" }], output_schema: LOOSE, effort: "high", tool_choice: "required" });
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.response_format).toEqual({ type: "json_schema", json_schema: { name: "result", schema: LOOSE } });
    // tool_choice is only sent with tools.
    expect(body.tool_choice).toBeUndefined();
  });

  test("local servers: max_tokens, no effort; presets without json_schema start at json_object with the schema in the prompt", () => {
    const body = buildOpenAIRequest(ollama, { model: "qwen3", messages: [{ role: "user", content: "x" }], effort: "max", max_tokens: 500 });
    expect(body.max_tokens).toBe(500);
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.reasoning_effort).toBeUndefined();

    const deepseek: ConnectorConfig = { id: "d", type: "deepseek", name: "DeepSeek", api_key: "k" };
    const d = buildOpenAIRequest(deepseek, { model: "deepseek-chat", system: "Be brief.", messages: [{ role: "user", content: "x" }], output_schema: STRICT });
    expect(d.response_format).toEqual({ type: "json_object" });
    expect(d.messages[0]).toEqual({ role: "system", content: `Be brief.\n\nReply with only a JSON object (no prose, no code fence) that matches this JSON schema:\n${JSON.stringify(STRICT)}` });
  });

  test("Gemini clamps effort to high", () => {
    const gemini: ConnectorConfig = { id: "g", type: "gemini", name: "Gemini", api_key: "k" };
    expect(buildOpenAIRequest(gemini, { model: "gemini-2.5-pro", messages: [{ role: "user", content: "x" }], effort: "max" }).reasoning_effort).toBe("high");
    expect(buildOpenAIRequest(gemini, { model: "gemini-2.0-flash", messages: [{ role: "user", content: "x" }], effort: "max" }).reasoning_effort).toBeUndefined();
  });
});

describe("OpenAI chat over a fake fetch", () => {
  test("streams text and split tool-call arguments, maps usage", async () => {
    const { fetch, calls } = fakeFetch(() =>
      openaiStream({ text: "Checking.", tool_calls: [{ id: "call_a", name: "read_file", args: '{"path":"src/a.ts"}' }, { id: "call_b", name: "read_file", args: '{"path":"src/b.ts"}' }], usage: { prompt_tokens: 120, completion_tokens: 30, cached: 100 } }),
    );
    let seen = 0;
    const r = await chat(openai, { model: "gpt-5", messages: [{ role: "user", content: "x" }], tools: [TOOL] }, { fetch, onText: (_d, n) => (seen = n) });
    expect(calls[0]!.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer sk-test");
    expect(seen).toBe("Checking.".length);
    expect(r.stop).toBe("tool_use");
    expect(r.tool_calls).toEqual([
      { id: "call_a", name: "read_file", input: { path: "src/a.ts" } },
      { id: "call_b", name: "read_file", input: { path: "src/b.ts" } },
    ]);
    expect(r.usage).toEqual({ input_tokens: 20, output_tokens: 30, cache_read_tokens: 100, cache_write_tokens: 0 });
    expect(r.message.content).toEqual([
      { type: "text", text: "Checking." },
      { type: "tool_use", id: "call_a", name: "read_file", input: { path: "src/a.ts" } },
      { type: "tool_use", id: "call_b", name: "read_file", input: { path: "src/b.ts" } },
    ]);
  });

  test("stop reasons: length, content_filter, refusal, tool calls with finish=stop, bad JSON args, <think> stripped", async () => {
    const run = async (stream: Response, tools = false) => chat(custom, { model: "m", messages: [{ role: "user", content: "x" }], ...(tools ? { tools: [TOOL] } : {}) }, { fetch: fakeFetch(() => stream).fetch });
    expect((await run(openaiStream({ text: "abc", finish: "length" }))).stop).toBe("max_tokens");
    expect((await run(openaiStream({ text: "", finish: "content_filter" }))).stop).toBe("refusal");
    const refused = await run(openaiStream({ refusal: "I can't help with that." }));
    expect(refused.stop).toBe("refusal");
    expect(refused.refusal?.explanation).toBe("I can't help with that.");
    const local = await run(openaiStream({ tool_calls: [{ name: "read_file", args: '{"path":"x"}' }], finish: "stop" }), true);
    expect(local.stop).toBe("tool_use");
    expect(local.tool_calls[0]!.id).toStartWith("call_0_");
    const bad = await run(openaiStream({ tool_calls: [{ id: "c1", name: "read_file", args: '{"path": "x' }] }), true);
    expect(bad.tool_calls[0]!.invalid_json).toBe('{"path": "x');
    expect((await run(openaiStream({ text: "<think>hmm {x}</think>\n{\"ok\":true}" }))).text).toBe('{"ok":true}');
  });

  test("json_schema rejected → json_object with the schema in the prompt → prompt only; remembered per model", async () => {
    const { fetch, calls } = fakeFetch((req) => {
      if (req.body.response_format?.type === "json_schema") return openaiError(400, "response_format json_schema is not supported by this model", "response_format");
      if (req.body.response_format?.type === "json_object") return openaiError(400, "Invalid value for 'response_format': json_object", "response_format");
      return openaiStream({ text: '{"ok":true}' });
    });
    const req: ChatRequest = { model: "llama3", messages: [{ role: "user", content: "x" }], output_schema: STRICT };
    const r = await chat(vllm, { ...req }, { fetch });
    expect(r.text).toBe('{"ok":true}');
    expect(calls.map((c) => c.body.response_format?.type ?? "none")).toEqual(["json_schema", "json_object", "none"]);
    expect(calls[1]!.body.messages[0].content).toContain(JSON.stringify(STRICT));
    expect(openaiQuirks(vllm, "llama3")).toEqual({ format: "prompt" });
    expect(openaiQuirks(custom, "llama3")).toEqual({});

    await chat(vllm, { ...req }, { fetch });
    expect(calls).toHaveLength(4);
    expect(calls[3]!.body.response_format).toBeUndefined();
  });

  test("stream_options and max_completion_tokens are stepped down when rejected", async () => {
    const { fetch, calls } = fakeFetch((req) => {
      if (req.body.stream_options) return openaiError(400, "Unrecognized request argument supplied: stream_options");
      if (req.body.max_tokens !== undefined) return openaiError(400, "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.");
      return openaiStream({ text: "ok", usage: null });
    });
    const r = await chat(custom, { model: "m", messages: [{ role: "user", content: "x" }], max_tokens: 100 }, { fetch });
    expect(r.text).toBe("ok");
    expect(r.usage.input_tokens).toBe(0);
    expect(calls.at(-1)!.body.stream_options).toBeUndefined();
    expect(calls.at(-1)!.body.max_completion_tokens).toBe(100);
    expect(openaiQuirks(custom, "m")).toEqual({ tokens: "max_completion_tokens", stream_usage: false });
  });

  test("a server without tool calling is reported as unsupported", async () => {
    const { fetch } = fakeFetch(() => openaiError(400, '"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set'));
    const err = await chat(custom, { model: "m", messages: [{ role: "user", content: "x" }], tools: [TOOL] }, { fetch }).catch((e) => e);
    expect(err.code).toBe("unsupported");
  });

  const errorCases: Array<[number, string]> = [
    [401, "auth"],
    [403, "auth"],
    [404, "not_found"],
    [429, "rate_limit"],
    [422, "bad_request"],
    [503, "server"],
  ];
  for (const [status, code] of errorCases) {
    test(`HTTP ${status} maps to ${code}`, async () => {
      const { fetch } = fakeFetch(() => openaiError(status, "nope"));
      const err = await chat(openai, { model: "gpt-5", messages: [{ role: "user", content: "x" }] }, { fetch }).catch((e) => e);
      expect(err.code).toBe(code);
      expect(err.upstream_status).toBe(status);
    });
  }

  test("unreachable server, missing key, local server without a key", async () => {
    const down = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const err = await chat(ollama, { model: "m", messages: [{ role: "user", content: "x" }] }, { fetch: down.fetch }).catch((e) => e);
    expect(err.code).toBe("unreachable");
    expect(err.message).toContain("http://localhost:11434/v1");

    expect((await chat({ ...openai, api_key: "" }, { model: "gpt-5", messages: [{ role: "user", content: "x" }] }).catch((e) => e)).code).toBe("auth");

    const { fetch, calls } = fakeFetch(() => openaiStream({ text: "hi" }));
    await chat(ollama, { model: "qwen3", messages: [{ role: "user", content: "x" }] }, { fetch });
    expect(calls[0]!.url).toBe("http://localhost:11434/v1/chat/completions");
  });

  test("Azure OpenAI: deployment URL, api-version, api-key header", async () => {
    const azure: ConnectorConfig = { id: "a", type: "azure-openai", name: "Azure", base_url: "https://corev.openai.azure.com", api_key: "az-key", extra: { deployment: "gpt5-prod", api_version: "2025-04-01-preview", max_retries: 0 } };
    const { fetch, calls } = fakeFetch(() => openaiStream({ text: "ok" }));
    const r = await chat(azure, { model: "", messages: [{ role: "user", content: "x" }], max_tokens: 10 }, { fetch });
    expect(r.text).toBe("ok");
    expect(calls[0]!.url).toBe("https://corev.openai.azure.com/openai/deployments/gpt5-prod/chat/completions?api-version=2025-04-01-preview");
    expect(calls[0]!.headers.get("api-key")).toBe("az-key");
    expect(calls[0]!.body.model).toBe("gpt5-prod");
    expect(calls[0]!.body.max_completion_tokens).toBe(10);
    expect(await listModels(azure)).toEqual([{ id: "gpt5-prod", capabilities: { tools: true, json_schema: true, vision: true, local: false } }]);
  });
});

describe("model listing", () => {
  test("OpenAI-compatible /models: context window and per-model capabilities when given, non-chat models dropped", async () => {
    const openrouter: ConnectorConfig = { id: "r", type: "openrouter", name: "OpenRouter", api_key: "or-key", extra: { max_retries: 0 } };
    const { fetch, calls } = fakeFetch(() =>
      json(200, {
        object: "list",
        data: [
          { id: "anthropic/claude-opus-5-5", object: "model", context_length: 1_000_000, supported_parameters: ["tools", "structured_outputs"], name: "Claude Opus 5.5" },
          { id: "meta/llama-3-8b", object: "model", context_length: 8192, supported_parameters: ["temperature"] },
          { id: "openai/text-embedding-3-small", object: "model" },
        ],
      }),
    );
    const models = await listModels(openrouter, { fetch });
    expect(calls[0]!.url).toBe("https://openrouter.ai/api/v1/models");
    expect(calls[0]!.headers.get("x-title")).toBe("corev");
    expect(models).toEqual([
      { id: "anthropic/claude-opus-5-5", name: "Claude Opus 5.5", context_window: 1_000_000, capabilities: { tools: true, json_schema: true, local: false } },
      { id: "meta/llama-3-8b", context_window: 8192, capabilities: { tools: false, json_schema: false, local: false } },
    ]);
  });

  test("Gemini ids lose their models/ prefix", async () => {
    const { fetch } = fakeFetch(() => json(200, { object: "list", data: [{ id: "models/gemini-2.5-pro", object: "model" }] }));
    const models = await listModels({ id: "g", type: "gemini", name: "Gemini", api_key: "k", extra: { max_retries: 0 } }, { fetch });
    expect(models.map((m) => m.id)).toEqual(["gemini-2.5-pro"]);
  });

  test("Ollama: /api/tags plus /api/show for the context window and capabilities", async () => {
    const { fetch, calls } = fakeFetch((req) => {
      if (req.url.endsWith("/api/tags")) return json(200, { models: [{ name: "qwen3:8b", model: "qwen3:8b" }, { name: "nomic-embed-text", model: "nomic-embed-text" }, { name: "llava", model: "llava" }] });
      const model = req.body.model;
      if (model === "qwen3:8b") return json(200, { model_info: { "general.architecture": "qwen3", "qwen3.context_length": 40960 }, capabilities: ["completion", "tools", "thinking"] });
      if (model === "nomic-embed-text") return json(200, { model_info: { "general.architecture": "nomic-bert", "nomic-bert.context_length": 2048 }, capabilities: ["embedding"] });
      return json(200, { model_info: { "llama.context_length": 4096 }, capabilities: ["completion", "vision"] });
    });
    const models = await listModels(ollama, { fetch });
    expect(calls[0]!.url).toBe("http://localhost:11434/api/tags");
    expect(models).toEqual([
      { id: "llava", context_window: 4096, capabilities: { tools: false, json_schema: true, vision: true, local: true } },
      { id: "qwen3:8b", context_window: 40960, capabilities: { tools: true, json_schema: true, vision: false, local: true } },
    ]);
  });
});
