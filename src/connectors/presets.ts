// Connector presets: everything the UI and the adapters need to know about a provider
// before a single request is made.

import type { Capabilities, ConnectorConfig, PresetId } from "./types";

export type PresetGroup = "hosted" | "local" | "claude-cloud";

/** How the connector authenticates. */
export type AuthStyle =
  | "x-api-key" // Anthropic
  | "bearer" // OpenAI-compatible `Authorization: Bearer`
  | "azure" // `api-key` header
  | "aws" // SigV4 or a Bedrock API key
  | "gcp" // service-account JSON or an OAuth access token
  | "none";

/** How models are listed. */
export type ModelListing = "anthropic" | "openai" | "ollama" | "deployment" | "static" | "none";

export interface PresetField {
  key: "api_version" | "deployment" | "aws_region" | "aws_access_key_id" | "gcp_project" | "gcp_region";
  label: string;
  required: boolean;
  placeholder?: string;
}

export interface Preset {
  id: PresetId;
  label: string;
  group: PresetGroup;
  /** Which adapter speaks this provider's wire protocol. */
  adapter: "anthropic" | "openai" | "mock";
  /** Default base URL; undefined when the user must supply one (or it is derived, as for Bedrock / Vertex). */
  base_url?: string;
  /** True when the user must supply `base_url`. */
  needs_base_url: boolean;
  auth: AuthStyle;
  key: "required" | "optional" | "none";
  /** What the key field holds, for the UI. */
  key_label?: string;
  local: boolean;
  docs: string;
  capabilities: Capabilities;
  models: ModelListing;
  /** Suggested model when the provider cannot list models, and for `testConnection`. */
  default_model?: string;
  /** Static model list for providers that cannot list models. */
  static_models?: string[];
  /** How `effort` is sent: Anthropic `output_config.effort`, OpenAI `reasoning_effort`, or dropped. */
  effort: "output_config" | "reasoning_effort" | "none";
  /** Extra, non-secret fields shown in the connector form. */
  fields?: PresetField[];
  /** Hidden outside dev builds (`COREV_DEV=1`). */
  dev_only?: boolean;
  /** Fixed headers some providers ask for. */
  headers?: Record<string, string>;
}

const CLOUD: Capabilities = { tools: true, json_schema: true, vision: true, local: false };
const HOSTED: Capabilities = { tools: true, json_schema: true, local: false };
const LOCAL: Capabilities = { tools: true, json_schema: true, local: true };

const CLAUDE_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2", "claude-opus-5"];

