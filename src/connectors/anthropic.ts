// Claude adapter: the Anthropic API, Claude on AWS Bedrock and Claude on Google Vertex AI.
// One streamed Messages request per `chat()` call through `client.beta.messages.stream(...)`
// and `finalMessage()`, so `output_config` (effort + json_schema format) and refusal fallbacks
// are available everywhere.

import Anthropic, { betaRefusalFallbackMiddleware } from "@anthropic-ai/sdk";
import { AnthropicBedrock, AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import { AnthropicVertex } from "@anthropic-ai/vertex-sdk";
import { vertexAccessToken } from "./gcp";
import { baseUrlFor, defaultCapabilities, presetFor } from "./presets";
import {
  ConnectorError,
  type Adapter,
  type AssistantMessage,
  type ChatMessage,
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

type Beta = Anthropic.Beta.Messages.MessageCreateParamsStreaming;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
type BetaBlock = Anthropic.Beta.Messages.BetaContentBlock;
type BetaBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaTool = Anthropic.Beta.Messages.BetaTool;

type VertexAuthClient = NonNullable<NonNullable<ConstructorParameters<typeof AnthropicVertex>[0]>["authClient"]>;

/** What every Claude client exposes that this adapter uses. */
interface ClaudeClient {
  beta: { messages: Pick<Anthropic["beta"]["messages"], "stream"> };
}

const SERVER_FALLBACK_BETA = "server-side-fallback-2026-07-01";
const JSON_INSTRUCTION = "Reply with only a JSON object (no prose, no code fence) that matches this JSON schema:";

// ── Model knowledge ───────────────────────────────────────────────────────────

/** `us.anthropic.claude-opus-4-6-v1:0`, `claude-opus-4-5@20251101`, `claude-3-5-sonnet-20241022` → bare first-party id. */
export function baseModel(model: string): string {
  return model
    .trim()
    .replace(/^(?:[a-z]{2,6}\.)?anthropic\./, "")
    .replace(/@\d{8}$/, "")
    .replace(/-v\d+(?::\d+)?$/, "")
    .replace(/-\d{8}$/, "");
}

interface ModelTraits {
  family: string;
  major: number;
  minor: number;
}

function traits(model: string): ModelTraits | undefined {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(baseModel(model));
  if (!m) return undefined;
  return { family: m[1]!, major: Number(m[2]), minor: m[3] === undefined ? 0 : Number(m[3]) };
}

/** Effort levels a model accepts; empty when it takes no `effort` at all. */
export function effortLevels(model: string): Effort[] {
  const t = traits(model);
  if (!t) return [];
  if (t.major >= 5) return ["low", "medium", "high", "xhigh", "max"];
  if (t.major === 4 && t.family === "opus" && t.minor >= 7) return ["low", "medium", "high", "xhigh", "max"];
  if (t.major === 4 && t.minor === 6) return ["low", "medium", "high", "max"];
  if (t.major === 4 && t.family === "opus" && t.minor === 5) return ["low", "medium", "high"];
  return [];
}

function effortFor(model: string, effort: Effort | undefined): Effort | undefined {
  if (!effort) return undefined;
  const levels = effortLevels(model);
  if (levels.includes(effort)) return effort;
  if (levels.length === 0) return undefined;
  // Step down to the nearest level the model has.
  const order: Effort[] = ["low", "medium", "high", "xhigh", "max"];
  for (let i = order.indexOf(effort); i >= 0; i--) if (levels.includes(order[i]!)) return order[i];
  return undefined;
}

/** Structured outputs (`output_config.format`): Claude 4.5 and later, and Opus 4.1. */
export function supportsStructuredOutput(model: string): boolean {
  const t = traits(model);
  if (!t) return false;
  return t.major >= 5 || (t.major === 4 && (t.minor >= 5 || (t.family === "opus" && t.minor >= 1)));
}

/** Models that reject forced tool use (`tool_choice` any / tool) with a 400. */
export function rejectsForcedToolChoice(model: string): boolean {
  const t = traits(model);
  if (!t) return false;
  if (t.major >= 6) return true;
  if (t.major !== 5) return false;
  if (t.family === "fable" || t.family === "mythos") return t.minor >= 1;
  return (t.family === "opus" || t.family === "sonnet") && t.minor >= 5;
}

/** Opus / Sonnet 4.6–4.8 run without thinking unless asked; later models think adaptively by default. */
function needsExplicitAdaptive(model: string): boolean {
  const t = traits(model);
  return !!t && t.major === 4 && t.minor >= 6 && (t.family === "opus" || t.family === "sonnet");
}

/** Models that take the server-side refusal fallback (`fallbacks: "default"`). */
function takesServerFallback(model: string): boolean {
  const t = traits(model);
  if (!t || t.major < 5) return false;
  if (t.family === "haiku") return false;
  if (t.family === "fable" || t.family === "mythos") return true;
  if (t.family === "opus") return true;
  return t.family === "sonnet" && t.minor >= 5;
}

/** The fallback model for the client-side middleware (Bedrock, Vertex), in the platform's own id format. */
export function clientFallbackModel(model: string): string | undefined {
  if (!takesServerFallback(model)) return undefined;
  const base = baseModel(model);
  const t = traits(model)!;
  const target = t.family === "sonnet" ? "claude-sonnet-5" : "claude-opus-4-8";
  if (target === base) return undefined;
  // Keep the platform prefix: `anthropic.` on Bedrock Mantle, `global.anthropic.` on bedrock-runtime, none on Vertex.
  const prefix = /^((?:[a-z]{2,6}\.)?anthropic\.)/.exec(model.trim())?.[1] ?? "";
  return prefix + target;
}

function defaultMaxTokens(model: string): number {
  const base = baseModel(model);
  if (/^claude-3-haiku/.test(base) || /^claude-3-(opus|sonnet)/.test(base)) return 4096;
  if (/^claude-3-5/.test(base)) return 8192;
  return 64000;
}

/** Fable 5.2 and other models served only on bedrock-runtime use a geo prefix (`global.`, `us.`); Mantle uses bare `anthropic.`. */
function isBedrockRuntimeId(model: string): boolean {
  return /^[a-z]{2,6}\.anthropic\./.test(model.trim());
}

function eagerDefault(cfg: ConnectorConfig, model: string): boolean {
  if (typeof cfg.extra?.eager_input_streaming === "boolean") return cfg.extra.eager_input_streaming;
  if (cfg.type === "anthropic") {
    // A proxy or gateway in front of the API may reject the field.
    const url = cfg.base_url?.trim();
    return !url || /^https:\/\/api\.anthropic\.com\/?$/.test(url);
  }
  if (cfg.type === "bedrock") {
    // Older Bedrock deployments have returned a 400 on the field.
    const t = traits(model);
    return !!t && (t.major >= 5 || (t.major === 4 && t.minor >= 7));
  }
  return cfg.type === "vertex";
}

// ── Clients ───────────────────────────────────────────────────────────────────

interface CommonOptions {
  maxRetries: number;
  timeout?: number;
  fetch?: typeof fetch;
  defaultHeaders?: Record<string, string>;
}

function commonOptions(cfg: ConnectorConfig, opts: { fetch?: typeof fetch }): CommonOptions {
  const preset = presetFor(cfg);
  const o: CommonOptions = { maxRetries: cfg.extra?.max_retries ?? 2 };
  if (cfg.extra?.timeout_ms) o.timeout = cfg.extra.timeout_ms;
  if (opts.fetch) o.fetch = opts.fetch;
  const headers = { ...preset.headers, ...cfg.extra?.headers };
  if (Object.keys(headers).length) o.defaultHeaders = headers;
  return o;
}

function fallbackMiddleware(cfg: ConnectorConfig, model: string) {
  if (cfg.extra?.fallback_model === null) return [];
  const target = cfg.extra?.fallback_model ?? clientFallbackModel(model);
  return target ? [betaRefusalFallbackMiddleware([{ model: target }])] : [];
}

/** Build the SDK client for a Claude connector. Exported for tests and for the main process's model listing. */
export async function claudeClient(cfg: ConnectorConfig, model: string, opts: { fetch?: typeof fetch } = {}): Promise<ClaudeClient> {
  const common = commonOptions(cfg, opts);
  const key = cfg.api_key?.trim() || undefined;
  switch (cfg.type) {
    case "anthropic": {
      const baseURL = cfg.base_url?.trim() || undefined;
      // Personal edition only: let the SDK find this machine's credentials (ANTHROPIC_API_KEY or an `ant auth login` profile).
      if (!key && cfg.extra?.machine_login) return new Anthropic({ ...common, baseURL });
      if (!key) throw new ConnectorError("auth", "no Anthropic API key: add one to this connector");
      return new Anthropic({ ...common, apiKey: key, baseURL });
    }
    case "bedrock": {
      const region = cfg.extra?.aws_region?.trim();
      if (!region) throw new ConnectorError("bad_request", "set the AWS region for this Bedrock connector");
      const accessKey = cfg.extra?.aws_access_key_id?.trim();
      const auth = accessKey
        ? { awsAccessKey: accessKey, awsSecretAccessKey: key ?? null, awsSessionToken: cfg.extra?.aws_session_token ?? null }
        : key
          ? { apiKey: key }
          : {};
      if (accessKey && !key) throw new ConnectorError("auth", "add the AWS secret access key for this access key id");
      const middleware = fallbackMiddleware(cfg, model);
      const baseURL = cfg.base_url?.trim() || undefined;
      if (isBedrockRuntimeId(model)) {
        // bedrock-runtime (InvokeModel): models Mantle doesn't serve, such as Claude Fable 5.2.
        const client = accessKey
          ? new AnthropicBedrock({ ...common, awsRegion: region, baseURL, middleware, awsAccessKey: accessKey, awsSecretKey: key!, awsSessionToken: cfg.extra?.aws_session_token ?? null })
          : new AnthropicBedrock({ ...common, awsRegion: region, baseURL, middleware, apiKey: key ?? null });
        return client as unknown as ClaudeClient;
      }
      return new AnthropicBedrockMantle({ ...common, awsRegion: region, baseURL, middleware, ...auth });
    }
    case "vertex": {
      if (!key) throw new ConnectorError("auth", "add a service-account JSON key or an access token to this Vertex connector");
      // Resolve the token up front so a rejected key surfaces as an auth error, not a connection error.
      const { project } = await vertexAccessToken(key, { fetch: opts.fetch });
      const projectId = cfg.extra?.gcp_project?.trim() || project;
      if (!projectId) throw new ConnectorError("bad_request", "set the GCP project id for this Vertex connector");
      // The SDK asks its auth client for headers on every request; ours reads the cached token
      // (refreshed when near expiry) instead of Application Default Credentials.
      const authClient = {
        projectId,
        async getRequestHeaders() {
          const { token } = await vertexAccessToken(key, { fetch: opts.fetch });
          return new Headers({ authorization: `Bearer ${token}` });
        },
      } as unknown as VertexAuthClient;
      return new AnthropicVertex({
        ...common,
        authClient,
        projectId,
        region: cfg.extra?.gcp_region?.trim() || "global",
        baseURL: cfg.base_url?.trim() || undefined,
        middleware: fallbackMiddleware(cfg, model),
      });
    }
    default:
      throw new ConnectorError("unsupported", `connector type ${cfg.type} is not a Claude connector`);
  }
}

// ── Request mapping ───────────────────────────────────────────────────────────

/**
 * Drop what must not be echoed after a mid-output refusal fallback: thinking, redacted thinking,
 * tool_use and unknown model-internal blocks that come before the last `fallback` block.
 */
export function echoableContent(content: unknown[]): unknown[] {
  const last = content.findLastIndex((b) => (b as { type?: string })?.type === "fallback");
  if (last < 0) return content;
  return content.filter((b, i) => {
    if (i >= last) return true;
    const type = (b as { type?: string })?.type;
    return type === "text";
  });
}

function toParams(messages: ChatMessage[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = [];
  for (const m of messages) {
    if (m.role === "assistant") {
      if (m.native?.provider === "anthropic") {
        // Shallow copies: cache breakpoints are added to the request, never to the stored history.
        out.push({ role: "assistant", content: echoableContent(m.native.content).map((b) => ({ ...(b as object) })) as BetaBlockParam[] });
        continue;
      }
      if (typeof m.content === "string") {
        out.push({ role: "assistant", content: m.content });
        continue;
      }
      const blocks: BetaBlockParam[] = [];
      for (const p of m.content) {
        if (p.type === "text") {
          if (p.text) blocks.push({ type: "text", text: p.text });
        } else blocks.push({ type: "tool_use", id: p.id, name: p.name, input: (p.input ?? {}) as Record<string, unknown> });
      }
      out.push({ role: "assistant", content: blocks.length ? blocks : "" });
      continue;
    }
    if (typeof m.content === "string") {
      out.push({ role: "user", content: m.content });
      continue;
    }
    // Tool results first: they must directly answer the previous assistant turn.
    const results: BetaBlockParam[] = [];
    const texts: BetaBlockParam[] = [];
    for (const p of m.content) {
      if (p.type === "tool_result") results.push({ type: "tool_result", tool_use_id: p.tool_use_id, content: p.content, ...(p.is_error ? { is_error: true } : {}) });
      else if (p.text) texts.push({ type: "text", text: p.text });
    }
    out.push({ role: "user", content: [...results, ...texts] });
  }
  return out;
}

/** Cache the stable prefix: a breakpoint on the system prompt and one on the last block of the last message. */
function addCacheBreakpoints(messages: BetaMessageParam[]): void {
  const last = messages.at(-1);
  if (!last?.content) return;
  if (typeof last.content === "string") {
    if (!last.content) return;
    last.content = [{ type: "text", text: last.content, cache_control: { type: "ephemeral" } }];
    return;
  }
  const block = last.content.at(-1) as { cache_control?: unknown; type?: string } | undefined;
  if (block && (block.type === "text" || block.type === "tool_result" || block.type === "tool_use")) block.cache_control = { type: "ephemeral" };
}

/** Build the request body for a chat request. Exported so tests can inspect it without a network. */
export function buildAnthropicRequest(cfg: ConnectorConfig, req: ChatRequest): Beta {
  const model = req.model.trim();
  let system = req.system ?? "";
  const messages = toParams(req.messages);
  addCacheBreakpoints(messages);

  const body: Beta = {
    model,
    max_tokens: req.max_tokens ?? defaultMaxTokens(model),
    messages,
    stream: true,
  };

  if (req.tools?.length) {
    const eager = eagerDefault(cfg, model);
    body.tools = req.tools.map((t): BetaTool => ({
      name: t.name,
      description: t.description,
      input_schema: t.input_schema as BetaTool["input_schema"],
      ...(eager ? { eager_input_streaming: true } : {}),
    }));
    const choice = req.tool_choice ?? "auto";
    if (choice === "none") body.tool_choice = { type: "none" };
    else if (choice === "auto") body.tool_choice = { type: "auto" };
    else if (rejectsForcedToolChoice(model)) {
      // Forced tool use is a 400 on these models: ask in the prompt instead.
      body.tool_choice = { type: "auto" };
      const ask = choice === "required" ? "Use one of the provided tools in your reply." : `Call the ${choice.name} tool in your reply.`;
      system = system ? `${system}\n\n${ask}` : ask;
    } else body.tool_choice = choice === "required" ? { type: "any" } : { type: "tool", name: choice.name };
  }

  const outputConfig: NonNullable<Beta["output_config"]> = {};
  const effort = effortFor(model, req.effort);
  if (effort) outputConfig.effort = effort;
  if (req.output_schema) {
    if (supportsStructuredOutput(model)) outputConfig.format = { type: "json_schema", schema: req.output_schema };
    else {
      const ask = `${JSON_INSTRUCTION}\n${JSON.stringify(req.output_schema)}`;
      system = system ? `${system}\n\n${ask}` : ask;
    }
  }
  if (Object.keys(outputConfig).length) body.output_config = outputConfig;
  if (needsExplicitAdaptive(model)) body.thinking = { type: "adaptive" };

  if (system) body.system = [{ type: "text", text: system, cache_control: { type: "ephemeral" } }];

  if (cfg.type === "anthropic" && cfg.extra?.fallback_model !== null && takesServerFallback(model)) {
    body.betas = [SERVER_FALLBACK_BETA];
    body.fallbacks = cfg.extra?.fallback_model ? [{ model: cfg.extra.fallback_model }] : "default";
  }
  return body;
}

// ── Response mapping ──────────────────────────────────────────────────────────

function mapStop(reason: BetaMessage["stop_reason"], hasTools: boolean): StopReason {
  switch (reason) {
    case "tool_use":
      return "tool_use";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "max_tokens";
    case "refusal":
      return "refusal";
    default:
      return hasTools ? "tool_use" : "end";
  }
}

export function fromAnthropicMessage(msg: BetaMessage): ChatResult {
  const content = msg.content as BetaBlock[];
  // Only blocks after the last fallback boundary belong to the model that finished the turn.
  const boundary = content.findLastIndex((b) => b.type === "fallback");
  const live = boundary < 0 ? content : content.slice(boundary + 1);
  const text = live.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const tool_calls: ToolCall[] = live.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : []));
  const parts: Array<{ type: "text"; text: string } | ToolUsePart> = [];
  if (text) parts.push({ type: "text", text });
  for (const c of tool_calls) parts.push({ type: "tool_use", id: c.id, name: c.name, input: c.input });
  const message: AssistantMessage = { role: "assistant", content: parts, native: { provider: "anthropic", content: msg.content as unknown[] } };
  const stop = mapStop(msg.stop_reason, tool_calls.length > 0);
  const result: ChatResult = {
    text,
    tool_calls,
    stop,
    usage: {
      input_tokens: msg.usage.input_tokens,
      output_tokens: msg.usage.output_tokens,
      cache_read_tokens: msg.usage.cache_read_input_tokens ?? 0,
      cache_write_tokens: msg.usage.cache_creation_input_tokens ?? 0,
    },
    model: msg.model,
    message,
  };
  if (stop === "refusal") {
    const details = msg.stop_details as { category?: string | null; explanation?: string | null } | null | undefined;
    result.refusal = { category: details?.category ?? null, explanation: details?.explanation ?? null };
  }
  return result;
}

// ── Errors ────────────────────────────────────────────────────────────────────

export function mapAnthropicError(e: unknown, cfg: ConnectorConfig, model: string): unknown {
  if (e instanceof ConnectorError) return e;
  const who = presetFor(cfg).label;
  if (e instanceof Anthropic.APIUserAbortError) return new ConnectorError("aborted", "the request was cancelled", { cause: e });
  if (e instanceof Anthropic.APIConnectionError) return new ConnectorError("unreachable", `couldn't reach ${who}${e instanceof Anthropic.APIConnectionTimeoutError ? " (timed out)" : ""}`, { cause: e });
  if (e instanceof Anthropic.AuthenticationError) return new ConnectorError("auth", `${who} rejected the credentials`, { upstream_status: 401, cause: e });
  if (e instanceof Anthropic.PermissionDeniedError) return new ConnectorError("auth", `${who}: ${e.message}`, { status: 403, upstream_status: 403, cause: e });
  if (e instanceof Anthropic.NotFoundError) return new ConnectorError("not_found", `${who}: unknown model ${model} (or no access to it)`, { upstream_status: 404, cause: e });
  if (e instanceof Anthropic.RateLimitError) return new ConnectorError("rate_limit", `${who}: still rate limited after retries; try again in a minute`, { upstream_status: 429, cause: e });
  if (e instanceof Anthropic.BadRequestError || e instanceof Anthropic.UnprocessableEntityError || e instanceof Anthropic.ContentTooLargeError) {
    return new ConnectorError("bad_request", `${who}: ${e.message}`, { upstream_status: e.status, cause: e });
  }
  if (e instanceof Anthropic.APIError) return new ConnectorError("server", `${who} error ${e.status ?? ""}: ${e.message}`.trim(), { upstream_status: e.status, cause: e });
  if (e instanceof Anthropic.AnthropicError) return new ConnectorError("server", `${who}: ${e.message}`, { cause: e });
  if (e instanceof Error && e.name === "AbortError") return new ConnectorError("aborted", "the request was cancelled", { cause: e });
  return e;
}

// ── Adapter ───────────────────────────────────────────────────────────────────

const MAX_STREAM_RETRIES = 2;

async function chat(cfg: ConnectorConfig, req: ChatRequest, opts: ChatOptions): Promise<ChatResult> {
  const model = req.model.trim();
  if (!model) throw new ConnectorError("bad_request", "no model set for this connector");
  const body = buildAnthropicRequest(cfg, req);
  const { stream: _stream, ...params } = body;
  let client: ClaudeClient;
  try {
    client = await claudeClient(cfg, model, opts);
  } catch (e) {
    throw mapAnthropicError(e, cfg, model);
  }

  for (let attempt = 0; ; attempt++) {
    let chars = 0;
    try {
      const stream = client.beta.messages.stream(params, { signal: opts.signal });
      if (opts.onText) {
        const onText = opts.onText;
        stream.on("text", (delta) => {
          chars += delta.length;
          onText(delta, chars);
        });
      }
      const msg = await stream.finalMessage();
      return fromAnthropicMessage(msg);
    } catch (e) {
      // An unparseable eager tool input or a dropped stream surfaces as a plain AnthropicError: re-issue
      // the turn a couple of times. API errors (auth, rate limit, ...) are never retried here.
      const retryable = e instanceof Anthropic.AnthropicError && !(e instanceof Anthropic.APIError) && !opts.signal?.aborted;
      if (retryable && attempt < MAX_STREAM_RETRIES) continue;
      throw mapAnthropicError(e, cfg, model);
    }
  }
}

async function listModels(cfg: ConnectorConfig, opts: { signal?: AbortSignal; fetch?: typeof fetch }): Promise<ModelInfo[]> {
  const preset = presetFor(cfg);
  const caps = defaultCapabilities(cfg);
  if (cfg.type !== "anthropic") {
    // Bedrock and Vertex: no model listing through these clients; offer the known Claude ids.
    return (preset.static_models ?? []).map((id) => ({ id, capabilities: { ...caps, json_schema: supportsStructuredOutput(id) } }));
  }
  const key = cfg.api_key?.trim();
  if (!key) throw new ConnectorError("auth", "no Anthropic API key: add one to this connector");
  const client = new Anthropic({ ...commonOptions(cfg, opts), apiKey: key, baseURL: baseUrlFor(cfg) });
  const out: ModelInfo[] = [];
  try {
    for await (const m of client.models.list({ limit: 100 }, { signal: opts.signal })) {
      const info: ModelInfo = { id: m.id, name: m.display_name, capabilities: { ...caps, json_schema: supportsStructuredOutput(m.id) } };
      if (m.max_input_tokens) info.context_window = m.max_input_tokens;
      if (m.max_tokens) info.max_output_tokens = m.max_tokens;
      out.push(info);
    }
  } catch (e) {
    throw mapAnthropicError(e, cfg, "");
  }
  return out;
}

export const anthropicAdapter: Adapter = { chat, listModels };
