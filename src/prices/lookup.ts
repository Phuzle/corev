import { isLocalConnector, presetFor } from "../connectors";
import { DEFAULT_PRICES, type Price } from "../engine/history";
import type { TenantStore } from "../store/tenant";
import { inWorker, tenant } from "../worker/context";
import { completePrice, type PriceChoice } from "../shared/prices";
import type { TypedPrice } from "../shared/connections";
import { asMatch, listedModel, matchPrice, type PriceMatch } from "./openrouter";
import type { PriceList } from "./source";

// What a model costs, for everything in a worker that shows or limits cost: the price someone typed for this
// workspace, else OpenRouter's for the entry it was matched to, else the ones corev knows (DEFAULT_PRICES).
// Local models are free. A match someone undid (src/prices/check.ts) leaves the model without a price.

const FREE: Price = { input: 0, output: 0, cache_read: 0, cache_write: 0 };

/** What was decided for a connector's models on Check prices, by "connector/model". */
export interface Matches {
  /** When somebody last saved the connector's prices. */
  checked: number | null;
  choices: Record<string, PriceChoice>;
}
export const matchesKey = (connector: string) => `prices.matches:${connector}`;

const NONE: PriceList = { on: false, at: null, error: null, models: [] };
let cached: { at: number; list: PriceList } | null = null;

/** The instance's price list, asked of main at most once a minute. */
export async function priceList(fresh = false): Promise<PriceList> {
  if (!inWorker()) return NONE;
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.list;
  const list = await tenant().main.call<PriceList>("prices.list", {}).catch((e) => {
    console.error("[prices]", (e as Error).message);
    return cached?.list ?? NONE;
  });
  cached = { at: Date.now(), list: Array.isArray(list?.models) ? list : NONE };
  return cached.list;
}

/** Someone pressed Refresh on the Connectors page. */
export async function refreshPrices(): Promise<PriceList> {
  const list = await tenant().main.call<PriceList>("prices.refresh", {});
  cached = { at: Date.now(), list };
  return list;
}

export interface ListPrice {
  price: Price;
  /** OpenRouter's entry; absent for a price corev knows by itself. */
  match?: Omit<PriceMatch, "price">;
}

export interface Prices {
  /** Null: unknown. */
  of(ref: string): Price | null;
  /** The price without what someone typed. */
  listed(ref: string): ListPrice | null;
  typed: Record<string, TypedPrice>;
  matches: Map<string, Matches>;
}

export async function prices(store: Pick<TenantStore, "get" | "connectors">): Promise<Prices> {
  const [typed, list, connectors] = await Promise.all([store.get<Record<string, TypedPrice>>("prices"), priceList(), store.connectors.list()]);
  const matches = new Map(await Promise.all(connectors.map(async (c) => [c.id, (await store.get<Matches>(matchesKey(c.id))) ?? { checked: null, choices: {} }] as const)));
  const byId = new Map(connectors.map((c) => [c.id, { preset: c.type, local: isLocalConnector(c as never) || presetFor(c as never).adapter === "mock" }]));
  const seen = new Map<string, ListPrice | null>();
  const find = (ref: string): ListPrice | null => {
    const model = ref.slice(ref.indexOf("/") + 1);
    const id = ref.slice(0, ref.indexOf("/"));
    const c = byId.get(id);
    if (c?.local || ref.startsWith("mock/")) return { price: FREE };
    const choice = matches.get(id)?.choices[ref];
    if (choice?.state === "rejected") return null;
    const kept = choice && listedModel(choice.id, list.models);
    const hit = !c ? null : choice ? (kept ? asMatch(kept, c.preset) : null) : matchPrice(c.preset, model, list.models);
    if (hit) {
      const { price, ...match } = hit;
      return { price, match };
    }
    const own = DEFAULT_PRICES[model];
    return own ? { price: own } : null;
  };
  const listed = (ref: string) => (seen.has(ref) ? seen.get(ref)! : (seen.set(ref, find(ref)), seen.get(ref)!));
  return {
    typed: typed ?? {},
    matches,
    listed,
    of: (ref) => (typed?.[ref] ? completePrice(typed[ref]!, listed(ref)?.price ?? null) : (listed(ref)?.price ?? null)),
  };
}

export const priceLookup = async (store: Pick<TenantStore, "get" | "connectors">) => (await prices(store)).of;
