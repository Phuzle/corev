import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { HistoryStore, costOfRun, costOfSpend } from "../../src/engine/history";
import { checkPrices, priceEntries, pricesToCheck, savePrices } from "../../src/prices/check";
import { priceList, prices } from "../../src/prices/lookup";
import { type ListedModel, matchModel } from "../../src/prices/openrouter";
import { PriceSource } from "../../src/prices/source";
import { type PriceDraft, type PriceRow, priceView, toSave, typePrice } from "../../src/shared/prices";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { clearTenant, setTenant } from "../../src/worker/context";
import { tempHome } from "../helpers";

const e = (id: string, input = 1, output = 5, more: Partial<ListedModel> = {}): ListedModel => ({ id, price: { input, output, cache_read: input / 10, cache_write: input }, ...more });
const LIST = [
  e("anthropic/claude-opus-5.5", 4, 20),
  e("anthropic/claude-haiku-4.5"),
  e("openai/gpt-9"),
  e("openai/gpt-9-mini", 0.2, 0.8),
  e("openai/gpt-oss-120b", 0.1, 0.5),
  e("meta-llama/llama-3.3-70b-instruct", 0.12, 0.3),
  e("qwen/qwen3-coder", 0.22, 0.95),
  e("qwen/qwen3-coder-30b", 0.06, 0.25),
  e("some-lab/twin-1.5"),
  e("some-lab/twin-1-5", 2, 2),
];
const how = (preset: string, model: string) => matchModel(preset, model, LIST).how;
const asks = (preset: string, model: string) => {
  const m = matchModel(preset, model, LIST);
  expect(m.hit).toBeNull();
  return m.candidates.map((c) => c.id);
};

describe("how a match was found, in plain words", () => {
  test("one phrase per change, in the order they were made", () => {
    expect(how("anthropic", "claude-opus-5-5")).toEqual(["Changed 5-5 to 5.5"]);
    expect(how("vertex", "claude-haiku-4-5@20251001")).toEqual(["Removed the date 20251001", "Changed 4-5 to 4.5"]);
    expect(how("bedrock", "us.anthropic.claude-haiku-4-5-20251001-v1:0")).toEqual(["Removed the us.anthropic. prefix", "Removed the version v1:0", "Removed the date 20251001", "Changed 4-5 to 4.5"]);
    expect(how("openai", "gpt-9-2026-01-01")).toEqual(["Removed the date 2026-01-01"]);
    expect(how("fireworks", "accounts/fireworks/models/llama-3p3")).toEqual([]);
    expect(how("fireworks", "accounts/fireworks/models/gpt-oss-120b")).toEqual(["Removed the accounts/fireworks/models/ prefix", "Added the openai/ prefix"]);
    expect(how("together", "meta-llama/Llama-3-3-70B-Instruct")).toEqual(["Changed 3-3 to 3.3", "Changed capitals to small letters"]);
  });
  test("the same name needs none", () => {
    expect(how("openai", "gpt-9")).toEqual([]);
    expect(how("groq", "openai/gpt-oss-120b")).toEqual([]);
    expect(how("openrouter", "qwen/qwen3-coder")).toEqual([]);
  });
});

describe("what it asks instead of guessing", () => {
  test("two entries that fit, and close names, closest first", () => {
    expect(asks("together", "some-lab/twin-1.5")).toEqual(["some-lab/twin-1.5", "some-lab/twin-1-5"]);
    expect(asks("groq", "qwen3-coder-v1")).toEqual(["qwen/qwen3-coder", "qwen/qwen3-coder-30b"]);
    expect(asks("groq", "llama-3.3-70b-versatile")).toEqual(["meta-llama/llama-3.3-70b-instruct"]);
    // Someone's own server can call anything gpt-9.
    expect(asks("openai-compatible", "gpt-9")).toEqual(["openai/gpt-9"]);
  });
  test("not another version, another maker or a name that isn't close", () => {
    expect(asks("anthropic", "claude-opus-5-6")).toEqual([]);
    expect(asks("anthropic", "claude-opus-5")).toEqual([]);
    expect(asks("anthropic", "gpt-9-pro")).toEqual([]);
    expect(asks("azure-openai", "our-prod-deployment")).toEqual([]);
  });
  test("nor an entry that left the list", () => {
    const list = [e("openai/gpt-9", 1, 5, { gone: 1 })];
    expect(matchModel("openai", "gpt-9", list)).toEqual({ hit: null, how: [], candidates: [] });
    expect(matchModel("openrouter", "openai/gpt-9", list).hit).toBeNull();
  });
});