const list: Preset[] = [
  // ── Hosted ──────────────────────────────────────────────────────────────────
  {
    id: "anthropic",
    label: "Anthropic",
    group: "hosted",
    adapter: "anthropic",
    base_url: "https://api.anthropic.com",
    needs_base_url: false,
    auth: "x-api-key",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://platform.claude.com/docs/en/api/overview",
    capabilities: CLOUD,
    models: "anthropic",
    default_model: "claude-opus-5-5",
    effort: "output_config",
  },
  {
    id: "openai",
    label: "OpenAI",
    group: "hosted",
    adapter: "openai",
    base_url: "https://api.openai.com/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://platform.openai.com/docs/api-reference/chat",
    capabilities: { ...HOSTED, vision: true },
    models: "openai",
    effort: "reasoning_effort",
  },
  {
    id: "azure-openai",
    label: "Azure OpenAI",
    group: "hosted",
    adapter: "openai",
    needs_base_url: true,
    auth: "azure",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://learn.microsoft.com/azure/ai-foundry/openai/reference",
    capabilities: { ...HOSTED, vision: true },
    models: "deployment",
    effort: "reasoning_effort",
    fields: [
      { key: "deployment", label: "Deployment", required: true, placeholder: "gpt-5" },
      { key: "api_version", label: "API version", required: false, placeholder: "2024-10-21" },
    ],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    group: "hosted",
    adapter: "openai",
    base_url: "https://generativelanguage.googleapis.com/v1beta/openai/",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://ai.google.dev/gemini-api/docs/openai",
    capabilities: { ...HOSTED, vision: true },
    models: "openai",
    effort: "reasoning_effort",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    group: "hosted",
    adapter: "openai",
    base_url: "https://openrouter.ai/api/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://openrouter.ai/docs/api-reference/overview",
    capabilities: HOSTED,
    models: "openai",
    effort: "none",
    headers: { "HTTP-Referer": "https://github.com/Phuzle/corev", "X-Title": "corev" },
  },
  {
    id: "groq",
    label: "Groq",
    group: "hosted",
    adapter: "openai",
    base_url: "https://api.groq.com/openai/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://console.groq.com/docs/openai",
    capabilities: HOSTED,
    models: "openai",
    effort: "none",
  },
  {
    id: "together",
    label: "Together AI",
    group: "hosted",
    adapter: "openai",
    base_url: "https://api.together.xyz/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://docs.together.ai/docs/openai-api-compatibility",
    capabilities: HOSTED,
    models: "openai",
    effort: "none",
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    group: "hosted",
    adapter: "openai",
    base_url: "https://api.fireworks.ai/inference/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://docs.fireworks.ai/tools-sdks/openai-compatibility",
    capabilities: HOSTED,
    models: "openai",
    effort: "none",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    group: "hosted",
    adapter: "openai",
    base_url: "https://api.deepseek.com/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://api-docs.deepseek.com/",
    // JSON mode only (json_object), no schema-constrained output.
    capabilities: { ...HOSTED, json_schema: false },
    models: "openai",
    effort: "none",
  },
  {
    id: "mistral",
    label: "Mistral",
    group: "hosted",
    adapter: "openai",
    base_url: "https://api.mistral.ai/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://docs.mistral.ai/api/",
    capabilities: HOSTED,
    models: "openai",
    effort: "none",
  },
  {
    id: "xai",
    label: "xAI",
    group: "hosted",
    adapter: "openai",
    base_url: "https://api.x.ai/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://docs.x.ai/docs/api-reference",
    capabilities: HOSTED,
    models: "openai",
    effort: "none",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    group: "hosted",
    adapter: "openai",
    base_url: "https://api.cerebras.ai/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "required",
    key_label: "API key",
    local: false,
    docs: "https://inference-docs.cerebras.ai/api-reference/chat-completions",
    capabilities: HOSTED,
    models: "openai",
    effort: "none",
  },

  // ── Claude on cloud platforms ───────────────────────────────────────────────
  {
    id: "bedrock",
    label: "AWS Bedrock (Claude)",
    group: "claude-cloud",
    adapter: "anthropic",
    needs_base_url: false,
    auth: "aws",
    key: "optional",
    key_label: "Bedrock API key, or the secret access key when an access key id is set",
    local: false,
    docs: "https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-claude.html",
    capabilities: CLOUD,
    models: "static",
    default_model: "anthropic.claude-opus-5-5",
    static_models: [...CLAUDE_MODELS.filter((m) => m !== "claude-fable-5-2").map((m) => `anthropic.${m}`), "global.anthropic.claude-fable-5-2"],
    effort: "output_config",
    fields: [
      { key: "aws_region", label: "AWS region", required: true, placeholder: "us-east-1" },
      { key: "aws_access_key_id", label: "Access key id", required: false, placeholder: "AKIA…" },
    ],
  },
  {
    id: "vertex",
    label: "Google Vertex AI (Claude)",
    group: "claude-cloud",
    adapter: "anthropic",
    needs_base_url: false,
    auth: "gcp",
    key: "required",
    key_label: "Service-account JSON key, or an OAuth access token",
    local: false,
    docs: "https://cloud.google.com/vertex-ai/generative-ai/docs/partner-models/claude",
    capabilities: CLOUD,
    models: "static",
    default_model: "claude-opus-5-5",
    static_models: CLAUDE_MODELS,
    effort: "output_config",
    fields: [
      { key: "gcp_project", label: "Project id", required: false, placeholder: "from the service account" },
      { key: "gcp_region", label: "Region", required: false, placeholder: "global" },
    ],
  },

  // ── Local and self-hosted ───────────────────────────────────────────────────
  {
    id: "ollama",
    label: "Ollama",
    group: "local",
    adapter: "openai",
    base_url: "http://localhost:11434/v1",
    needs_base_url: false,
    auth: "none",
    key: "none",
    local: true,
    docs: "https://github.com/ollama/ollama/blob/main/docs/openai.md",
    capabilities: LOCAL,
    models: "ollama",
    effort: "none",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    group: "local",
    adapter: "openai",
    base_url: "http://localhost:1234/v1",
    needs_base_url: false,
    auth: "none",
    key: "none",
    local: true,
    docs: "https://lmstudio.ai/docs/app/api/endpoints/openai",
    capabilities: LOCAL,
    models: "openai",
    effort: "none",
  },
  {
    id: "llamacpp",
    label: "llama.cpp server",
    group: "local",
    adapter: "openai",
    base_url: "http://localhost:8080/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "optional",
    key_label: "API key (if started with --api-key)",
    local: true,
    docs: "https://github.com/ggml-org/llama.cpp/tree/master/tools/server",
    capabilities: LOCAL,
    models: "openai",
    effort: "none",
  },
  {
    id: "vllm",
    label: "vLLM",
    group: "local",
    adapter: "openai",
    base_url: "http://localhost:8000/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "optional",
    key_label: "API key (if started with --api-key)",
    local: true,
    docs: "https://docs.vllm.ai/en/latest/serving/openai_compatible_server.html",
    capabilities: LOCAL,
    models: "openai",
    effort: "none",
  },
  {
    id: "localai",
    label: "LocalAI",
    group: "local",
    adapter: "openai",
    base_url: "http://localhost:8080/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "optional",
    key_label: "API key (if configured)",
    local: true,
    docs: "https://localai.io/features/text-generation/",
    capabilities: { ...LOCAL, json_schema: false },
    models: "openai",
    effort: "none",
  },
  {
    id: "jan",
    label: "Jan",
    group: "local",
    adapter: "openai",
    base_url: "http://localhost:1337/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "optional",
    key_label: "API key (if configured)",
    local: true,
    docs: "https://jan.ai/docs/desktop/api-server",
    capabilities: { ...LOCAL, json_schema: false },
    models: "openai",
    effort: "none",
  },
  {
    id: "tgi",
    label: "Text Generation Inference",
    group: "local",
    adapter: "openai",
    base_url: "http://localhost:8080/v1",
    needs_base_url: false,
    auth: "bearer",
    key: "optional",
    key_label: "Hugging Face token (if required)",
    local: true,
    docs: "https://huggingface.co/docs/text-generation-inference/messages_api",
    capabilities: { ...LOCAL, json_schema: false },
    models: "openai",
    default_model: "tgi",
    effort: "none",
  },
  {
    id: "openai-compatible",
    label: "Custom (OpenAI-compatible)",
    group: "local",
    adapter: "openai",
    needs_base_url: true,
    auth: "bearer",
    key: "optional",
    key_label: "API key (if required)",
    // Decided per URL: see `isLocalUrl` and `extra.local`.
    local: false,
    docs: "https://platform.openai.com/docs/api-reference/chat",
    capabilities: { tools: true, json_schema: false, local: false },
    models: "openai",
    effort: "none",
  },

  // ── Dev ─────────────────────────────────────────────────────────────────────
  {
    id: "mock",
    label: "Mock (deterministic, no key)",
    group: "local",
    adapter: "mock",
    needs_base_url: false,
    auth: "none",
    key: "none",
    local: true,
    docs: "https://github.com/Phuzle/corev",
    capabilities: { tools: true, json_schema: true, vision: false, local: true },
    models: "static",
    default_model: "mock",
    static_models: ["mock", "mock-serial", "mock-refuse", "mock-truncate", "mock-invalid", "mock-error-rate_limit", "mock-error-auth", "mock-error-unreachable"],
    effort: "none",
    dev_only: true,
  },
];

