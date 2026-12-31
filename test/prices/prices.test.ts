import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { HistoryStore, costOfRun, costOfSpend } from "../../src/engine/history";
import { prices, priceList } from "../../src/prices/lookup";
import { type ListedModel, matchPrice, readList } from "../../src/prices/openrouter";
import { LIST_SETTING, PriceSource } from "../../src/prices/source";
import { completePrice } from "../../src/shared/prices";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { clearTenant, setTenant } from "../../src/worker/context";
import { tempHome } from "../helpers";

const m = (id: string, prompt: string, completion: string, more: Record<string, unknown> = {}) => ({ id, pricing: { prompt, completion, ...more } });
const REPLY = {
  data: [
    m("anthropic/claude-opus-5.5", "0.000004", "0.00002", { input_cache_read: "0.0000002", input_cache_write: "0.000005" }),
    m("anthropic/claude-fable-5.2", "0.000008", "0.00004", { input_cache_read: "0.0000002", input_cache_write: "0.00001" }),
    m("anthropic/claude-haiku-4.5", "0.000001", "0.000005"),
    m("anthropic/claude-haiku-4.5:batch", "0.0000005", "0.0000025"),
    m("openai/gpt-9", "0.00000125", "0.00001"),
    m("openai/gpt-9-2026-03-01", "0.0000015", "0.000012"),
    m("openai/gpt-9.5-mini", "0.0000001", "0.0000004", { overrides: [{ min_prompt_tokens: 200000 }] }),
    m("openai/gpt-oss-120b", "0.00000007", "0.0000003"),
    m("google/gemini-4-pro", "0.000002", "0.000012"),
    m("mistralai/mistral-large-2611", "0.000002", "0.000006"),
    m("x-ai/grok-6", "0.000003", "0.000015"),
    m("deepseek/deepseek-v4", "0.0000003", "0.0000011"),
    m("deepseek/deepseek-v4:free", "0", "0"),
    m("meta-llama/llama-4.3-70b", "0.0000002", "0.0000003"),
    m("some-lab/twin-1.5", "0.000001", "0.000001"),
    m("some-lab/twin-1-5", "0.000002", "0.000002"),
    m("openrouter/auto", "-1", "-1"),
    m("bad/words", "cheap", "0.1"),
    { id: "no/pricing" },
    { id: "not an id", pricing: { prompt: "1", completion: "1" } },
    null,
  ],
};
const LIST = readList(REPLY);
const id = (preset: string, model: string) => matchPrice(preset, model, LIST)?.id ?? null;

describe("reading the list", () => {
  test("USD per token becomes USD per million, without float noise; a missing cache price is the input price", () => {
    const of = (x: string) => LIST.find((l) => l.id === x)?.price;
    expect(of("anthropic/claude-opus-5.5")).toEqual({ input: 4, output: 20, cache_read: 0.2, cache_write: 5 });
    expect(of("openai/gpt-oss-120b")).toEqual({ input: 0.07, output: 0.3, cache_read: 0.07, cache_write: 0.07 });
  });
  test("leaves out models whose price varies or isn't a number, and anything that isn't a model", () => {
    for (const x of ["openrouter/auto", "bad/words", "no/pricing", "not an id"]) expect(LIST.some((l) => l.id === x)).toBe(false);
  });
  test("refuses what isn't a price list", () => {
    for (const x of [null, [], {}, { data: {} }, { data: [] }, { data: [{ id: "a/b" }] }]) expect(() => readList(x)).toThrow("price");
  });
});

