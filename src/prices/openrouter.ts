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
  /** When it was no longer on the list; `price` is the last one it had. Only models that already use it still get it. */
  gone?: number;
}

export const ID = /^~?[\w.-]{1,80}\/[\w.:+-]{1,160}$/;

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
const DATE = /[-@](20\d{6}|20\d\d-\d\d-\d\d)$/;
const undated = (name: string) => name.replace(DATE, "");
const NUMBER = /^\d+$/;

export interface PriceMatch {
  id: string;
  price: Price;
  varies?: true;
  /** The connector sells it at a price of its own, which may differ. */
  reseller?: true;
  /** No longer on the list: this is the last price it had. */
  gone?: number;
}

export interface ModelMatch {
  /** The one entry that fits. */
  hit: PriceMatch | null;
  /** What was changed in the name to find it, in plain words. Empty: nothing. */
  how: string[];
  /** Entries to ask about when it could be more than one, or only something close: closest first. */
  candidates: ListedModel[];
}

interface Entry {
  m: ListedModel;
  maker: string;
  /** Without the maker. */
  raw: string;
  name: string;
  tokens: string[];
}

interface Index {
  byId: Map<string, ListedModel>;
  entries: Entry[];
}

/** A connector can have hundreds of models, each looked up in the same list. */
const indexes = new WeakMap<ListedModel[], Index>();
function indexOf(list: ListedModel[]): Index {
  const known = indexes.get(list);
  if (known) return known;
  const entries = list
    .filter((m) => !m.gone && !/:(?:batch|tee|free)$/.test(m.id) && !m.id.startsWith("~"))
    .map((m) => {
      const slash = m.id.indexOf("/");
      const raw = m.id.slice(slash + 1);
      return { m, maker: m.id.slice(0, slash), raw, name: same(raw), tokens: same(raw).split("-") };
    });
  const index = { byId: new Map(list.map((m) => [m.id, m])), entries };
  indexes.set(list, index);
  return index;
}

/** An entry by its id, also one that left the list. */
export const listedModel = (id: string, list: ListedModel[]) => indexOf(list).byId.get(id);

export const isReseller = (preset: string) => RESELLERS.has(preset);

export function asMatch(m: ListedModel, preset: string): PriceMatch {
  return { ...m, ...(isReseller(preset) ? { reseller: true as const } : {}) };
}

/** "5-5 to 5.5": the parts of two names that differ only in dots and dashes. */
function respelled(from: string, to: string): string[] {
  const out: string[] = [];
  const part = (s: string, i: number) => /[a-z0-9]/i.test(s[i] ?? "");
  for (let i = 0; i < from.length; i++) {
    if (part(from, i) || from[i] === to[i]) continue;
    let start = i;
    while (start > 0 && part(from, start - 1)) start--;
    let end = i + 1;
    while (end < from.length && (part(from, end) || from[end] !== to[end])) end++;
    out.push(`Changed ${from.slice(start, end)} to ${to.slice(start, end)}`);
    i = end;
  }
  return out;
}

/** How far apart two names are, in parts at their end; null when they aren't close. */
function distance(a: string[], b: string[]): number | null {
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared++;
  const apart = a.length + b.length - 2 * shared;
  if (shared < 2 || apart > 2) return null;
  // Another version number is another model, with a price of its own.
  const [x, y] = [NUMBER.test(a[shared] ?? ""), NUMBER.test(b[shared] ?? "")];
  if ((x && y) || ((x || y) && NUMBER.test(a[shared - 1]!))) return null;
  return apart;
}

/** The list's entry for a connector's model, how it was found, and what to ask when that isn't certain. */
export function matchModel(preset: string, model: string, list: ListedModel[]): ModelMatch {
  const { byId, entries: all } = indexOf(list);
  const how: string[] = [];
  let name = model;
  const cut = (re: RegExp, note: (cut: string) => string) => {
    const found = name.match(re)?.[0];
    if (!found) return;
    name = name.replace(re, "");
    how.push(note(found));
  };
  const own = preset === "openrouter" ? byId.get(model) : undefined;
  if (own && !own.gone) return { hit: asMatch(own, preset), how, candidates: [] };
  if (preset === "bedrock") {
    cut(/^(?:[a-z]{2,6}(?:-[a-z]+)?\.)?anthropic\./, (x) => `Removed the ${x} prefix`);
    cut(/-v\d+(?::\d+)?$/, (x) => `Removed the version ${x.slice(1)}`);
  }
  if (preset === "gemini") cut(/^models\//, (x) => `Removed the ${x} prefix`);
  if (preset === "fireworks") cut(/^accounts\/[\w-]+\/models\//, (x) => `Removed the ${x} prefix`);

  const maker = MAKER[preset as PresetId];
  // A model from anyone else may name its maker (openai/gpt-oss-120b).
  const slash = maker ? -1 : name.indexOf("/");
  const from = maker ?? (slash > 0 ? name.slice(0, slash).toLowerCase() : null);
  name = name.slice(slash + 1);
  const entries = from ? all.filter((e) => e.maker === from) : all;
  const date = name.match(DATE)?.[1];
  if (preset !== "openrouter")
    for (const n of new Set([name, undated(name)])) {
      const hits = entries.filter((e) => e.name === same(n));
      // On anyone's own server, a known name can still be something else: ask.
      if (hits.length > 1 || (hits[0] && !maker && !isReseller(preset))) return { hit: null, how: [], candidates: hits.slice(0, 4).map((e) => e.m) };
      const hit = hits[0];
      if (!hit) continue;
      if (n !== name) how.push(`Removed the date ${date}`);
      how.push(...respelled(n, hit.raw));
      if (n !== n.toLowerCase() && hit.raw === hit.raw.toLowerCase()) how.push("Changed capitals to small letters");
      if (!from) how.push(`Added the ${hit.maker}/ prefix`);
      return { hit: asMatch(hit.m, preset), how, candidates: [] };
    }
  const tokens = same(undated(name)).split("-");
  const close = entries
    .flatMap((e) => {
      const d = distance(tokens, e.tokens);
      return d === null ? [] : [{ m: e.m, d }];
    })
    .sort((a, b) => a.d - b.d || a.m.id.localeCompare(b.m.id));
  return { hit: null, how: [], candidates: close.slice(0, 4).map((c) => c.m) };
}

/** The list's entry for a connector's model, or null when none, or more than one, fits. */
export const matchPrice = (preset: string, model: string, list: ListedModel[]) => matchModel(preset, model, list).hit;
