// Model connector layer: one API over Claude (Anthropic, Bedrock, Vertex), OpenAI-compatible
// providers (hosted and local) and a deterministic mock.
//
//   listModels(cfg)            models a connector offers, with context window and capabilities
//   probe(cfg, model)          cheap capability check (tools, JSON schema output, context window)
//   testConnection(cfg)        can we reach and authenticate? with a hint when not
//   chat(cfg, req, opts)       one model turn, streamed
//   chatJson(cfg, req, opts)   one turn that must return JSON matching req.output_schema
//   toolLoop(cfg, req, ...)    model turns + tool calls until the model is done
//
// Every function takes only the connector it is given: tenant workers pass in their own
// decrypted config, nothing here reads the environment for credentials.

import { existsSync, readFileSync } from "node:fs";
import { gates } from "../gates";
import { anthropicAdapter, supportsStructuredOutput } from "./anthropic";
import { mockAdapter } from "./mock";
import { openaiAdapter, openaiQuirks, resetOpenAIQuirks } from "./openai";
import { baseUrlFor, defaultCapabilities, presetFor } from "./presets";
import { parseJsonReply, validateSchema } from "./schema";
import {
  ConnectorError,
  addUsage,
  emptyUsage,
  type Adapter,
  type Capabilities,
  type ChatMessage,
  type ChatOptions,
  type ChatRequest,
  type ChatResult,
  type ConnectorConfig,
  type ErrorCode,
  type ModelInfo,
  type StopReason,
  type ToolCall,
  type ToolDef,
  type ToolResultPart,
  type Usage,
} from "./types";

export * from "./types";
export { PRESETS, PRESET_IDS, baseUrlFor, defaultCapabilities, isLocalConnector, isLocalUrl, isPresetId, listPresets, presetFor } from "./presets";
export type { AuthStyle, ModelListing, Preset, PresetField, PresetGroup } from "./presets";
export { isStrictCompatible, parseJsonReply, validateSchema } from "./schema";

const ADAPTERS: Record<"anthropic" | "openai" | "mock", Adapter> = {
  anthropic: anthropicAdapter,
  openai: openaiAdapter,
  mock: mockAdapter,
};

function adapterFor(cfg: ConnectorConfig): Adapter {
  let preset;
  try {
    preset = presetFor(cfg);
  } catch (e) {
    throw new ConnectorError("unsupported", (e as Error).message);
  }
  return ADAPTERS[preset.adapter];
}

function aborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ConnectorError("aborted", "the request was cancelled");
}

// ── Models ────────────────────────────────────────────────────────────────────

export interface ListOptions {
  signal?: AbortSignal;
  fetch?: typeof fetch;
}