describe("matching a connector's model", () => {
  test("the maker's own names: dots for dashes, dates and cloud prefixes taken off", () => {
    expect(id("anthropic", "claude-opus-5-5")).toBe("anthropic/claude-opus-5.5");
    expect(id("anthropic", "claude-haiku-4-5-20251001")).toBe("anthropic/claude-haiku-4.5");
    expect(id("bedrock", "us.anthropic.claude-haiku-4-5-20251001-v1:0")).toBe("anthropic/claude-haiku-4.5");
    expect(id("bedrock", "anthropic.claude-opus-5-5")).toBe("anthropic/claude-opus-5.5");
    expect(id("vertex", "claude-haiku-4-5@20251001")).toBe("anthropic/claude-haiku-4.5");
    expect(id("gemini", "models/gemini-4-pro")).toBe("google/gemini-4-pro");
    expect(id("mistral", "mistral-large-2611")).toBe("mistralai/mistral-large-2611");
    expect(id("xai", "grok-6")).toBe("x-ai/grok-6");
    expect(id("deepseek", "deepseek-v4")).toBe("deepseek/deepseek-v4");
    expect(id("azure-openai", "gpt-9")).toBe("openai/gpt-9");
  });
  test("a dated entry of its own wins over the undated one; another date falls back to it", () => {
    expect(id("openai", "gpt-9-2026-03-01")).toBe("openai/gpt-9-2026-03-01");
    expect(id("openai", "gpt-9-2026-01-01")).toBe("openai/gpt-9");
  });
  test("nothing rather than a guess", () => {
    expect(id("azure-openai", "our-prod-deployment")).toBeNull();
    expect(id("openai", "claude-opus-5-5")).toBeNull(); // another maker's
    expect(id("anthropic", "claude-opus")).toBeNull();
    expect(id("together", "some-lab/twin-1.5")).toBeNull(); // two entries fit
    expect(id("openai-compatible", "openai/gpt-9")).toBeNull(); // could be anyone's server
    expect(id("ollama", "gpt-oss-120b")).toBeNull();
  });
  test("resellers get the price with a warning, and OpenRouter its exact id only", () => {
    expect(matchPrice("groq", "openai/gpt-oss-120b", LIST)).toMatchObject({ id: "openai/gpt-oss-120b", reseller: true });
    expect(matchPrice("cerebras", "gpt-oss-120b", LIST)).toMatchObject({ id: "openai/gpt-oss-120b", reseller: true });
    expect(id("fireworks", "accounts/fireworks/models/deepseek-v4")).toBe("deepseek/deepseek-v4");
    expect(matchPrice("openrouter", "deepseek/deepseek-v4:free", LIST)?.price.input).toBe(0);
    expect(id("openrouter", "claude-opus-5-5")).toBeNull();
    expect(matchPrice("openai", "gpt-9.5-mini", LIST)?.varies).toBe(true);
  });
});

test("typed prices: cache prices follow the list's proportions, or the input price, but are never free", () => {
  const listed = { input: 4, output: 20, cache_read: 0.2, cache_write: 5 };
  expect(completePrice({ input: 2, output: 10 }, listed)).toEqual({ input: 2, output: 10, cache_read: 0.1, cache_write: 2.5 });
  expect(completePrice({ input: 2, output: 10 }, null)).toEqual({ input: 2, output: 10, cache_read: 2, cache_write: 2 });
  expect(completePrice({ input: 2, output: 10, cache_read: 0 }, listed)).toEqual({ input: 2, output: 10, cache_read: 0, cache_write: 2.5 });
});

describe("fetching", () => {
  const stops: (() => void)[] = [];
  afterEach(() => stops.splice(0).forEach((s) => s()));
  async function setup(answer: () => Response | Promise<Response>) {
    const home = tempHome();
    const control = await ControlStore.open();
    const asked: { url: string; headers: Record<string, string> }[] = [];
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => (asked.push({ url: r.url, headers: Object.fromEntries(r.headers) }), answer()) });
    stops.push(() => (server.stop(true), control.close(), home.done()));
    await control.setPolicy("instance", "", "guardrails.outbound_allow_private", { value: true });
    await control.setPolicy("instance", "", "guardrails.outbound_allow_http", { value: true });
    let now = Date.UTC(2026, 11, 31);
    const source = () => new PriceSource(control, { url: `http://127.0.0.1:${server.port}/models`, now: () => now, timeoutMs: 2000 });
    return { control, asked, source, later: (h: number) => (now += h * 3_600_000) };
  }

  test("once for everyone who asks, kept for a day, and it says nothing about this corev", async () => {
    const s = await setup(() => Response.json(REPLY));
    const src = s.source();
    const [a, b] = await Promise.all([src.get(), src.get()]);
    expect(a.models).toEqual(LIST);
    expect(b.models).toEqual(LIST);
    expect(s.asked.length).toBe(1);
    expect(s.asked[0]!.headers["user-agent"]).toBe("corev");
    for (const h of ["authorization", "cookie", "referer", "http-referer", "x-title"]) expect(s.asked[0]!.headers[h]).toBeUndefined();
    expect(new URL(s.asked[0]!.url).search).toBe("");
    // After a restart the saved copy is used.
    s.later(23);
    expect((await s.source().get()).models.length).toBe(LIST.length);
    expect(s.asked.length).toBe(1);
  });

  test("a failed fetch keeps the last good list, and isn't tried again for an hour", async () => {
    let answer = () => Response.json(REPLY);
    const s = await setup(() => answer());
    const src = s.source();
    const { at } = await src.get();
    for (const bad of [() => new Response("no", { status: 500 }), () => new Response("<html>"), () => Response.json({ data: [] })]) {
      answer = bad;
      s.later(25);
      const n = s.asked.length;
      const r = await src.refresh();
      expect({ at: r.at, models: r.models.length, asked: s.asked.length - n }).toEqual({ at, models: LIST.length, asked: 1 });
      expect(r.error).toBeTruthy();
      await src.get();
      await src.refresh(); // within a minute: no second request
      expect(s.asked.length - n).toBe(1);
    }
  });

  test("offline from the start: no prices, no waiting on every call", async () => {
    const s = await setup(() => new Response("", { status: 503 }));
    const src = s.source();
    expect(await src.get()).toMatchObject({ on: true, at: null, models: [] });
    await src.get();
    expect(s.asked.length).toBe(1);
  });

  test("turned off by an instance admin: nothing is asked and nothing is used", async () => {
    const s = await setup(() => Response.json(REPLY));
    await s.source().get();
    await s.control.setPolicy("instance", "", LIST_SETTING, { value: false });
    s.later(48);
    expect(await s.source().get()).toEqual({ on: false, at: null, error: null, models: [] });
    await expect(s.source().refresh()).rejects.toThrow("turned off");
    expect(s.asked.length).toBe(1);
    expect((await new PriceSource(s.control, { url: "off" }).get()).on).toBe(false);
  });
});

