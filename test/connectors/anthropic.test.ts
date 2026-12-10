import { afterEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync, createVerify } from "node:crypto";
import {
  baseModel,
  buildAnthropicRequest,
  clientFallbackModel,
  echoableContent,
  effortLevels,
  fromAnthropicMessage,
  rejectsForcedToolChoice,
  supportsStructuredOutput,
} from "../../src/connectors/anthropic";
import { clearVertexTokenCache, serviceAccountAssertion } from "../../src/connectors/gcp";
import { chat, ConnectorError, type ChatRequest, type ConnectorConfig } from "../../src/connectors";
import { anthropicError, anthropicStream, fakeFetch, json } from "./helpers";

const cfg: ConnectorConfig = { id: "c1", type: "anthropic", name: "Claude", api_key: "sk-ant-test", extra: { max_retries: 0 } };

const SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };
const TOOL = { name: "read_file", description: "Read a file", input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } };

const conversation: ChatRequest["messages"] = [
  { role: "user", content: "Review this." },
  { role: "assistant", content: [{ type: "text", text: "Reading." }, { type: "tool_use", id: "toolu_1", name: "read_file", input: { path: "a.ts" } }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "const a = 1;" }, { type: "text", text: "Continue." }] },
];

describe("model knowledge", () => {
  test("baseModel strips platform prefixes and suffixes", () => {
    expect(baseModel("anthropic.claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(baseModel("global.anthropic.claude-fable-5-2")).toBe("claude-fable-5-2");
    expect(baseModel("us.anthropic.claude-opus-4-6-v1:0")).toBe("claude-opus-4-6");
    expect(baseModel("claude-opus-4-5@20251101")).toBe("claude-opus-4-5");
    expect(baseModel("claude-3-5-sonnet-20241022")).toBe("claude-3-5-sonnet");
  });

  test("effort levels, structured output, forced tool choice, fallbacks", () => {
    expect(effortLevels("claude-opus-5-5")).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(effortLevels("claude-sonnet-4-6")).toEqual(["low", "medium", "high", "max"]);
    expect(effortLevels("claude-opus-4-5")).toEqual(["low", "medium", "high"]);
    expect(effortLevels("claude-haiku-4-5")).toEqual([]);
    expect(supportsStructuredOutput("claude-haiku-4-5")).toBe(true);
    expect(supportsStructuredOutput("claude-3-5-sonnet-20241022")).toBe(false);
    for (const m of ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2", "anthropic.claude-opus-5-5"]) expect(rejectsForcedToolChoice(m)).toBe(true);
    for (const m of ["claude-opus-5", "claude-sonnet-5", "claude-haiku-5-5", "claude-opus-4-8"]) expect(rejectsForcedToolChoice(m)).toBe(false);
    expect(clientFallbackModel("anthropic.claude-opus-5-5")).toBe("anthropic.claude-opus-4-8");
    expect(clientFallbackModel("claude-sonnet-5-5")).toBe("claude-sonnet-5");
    expect(clientFallbackModel("claude-haiku-5-5")).toBeUndefined();
  });
});

describe("Anthropic request mapping", () => {
  test("Opus 5.5: effort + json_schema in output_config, default fallbacks, no thinking, forced tool choice downgraded", () => {
    const body = buildAnthropicRequest(cfg, {
      model: "claude-opus-5-5",
      system: "You review code.",
      messages: conversation,
      tools: [TOOL],
      tool_choice: "required",
      output_schema: SCHEMA,
      effort: "xhigh",
    });
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.max_tokens).toBe(64000);
    expect(body.thinking).toBeUndefined();
    expect(body.output_config).toEqual({ effort: "xhigh", format: { type: "json_schema", schema: SCHEMA } });
    expect(body.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(body.fallbacks).toBe("default");
    expect(body.tool_choice).toEqual({ type: "auto" });
    expect(body.tools).toEqual([{ ...TOOL, eager_input_streaming: true } as never]);
    const system = body.system as Array<{ text: string; cache_control?: unknown }>;
    expect(system[0]!.text).toBe("You review code.\n\nUse one of the provided tools in your reply.");
    expect(system[0]!.cache_control).toEqual({ type: "ephemeral" });
    // Tool results come first in the user turn; the last block carries the cache breakpoint.
    expect(body.messages[1]).toEqual({
      role: "assistant",
      content: [
        { type: "text", text: "Reading." },
        { type: "tool_use", id: "toolu_1", name: "read_file", input: { path: "a.ts" } },
      ],
    });
    expect(body.messages[2]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_1", content: "const a = 1;" },
        { type: "text", text: "Continue.", cache_control: { type: "ephemeral" } } as never,
      ],
    });
  });

  test("Opus 4.6: explicit adaptive thinking, xhigh steps down, forced tool use allowed, no server fallback", () => {
    const body = buildAnthropicRequest(cfg, { model: "claude-opus-4-6", messages: [{ role: "user", content: "hi" }], tools: [TOOL], tool_choice: { name: "read_file" }, effort: "xhigh" });
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.output_config).toEqual({ effort: "high" });
    expect(body.tool_choice).toEqual({ type: "tool", name: "read_file" });
    expect(body.fallbacks).toBeUndefined();
    expect(body.betas).toBeUndefined();
  });

  test("older models: no effort, schema in the system prompt, smaller max_tokens", () => {
    const body = buildAnthropicRequest(cfg, { model: "claude-3-5-sonnet-20241022", messages: [{ role: "user", content: "hi" }], output_schema: SCHEMA, effort: "high" });
    expect(body.output_config).toBeUndefined();
    expect(body.max_tokens).toBe(8192);
    expect((body.system as Array<{ text: string }>)[0]!.text).toContain(JSON.stringify(SCHEMA));
  });

  test("a proxy base URL turns eager tool streaming off; fallback_model: null turns fallbacks off", () => {
    const proxied: ConnectorConfig = { ...cfg, base_url: "https://llm-gateway.example.com", extra: { fallback_model: null } };
    const body = buildAnthropicRequest(proxied, { model: "claude-opus-5-5", messages: [{ role: "user", content: "hi" }], tools: [TOOL] });
    expect((body.tools![0] as { eager_input_streaming?: boolean }).eager_input_streaming).toBeUndefined();
    expect(body.fallbacks).toBeUndefined();
  });

  test("native content is replayed unchanged, minus what must not be echoed before a fallback boundary", () => {
    const native = [
      { type: "thinking", thinking: "", signature: "sig-a" },
      { type: "text", text: "partial" },
      { type: "tool_use", id: "toolu_x", name: "read_file", input: {} },
      { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-4-8" }, trigger: { type: "refusal" } },
      { type: "thinking", thinking: "", signature: "sig-b" },
      { type: "tool_use", id: "toolu_y", name: "read_file", input: { path: "b.ts" } },
    ];
    expect(echoableContent(native).map((b) => (b as { type: string }).type)).toEqual(["text", "fallback", "thinking", "tool_use"]);
    const body = buildAnthropicRequest(cfg, {
      model: "claude-opus-5-5",
      messages: [{ role: "user", content: "go" }, { role: "assistant", content: [], native: { provider: "anthropic", content: native } }, { role: "user", content: "next" }],
    });
    expect((body.messages[1]!.content as unknown[]).length).toBe(4);

    // Only tool calls after the last fallback boundary are live.
    const result = fromAnthropicMessage({
      id: "m",
      type: "message",
      role: "assistant",
      model: "claude-opus-4-8",
      content: native,
      stop_reason: "tool_use",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    } as never);
    expect(result.tool_calls.map((c) => c.id)).toEqual(["toolu_y"]);
    expect(result.message.native?.content).toBe(native);
  });
});

describe("Anthropic chat over a fake fetch", () => {
  test("streams text, returns tool calls and usage, sends key and betas", async () => {
    const { fetch, calls } = fakeFetch(() =>
      anthropicStream([
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "text", text: "Let me read it." },
        { type: "tool_use", id: "toolu_9", name: "read_file", input: { path: "src/a.ts" } },
      ], { stop: "tool_use" }),
    );
    const deltas: string[] = [];
    const r = await chat(cfg, { model: "claude-opus-5-5", system: "s", messages: [{ role: "user", content: "hi" }], tools: [TOOL] }, { fetch, onText: (d) => deltas.push(d) });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toStartWith("https://api.anthropic.com/v1/messages");
    // SDK 1.x sends the key as a bearer token.
    expect(calls[0]!.headers.get("authorization") ?? calls[0]!.headers.get("x-api-key")).toMatch(/sk-ant-test$/);
    expect(calls[0]!.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(calls[0]!.body.stream).toBe(true);
    expect(calls[0]!.body.fallbacks).toBe("default");
    expect(deltas.join("")).toBe("Let me read it.");
    expect(r.stop).toBe("tool_use");
    expect(r.text).toBe("Let me read it.");
    expect(r.tool_calls).toEqual([{ id: "toolu_9", name: "read_file", input: { path: "src/a.ts" } }]);
    expect(r.usage).toEqual({ input_tokens: 100, output_tokens: 42, cache_read_tokens: 40, cache_write_tokens: 10 });
    // The thinking block is kept for replay.
    expect((r.message.native!.content[0] as { type: string }).type).toBe("thinking");
  });

  test("refusal and max_tokens come back as stop reasons, not errors", async () => {
    const refusal = fakeFetch(() => anthropicStream([], { stop: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: "declined" } }));
    const r = await chat(cfg, { model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] }, { fetch: refusal.fetch });
    expect(r.stop).toBe("refusal");
    expect(r.refusal).toEqual({ category: "cyber", explanation: "declined" });

    const cut = fakeFetch(() => anthropicStream([{ type: "text", text: "{\"ok\": tr" }], { stop: "max_tokens" }));
    expect((await chat(cfg, { model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] }, { fetch: cut.fetch })).stop).toBe("max_tokens");
  });

  test("an unparseable eager tool input re-issues the turn", async () => {
    const { fetch, calls } = fakeFetch((_req, n) =>
      n === 0
        ? anthropicStream([{ type: "tool_use", id: "toolu_1", name: "read_file", input: {}, raw: "]]] not json" }], { stop: "tool_use" })
        : anthropicStream([{ type: "tool_use", id: "toolu_2", name: "read_file", input: { path: "a.ts" } }], { stop: "tool_use" }),
    );
    const r = await chat(cfg, { model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }], tools: [TOOL] }, { fetch });
    expect(calls).toHaveLength(2);
    expect(r.tool_calls[0]!.input).toEqual({ path: "a.ts" });
  });

  const errorCases: Array<[number, string, string]> = [
    [401, "authentication_error", "auth"],
    [403, "permission_error", "auth"],
    [404, "not_found_error", "not_found"],
    [429, "rate_limit_error", "rate_limit"],
    [400, "invalid_request_error", "bad_request"],
    [500, "api_error", "server"],
  ];
  for (const [status, type, code] of errorCases) {
    test(`HTTP ${status} maps to ${code}`, async () => {
      const { fetch } = fakeFetch(() => anthropicError(status, type, "nope"));
      const err = await chat(cfg, { model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] }, { fetch }).catch((e) => e);
      expect(err).toBeInstanceOf(ConnectorError);
      expect(err.code).toBe(code);
      expect(err.upstream_status).toBe(status);
    });
  }

  test("network failure maps to unreachable, abort to aborted, missing key to auth", async () => {
    const down = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    expect((await chat(cfg, { model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] }, { fetch: down.fetch }).catch((e) => e)).code).toBe("unreachable");

    const ac = new AbortController();
    ac.abort();
    expect((await chat(cfg, { model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] }, { signal: ac.signal }).catch((e) => e)).code).toBe("aborted");

    expect((await chat({ ...cfg, api_key: "" }, { model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] }).catch((e) => e)).code).toBe("auth");
  });

  test("machine_login lets the SDK use this machine's credentials when no key is saved", async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-ant-from-env";
    try {
      const { fetch, calls } = fakeFetch(() => anthropicStream([{ type: "text", text: "ok" }]));
      const r = await chat({ ...cfg, api_key: "", extra: { machine_login: true, max_retries: 0 } }, { model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] }, { fetch });
      expect(r.text).toBe("ok");
      expect(calls[0]!.headers.get("authorization") ?? calls[0]!.headers.get("x-api-key")).toMatch(/sk-ant-from-env$/);
    } finally {
      if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = saved;
    }
  });
});

