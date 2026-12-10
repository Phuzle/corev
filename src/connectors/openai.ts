// OpenAI-compatible adapter: OpenAI, Azure OpenAI (`AzureOpenAI`), Gemini's OpenAI endpoint, the
// hosted OpenAI-compatible APIs and local servers (Ollama, LM Studio, llama.cpp, vLLM, ...).
//
// Compatible servers differ in what they accept, so a 400 that names an optional parameter is
// answered by stepping that parameter down and retrying, and the step is remembered per
// endpoint + model: json_schema → json_object (+ the schema in the prompt) → prompt only,
// max_completion_tokens ↔ max_tokens, no reasoning_effort, no stream_options.

import OpenAI, { AzureOpenAI } from "openai";
import { isStrictCompatible } from "./schema";
import { baseUrlFor, defaultCapabilities, presetFor } from "./presets";
import {
  ConnectorError,
  type Adapter,
  type AssistantMessage,
  type ChatOptions,
  type ChatRequest,
  type ChatResult,
  type ConnectorConfig,
  type Effort,
  type ModelInfo,
  type StopReason,
  type ToolCall,
  type ToolUsePart,
} from "./types";

type Body = OpenAI.Chat.ChatCompletionCreateParamsStreaming;
type Msg = OpenAI.Chat.ChatCompletionMessageParam;

export type FormatMode = "json_schema" | "json_object" | "prompt";

/** Per endpoint + model: what the server turned out to accept. */
export interface Quirks {
  format?: FormatMode;
  tokens?: "max_completion_tokens" | "max_tokens";
  reasoning?: false;
  stream_usage?: false;
}

const quirks = new Map<string, Quirks>();

const quirkKey = (cfg: ConnectorConfig, model: string) => `${cfg.type}|${baseUrlFor(cfg) ?? ""}|${cfg.extra?.deployment ?? ""}|${model}`;

/** What this adapter has learned about an endpoint + model (read by `probe`). */
export function openaiQuirks(cfg: ConnectorConfig, model: string): Quirks {
  return { ...quirks.get(quirkKey(cfg, model)) };
}

export function resetOpenAIQuirks(cfg?: ConnectorConfig, model?: string): void {
  if (cfg && model) quirks.delete(quirkKey(cfg, model));
  else quirks.clear();
}

const JSON_INSTRUCTION = "Reply with only a JSON object (no prose, no code fence) that matches this JSON schema:";

// ── Clients ───────────────────────────────────────────────────────────────────

export function openaiClient(cfg: ConnectorConfig, opts: { fetch?: typeof fetch } = {}): OpenAI {
  const preset = presetFor(cfg);
  const key = cfg.api_key?.trim();
  if (preset.key === "required" && !key) throw new ConnectorError("auth", `no API key for ${preset.label}: add one to this connector`);
  const headers = { ...preset.headers, ...cfg.extra?.headers };
  const common = {
    maxRetries: cfg.extra?.max_retries ?? 2,
    ...(cfg.extra?.timeout_ms ? { timeout: cfg.extra.timeout_ms } : {}),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(Object.keys(headers).length ? { defaultHeaders: headers } : {}),
  };
  if (cfg.type === "azure-openai") {
    const endpoint = cfg.base_url?.trim();
    if (!endpoint) throw new ConnectorError("bad_request", "set the Azure OpenAI endpoint (https://<resource>.openai.azure.com)");
    return new AzureOpenAI({
      ...common,
      endpoint,
      apiKey: key,
      apiVersion: cfg.extra?.api_version?.trim() || "2024-10-21",
      deployment: cfg.extra?.deployment?.trim() || undefined,
    });
  }
  const baseURL = baseUrlFor(cfg);
  if (!baseURL) throw new ConnectorError("bad_request", "set the base URL for this connector (for example http://localhost:8000/v1)");
  // Local servers usually need no key, but the SDK insists on one.
  return new OpenAI({ ...common, baseURL, apiKey: key || "not-needed" });
}

function modelFor(cfg: ConnectorConfig, req: ChatRequest): string {
  const model = req.model.trim() || (cfg.type === "azure-openai" ? (cfg.extra?.deployment?.trim() ?? "") : "");
  if (!model) throw new ConnectorError("bad_request", "no model set for this connector");
  return model;
}

// ── Request mapping ───────────────────────────────────────────────────────────

