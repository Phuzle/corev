// Fake fetch and SSE builders so connector tests never touch the network.

export interface Recorded {
  url: string;
  method: string;
  headers: Headers;
  body: any;
}

export type Responder = (req: Recorded, n: number) => Response | Promise<Response>;

/** A fetch that records each request (with its parsed JSON body) and answers with `responder`. */
export function fakeFetch(responder: Responder) {
  const calls: Recorded[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let body: unknown;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const rec: Recorded = { url, method: init?.method ?? "GET", headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body };
    calls.push(rec);
    return responder(rec, calls.length - 1);
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

export function sse(events: Array<{ event?: string; data: unknown }>): Response {
  const text = events.map((e) => `${e.event ? `event: ${e.event}\n` : ""}data: ${typeof e.data === "string" ? e.data : JSON.stringify(e.data)}\n\n`).join("");
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}

// ── Anthropic ─────────────────────────────────────────────────────────────────

export type AnthropicBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown; raw?: string }
  | { type: "thinking"; thinking: string; signature: string };

/** An Anthropic Messages SSE stream for one assistant message. */
export function anthropicStream(
  blocks: AnthropicBlock[],
  opts: { stop?: string; model?: string; usage?: Record<string, number>; stop_details?: unknown } = {},
): Response {
  const events: Array<{ event: string; data: unknown }> = [];
  const usage = { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 40, cache_creation_input_tokens: 10, ...opts.usage };
  events.push({
    event: "message_start",
    data: {
      type: "message_start",
      message: { id: "msg_test", type: "message", role: "assistant", model: opts.model ?? "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage },
    },
  });
  blocks.forEach((b, index) => {
    if (b.type === "text") {
      events.push({ event: "content_block_start", data: { type: "content_block_start", index, content_block: { type: "text", text: "" } } });
      for (const piece of b.text.match(/.{1,5}/gs) ?? []) {
        events.push({ event: "content_block_delta", data: { type: "content_block_delta", index, delta: { type: "text_delta", text: piece } } });
      }
    } else if (b.type === "tool_use") {
      events.push({ event: "content_block_start", data: { type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } } });
      events.push({ event: "content_block_delta", data: { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: b.raw ?? JSON.stringify(b.input) } } });
    } else {
      events.push({ event: "content_block_start", data: { type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } } });
      events.push({ event: "content_block_delta", data: { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: b.thinking } } });
      events.push({ event: "content_block_delta", data: { type: "content_block_delta", index, delta: { type: "signature_delta", signature: b.signature } } });
    }
    events.push({ event: "content_block_stop", data: { type: "content_block_stop", index } });
  });
  events.push({
    event: "message_delta",
    data: { type: "message_delta", delta: { stop_reason: opts.stop ?? "end_turn", stop_sequence: null, stop_details: opts.stop_details ?? null }, usage: { output_tokens: 42 } },
  });
  events.push({ event: "message_stop", data: { type: "message_stop" } });
  return sse(events);
}

export function anthropicError(status: number, type: string, message: string): Response {
  return json(status, { type: "error", error: { type, message } }, { "request-id": "req_test" });
}

// ── OpenAI ────────────────────────────────────────────────────────────────────

/** An OpenAI chat-completions SSE stream. */
export function openaiStream(opts: {
  text?: string;
  tool_calls?: Array<{ id?: string; name: string; args: string }>;
  finish?: string;
  model?: string;
  usage?: { prompt_tokens: number; completion_tokens: number; cached?: number } | null;
  refusal?: string;
}): Response {
  const model = opts.model ?? "gpt-test";
  const chunk = (delta: unknown, finish: string | null = null) => ({
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 1,
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const events: Array<{ data: unknown }> = [{ data: chunk({ role: "assistant", content: "" }) }];
  for (const piece of opts.text?.match(/.{1,4}/gs) ?? []) events.push({ data: chunk({ content: piece }) });
  if (opts.refusal) events.push({ data: chunk({ refusal: opts.refusal }) });
  (opts.tool_calls ?? []).forEach((tc, index) => {
    const half = Math.ceil(tc.args.length / 2);
    events.push({ data: chunk({ tool_calls: [{ index, id: tc.id, type: "function", function: { name: tc.name, arguments: tc.args.slice(0, half) } }] }) });
    events.push({ data: chunk({ tool_calls: [{ index, function: { arguments: tc.args.slice(half) } }] }) });
  });
  events.push({ data: chunk({}, opts.finish ?? (opts.tool_calls?.length ? "tool_calls" : "stop")) });
  if (opts.usage !== null) {
    const u = opts.usage ?? { prompt_tokens: 50, completion_tokens: 7 };
    events.push({
      data: {
        id: "chatcmpl-test",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [],
        usage: { prompt_tokens: u.prompt_tokens, completion_tokens: u.completion_tokens, total_tokens: u.prompt_tokens + u.completion_tokens, prompt_tokens_details: { cached_tokens: u.cached ?? 0 } },
      },
    });
  }
  events.push({ data: "[DONE]" });
  return sse(events);
}

export function openaiError(status: number, message: string, param?: string): Response {
  return json(status, { error: { message, type: "invalid_request_error", param: param ?? null, code: null } });
}

export const DIFF = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,5 +1,8 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 function f() {
+  if (a) return eval(input);
   return a + b;
 }
+export const d = c * 2;
diff --git a/src/util.ts b/src/util.ts
--- a/src/util.ts
+++ b/src/util.ts
@@ -10,2 +10,3 @@
 export function g() {
+  return null as any;
 }
`;