export const PRESETS: Readonly<Record<PresetId, Preset>> = Object.freeze(Object.fromEntries(list.map((p) => [p.id, p])) as Record<PresetId, Preset>);

export const PRESET_IDS = list.map((p) => p.id);

export function isPresetId(id: string): id is PresetId {
  return Object.hasOwn(PRESETS, id);
}

/** The preset for a connector; throws on an unknown type so a bad row fails loudly. */
export function presetFor(cfg: Pick<ConnectorConfig, "type">): Preset {
  if (!isPresetId(cfg.type)) throw new Error(`unknown connector type: ${String(cfg.type)}`);
  return PRESETS[cfg.type];
}

/** Presets to offer in the UI; the mock connector only in dev builds. */
export function listPresets(opts: { dev?: boolean } = {}): Preset[] {
  return list.filter((p) => !p.dev_only || opts.dev);
}

/** The base URL a connector actually uses: its own, else the preset default. */
export function baseUrlFor(cfg: ConnectorConfig): string | undefined {
  const own = cfg.base_url?.trim();
  return own || presetFor(cfg).base_url;
}

const PRIVATE_V4 = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^0\.0\.0\.0$/];

/** True for loopback, private-network, link-local and `.local` / `.internal` hosts. */
export function isLocalUrl(url: string | undefined): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  host = host.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) return true;
  return PRIVATE_V4.some((re) => re.test(host));
}

/**
 * Whether a connector counts as local (code never leaves the machine or network): explicit
 * `extra.local` wins; local-group presets are local only while their URL is (an Ollama on a public
 * host is not); hosted and cloud presets never are.
 */
export function isLocalConnector(cfg: ConnectorConfig): boolean {
  if (typeof cfg.extra?.local === "boolean") return cfg.extra.local;
  const preset = presetFor(cfg);
  if (preset.adapter === "mock") return true;
  if (preset.group !== "local") return false;
  return isLocalUrl(baseUrlFor(cfg));
}

/** Default capabilities for a connector, before any probe. */
export function defaultCapabilities(cfg: ConnectorConfig): Capabilities {
  return { ...presetFor(cfg).capabilities, local: isLocalConnector(cfg) };
}
