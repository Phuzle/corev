import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { anthropicCredential, openaiCredential, type Workspace } from "./config";
import { HttpError } from "./exec";
import { gates } from "./gates";

// Models that take the server-side refusal fallback (`fallbacks: "default"`).
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"]);

export interface LlmResult {
  text: string;
  model: string;
  usage: { input_tokens: number; output_tokens: number };
}

export async function callModel(w: Workspace, system: string, prompt: string, schema: object, onText: (chars: number) => void): Promise<LlmResult> {
  // In a tenant worker this waits for a model slot (instance-wide and per tenant).
  return gates.model(() => (w.llm.provider === "openai" ? callOpenAI(w, system, prompt, schema, onText) : callAnthropic(w, system, prompt, schema, onText)));
}

async function callAnthropic(w: Workspace, system: string, prompt: string, schema: object, onText: (n: number) => void): Promise<LlmResult> {
  const cred = anthropicCredential(w);
  if (!cred) throw new HttpError(400, "no Anthropic credential: add an API key in Settings → Model (or run `ant auth login` and allow environment credentials)");
  // A saved key wins; otherwise the SDK finds ANTHROPIC_API_KEY or an `ant auth login` profile itself.
  const client = cred === "workspace" ? new Anthropic({ apiKey: w.llm.anthropic_key, maxRetries: 3 }) : new Anthropic({ maxRetries: 3 });
  const model = w.llm.anthropic_model;
  const fallback = FALLBACK_MODELS.has(model);
  let chars = 0;
  let msg: Anthropic.Beta.BetaMessage;
  try {
    const stream = client.beta.messages.stream({
      model,
      max_tokens: 64000,
      system,
      messages: [{ role: "user", content: prompt }],
      output_config: { effort: w.llm.effort, format: { type: "json_schema", schema: schema as Record<string, unknown> } },
      ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });
    stream.on("text", (delta) => {
      chars += delta.length;
      onText(chars);
    });
    msg = await stream.finalMessage();
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new HttpError(401, "Anthropic rejected the API key");
    if (e instanceof Anthropic.PermissionDeniedError) throw new HttpError(403, `Anthropic: ${e.message}`);
    if (e instanceof Anthropic.NotFoundError) throw new HttpError(400, `Anthropic: unknown model ${model}`);
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, "Anthropic: still rate limited after retries; try again in a minute");
    if (e instanceof Anthropic.BadRequestError) throw new HttpError(400, `Anthropic: ${e.message}`);
    if (e instanceof Anthropic.APIConnectionError) throw new HttpError(502, "couldn't reach the Anthropic API");
    if (e instanceof Anthropic.APIError) throw new HttpError(502, `Anthropic error ${e.status}: ${e.message}`);
    throw e;
  }
  if (msg.stop_reason === "refusal") {
    const why = msg.stop_details && "explanation" in msg.stop_details ? msg.stop_details.explanation : null;
    throw new HttpError(422, `the model declined to review this change${why ? `: ${why}` : ""}`);
  }
  if (msg.stop_reason === "max_tokens") throw new HttpError(422, "the review was cut off (max_tokens): try a lower effort or fewer changes");
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return { text, model: msg.model, usage: { input_tokens: msg.usage.input_tokens, output_tokens: msg.usage.output_tokens } };
}

async function callOpenAI(w: Workspace, system: string, prompt: string, schema: object, onText: (n: number) => void): Promise<LlmResult> {
  if (!openaiCredential(w)) throw new HttpError(400, "no API key for the OpenAI-compatible provider: add one in Settings → Model");
  const model = w.llm.openai_model.trim();
  if (!model) throw new HttpError(400, "set the model name in Settings → Model");
  const client = new OpenAI({ apiKey: w.llm.openai_key || process.env.OPENAI_API_KEY, baseURL: w.llm.openai_base_url || undefined, maxRetries: 3 });
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: system },
    { role: "user", content: prompt },
  ];
  let r: OpenAI.Chat.ChatCompletion;
  try {
    try {
      r = await client.chat.completions.create({ model, messages, response_format: { type: "json_schema", json_schema: { name: "review", strict: true, schema: schema as Record<string, unknown> } } });
    } catch (e) {
      if (!(e instanceof OpenAI.BadRequestError) || !/response_format|json_schema/i.test(e.message)) throw e;
      // Some compatible APIs only take json_object: describe the shape in the prompt instead.
      messages[0] = { role: "system", content: `${system}\n\nReply with only a JSON object matching this JSON schema:\n${JSON.stringify(schema)}` };
      r = await client.chat.completions.create({ model, messages, response_format: { type: "json_object" } });
    }
  } catch (e) {
    if (e instanceof OpenAI.AuthenticationError) throw new HttpError(401, "the API key was rejected");
    if (e instanceof OpenAI.NotFoundError) throw new HttpError(400, `unknown model ${model} (or wrong base URL)`);
    if (e instanceof OpenAI.RateLimitError) throw new HttpError(429, "rate limited after retries; try again in a minute");
    if (e instanceof OpenAI.APIConnectionError) throw new HttpError(502, `couldn't reach ${w.llm.openai_base_url}`);
    if (e instanceof OpenAI.APIError) throw new HttpError(502, `API error ${e.status}: ${e.message}`);
    throw e;
  }
  const choice = r.choices[0];
  if (choice?.finish_reason === "length") throw new HttpError(422, "the review was cut off (output length)");
  const text = choice?.message?.content ?? "";
  onText(text.length);
  return { text, model: r.model || model, usage: { input_tokens: r.usage?.prompt_tokens ?? 0, output_tokens: r.usage?.completion_tokens ?? 0 } };
}