describe("the boxes", () => {
  const price = { input: 4, output: 20, cache_read: 0.2, cache_write: 5 };
  const row = (more: Partial<PriceRow> = {}): PriceRow => ({ model: "m", group: "exact", match: { id: "a/m", price }, how: [], candidates: [], own: null, typed: null, choice: null, use: null, is_new: false, ...more });
  const none = row({ group: "none", match: null });

  test("a list price needs nothing and is saved as the match only", () => {
    expect(priceView(row())).toMatchObject({ state: { kind: "listed" }, needs_check: false, text: { input: "4", cache_write: "5" } });
    expect(toSave(row())).toEqual({ model: "m", match: "a/m" });
  });
  test("another input price becomes Custom, and the cache prices follow it; the same price again isn't Custom", () => {
    const text = typePrice(priceView(row()), "input", "2");
    expect(text).toEqual({ input: "2", output: "20", cache_read: "", cache_write: "" });
    expect(toSave(row(), { text })).toEqual({ model: "m", match: "a/m", price: { input: 2, output: 20 } });
    expect(priceView(row(), { text: { ...text, input: "4" } }).state.kind).toBe("listed");
  });
  test("reset and emptied boxes go back to the list price", () => {
    const typed = row({ typed: { input: 1, output: 2 } });
    expect(priceView(typed).state).toEqual({ kind: "custom", typed: { input: 1, output: 2 } });
    for (const text of ["list", { input: "", output: "", cache_read: "", cache_write: "" }] as PriceDraft["text"][]) {
      expect(priceView(typed, { text }).state.kind).toBe("listed");
      expect(toSave(typed, { text })).toEqual({ model: "m", match: "a/m", price: null });
    }
  });
  test("half a price, or a negative one, isn't sent and doesn't stop the save", () => {
    for (const t of [{ input: "1" }, { output: "1" }, { input: "-1", output: "2" }, { cache_read: "1" }]) {
      const text = { input: "", output: "", cache_read: "", cache_write: "", ...t };
      expect(priceView(none, { text })).toMatchObject({ state: { kind: "half" }, needs_check: true });
      expect(toSave(none, { text })).toEqual({ model: "m", match: null });
    }
  });
  test("a question stays one until it's answered, by picking, by None of these or by typing", () => {
    const q = row({ group: "confirm", match: null, candidates: [{ id: "a/x", price }] });
    expect(priceView(q)).toMatchObject({ state: { kind: "asking" }, needs_check: true });
    expect(toSave(q)).toEqual({ model: "m", match: null });
    expect(priceView(q, { picked: q.candidates[0] })).toMatchObject({ state: { kind: "listed" }, needs_check: false });
    expect(priceView(q, { picked: null, refused: ["a/x"] }).state.kind).toBe("none");
    expect(toSave(q, { picked: null, refused: ["a/x"] })).toEqual({ model: "m", match: null, refused: ["a/x"], price: null });
  });
  test("an entry that is gone is flagged until another price is typed", () => {
    const gone = row({ match: { id: "a/m", price, gone: 1 } });
    expect(priceView(gone).needs_check).toBe(true);
    expect(priceView({ ...gone, typed: { input: 1, output: 1 } }).needs_check).toBe(false);
  });
});