function isReasoningModel(cfg: ConnectorConfig, model: string): boolean {
  const m = model.toLowerCase().replace(/^models\//, "");
  if (cfg.type === "gemini") return /^gemini-(2\.5|[3-9])/.test(m);
  return /^(o\d|gpt-5)/.test(m);
}

function reasoningEffort(cfg: ConnectorConfig, model: string, effort: Effort | undefined): OpenAI.ReasoningEffort | undefined {
  if (!effort) return undefined;
  const preset = presetFor(cfg);
  const enabled = cfg.extra?.reasoning_effort ?? (preset.effort === "reasoning_effort" && isReasoningModel(cfg, model));
  if (!enabled) return undefined;
  // Gemini takes low / medium / high only.
  if (cfg.type === "gemini" && (effort === "xhigh" || effort === "max")) return "high";
  return effort;
}

function toMessages(req: ChatRequest, system: string): Msg[] {
  const out: Msg[] = [];
  if (system) out.push({ role: "system", content: system });
  for (const m of req.messages) {
    if (m.role === "assistant") {
      if (typeof m.content === "string") {
        out.push({ role: "assistant", content: m.content });
        continue;
      }
      const text = m.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
      const calls = m.content.filter((p): p is ToolUsePart => p.type === "tool_use");
      const msg: OpenAI.Chat.ChatCompletionAssistantMessageParam = { role: "assistant", content: text || (calls.length ? null : "") };
      if (calls.length) {
        msg.tool_calls = calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } }));
      }
      out.push(msg);
      continue;
    }
    if (typeof m.content === "string") {
      out.push({ role: "user", content: m.content });
      continue;
    }
    // Tool messages must directly follow the assistant turn that made the calls.
    const texts: string[] = [];
    for (const p of m.content) {
      if (p.type === "tool_result") out.push({ role: "tool", tool_call_id: p.tool_use_id, content: p.is_error ? `Error: ${p.content}` : p.content });
      else if (p.text) texts.push(p.text);
    }
    if (texts.length) out.push({ role: "user", content: texts.join("\n\n") });
  }
  return out;
}

export interface OpenAIRequestState {
  format: FormatMode;
  tokens: "max_completion_tokens" | "max_tokens";
  reasoning: boolean;
  stream_usage: boolean;
  tokens_switched?: boolean;
}

export function initialState(cfg: ConnectorConfig, model: string): OpenAIRequestState {
  const q = quirks.get(quirkKey(cfg, model)) ?? {};
  const caps = defaultCapabilities(cfg);
  return {
    format: q.format ?? (caps.json_schema ? "json_schema" : "json_object"),
    tokens: q.tokens ?? (cfg.type === "openai" || cfg.type === "azure-openai" ? "max_completion_tokens" : "max_tokens"),
    reasoning: q.reasoning !== false,
    stream_usage: q.stream_usage !== false,
  };
}

/** Build the request body. Exported so tests can inspect it without a network. */
export function buildOpenAIRequest(cfg: ConnectorConfig, req: ChatRequest, state: OpenAIRequestState = initialState(cfg, modelFor(cfg, req))): Body {
  const model = modelFor(cfg, req);
  let system = req.system ?? "";
  if (req.output_schema && state.format !== "json_schema") {
    const ask = `${JSON_INSTRUCTION}\n${JSON.stringify(req.output_schema)}`;
    system = system ? `${system}\n\n${ask}` : ask;
  }
  const body: Body = { model, messages: toMessages(req, system), stream: true };
  if (state.stream_usage) body.stream_options = { include_usage: true };
  if (req.max_tokens) body[state.tokens] = req.max_tokens;
  if (state.reasoning) {
    const effort = reasoningEffort(cfg, model, req.effort);
    if (effort) body.reasoning_effort = effort;
  }
  if (req.tools?.length) {
    body.tools = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }));
    const choice = req.tool_choice ?? "auto";
    body.tool_choice = typeof choice === "string" ? choice : { type: "function", function: { name: choice.name } };
  }
  if (req.output_schema) {
    if (state.format === "json_schema") {
      body.response_format = {
        type: "json_schema",
        json_schema: {
          name: (req.output_name ?? "result").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64),
          schema: req.output_schema,
          ...(isStrictCompatible(req.output_schema) ? { strict: true } : {}),
        },
      };
    } else if (state.format === "json_object") body.response_format = { type: "json_object" };
  }
  return body;
}

/**
 * Given a 400 from the server, step down one optional parameter it named. Returns false when the
 * error is not about anything we can drop.
 */
