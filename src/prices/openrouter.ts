import type { Price } from "../engine/history";
import type { PresetId } from "../connectors";

// OpenRouter's public price list, read and matched to the models of any connector. It is someone else's
// data, so everything is checked, and a model that could mean two entries gets no price: a wrong price is
// worse than none.

export const PRICES_URL = "https://openrouter.ai/api/v1/models";

export interface ListedModel {
  id: string;
  price: Price;
  /** It costs more in some cases (long prompts, times of day); `price` is the base price. */
  varies?: true;
}

const ID = /^~?[\w.-]{1,80}\/[\w.:+-]{1,160}$/;

/** USD per token, as OpenRouter writes it, to USD per million tokens. Null: not a price (-1 is "it varies"). */
function perMillion(v: unknown): number | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  if (v === "") return null;
  const n = Number(v);
  // More than $100,000 per million isn't a price.
  if (!Number.isFinite(n) || n < 0 || n > 0.1) return null;
  return Number((n * 1e6).toPrecision(10));
}

/** What corev keeps of the list. Throws when the reply isn't one. */
export function readList(reply: unknown): ListedModel[] {
  const data = (reply as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) throw new Error("the answer isn't a price list");
  const out = new Map<string, ListedModel>();
  for (const m of data.slice(0, 5000) as { id?: unknown; pricing?: Record<string, unknown> }[]) {
    const p = m?.pricing;
    if (typeof m?.id !== "string" || !ID.test(m.id) || !p || typeof p !== "object") continue;
    const input = perMillion(p.prompt);
    const output = perMillion(p.completion);
    if (input === null || output === null) continue;
    const price = { input, output, cache_read: perMillion(p.input_cache_read) ?? input, cache_write: perMillion(p.input_cache_write) ?? input };
    out.set(m.id, { id: m.id, price, ...(Array.isArray(p.overrides) && p.overrides.length ? { varies: true as const } : {}) });
  }
  if (!out.size) throw new Error("the answer has no prices in it");
  return [...out.values()];
}

/** OpenRouter's name for the maker of a preset's models. */
const MAKER: Partial<Record<PresetId, string>> = { anthropic: "anthropic", bedrock: "anthropic", vertex: "anthropic", openai: "openai", "azure-openai": "openai", gemini: "google", mistral: "mistralai", xai: "x-ai", deepseek: "deepseek" };
/** They sell others' models at their own prices. */
const RESELLERS = new Set<string>(["groq", "together", "fireworks", "cerebras"]);

const same = (name: string) => name.toLowerCase().replaceAll(".", "-");
const undated = (name: string) => name.replace(/[-@](?:20\d{6}|20\d\d-\d\d-\d\d)$/, "");

export interface PriceMatch {
  id: string;
  price: Price;
  varies?: true;
  /** The connector sells it at a price of its own, which may differ. */
  reseller?: true;
}

/** The list's entry for a connector's model, or null when none, or more than one, fits. */
export function matchPrice(preset: string, model: string, list: ListedModel[]): PriceMatch | null {
  if (preset === "openrouter") return list.find((m) => m.id === model) ?? null;
  const maker = MAKER[preset as PresetId];
  const reseller = RESELLERS.has(preset);
  if (!maker && !reseller) return null;
  let name = model;
  if (preset === "bedrock") name = name.replace(/^(?:[a-z]{2,6}(?:-[a-z]+)?\.)?anthropic\./, "").replace(/-v\d+(?::\d+)?$/, "");
  if (preset === "gemini") name = name.replace(/^models\//, "");
  if (preset === "fireworks") name = name.replace(/^accounts\/[\w-]+\/models\//, "");
  const entries = list
    .filter((m) => !/:(?:batch|tee|free)$/.test(m.id) && !m.id.startsWith("~"))
    .map((m) => ({ m, maker: m.id.slice(0, m.id.indexOf("/")), name: same(m.id.slice(m.id.indexOf("/") + 1)) }))
    .filter((e) => !maker || e.maker === maker);
  // A reseller's model may name its maker too (openai/gpt-oss-120b).
  const slash = reseller ? name.indexOf("/") : -1;
  const from = slash > 0 ? name.slice(0, slash).toLowerCase() : null;
  const find = (n: string) => entries.filter((e) => e.name === same(slash > 0 ? n.slice(slash + 1) : n) && (!from || e.maker === from));
  for (const n of new Set([name, undated(name)])) {
    const hits = find(n);
    if (hits.length > 1) return null;
    if (hits[0]) return { ...hits[0].m, ...(reseller ? { reseller: true as const } : {}) };
  }
  return null;
}