describe("a connector's prices", () => {
  const ends: (() => unknown)[] = [];
  afterEach(async () => {
    clearTenant();
    for (const end of ends.splice(0).reverse()) await end();
  });

  async function setup(type: string, models: string[], list = LIST) {
    const home = tempHome();
    const store = await TenantStore.open("shop", randomBytes(32));
    const s = { store, models, list: { on: true, at: 1 as number | null, error: null as string | null, models: list }, listed: 0, down: false };
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => (s.listed++, s.down ? new Response("no", { status: 401 }) : Response.json({ object: "list", data: s.models.map((id) => ({ id, object: "model" })) })) });
    ends.push(() => home.done(), () => store.close(), () => server.stop(true));
    const upper = [{ name: "instance", entries: { "guardrails.outbound_allow_private": { value: true }, "guardrails.outbound_allow_http": { value: true } } }];
    setTenant({ id: "shop", store, hostCredentials: false, main: { call: async (m: string) => (m === "prices.list" ? s.list : m === "policy.upper" ? upper : {}) } as never, emit() {}, setBusy() {}, metric() {} });
    await store.connectors.save({ id: "c", type, name: "C", base_url: `http://127.0.0.1:${server.port}`, api_key: ["k", "1"].join("-") } as never);
    await priceList(true);
    const rows = async () => Object.fromEntries((await checkPrices("c")).rows.map((r) => [r.model, r]));
    return {
      ...s,
      s,
      rows,
      /** What pressing Save sends, with some changes. */
      save: async (drafts: Record<string, PriceDraft> = {}, by = "Ann") => savePrices("c", (await checkPrices("c")).rows.map((r) => toSave(r, drafts[r.model])), by),
      price: async (model: string) => (await prices(store)).of(`c/${model}`),
      count: async () => (await pricesToCheck(await store.connectors.list(), await prices(store))).c,
      choice: async (model: string) => (await prices(store)).matches.get("c")!.choices[`c/${model}`],
      relist: async (list: ListedModel[]) => ((s.list = { ...s.list, models: list }), await priceList(true)),
      /** As if the models were listed long ago. */
      age: async (ms: number) => {
        const l = (await store.get<{ at: number; tried: number; seen: Record<string, number> }>("prices.models:c"))!;
        await store.set("prices.models:c", { ...l, at: l.at - ms, tried: l.tried - ms });
      },
      audits: async () => (await store.auditLog()).filter((a) => a.action === "prices.set"),
    };
  }
  const OPENAI = ["gpt-9", "gpt-9-2026-01-01", "gpt-9-turbo", "acme-tuned"];

  test("each model is in its group, with what runs on it", async () => {
    const t = await setup("openai", OPENAI);
    await t.store.setPolicy("tenant", "", "models.default", { value: "c/gpt-9" });
    await t.store.agents.saveAgent({ ...(await t.store.agents.agents())[0]!, id: "mine", model: "c/not-listed" });
    const r = await t.rows();
    expect(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.group]))).toEqual({ "gpt-9": "exact", "gpt-9-2026-01-01": "changed", "gpt-9-turbo": "confirm", "not-listed": "none", "acme-tuned": "none" });
    expect(r["gpt-9-turbo"]!.candidates.map((c) => c.id)).toEqual(["openai/gpt-9", "openai/gpt-9-mini"]);
    expect([r["gpt-9"]!.use, r["not-listed"]!.use, r["acme-tuned"]!.use]).toEqual(["default", "agent", null]);
    expect(await t.count()).toBe(3);
  });

  test("skipping keeps what was filled in and leaves the questions without a price", async () => {
    const t = await setup("openai", OPENAI);
    const before = await t.price("gpt-9-2026-01-01");
    expect(await t.save()).toEqual({ to_check: 2 });
    expect(await t.price("gpt-9-2026-01-01")).toEqual(before);
    expect(await t.price("gpt-9-turbo")).toBeNull();
    expect((await t.rows())["gpt-9-turbo"]!.group).toBe("confirm");
    expect(await t.choice("gpt-9-2026-01-01")).toMatchObject({ state: "accepted", id: "openai/gpt-9", how: ["Removed the date 2026-01-01"], by: "Ann", at: expect.any(Number) });
    expect(await t.choice("gpt-9-turbo")).toBeUndefined();
    expect(await t.audits()).toMatchObject([{ actor: "Ann", target: "c", detail: { accepted: 2 } }]);
    // Saving again changes nothing, so who and when stay, and nothing is audited.
    await t.save({}, "Bo");
    expect(await t.choice("gpt-9")).toMatchObject({ by: "Ann" });
    expect((await t.audits()).length).toBe(1);
  });

  test("an answer, and another entry from the list, are kept as picked by hand", async () => {
    const t = await setup("openai", OPENAI);
    const mini = (await priceEntries()).find((x) => x.id === "openai/gpt-9-mini")!;
    await t.save({ "gpt-9-turbo": { picked: mini }, "gpt-9": { picked: mini } });
    for (const m of ["gpt-9-turbo", "gpt-9"]) {
      expect(await t.choice(m)).toMatchObject({ state: "chosen", id: mini.id, by: "Ann" });
      expect((await t.price(m))!.input).toBe(0.2);
      expect((await t.rows())[m]).toMatchObject({ group: "changed", choice: { state: "chosen", by: "Ann" } });
    }
    expect((await t.audits())[0]!.detail).toMatchObject({ chosen: ["gpt-9 = openai/gpt-9-mini", "gpt-9-turbo = openai/gpt-9-mini"] });
  });

  test("an undone match stays undone when the list is refreshed, until somebody picks one", async () => {
    const t = await setup("anthropic", []);
    // claude-opus-5-5 is this connector's default, and one of the prices corev knows by itself.
    expect((await t.price("claude-opus-5-5"))!.input).toBe(4);
    await t.save({ "claude-opus-5-5": { picked: null, refused: ["anthropic/claude-opus-5.5"] } });
    for (let i = 0; i < 2; i++) {
      expect(await t.price("claude-opus-5-5")).toBeNull();
      expect((await t.rows())["claude-opus-5-5"]).toMatchObject({ group: "none", match: null, candidates: [], own: null });
      expect(await t.count()).toBe(1);
      await t.save();
      await t.relist([...LIST, e("anthropic/claude-opus-5-5")]);
    }
    expect(await t.choice("claude-opus-5-5")).toMatchObject({ state: "rejected", refused: ["anthropic/claude-opus-5.5"] });
    expect((await t.audits())[0]!.detail).toEqual({ undone: ["claude-opus-5-5"] });
    await t.save({ "claude-opus-5-5": { picked: LIST[0] } });
    expect(await t.choice("claude-opus-5-5")).toMatchObject({ state: "chosen", refused: [] });
    expect((await t.price("claude-opus-5-5"))!.input).toBe(4);
  });

  test("None of these isn't asked again", async () => {
    const t = await setup("openai", OPENAI);
    await t.save({ "gpt-9-turbo": { picked: null, refused: ["openai/gpt-9", "openai/gpt-9-mini"] } });
    expect((await t.rows())["gpt-9-turbo"]).toMatchObject({ group: "none", candidates: [] });
  });

  test("accepted matches follow the list; one that disappears keeps its last price and is flagged", async () => {
    const t = await setup("openai", ["gpt-9"]);
    await t.save();
    await t.relist(LIST.map((l) => (l.id === "openai/gpt-9" ? e(l.id, 3, 9) : l)));
    expect(await t.price("gpt-9")).toMatchObject({ input: 3, output: 9 });
    expect(await t.count()).toBe(0);
    await t.relist([e("openai/gpt-9", 3, 9, { gone: 5 }), e("openai/other-model")]);
    expect(await t.price("gpt-9")).toMatchObject({ input: 3, output: 9 });
    expect((await t.rows())["gpt-9"]).toMatchObject({ group: "changed", match: { id: "openai/gpt-9", gone: 5 } });
    expect(await t.count()).toBe(1);
    expect((await priceEntries()).map((x) => x.id)).toEqual(["openai/other-model"]);
    // It can be kept, but not picked for another model.
    await t.save();
    expect(await t.choice("gpt-9")).toMatchObject({ state: "accepted" });
    await savePrices("c", [{ model: "other", match: "openai/gpt-9" }, { model: "third", match: "no/such-entry" }], "Ann");
    for (const m of ["other", "third"]) expect(await t.choice(m)).toBeUndefined();
  });

  test("a new model later raises the count and is marked, without a price of its own", async () => {
    const t = await setup("openai", ["gpt-9"]);
    await t.save();
    expect(await t.count()).toBe(0);
    await Bun.sleep(5);
    t.s.models = ["gpt-9", "gpt-9-turbo"];
    await t.age(25 * 3_600_000);
    // Counting asks the connector again once a day, in the background.
    await t.count();
    for (let i = 0; i < 200 && (await t.count()) !== 1; i++) await Bun.sleep(10);
    expect(await t.count()).toBe(1);
    expect(t.s.listed).toBe(2);
    const r = await t.rows();
    expect([r["gpt-9"]!.is_new, r["gpt-9-turbo"]!.is_new, r["gpt-9-turbo"]!.group]).toEqual([false, true, "confirm"]);
    // Saving one model isn't a look at the rest; saving all is.
    await savePrices("c", [toSave(r["gpt-9"]!)], "Ann");
    expect((await t.rows())["gpt-9-turbo"]!.is_new).toBe(true);
    await t.save();
    expect((await t.rows())["gpt-9-turbo"]!.is_new).toBe(false);
  });

  test("a reseller's models are never among the exact ones", async () => {
    const t = await setup("groq", ["openai/gpt-oss-120b"]);
    expect(await checkPrices("c")).toMatchObject({ reseller: true, rows: [{ group: "changed", how: [], match: { id: "openai/gpt-oss-120b" } }] });
    await t.save();
    expect((await t.rows())["openai/gpt-oss-120b"]!.group).toBe("changed");
  });

  test("without the list, prices are typed by hand and earlier decisions are kept", async () => {
    const t = await setup("openai", ["gpt-9", "gpt-9-turbo"]);
    await t.save();
    t.s.list = { on: false, at: null, error: null, models: [] };
    await t.relist([]);
    expect(await t.count()).toBe(2);
    await t.save({ "gpt-9-turbo": { text: { input: "1", output: "2", cache_read: "", cache_write: "" } } });
    expect(await t.price("gpt-9-turbo")).toEqual({ input: 1, output: 2, cache_read: 1, cache_write: 1 });
    expect(await t.choice("gpt-9")).toMatchObject({ state: "accepted" });
    t.s.list.on = true;
    await t.relist(LIST);
    expect((await t.price("gpt-9"))!.input).toBe(1);
  });

  test("a connector that can't list its models still shows the ones corev knows", async () => {
    const t = await setup("openai", ["gpt-9"]);
    await t.rows();
    t.s.down = true;
    await t.age(2 * 3_600_000);
    const r = await checkPrices("c");
    expect(r.models_error).toBeTruthy();
    expect(r.rows.map((x) => x.model)).toEqual(["gpt-9"]);
  });

  test("local models are free: nothing to check", async () => {
    const t = await setup("ollama", ["qwen9"]);
    expect((await checkPrices("c")).rows).toEqual([]);
    expect(await t.count()).toBeUndefined();
  });

  test("what a finished run cost stays when its model's match is undone, changed or typed over", async () => {
    const t = await setup("openai", ["gpt-9"]);
    const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_tokens: 0, cache_write_tokens: 0 };
    const run = { node: "a", agent: "a", task: "review", state: "done", model: "c/gpt-9", effort: "high", languages: [], files: 1, lines: 1, usage, started: 1000, finished: 2000, tool_calls: 0, findings: 0 } as never as Parameters<typeof costOfRun>[0] & { cost_usd?: number | null };
    run.cost_usd = costOfRun(run, (await prices(t.store)).of);
    const h = new HistoryStore(t.store.orm);
    await h.record("r1", "acme/shop", [run as never], new Map(), new Map());
    const spent = async () => costOfSpend((await h.usageSince(0))[0]!, (await prices(t.store)).of);
    expect(await spent()).toEqual({ usd: 6, known: true });
    for (const d of [{ picked: null, refused: ["openai/gpt-9"] }, { picked: LIST[0] }, { text: { input: "100", output: "100", cache_read: "", cache_write: "" } }] as PriceDraft[]) {
      await t.save({ "gpt-9": d });
      expect(await spent()).toEqual({ usd: 6, known: true });
    }
  });
});