export function downgrade(state: OpenAIRequestState, message: string, body: Body): boolean {
  const msg = message.toLowerCase();
  if (state.stream_usage && msg.includes("stream_options")) {
    state.stream_usage = false;
    return true;
  }
  if (!state.tokens_switched && msg.includes("max_completion_tokens") && (body.max_completion_tokens !== undefined || body.max_tokens !== undefined)) {
    // "use max_completion_tokens instead" or "unrecognized: max_completion_tokens": switch once.
    state.tokens = state.tokens === "max_tokens" ? "max_completion_tokens" : "max_tokens";
    state.tokens_switched = true;
    return true;
  }
  if (state.reasoning && body.reasoning_effort !== undefined && /reasoning/.test(msg)) {
    state.reasoning = false;
    return true;
  }
  if (body.response_format && /response_format|json_schema|json_object|structured|schema|guided|grammar/.test(msg)) {
    if (state.format === "json_schema") state.format = "json_object";
    else if (state.format === "json_object") state.format = "prompt";
    else return false;
    return true;
  }
  return false;
}

// ── Response mapping ──────────────────────────────────────────────────────────

interface Slot {
  id: string;
  name: string;
  args: string;
}

/** Remove a leading `<think>…</think>` block some local reasoning models put in the content. */
function stripThinking(text: string): string {
  return text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, "");
}

function parseArgs(slot: Slot): ToolCall {
  const raw = slot.args.trim();
  if (!raw) return { id: slot.id, name: slot.name, input: {} };
  try {
    return { id: slot.id, name: slot.name, input: JSON.parse(raw) };
  } catch {
    return { id: slot.id, name: slot.name, input: undefined, invalid_json: slot.args };
  }
}

interface Accumulated {
  text: string;
  refusal: string;
  slots: Slot[];
  finish: string | null;
  model: string;
  usage?: OpenAI.CompletionUsage;
}

export function toResult(acc: Accumulated): ChatResult {
  const text = stripThinking(acc.text);
  const tool_calls = acc.slots.filter((s) => s.name).map(parseArgs);
  let stop: StopReason;
  if (acc.refusal || acc.finish === "content_filter") stop = "refusal";
  else if (acc.finish === "length") stop = "max_tokens";
  else if (tool_calls.length) stop = "tool_use";
  else stop = "end";
  const parts: Array<{ type: "text"; text: string } | ToolUsePart> = [];
  if (text) parts.push({ type: "text", text });
  for (const c of tool_calls) parts.push({ type: "tool_use", id: c.id, name: c.name, input: c.input ?? {} });
  const message: AssistantMessage = { role: "assistant", content: parts };
  const cached = acc.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const result: ChatResult = {
    text,
    tool_calls,
    stop,
    usage: {
      input_tokens: Math.max(0, (acc.usage?.prompt_tokens ?? 0) - cached),
      output_tokens: acc.usage?.completion_tokens ?? 0,
      cache_read_tokens: cached,
      cache_write_tokens: 0,
    },
    model: acc.model,
    message,
  };
  if (stop === "refusal") result.refusal = { category: acc.finish === "content_filter" ? "content_filter" : null, explanation: acc.refusal || null };
  return result;
}

// ── Errors ────────────────────────────────────────────────────────────────────

export function mapOpenAIError(e: unknown, cfg: ConnectorConfig, model: string): unknown {
  if (e instanceof ConnectorError) return e;
  const preset = presetFor(cfg);
  const where = baseUrlFor(cfg) ?? preset.label;
  if (e instanceof OpenAI.APIUserAbortError) return new ConnectorError("aborted", "the request was cancelled", { cause: e });
  if (e instanceof OpenAI.APIConnectionError) {
    return new ConnectorError("unreachable", `couldn't reach ${where}${e instanceof OpenAI.APIConnectionTimeoutError ? " (timed out)" : ""}`, { cause: e });
  }
  if (e instanceof OpenAI.AuthenticationError) return new ConnectorError("auth", `${preset.label} rejected the API key`, { upstream_status: 401, cause: e });
  if (e instanceof OpenAI.PermissionDeniedError) return new ConnectorError("auth", `${preset.label}: ${e.message}`, { status: 403, upstream_status: 403, cause: e });
  if (e instanceof OpenAI.NotFoundError) {
    return new ConnectorError("not_found", `${preset.label}: unknown model ${model || "(none)"} or wrong base URL`, { upstream_status: 404, cause: e });
  }
  if (e instanceof OpenAI.RateLimitError) return new ConnectorError("rate_limit", `${preset.label}: still rate limited after retries; try again in a minute`, { upstream_status: 429, cause: e });
  if (e instanceof OpenAI.BadRequestError || e instanceof OpenAI.UnprocessableEntityError) {
    return new ConnectorError("bad_request", `${preset.label}: ${e.message}`, { upstream_status: e.status, cause: e });
  }
  if (e instanceof OpenAI.APIError) return new ConnectorError("server", `${preset.label} error ${e.status ?? ""}: ${e.message}`.replace(/ +/g, " "), { upstream_status: e.status, cause: e });
  if (e instanceof OpenAI.OpenAIError) return new ConnectorError("server", `${preset.label}: ${e.message}`, { cause: e });
  if (e instanceof Error && e.name === "AbortError") return new ConnectorError("aborted", "the request was cancelled", { cause: e });
  return e;
}

