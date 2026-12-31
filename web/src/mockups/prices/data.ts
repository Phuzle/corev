// Made-up price lists for the "Check prices" step. USD per 1M tokens.
export interface Price {
  in: string;
  out: string;
  cacheRead: string;
  cacheWrite: string;
}
export type PriceField = keyof Price;

export interface ListModel extends Price {
  id: string;
  /** A second price the list has, which corev doesn't use yet. */
  higher?: string;
}

/** How the match was found: one short phrase per change. */
export interface PriceRow {
  /** The model id the connector lists. */
  id: string;
  group: "confirm" | "changed" | "none" | "exact";
  match?: string;
  steps?: string[];
  candidates?: string[];
  /** Reseller whose own price may differ from the list. */
  reseller?: string;
  isDefault?: boolean;
  inUse?: boolean;
  /** Listed by the connector after the last check. */
  isNew?: boolean;
  /** Its match is no longer on the list; the last price is kept. */
  gone?: boolean;
}

const p = (id: string, i: string, o: string, cacheRead = "", cacheWrite = "", higher?: string): ListModel => ({ id, in: i, out: o, cacheRead, cacheWrite, higher });

export const priceList: ListModel[] = [
  p("anthropic/claude-opus-5.5", "5", "25", "0.5", "6.25"),
  p("anthropic/claude-sonnet-5.5", "3", "15", "0.3", "3.75", "Prompts over 200k tokens cost more: $6 in, $22.50 out."),
  p("anthropic/claude-sonnet-5.5-batch", "1.5", "7.5"),
  p("anthropic/claude-haiku-5.5", "1", "5", "0.1", "1.25"),
  p("openai/gpt-5.1", "1.25", "10", "0.125"),
  p("openai/gpt-oss-120b", "0.1", "0.5"),
  p("google/gemini-3-pro", "2", "12", "0.2", "", "Prompts over 200k tokens cost more: $4 in, $18 out."),
  p("deepseek/deepseek-v3.2", "0.28", "0.42", "0.028", "", "Cheaper at night: half price from 16:30 to 00:30 UTC."),
  p("meta-llama/llama-3.3-70b-instruct", "0.12", "0.3"),
  p("mistralai/mistral-large-3", "2", "6"),
  p("qwen/qwen3-coder", "0.22", "0.95"),
  p("qwen/qwen3-coder-30b", "0.06", "0.25"),
  p("x-ai/grok-code-fast", "0.2", "1.5", "0.02"),
];

export const bedrockRows: PriceRow[] = [
  { id: "claude-sonnet-5-5", group: "confirm", candidates: ["anthropic/claude-sonnet-5.5", "anthropic/claude-sonnet-5.5-batch"], isDefault: true },
  { id: "qwen3-coder-v1", group: "confirm", candidates: ["qwen/qwen3-coder", "qwen/qwen3-coder-30b"] },
  { id: "us.anthropic.claude-opus-5-5-20251001", group: "changed", match: "anthropic/claude-opus-5.5", steps: ["Removed the us.anthropic. prefix", "Removed the date 20251001", "Changed 5-5 to 5.5"], inUse: true },
  { id: "claude-haiku-5-5", group: "changed", match: "anthropic/claude-haiku-5.5", steps: ["Changed 5-5 to 5.5"], inUse: true },
  { id: "acme-review-tuned-v2", group: "none", inUse: true },
  { id: "deepseek/deepseek-v3.2", group: "exact", match: "deepseek/deepseek-v3.2" },
  { id: "openai/gpt-oss-120b", group: "exact", match: "openai/gpt-oss-120b" },
  { id: "mistralai/mistral-large-3", group: "exact", match: "mistralai/mistral-large-3" },
];

export const groqRows: PriceRow[] = [
  { id: "openai/gpt-oss-120b", group: "changed", match: "openai/gpt-oss-120b", reseller: "Groq", isDefault: true },
  { id: "llama-3.3-70b-versatile", group: "changed", match: "meta-llama/llama-3.3-70b-instruct", steps: ["Changed versatile to instruct"], reseller: "Groq", inUse: true },
  { id: "deepseek/deepseek-v3.2", group: "changed", match: "deepseek/deepseek-v3.2", reseller: "Groq" },
];

export const OPENROUTER_COUNT = 474;
const makers = ["anthropic/claude", "openai/gpt", "google/gemini", "mistralai/mistral", "qwen/qwen", "meta-llama/llama", "deepseek/deepseek", "x-ai/grok"];
/** The real models first, then filler ids, so the count and the search feel right. */
export const openrouterRows: PriceRow[] = [
  ...priceList.map((m, i): PriceRow => ({ id: m.id, match: m.id, group: "exact", isDefault: i === 0, inUse: i === 1 })),
  ...Array.from({ length: OPENROUTER_COUNT - priceList.length }, (_, i): PriceRow => {
    const id = `${makers[i % makers.length]}-example-${i + 1}`;
    return { id, match: id, group: "exact" };
  }),
];

/** The same connector some weeks later. */
export const laterRows: PriceRow[] = [
  { id: "claude-sonnet-5-5", group: "changed", match: "anthropic/claude-sonnet-5.5", steps: ["You picked this match"], isDefault: true },
  { id: "us.anthropic.claude-opus-5-5-20251001", group: "changed", match: "anthropic/claude-opus-5.5", steps: ["You picked this match"], inUse: true, gone: true },
  { id: "x-ai/grok-code-fast-1", group: "confirm", candidates: ["x-ai/grok-code-fast"], isNew: true },
  { id: "acme-review-tuned-v3", group: "none", isNew: true },
  { id: "deepseek/deepseek-v3.2", group: "exact", match: "deepseek/deepseek-v3.2" },
];

/** The three connectors with a prepared list, or simple matches for any other one's models. */
export function rowsForPreset(preset: string, models: string[] = []): PriceRow[] {
  if (preset === "OpenRouter") return openrouterRows;
  if (preset === "Groq") return groqRows;
  if (preset === "AWS Bedrock") return bedrockRows;
  return models.map((id, i): PriceRow => {
    const dotted = id.replace(/(\d)-(\d)$/, "$1.$2");
    const match = priceList.find((m) => m.id === id || m.id.endsWith(`/${dotted}`))?.id;
    if (!match) return { id, group: "none", isDefault: i === 0 };
    if (match === id) return { id, group: "exact", match, isDefault: i === 0 };
    const changed = dotted !== id ? [`Changed ${id.slice(-3)} to ${dotted.slice(-3)}`] : [];
    return { id, group: "changed", match, steps: changed.length ? changed : [`Added the ${match.split("/")[0]}/ prefix`], isDefault: i === 0 };
  });
}
export const listModel = (id?: string): ListModel | undefined => priceList.find((m) => m.id === id) ?? (id?.includes("-example-") ? p(id, "0.2", "0.8") : undefined);
/** What a connector's card says before anybody has checked: questions, empty prices and lost matches. */
export const toCheck = (rows: PriceRow[]) => rows.filter((r) => r.group === "confirm" || r.group === "none" || r.gone).length;