test("an entry that leaves the list is kept with its last price, and is itself again when it returns", async () => {
  const home = tempHome();
  const control = await ControlStore.open();
  const of = (id: string, p: string) => ({ id, pricing: { prompt: p, completion: p } });
  let data = [of("a/one", "0.000001"), of("a/two", "0.000002")];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ data }) });
  try {
    for (const k of ["guardrails.outbound_allow_private", "guardrails.outbound_allow_http"]) await control.setPolicy("instance", "", k, { value: true });
    let now = Date.UTC(2026, 11, 31);
    const src = new PriceSource(control, { url: `http://127.0.0.1:${server.port}/`, now: () => now, timeoutMs: 2000 });
    const next = async (d: typeof data) => ((data = d), (now += 3_600_000), Object.fromEntries((await src.refresh()).models.map((m) => [m.id, [m.price.input, m.gone ?? null]])));
    await src.get();
    expect(await next([of("a/two", "0.000003")])).toEqual({ "a/two": [3, null], "a/one": [1, now] });
    const left = now;
    expect(await next([of("a/two", "0.000003")])).toEqual({ "a/two": [3, null], "a/one": [1, left] });
    expect(await next([of("a/one", "0.000004")])).toEqual({ "a/one": [4, null], "a/two": [3, now] });
  } finally {
    server.stop(true);
    control.close();
    home.done();
  }
});
