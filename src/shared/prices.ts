// Check prices: which entry of OpenRouter's list each model of a connector uses, and its price.
// Shared by the worker (src/prices/) and the page.
import type { ModelPrice, PriceListInfo, TypedPrice } from "./connections";

/** Without typed cache prices: in the same proportion to input as the list's, else what input costs. Never free. */
export function completePrice(p: TypedPrice, listed: ModelPrice | null): ModelPrice {
  const scale = (c: number | undefined) => (listed && listed.input > 0 && c !== undefined ? Number(((c * p.input) / listed.input).toPrecision(10)) : p.input);
  return { input: p.input, output: p.output, cache_read: p.cache_read ?? scale(listed?.cache_read), cache_write: p.cache_write ?? scale(listed?.cache_write) };
}

/** One entry of the price list. */
export interface PriceEntry {
  id: string;
  price: ModelPrice;
  /** It costs more in some cases; `price` is the base price. */
  varies?: true;
}

/**
 * What was decided for a model. "accepted": corev's match, saved as it was. "chosen": picked by hand.
 * "rejected": undone, or none of the suggestions; corev doesn't match it again.
 */
export type PriceChoice = {
  by: string;
  at: number;
  /** Entries undone for this model, never suggested again. */
  refused: string[];
} & ({ state: "accepted"; id: string; how: string[] } | { state: "chosen"; id: string } | { state: "rejected" });

/** confirm: a question to answer. changed: found by changing the name, picked, or a reseller's. none: no entry. exact: the same name. */
export type PriceGroup = "confirm" | "changed" | "none" | "exact";

export interface PriceRow {
  model: string;
  group: PriceGroup;
  match: (PriceEntry & { gone?: number }) | null;
  /** How the match was found, one short phrase per change. */
  how: string[];
  candidates: PriceEntry[];
  /** A price corev knows by itself, when the list has none. */
  own: ModelPrice | null;
  typed: TypedPrice | null;
  choice: { state: PriceChoice["state"]; by: string; at: number } | null;
  /** Runs use it: as the workspace's default, by an agent's own setting, or as this connector's default. */
  use: "default" | "agent" | "connector" | null;
  /** The connector listed it after the last check. */
  is_new: boolean;
}

/** GET /api/w/:ws/connectors/:id/prices */
export interface PriceCheck {
  list: PriceListInfo;
  /** Why the connector's models couldn't be listed; `rows` are the ones known from before. */
  models_error: string | null;
  /** The provider sells others' models, so its prices may differ from the list's. */
  reseller: boolean;
  rows: PriceRow[];
}

/** One model in PUT /api/w/:ws/connectors/:id/prices. */
export interface PriceSave {
  model: string;
  /** The entry it uses. Null: none, and nothing changes unless `refused` says what was undone. */
  match: string | null;
  refused?: string[];
  /** Null: no typed price. Absent: as it was. */
  price?: TypedPrice | null;
}

// ---- the view's state: what the server sent, with what somebody changed here on top

export type PriceField = "input" | "output" | "cache_read" | "cache_write";
export type PriceText = Record<PriceField, string>;

/** Changes to one model that aren't saved yet. */
export interface PriceDraft {
  /** The entry picked by hand; null: undone, or none of the suggestions. Absent: as it was saved. */
  picked?: PriceEntry | null;
  refused?: string[];
  /** What the boxes hold; "list": the entry's own price again. Absent: as it was saved. */
  text?: PriceText | "list";
}

export type PriceState =
  | { kind: "asking" }
  | { kind: "listed"; price: ModelPrice }
  | { kind: "custom"; typed: TypedPrice }
  /** Input without output, or not a price: it can't be saved. */
  | { kind: "half" }
  | { kind: "none" };

export interface PriceView {
  match: PriceRow["match"];
  /** The price without what somebody typed. */
  base: ModelPrice | null;
  text: PriceText;
  state: PriceState;
  needs_check: boolean;
}

const FIELDS: PriceField[] = ["input", "output", "cache_read", "cache_write"];
const asText = (p: Partial<ModelPrice> | null): PriceText => {
  const t = (k: PriceField) => (p?.[k] === undefined ? "" : String(p[k]));
  return { input: t("input"), output: t("output"), cache_read: t("cache_read"), cache_write: t("cache_write") };
};

function stateOf(text: PriceText, base: ModelPrice | null, asking: boolean): PriceState {
  const filled = FIELDS.filter((k) => text[k].trim() !== "");
  if (!filled.length) return base ? { kind: "listed", price: base } : { kind: asking ? "asking" : "none" };
  if (filled.some((k) => !Number.isFinite(Number(text[k])) || Number(text[k]) < 0) || !filled.includes("input") || !filled.includes("output")) return { kind: "half" };
  const typed = Object.fromEntries(filled.map((k) => [k, Number(text[k])])) as unknown as TypedPrice;
  const full = completePrice(typed, base);
  return base && FIELDS.every((k) => full[k] === base[k]) ? { kind: "listed", price: base } : { kind: "custom", typed };
}

export function priceView(r: PriceRow, d: PriceDraft = {}): PriceView {
  const kept = d.picked === undefined;
  const match: PriceRow["match"] = kept ? r.match : d.picked!;
  const base = match?.price ?? (kept ? r.own : null);
  const text = d.text && d.text !== "list" ? d.text : asText(kept && !d.text && r.typed ? r.typed : base);
  const state = stateOf(text, base, r.group === "confirm" && kept);
  return { match, base, text, state, needs_check: state.kind === "listed" ? !!match?.gone : state.kind !== "custom" };
}

/** Types in one box. Cache prices that came from the list follow a new input price until somebody types them too. */
export function typePrice(v: PriceView, field: PriceField, value: string): PriceText {
  const follows = v.state.kind === "listed" && (field === "input" || field === "output");
  return { ...v.text, ...(follows ? { cache_read: "", cache_write: "" } : {}), [field]: value };
}

/** What an empty cache box costs. */
export function followedPrice(v: PriceView, field: "cache_read" | "cache_write"): string {
  const input = Number(v.text.input);
  if (!v.text.input.trim() || !Number.isFinite(input)) return "";
  return String(Number(completePrice({ input, output: 0 }, v.base)[field].toPrecision(4)));
}

/** What to send for one model. Half a price is left out, so it never stops the rest from being saved. */
export function toSave(r: PriceRow, d: PriceDraft = {}): PriceSave {
  const v = priceView(r, d);
  const out: PriceSave = { model: r.model, match: v.match?.id ?? null };
  if (d.refused?.length) out.refused = d.refused;
  if (v.state.kind === "custom") out.price = v.state.typed;
  else if (d.picked !== undefined || (d.text !== undefined && v.state.kind !== "half")) out.price = null;
  return out;
}