describe("in a workspace", () => {
  const u = { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_tokens: 500_000, cache_write_tokens: 0 };
  let done = () => {};
  afterEach(() => (clearTenant(), done()));
  async function setup(models: ListedModel[]) {
    const home = tempHome();
    const store = await TenantStore.open("shop", randomBytes(32));
    done = () => (store.close(), home.done());
    const list = { on: true, at: 1, error: null, models };
    setTenant({ id: "shop", store, hostCredentials: false, main: { call: async () => list } as never, emit() {}, setBusy() {}, metric() {} });
    await store.connectors.save({ id: "claude", type: "anthropic", name: "Claude" } as never);
    await store.connectors.save({ id: "ollama", type: "ollama", name: "Ollama", base_url: "http://localhost:11434" } as never);
    await priceList(true);
    return store;
  }

  test("typed beats the list, the list beats what corev knows, and local models are free", async () => {
    const dearer = LIST.map((l) => (l.id === "anthropic/claude-opus-5.5" ? { ...l, price: { ...l.price, input: 6 } } : l));
    const store = await setup(dearer);
    expect((await prices(store)).of("claude/claude-opus-5-5")!.input).toBe(6);
    await store.set("prices", { "claude/claude-opus-5-5": { input: 3, output: 10 } });
    const p = await prices(store);
    expect(p.of("claude/claude-opus-5-5")).toEqual({ input: 3, output: 10, cache_read: 0.1, cache_write: 2.5 });
    expect(p.listed("claude/claude-opus-5-5")).toMatchObject({ price: { input: 6 }, match: { id: "anthropic/claude-opus-5.5" } });
    expect(p.of("ollama/qwen9")).toEqual({ input: 0, output: 0, cache_read: 0, cache_write: 0 });
    expect(p.of("claude/never-heard-of")).toBeNull();
  });

  test("what a finished run cost doesn't move with prices, also once its review is deleted; one without a price is priced later", async () => {
    const store = await setup(LIST);
    const before = (await prices(store)).of;
    const run = (model: string) => {
      const r = { node: "a", agent: "a", task: "review", state: "done", model, effort: "high", languages: [], files: 1, lines: 1, usage: u, started: 1000, finished: 2000, tool_calls: 0, findings: 0 } as never as Parameters<typeof costOfRun>[0] & { cost_usd?: number | null };
      r.cost_usd = costOfRun(r, before);
      return r as never;
    };
    const h = new HistoryStore(store.orm);
    await h.record("r1", "acme/shop", [run("claude/claude-opus-5-5"), run("claude/new-model")], new Map(), new Map());
    const total = async (of: typeof before) => Object.fromEntries((await h.usageSince(0)).map((x) => [x.model, costOfSpend(x, of)]));
    const was = await total(before);
    expect(was).toEqual({ "claude/claude-opus-5-5": { usd: 6.1, known: true }, "claude/new-model": { usd: 0, known: false } });

    await store.set("prices", { "claude/claude-opus-5-5": { input: 100, output: 100 }, "claude/new-model": { input: 1, output: 1 } });
    const after = (await prices(store)).of;
    const now = { "claude/claude-opus-5-5": { usd: 6.1, known: true }, "claude/new-model": { usd: 1.6, known: true } };
    expect(await total(after)).toEqual(now);
    await store.orm.tx((db) => h.retire(["r1"], new Map(), db as never));
    expect(await h.forReview("r1")).toEqual([]);
    expect(await total(after)).toEqual(now);
    expect((await h.statsSince(0)).map((x) => costOfSpend(x, after).usd).reduce((a, b) => a + b)).toBeCloseTo(7.7);
  });
});