const TOOLS_UNSUPPORTED = /\btools?\b|function[_ ]call|tool_choice/;

// ── Adapter ───────────────────────────────────────────────────────────────────

async function chat(cfg: ConnectorConfig, req: ChatRequest, opts: ChatOptions): Promise<ChatResult> {
  const model = modelFor(cfg, req);
  let client: OpenAI;
  try {
    client = openaiClient(cfg, opts);
  } catch (e) {
    throw mapOpenAIError(e, cfg, model);
  }
  const state = initialState(cfg, model);
  const start = { ...state };

  for (let attempt = 0; attempt < 8; attempt++) {
    const body = buildOpenAIRequest(cfg, req, state);
    const acc: Accumulated = { text: "", refusal: "", slots: [], finish: null, model };
    try {
      const stream = await client.chat.completions.create(body, { signal: opts.signal });
      for await (const chunk of stream) {
        if (chunk.model) acc.model = chunk.model;
        if (chunk.usage) acc.usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        const d = choice.delta;
        if (d?.content) {
          acc.text += d.content;
          opts.onText?.(d.content, acc.text.length);
        }
        if (d?.refusal) acc.refusal += d.refusal;
        for (const tc of d?.tool_calls ?? []) {
          let slot = typeof tc.index === "number" ? acc.slots[tc.index] : tc.id ? acc.slots.find((s) => s.id === tc.id) : acc.slots.at(-1);
          if (!slot) {
            slot = { id: "", name: "", args: "" };
            if (typeof tc.index === "number") acc.slots[tc.index] = slot;
            else acc.slots.push(slot);
          }
          if (tc.id) slot.id = tc.id;
          if (tc.function?.name && !slot.name) slot.name = tc.function.name;
          if (tc.function?.arguments) slot.args += tc.function.arguments;
        }
        if (choice.finish_reason) acc.finish = choice.finish_reason;
      }
    } catch (e) {
      if ((e instanceof OpenAI.BadRequestError || e instanceof OpenAI.UnprocessableEntityError) && !opts.signal?.aborted) {
        if (downgrade(state, e.message, body)) continue;
        if (body.tools && TOOLS_UNSUPPORTED.test(e.message.toLowerCase())) {
          throw new ConnectorError("unsupported", `${presetFor(cfg).label}: model ${model} doesn't support tool calling (${e.message})`, { upstream_status: e.status, cause: e });
        }
      }
      throw mapOpenAIError(e, cfg, model);
    }
    // Remember what worked so the next call doesn't pay for the same 400.
    const learned: Quirks = { ...quirks.get(quirkKey(cfg, model)) };
    if (state.format !== start.format) learned.format = state.format;
    if (state.tokens !== start.tokens) learned.tokens = state.tokens;
    if (!state.reasoning) learned.reasoning = false;
    if (!state.stream_usage) learned.stream_usage = false;
    if (Object.keys(learned).length) quirks.set(quirkKey(cfg, model), learned);

    acc.slots = acc.slots.filter(Boolean).map((s, i) => ({ ...s, id: s.id || `call_${i}_${Date.now().toString(36)}` }));
    return toResult(acc);
  }
  throw new ConnectorError("bad_request", `${presetFor(cfg).label}: the server kept rejecting the request`);
}

// ── Model listing ─────────────────────────────────────────────────────────────

const NOT_CHAT = /embed|tts|whisper|dall-e|moderation|transcribe|rerank|^davinci|^babbage/;
const OPENAI_NOT_CHAT = /image|audio|realtime|search|computer-use|sora/;

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}