describe("Claude on Bedrock and Vertex", () => {
  afterEach(() => clearVertexTokenCache());

  test("Bedrock Mantle: region host, Bedrock API key, no server-side fallbacks field", async () => {
    const { fetch, calls } = fakeFetch(() => anthropicStream([{ type: "text", text: "ok" }], { model: "anthropic.claude-opus-5-5" }));
    const bedrock: ConnectorConfig = { id: "b", type: "bedrock", name: "Bedrock", api_key: "bedrock-api-key", extra: { aws_region: "us-west-2", max_retries: 0 } };
    const r = await chat(bedrock, { model: "anthropic.claude-opus-5-5", messages: [{ role: "user", content: "hi" }], effort: "high" }, { fetch });
    expect(r.text).toBe("ok");
    expect(calls[0]!.url).toContain("us-west-2");
    expect(calls[0]!.body.model).toBe("anthropic.claude-opus-5-5");
    expect(calls[0]!.body.fallbacks).toBeUndefined();
    expect(calls[0]!.body.output_config).toEqual({ effort: "high" });
  });

  test("Bedrock: a missing region is a bad request", async () => {
    const err = await chat({ id: "b", type: "bedrock", name: "B", api_key: "k" }, { model: "anthropic.claude-opus-5-5", messages: [{ role: "user", content: "x" }] }).catch((e) => e);
    expect(err.code).toBe("bad_request");
  });

  test("Bedrock runtime ids go to bedrock-runtime and its errors map too", async () => {
    const { fetch, calls } = fakeFetch(() => json(403, { message: "not authorized" }));
    const bedrock: ConnectorConfig = { id: "b", type: "bedrock", name: "Bedrock", api_key: "bedrock-api-key", extra: { aws_region: "us-east-1", max_retries: 0 } };
    const err = await chat(bedrock, { model: "global.anthropic.claude-fable-5-2", messages: [{ role: "user", content: "hi" }] }, { fetch }).catch((e) => e);
    expect(calls[0]!.url).toContain("bedrock-runtime.us-east-1");
    expect(calls[0]!.url).toContain("global.anthropic.claude-fable-5-2");
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err.code).toBe("auth");
  });

  test("Vertex: a service-account key is exchanged for a token, then used against the regional endpoint", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const sa = {
      type: "service_account",
      project_id: "corev-test",
      client_email: "corev@corev-test.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      token_uri: "https://oauth2.googleapis.com/token",
    };
    // The assertion is a valid RS256 JWT for the cloud-platform scope.
    const jwt = serviceAccountAssertion(sa, 1_700_000_000);
    const [h, c, s] = jwt.split(".");
    expect(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s!, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(c!, "base64url").toString())).toMatchObject({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/cloud-platform", exp: 1_700_003_600 });

    const { fetch, calls } = fakeFetch((req) =>
      req.url.startsWith("https://oauth2.googleapis.com/token") ? json(200, { access_token: "ya29.test", expires_in: 3600 }) : anthropicStream([{ type: "text", text: "hello" }]),
    );
    const vertex: ConnectorConfig = { id: "v", type: "vertex", name: "Vertex", api_key: JSON.stringify(sa), extra: { max_retries: 0 } };
    const r = await chat(vertex, { model: "claude-opus-5-5", messages: [{ role: "user", content: "hi" }] }, { fetch });
    expect(r.text).toBe("hello");
    expect(calls[0]!.body).toContain("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer");
    const api = calls[1]!;
    expect(api.url).toContain("/projects/corev-test/locations/global/publishers/anthropic/models/claude-opus-5-5:streamRawPredict");
    expect(api.headers.get("authorization")).toBe("Bearer ya29.test");
    expect(api.body.model).toBeUndefined();
    expect(api.body.fallbacks).toBeUndefined();

    // The token is cached.
    await chat(vertex, { model: "claude-opus-5-5", messages: [{ role: "user", content: "hi" }] }, { fetch });
    expect(calls.filter((c) => c.url.includes("oauth2")).length).toBe(1);
  });

  test("Vertex: a rejected service-account key is an auth error", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const sa = { client_email: "x@y.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), project_id: "p" };
    const { fetch } = fakeFetch(() => json(400, { error: "invalid_grant", error_description: "Invalid JWT Signature." }));
    const err = await chat({ id: "v", type: "vertex", name: "V", api_key: JSON.stringify(sa) }, { model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] }, { fetch }).catch((e) => e);
    expect(err.code).toBe("auth");
    expect(err.message).toContain("Invalid JWT Signature");
  });
});
