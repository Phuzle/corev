// A stand-in for an OpenAI-compatible model that answers when told to, so a review runs for as long as a test needs.
export function slowModel() {
  let hold = false;
  let waiting: (() => void)[] = [];
  let calls = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path.endsWith("/models")) return Response.json({ data: [{ id: "m" }] });
      calls++;
      if (hold) await new Promise<void>((r) => waiting.push(r));
      const body = (await req.json().catch(() => ({}))) as { stream?: boolean };
      const message = { role: "assistant", content: JSON.stringify({ summary: "Fine.", findings: [], chunks: [], verdicts: [], title: "", description: "" }) };
      const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
      if (!body.stream) return Response.json({ id: "x", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message, finish_reason: "stop" }], usage });
      const line = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
      return new Response(
        line({ id: "x", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta: message, finish_reason: null }] }) +
          line({ id: "x", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage }) + "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    get calls() {
      return calls;
    },
    hold() {
      hold = true;
    },
    go() {
      hold = false;
      for (const f of waiting.splice(0)) f();
    },
    stop: () => server.stop(true),
  };
}
