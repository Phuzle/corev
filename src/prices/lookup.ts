import { isLocalConnector, presetFor } from "../connectors";
import { DEFAULT_PRICES, type Price } from "../engine/history";
import type { TenantStore } from "../store/tenant";
import { inWorker, tenant } from "../worker/context";
import { matchPrice, type PriceMatch } from "./openrouter";
import type { PriceList } from "./source";

// What a model costs, for everything in a worker that shows or limits cost: the price someone typed for this
// workspace, else OpenRouter's, else the ones corev knows (DEFAULT_PRICES). Local models are free.

/** A price someone typed. Cache prices only when they typed those too. */
export type TypedPrice = Pick<Price, "input" | "output"> & Partial<Price>;

const FREE: Price = { input: 0, output: 0, cache_read: 0, cache_write: 0 };

/** Without typed cache prices: in the same proportion to input as the list's, else what input costs. Never free. */
export function completePrice(p: TypedPrice, listed: Price | null): Price {
  const scale = (c: number | undefined) => (listed && listed.input > 0 && c !== undefined ? Number(((c * p.input) / listed.input).toPrecision(10)) : p.input);
  return { input: p.input, output: p.output, cache_read: p.cache_read ?? scale(listed?.cache_read), cache_write: p.cache_write ?? scale(listed?.cache_write) };
}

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
}

export async function prices(store: Pick<TenantStore, "get" | "connectors">): Promise<Prices> {
  const [typed, list, connectors] = await Promise.all([store.get<Record<string, TypedPrice>>("prices"), priceList(), store.connectors.list()]);
  const byId = new Map(connectors.map((c) => [c.id, { preset: c.type, local: isLocalConnector(c as never) || presetFor(c as never).adapter === "mock" }]));
  const seen = new Map<string, ListPrice | null>();
  const find = (ref: string): ListPrice | null => {
    const model = ref.slice(ref.indexOf("/") + 1);
    const c = byId.get(ref.slice(0, ref.indexOf("/")));
    if (c?.local || ref.startsWith("mock/")) return { price: FREE };
    const hit = c ? matchPrice(c.preset, model, list.models) : null;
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
    listed,
    of: (ref) => (typed?.[ref] ? completePrice(typed[ref]!, listed(ref)?.price ?? null) : (listed(ref)?.price ?? null)),
  };
}

export const priceLookup = async (store: Pick<TenantStore, "get" | "connectors">) => (await prices(store)).of;