/** Models a connector offers. Providers that cannot list (Bedrock, Vertex, Azure) return their known ids or deployment. */
export async function listModels(cfg: ConnectorConfig, opts: ListOptions = {}): Promise<ModelInfo[]> {
  const adapter = adapterFor(cfg);
  aborted(opts.signal);
  const models = await adapter.listModels(cfg, opts);
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

// ── Chat ──────────────────────────────────────────────────────────────────────

/** One model turn. Never throws for refusal / max_tokens: check `result.stop`. Throws ConnectorError otherwise. */
export async function chat(cfg: ConnectorConfig, req: ChatRequest, opts: ChatOptions = {}): Promise<ChatResult> {
  const adapter = adapterFor(cfg);
  aborted(opts.signal);
  // One capacity slot per request in flight (limits.concurrent_model_calls and --concurrency).
  return gates.model(() => {
    aborted(opts.signal);
    return adapter.chat(cfg, req, opts);
  });
}

/** Throw the matching ConnectorError for a refused or cut-off turn. */
export function assertComplete(result: ChatResult): ChatResult {
  if (result.stop === "refusal") {
    const why = result.refusal?.explanation;
    throw new ConnectorError("refusal", `the model declined this request${why ? `: ${why}` : ""}`);
  }
  if (result.stop === "max_tokens") throw new ConnectorError("cut_off", "the reply was cut off (max_tokens): raise max_tokens, lower the effort, or send less");
  return result;
}

/** One turn that must return JSON matching `req.output_schema`; the parsed value is validated against it. */
export async function chatJson<T = unknown>(cfg: ConnectorConfig, req: ChatRequest, opts: ChatOptions = {}): Promise<{ value: T; result: ChatResult }> {
  if (!req.output_schema) throw new ConnectorError("bad_request", "chatJson needs output_schema");
  const result = assertComplete(await chat(cfg, req, opts));
  const value = parseJsonReply(result.text);
  if (value === undefined) throw new ConnectorError("invalid_output", "the model's reply was not JSON");
  const errors = validateSchema(req.output_schema, value);
  if (errors.length) throw new ConnectorError("invalid_output", `the model's JSON doesn't match the schema: ${errors.slice(0, 5).join("; ")}`);
  return { value: value as T, result };
}

// ── Tool loop ─────────────────────────────────────────────────────────────────

export interface ToolContext {
  call: ToolCall;
  turn: number;
  signal?: AbortSignal;
}

/**
 * Runs one tool call with input already validated against the tool's schema. Return a string (sent
 * as-is) or any JSON value (stringified). Throw to send an error result back to the model.
 */
export type ToolHandler = (input: any, ctx: ToolContext) => unknown;

export type ToolHandlers = Record<string, ToolHandler>;

export type LoopEvent =
  | { type: "turn"; turn: number; stop: StopReason; text: string; tool_calls: ToolCall[]; usage: Usage; model: string }
  | { type: "tool_call"; turn: number; call: ToolCall }
  | { type: "tool_result"; turn: number; call: ToolCall; content: string; is_error: boolean; ms: number };

export interface ToolLoopOptions extends ChatOptions {
  /** Model turns allowed (default 20). Tools requested on the last turn still run. */
  maxTurns?: number;
  onEvent?: (event: LoopEvent) => void;
}

export type LoopStop = "end" | "refusal" | "max_tokens" | "max_turns";

export interface ToolLoopResult {
  stop: LoopStop;
  /** Text of the last model turn. */
  text: string;
  turns: number;
  /** Tool calls run (including ones answered with an error). */
  tool_calls: number;
  /** Usage summed over every turn. */
  usage: Usage;
  /** Model that served the last turn. */
  model: string;
  /** The whole conversation, ready to continue. */
  messages: ChatMessage[];
  refusal?: ChatResult["refusal"];
}

function stringify(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === undefined) return "ok";
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** Run one tool call: unknown tool, bad JSON, schema errors and handler errors all become error results. */
export async function runToolCall(
  call: ToolCall,
  tools: Map<string, ToolDef>,
  handlers: ToolHandlers,
  ctx: { turn: number; signal?: AbortSignal },
): Promise<ToolResultPart> {
  const error = (content: string): ToolResultPart => ({ type: "tool_result", tool_use_id: call.id, content, is_error: true });
  const tool = tools.get(call.name);
  const handler = Object.hasOwn(handlers, call.name) ? handlers[call.name] : undefined;
  if (!tool || !handler) return error(`unknown tool ${call.name}; available: ${[...tools.keys()].join(", ") || "none"}`);
  if (call.invalid_json !== undefined) return error(JSON.stringify({ INVALID_JSON: call.invalid_json }));
  const problems = validateSchema(tool.input_schema, call.input);
  if (problems.length) return error(`invalid input for ${call.name}: ${problems.join("; ")}. Fix the arguments and call the tool again.`);
  try {
    const out = await handler(call.input, { call, turn: ctx.turn, signal: ctx.signal });
    return { type: "tool_result", tool_use_id: call.id, content: stringify(out) };
  } catch (e) {
    if (e instanceof ConnectorError && e.code === "aborted") throw e;
    return error(`${call.name} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Model turns plus tool calls until the model stops calling tools. Tool inputs are validated
 * against each tool's schema before a handler runs (an invalid input goes back as an error
 * result so the model can retry). Stops on refusal or max_tokens without running that turn's
 * tools, and after `maxTurns` model turns.
 */
export async function toolLoop(cfg: ConnectorConfig, req: ChatRequest, handlers: ToolHandlers, opts: ToolLoopOptions = {}): Promise<ToolLoopResult> {
  const maxTurns = Math.max(1, opts.maxTurns ?? 20);
  const tools = new Map((req.tools ?? []).map((t): [string, ToolDef] => [t.name, t]));
  const messages: ChatMessage[] = [...req.messages];
  let usage = emptyUsage();
  let calls = 0;
  let last: ChatResult | undefined;

  for (let turn = 1; turn <= maxTurns; turn++) {
    aborted(opts.signal);
    last = await chat(cfg, { ...req, messages }, { signal: opts.signal, onText: opts.onText, fetch: opts.fetch });
    usage = addUsage(usage, last.usage);
    messages.push(last.message);
    opts.onEvent?.({ type: "turn", turn, stop: last.stop, text: last.text, tool_calls: last.tool_calls, usage: last.usage, model: last.model });

    const done = (stop: LoopStop): ToolLoopResult => {
      const r: ToolLoopResult = { stop, text: last!.text, turns: turn, tool_calls: calls, usage, model: last!.model, messages };
      if (last!.refusal) r.refusal = last!.refusal;
      return r;
    };
    // A refusal or a cut-off can leave a tool call half-written: never run that turn's tools.
    if (last.stop === "refusal") return done("refusal");
    if (last.stop === "max_tokens") return done("max_tokens");
    if (!last.tool_calls.length) return done("end");

    for (const call of last.tool_calls) opts.onEvent?.({ type: "tool_call", turn, call });
    const results = await Promise.all(
      last.tool_calls.map(async (call) => {
        const started = Date.now();
        const part = await runToolCall(call, tools, handlers, { turn, signal: opts.signal });
        opts.onEvent?.({ type: "tool_result", turn, call, content: part.content, is_error: !!part.is_error, ms: Date.now() - started });
        return part;
      }),
    );
    calls += results.length;
    // All results for one turn go back in a single user message.
    messages.push({ role: "user", content: results });
    if (turn === maxTurns) return done("max_turns");
  }
  throw new Error("unreachable");
}

// ── Probe and test ────────────────────────────────────────────────────────────

export interface ProbeResult {
  model: string;
  capabilities: Capabilities;
  context_window?: number;
  max_output_tokens?: number;
  /** `live` when requests were sent to check; `static` when known from the provider and model id. */
  checked: "static" | "live";
  latency_ms: number;
  notes: string[];
}

const PING_TOOL: ToolDef = {
  name: "ping",
  description: "Connectivity check. Call it with ok set to true.",
  input_schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false },
};

const OK_SCHEMA = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };

const PASSABLE: ErrorCode[] = ["bad_request", "unsupported", "invalid_output", "server"];

/**
 * Check what a model can do. Claude and the mock are known from the model id (plus the model list
 * for context windows, which costs nothing); OpenAI-compatible models get two tiny live requests:
 * one offering a tool, one asking for schema-constrained JSON.
 */
export async function probe(cfg: ConnectorConfig, model: string, opts: ListOptions = {}): Promise<ProbeResult> {
  const preset = presetFor(cfg);
  const started = Date.now();
  const caps: Capabilities = { ...defaultCapabilities(cfg) };
  const notes: string[] = [];
  const out = (checked: ProbeResult["checked"], info?: ModelInfo): ProbeResult => {
    const r: ProbeResult = { model, capabilities: caps, checked, latency_ms: Date.now() - started, notes };
    if (info?.context_window) r.context_window = info.context_window;
    if (info?.max_output_tokens) r.max_output_tokens = info.max_output_tokens;
    return r;
  };
  const listed = async (): Promise<ModelInfo | undefined> => {
    try {
      return (await listModels(cfg, opts)).find((m) => m.id === model);
    } catch (e) {
      if (e instanceof ConnectorError && (e.code === "aborted" || e.code === "auth")) throw e;
      notes.push(`couldn't list models: ${(e as Error).message}`);
      return undefined;
    }
  };

  if (preset.adapter !== "openai") {
    const info = await listed();
    if (preset.adapter === "anthropic") caps.json_schema = supportsStructuredOutput(model);
    if (info) Object.assign(caps, { ...info.capabilities, local: caps.local });
    else if (preset.models === "anthropic") notes.push(`${model} is not in this key's model list`);
    return out("static", info);
  }

  resetOpenAIQuirks(cfg, model);
  const live: ChatOptions = { signal: opts.signal, fetch: opts.fetch };
  try {
    const r = await chat(
      cfg,
      { model, messages: [{ role: "user", content: "Call the ping tool with ok set to true. Do not answer in text." }], tools: [PING_TOOL], max_tokens: 1024, effort: "low" },
      live,
    );
    caps.tools = r.tool_calls.some((c) => c.name === "ping");
    if (!caps.tools) notes.push("the model answered without calling the offered tool");
  } catch (e) {
    if (!(e instanceof ConnectorError) || !PASSABLE.includes(e.code)) throw e;
    caps.tools = false;
    notes.push(`tool calling: ${e.message}`);
  }
  try {
    const r = await chat(cfg, { model, messages: [{ role: "user", content: 'Reply with {"ok": true}.' }], output_schema: OK_SCHEMA, output_name: "probe", max_tokens: 512, effort: "low" }, live);
    const format = openaiQuirks(cfg, model).format;
    caps.json_schema = format === undefined ? defaultCapabilities(cfg).json_schema : format === "json_schema";
    const value = parseJsonReply(r.text);
    if (value === undefined || validateSchema(OK_SCHEMA, value).length) notes.push("the JSON reply didn't match the schema");
  } catch (e) {
    if (!(e instanceof ConnectorError) || !PASSABLE.includes(e.code)) throw e;
    caps.json_schema = false;
    notes.push(`JSON output: ${e.message}`);
  }
  return out("live", await listed());
}

export interface TestResult {
  ok: boolean;
  latency_ms: number;
  /** Number of models listed (when the provider lists models). */
  models?: number;
  sample?: string[];
  /** Model used for a tiny request when the provider can't list models. */
  model?: string;
  error?: { code: ErrorCode; status: number; message: string };
  hint?: string;
}

function hintFor(cfg: ConnectorConfig, e: ConnectorError): string | undefined {
  const url = baseUrlFor(cfg);
  if (e.code === "unreachable") {
    const docker = localhostHint(url);
    if (docker) return docker.message;
    return url ? `check that the server at ${url} is running and reachable from corev` : "check the network connection";
  }
  if (e.code === "auth") return "check the API key (and, for Bedrock / Vertex, the region and project)";
  if (e.code === "not_found") return url ? `check the base URL (${url}) and the model name` : "check the model name";
  if (e.code === "rate_limit") return "the key works but is rate limited right now";
  return undefined;
}

/** Can we reach the provider and authenticate? Lists models, or sends one tiny request where listing isn't possible. */
export async function testConnection(cfg: ConnectorConfig, opts: ListOptions = {}): Promise<TestResult> {
  const started = Date.now();
  try {
    const preset = presetFor(cfg);
    if ((preset.models === "static" && preset.adapter !== "mock") || preset.models === "deployment") {
      const model = cfg.extra?.test_model?.trim() || cfg.extra?.deployment?.trim() || preset.default_model;
      if (!model) throw new ConnectorError("bad_request", "set a test model (or the deployment) for this connector");
      await chat(cfg, { model, messages: [{ role: "user", content: "Reply with OK." }], max_tokens: 16 }, { signal: opts.signal, fetch: opts.fetch });
      return { ok: true, latency_ms: Date.now() - started, model };
    }
    const models = await listModels(cfg, opts);
    return { ok: true, latency_ms: Date.now() - started, models: models.length, sample: models.slice(0, 5).map((m) => m.id) };
  } catch (e) {
    const err = e instanceof ConnectorError ? e : new ConnectorError("server", e instanceof Error ? e.message : String(e), { cause: e });
    const r: TestResult = { ok: false, latency_ms: Date.now() - started, error: err.toJSON() };
    const hint = hintFor(cfg, err);
    if (hint) r.hint = hint;
    return r;
  }
}

// ── Docker ────────────────────────────────────────────────────────────────────

let inDockerCache: boolean | undefined;

/** True when corev runs in a container (`COREV_IN_DOCKER=1|0` overrides the detection). */
export function runningInDocker(): boolean {
  const env = process.env.COREV_IN_DOCKER;
  if (env !== undefined && env !== "") return env === "1" || env.toLowerCase() === "true";
  if (inDockerCache !== undefined) return inDockerCache;
  try {
    if (existsSync("/.dockerenv") || existsSync("/run/.containerenv")) return (inDockerCache = true);
    return (inDockerCache = /docker|containerd|kubepods|podman|libpod/.test(readFileSync("/proc/1/cgroup", "utf8")));
  } catch {
    return (inDockerCache = false);
  }
}

/**
 * Inside a container, `localhost` is the container itself, not the machine running Ollama or
 * LM Studio. For a loopback base URL, suggest the same URL on `host.docker.internal`.
 */
export function localhostHint(base_url: string | undefined, opts: { inDocker?: boolean } = {}): { url: string; message: string } | null {
  if (!base_url || !(opts.inDocker ?? runningInDocker())) return null;
  let u: URL;
  try {
    u = new URL(base_url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!(host === "localhost" || host === "::1" || host === "0.0.0.0" || /^127\./.test(host))) return null;
  u.hostname = "host.docker.internal";
  const url = u.toString().replace(/\/$/, base_url.endsWith("/") ? "/" : "");
  return {
    url,
    message: `corev is running in Docker, where ${host} is the container itself. Try ${url} (on Linux, start the container with --add-host=host.docker.internal:host-gateway).`,
  };
}

