// Shared types for the model connector layer: connector config, model info and a
// provider-neutral chat API that every adapter (Anthropic, OpenAI-compatible, mock) maps to.

export type PresetId =
  | "anthropic"
  | "openai"
  | "azure-openai"
  | "gemini"
  | "bedrock"
  | "vertex"
  | "openrouter"
  | "groq"
  | "together"
  | "fireworks"
  | "deepseek"
  | "mistral"
  | "xai"
  | "cerebras"
  | "ollama"
  | "lmstudio"
  | "llamacpp"
  | "vllm"
  | "localai"
  | "jan"
  | "tgi"
  | "openai-compatible"
  | "mock";

/** Non-secret, preset-specific settings. Secrets go in `api_key` only. */
export interface ConnectorExtra {
  /** Azure OpenAI: `api-version` query value (default 2024-10-21). */
  api_version?: string;
  /** Azure OpenAI: deployment name; also listed as the only model. */
  deployment?: string;
  /** Bedrock: AWS region (required). */
  aws_region?: string;
  /** Bedrock: access key id. When set, `api_key` is the secret access key; otherwise `api_key` is a Bedrock API key. */
  aws_access_key_id?: string;
  /** Bedrock: session token for temporary credentials. */
  aws_session_token?: string;
  /** Vertex: GCP project id (defaults to the service account's project). */
  gcp_project?: string;
  /** Vertex: region, e.g. `global` (default), `us`, `eu`, `us-east5`. */
  gcp_region?: string;
  /** Extra HTTP headers sent with every request. */
  headers?: Record<string, string>;
  /** OpenAI-compatible: send `effort` as `reasoning_effort` (auto for o-series / gpt-5 on OpenAI and Azure). */
  reasoning_effort?: boolean;
  /** Anthropic family: refusal fallback model. `null` turns fallbacks off; unset picks a default per model. */
  fallback_model?: string | null;
  /** Anthropic family: stream tool inputs eagerly (`eager_input_streaming`). Unset picks a safe default. */
  eager_input_streaming?: boolean;
  /** Mark a custom endpoint as local (code never leaves the machine). Inferred from the URL when unset. */
  local?: boolean;
  /**
   * Anthropic, Personal edition only: with no `api_key`, use this machine's credentials
   * (ANTHROPIC_API_KEY or an `ant auth login` profile). Never set it for tenant workers in Enterprise.
   */
  machine_login?: boolean;
  /** Model used by `testConnection` when the provider cannot list models. */
  test_model?: string;
  /** Request timeout in ms (SDK default otherwise). */
  timeout_ms?: number;
  /** SDK retries on 408/409/429/5xx (default 2). */
  max_retries?: number;
}

export interface ConnectorConfig {
  id: string;
  /** Preset id. */
  type: PresetId;
  name: string;
  base_url?: string;
  /** The only secret: API key, Bedrock secret key / API key, or a Vertex service-account JSON / access token. */
  api_key?: string;
  extra?: ConnectorExtra;
}

export interface Capabilities {
  /** Native tool / function calling. */
  tools: boolean;
  /** Schema-constrained JSON output. */
  json_schema: boolean;
  vision?: boolean;
  /** Runs on this machine or network: code never leaves it. */
  local: boolean;
}

export interface ModelInfo {
  id: string;
  name?: string;
  context_window?: number;
  max_output_tokens?: number;
  capabilities: Capabilities;
}

export type JsonSchema = Record<string, unknown>;

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface TextPart {
  type: "text";
  text: string;
}

export interface ToolUsePart {
  type: "tool_use";
  id: string;
  name: string;
  input: unknown;
}

export interface ToolResultPart {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

/**
 * Provider-native assistant content, replayed unchanged when the conversation goes back to the
 * same provider family (Anthropic thinking and fallback blocks must be passed back as returned).
 * Other adapters ignore it and use `content`.
 */
export interface NativeContent {
  provider: "anthropic";
  content: unknown[];
}

export interface UserMessage {
  role: "user";
  content: string | Array<TextPart | ToolResultPart>;
}

export interface AssistantMessage {
  role: "assistant";
  content: string | Array<TextPart | ToolUsePart>;
  native?: NativeContent;
}

export type ChatMessage = UserMessage | AssistantMessage;

export interface ToolDef {
  name: string;
  description: string;
  input_schema: JsonSchema;
}

/** `required` and `{name}` are downgraded to `auto` (plus a prompt line) on models that reject forced tool use. */
export type ToolChoice = "auto" | "none" | "required" | { name: string };

export interface ChatRequest {
  model: string;
  system?: string;
  messages: ChatMessage[];
  tools?: ToolDef[];
  tool_choice?: ToolChoice;
  /** Ask for a JSON reply matching this schema (structured output, or json_object + prompt as a fallback). */
  output_schema?: JsonSchema;
  /** Name for the output schema where a provider wants one (default `result`). */
  output_name?: string;
  effort?: Effort;
  max_tokens?: number;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
  /** Set when the model's arguments were not valid JSON: the raw text it sent. */
  invalid_json?: string;
}

export type StopReason = "end" | "tool_use" | "max_tokens" | "refusal";

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
}

export interface ChatResult {
  text: string;
  tool_calls: ToolCall[];
  stop: StopReason;
  usage: Usage;
  /** The model that served the reply (may differ from the request after a refusal fallback). */
  model: string;
  /** The assistant turn to append to `messages` for the next request. */
  message: AssistantMessage;
  refusal?: { category?: string | null; explanation?: string | null };
}

export interface ChatOptions {
  signal?: AbortSignal;
  /** Called with each streamed text delta and the running character count. */
  onText?: (delta: string, chars: number) => void;
  /** Override the fetch used by the SDK clients (tests, proxies). */
  fetch?: typeof fetch;
}

export type ErrorCode =
  | "auth"
  | "not_found"
  | "rate_limit"
  | "bad_request"
  | "unreachable"
  | "refusal"
  | "cut_off"
  | "unsupported"
  | "server"
  | "invalid_output"
  | "aborted";

const STATUS: Record<ErrorCode, number> = {
  auth: 401,
  not_found: 404,
  rate_limit: 429,
  bad_request: 400,
  unreachable: 502,
  refusal: 422,
  cut_off: 422,
  unsupported: 400,
  server: 502,
  invalid_output: 422,
  aborted: 499,
};

export class ConnectorError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  /** Upstream HTTP status, when there was one. */
  readonly upstream_status?: number;

  constructor(code: ErrorCode, message: string, opts: { status?: number; upstream_status?: number; cause?: unknown } = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "ConnectorError";
    this.code = code;
    this.status = opts.status ?? STATUS[code];
    if (opts.upstream_status !== undefined) this.upstream_status = opts.upstream_status;
  }

  toJSON() {
    return { code: this.code, status: this.status, message: this.message };
  }
}

export const emptyUsage = (): Usage => ({ input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 });

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    cache_read_tokens: a.cache_read_tokens + b.cache_read_tokens,
    cache_write_tokens: a.cache_write_tokens + b.cache_write_tokens,
  };
}

/** One adapter per wire protocol. */
export interface Adapter {
  chat(cfg: ConnectorConfig, req: ChatRequest, opts: ChatOptions): Promise<ChatResult>;
  listModels(cfg: ConnectorConfig, opts: { signal?: AbortSignal; fetch?: typeof fetch }): Promise<ModelInfo[]>;
}