async function listOllama(cfg: ConnectorConfig, opts: { signal?: AbortSignal; fetch?: typeof fetch }): Promise<ModelInfo[]> {
  const base = (baseUrlFor(cfg) ?? "http://localhost:11434").replace(/\/+$/, "").replace(/\/v1$/, "");
  const doFetch = opts.fetch ?? fetch;
  const headers: Record<string, string> = { "content-type": "application/json", ...cfg.extra?.headers };
  if (cfg.api_key?.trim()) headers.authorization = `Bearer ${cfg.api_key.trim()}`;
  const get = async (path: string, body?: unknown) => {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, signal: opts.signal });
    } catch (e) {
      if (opts.signal?.aborted) throw new ConnectorError("aborted", "the request was cancelled", { cause: e });
      throw new ConnectorError("unreachable", `couldn't reach Ollama at ${base}`, { cause: e });
    }
    if (res.status === 401 || res.status === 403) throw new ConnectorError("auth", "Ollama rejected the credentials", { upstream_status: res.status });
    if (!res.ok) throw new ConnectorError(res.status === 404 ? "not_found" : "server", `Ollama ${path}: HTTP ${res.status}`, { upstream_status: res.status });
    return (await res.json()) as Record<string, unknown>;
  };
  const tags = await get("/api/tags");
  const models = Array.isArray(tags.models) ? (tags.models as Array<{ name?: string; model?: string }>) : [];
  const caps = defaultCapabilities(cfg);
  const out: ModelInfo[] = [];
  // /api/show is cheap but one call per model: run a few at a time.
  const queue = models.map((m) => m.model ?? m.name ?? "").filter(Boolean);
  const results = new Map<string, ModelInfo>();
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const info: ModelInfo = { id, capabilities: { ...caps } };
      try {
        const show = await get("/api/show", { model: id });
        const mi = (show.model_info ?? {}) as Record<string, unknown>;
        const arch = typeof mi["general.architecture"] === "string" ? mi["general.architecture"] : undefined;
        const ctx = num(arch ? mi[`${arch}.context_length`] : undefined) ?? num(Object.entries(mi).find(([k]) => k.endsWith(".context_length"))?.[1]);
        if (ctx) info.context_window = ctx;
        if (Array.isArray(show.capabilities)) {
          const c = show.capabilities as string[];
          if (c.includes("embedding") && !c.includes("completion")) continue;
          info.capabilities.tools = c.includes("tools");
          info.capabilities.vision = c.includes("vision");
        }
      } catch (e) {
        if (e instanceof ConnectorError && (e.code === "aborted" || e.code === "auth" || e.code === "unreachable")) throw e;
        // Older Ollama without /api/show details: keep the defaults.
      }
      results.set(id, info);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  for (const m of models) {
    const info = results.get(m.model ?? m.name ?? "");
    if (info) out.push(info);
  }
  return out;
}

async function listModels(cfg: ConnectorConfig, opts: { signal?: AbortSignal; fetch?: typeof fetch }): Promise<ModelInfo[]> {
  const caps = defaultCapabilities(cfg);
  if (cfg.type === "ollama") return listOllama(cfg, opts);
  if (cfg.type === "azure-openai") {
    const deployment = cfg.extra?.deployment?.trim();
    // Azure's data plane doesn't list deployments; the deployment is the model.
    return deployment ? [{ id: deployment, capabilities: caps }] : [];
  }
  let client: OpenAI;
  try {
    client = openaiClient(cfg, opts);
  } catch (e) {
    throw mapOpenAIError(e, cfg, "");
  }
  const out: ModelInfo[] = [];
  try {
    for await (const m of client.models.list({ signal: opts.signal })) {
      const raw = m as unknown as Record<string, unknown>;
      const id = String(m.id).replace(/^models\//, "");
      if (NOT_CHAT.test(id.toLowerCase()) || (cfg.type === "openai" && OPENAI_NOT_CHAT.test(id))) continue;
      const info: ModelInfo = { id, capabilities: { ...caps } };
      if (typeof raw.display_name === "string") info.name = raw.display_name;
      else if (typeof raw.name === "string" && raw.name !== m.id) info.name = raw.name;
      const ctx = num(raw.context_length) ?? num(raw.context_window) ?? num(raw.max_model_len) ?? num(raw.max_context_length) ?? num(raw.inputTokenLimit);
      if (ctx) info.context_window = ctx;
      // OpenRouter says per model which parameters it supports.
      if (Array.isArray(raw.supported_parameters)) {
        const sp = raw.supported_parameters as string[];
        info.capabilities.tools = sp.includes("tools");
        info.capabilities.json_schema = sp.includes("structured_outputs");
      }
      out.push(info);
    }
  } catch (e) {
    throw mapOpenAIError(e, cfg, "");
  }
  return out;
}

export const openaiAdapter: Adapter = { chat, listModels };
