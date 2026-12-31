import { isLocalConnector, isPresetId, listModels, type ConnectorConfig, type ModelInfo, presetFor } from "../connectors";
import { outboundFetch } from "../engine/models";
import { HttpError } from "../exec";
import { resolveAll } from "../policy/resolve";
import type { PriceListInfo, TypedPrice } from "../shared/connections";
import type { PriceCheck, PriceChoice, PriceEntry, PriceRow } from "../shared/prices";
import { policyLayers, tenant } from "../worker/context";
import { type Matches, matchesKey, priceList, type Prices, prices } from "./lookup";
import { ID, isReseller, listedModel, matchModel } from "./openrouter";
import type { PriceList } from "./source";

// Check prices: for each model of a connector, the list entry it uses, how that was found and what somebody
// decided about it. Nothing waits for an answer: a model nobody looked at uses the entry that fits for sure
// (src/prices/openrouter.ts), or has no price.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_MODELS = 5000;
const MAX_ID = 300;

/** The models a connector listed last, by "connector/model", and when each was first seen. */
interface Listing {
  at: number;
  tried: number;
  seen: Record<string, number>;
}
const listingKey = (connector: string) => `prices.models:${connector}`;

type Connector = Pick<ConnectorConfig, "id" | "type" | "extra" | "base_url">;

/** The model a connector runs on when none is named. */
export const modelOf = (c: Pick<ConnectorConfig, "type" | "extra">) => String(c.extra?.test_model || c.extra?.deployment || (isPresetId(c.type) && presetFor({ type: c.type }).default_model) || "");
const isFree = (c: Connector) => isLocalConnector(c as ConnectorConfig) || presetFor(c).adapter === "mock";
const current = (l: PriceList) => l.models.filter((m) => !m.gone);
export const listInfo = (l: PriceList): PriceListInfo => ({ on: l.on, at: l.at, error: l.error, models: current(l).length });

/** Asks the connector for its models, and remembers which ones it has. */
export async function connectorModels(c: ConnectorConfig): Promise<ModelInfo[]> {
  const values = Object.fromEntries(Object.entries(resolveAll(await policyLayers())).map(([k, v]) => [k, v.value]));
  const models = await listModels(c, { fetch: outboundFetch(values) });
  if (isFree(c)) return models;
  const { store } = tenant();
  const before = await store.get<Listing>(listingKey(c.id));
  const now = Date.now();
  const refs = models.filter((m) => m.id.length <= MAX_ID).slice(0, MAX_MODELS).map((m) => `${c.id}/${m.id}`);
  await store.set(listingKey(c.id), { at: now, tried: now, seen: Object.fromEntries(refs.map((r) => [r, before?.seen[r] ?? now])) } satisfies Listing);
  return models;
}

const relisting = new Set<string>();
/** Lists a connector's models again when the last time was a day ago, so new ones without a price are counted. */
async function relist(id: string, l: Listing) {
  const { store } = tenant();
  if (relisting.has(id) || Date.now() - l.at < DAY || Date.now() - l.tried < HOUR) return;
  relisting.add(id);
  try {
    await store.set(listingKey(id), { ...l, tried: Date.now() });
    const c = await store.connectors.get(id);
    if (c) await connectorModels(c);
  } catch (e) {
    console.error("[prices]", id, (e as Error).message);
  } finally {
    relisting.delete(id);
  }
}

/** The models runs use without naming them on the connector's page, by "connector/model". */
async function used(connectors: Connector[]): Promise<Map<string, NonNullable<PriceRow["use"]>>> {
  const out = new Map<string, NonNullable<PriceRow["use"]>>();
  const first = connectors[0];
  const ref = (m: string) => (m.includes("/") ? m : `${first?.id}/${m}`);
  for (const c of connectors) if (modelOf(c)) out.set(`${c.id}/${modelOf(c)}`, "connector");
  for (const a of await tenant().store.agents.agents()) if (a.model?.trim()) out.set(ref(a.model.trim()), "agent");
  const chosen = resolveAll(await policyLayers())["models.default"]?.value;
  const def = typeof chosen === "string" && chosen.trim() ? ref(chosen.trim()) : first && modelOf(first) ? `${first.id}/${modelOf(first)}` : null;
  if (def) out.set(def, "default");
  return out;
}

const refsOf = (id: string, l: Listing | undefined, p: Prices, use: Map<string, unknown>) => [...new Set([...use.keys(), ...Object.keys(p.typed), ...Object.keys(l?.seen ?? {})])].filter((r) => r.startsWith(`${id}/`));

/** A model whose runs show no cost, or that uses an entry the list no longer has. */
const toCheck = (p: Prices, ref: string) => !p.typed[ref] && (!p.listed(ref) || !!p.listed(ref)!.match?.gone);

/** How many prices somebody should look at, per connector. Local models are free. */
export async function pricesToCheck(connectors: Connector[], p: Prices): Promise<Record<string, number>> {
  const use = await used(connectors);
  const out: Record<string, number> = {};
  for (const c of connectors.filter((x) => !isFree(x))) {
    const l = await tenant().store.get<Listing>(listingKey(c.id));
    if (l) void relist(c.id, l);
    out[c.id] = refsOf(c.id, l, p, use).filter((r) => toCheck(p, r)).length;
  }
  return out;
}

const entry = ({ id, price, varies }: PriceEntry): PriceEntry => ({ id, price, ...(varies ? { varies } : {}) });

/** Everything the Check prices view shows for one connector. */
export async function checkPrices(id: string): Promise<PriceCheck> {
  const { store } = tenant();
  const connectors = await store.connectors.list();
  const c = await store.connectors.get(id);
  if (!c) throw new HttpError(404, `no connector "${id}"`);
  const reseller = isReseller(c.type);
  if (isFree(c)) return { list: listInfo(await priceList()), models_error: null, reseller, rows: [] };
  let models_error: string | null = null;
  if (Date.now() - ((await store.get<Listing>(listingKey(id)))?.at ?? 0) > HOUR) {
    await connectorModels(c).catch((e) => {
      models_error = (e as Error).message;
    });
  }
  const [list, p, use, listing] = [await priceList(), await prices(store), await used(connectors), await store.get<Listing>(listingKey(id))];
  const { checked, choices } = p.matches.get(id)!;
  const rows = refsOf(id, listing, p, use).map((ref): PriceRow => {
    const model = ref.slice(id.length + 1);
    const listed = p.listed(ref);
    const choice = choices[ref];
    const found = choice ? null : matchModel(c.type, model, list.models);
    const how = found?.how ?? (choice?.state === "accepted" ? choice.how : []);
    const match = listed?.match ? { ...entry({ ...listed.match, price: listed.price }), ...(listed.match.gone ? { gone: listed.match.gone } : {}) } : null;
    const own = listed && !listed.match ? listed.price : null;
    const typed = p.typed[ref] ?? null;
    const candidates = listed || typed ? [] : (found?.candidates ?? []).map(entry);
    // A lost or hand-picked entry is never hidden among the exact ones.
    const changed = how.length > 0 || choice?.state === "chosen" || !!match?.gone || reseller;
    return {
      model,
      group: match ? (changed ? "changed" : "exact") : candidates.length ? "confirm" : "none",
      match,
      how,
      candidates,
      own,
      typed,
      choice: choice ? { state: choice.state, by: choice.by, at: choice.at } : null,
      use: use.get(ref) ?? null,
      is_new: checked !== null && (listing?.seen[ref] ?? 0) > checked,
    };
  });
  return { list: listInfo(list), models_error, reseller, rows: rows.sort((a, b) => a.model.localeCompare(b.model)) };
}

/** The whole list, to pick an entry from. */
export const priceEntries = async (): Promise<PriceEntry[]> => current(await priceList()).map(entry);

function typedPrice(model: string, v: unknown): TypedPrice {
  const p = v as Record<string, unknown> | null | undefined;
  const n = (k: keyof TypedPrice) => {
    const x = p?.[k];
    if (typeof x !== "number" || !Number.isFinite(x) || x < 0) throw new HttpError(400, `${model}: the ${k.replace("_", " ")} price must be a number, 0 or more`);
    return x;
  };
  // Cache prices nobody typed follow the input price (completePrice): saved as 0, cached tokens would look free.
  return { input: n("input"), output: n("output"), ...(p?.cache_read != null ? { cache_read: n("cache_read") } : {}), ...(p?.cache_write != null ? { cache_write: n("cache_write") } : {}) };
}

/** Saves what somebody decided about a connector's models. What they left alone stays as it was. */
export async function savePrices(id: string, input: unknown, actor: string): Promise<{ to_check: number }> {
  const { store } = tenant();
  const c = (await store.connectors.list()).find((x) => x.id === id);
  if (!c) throw new HttpError(404, `no connector "${id}"`);
  if (!Array.isArray(input) || input.length > MAX_MODELS) throw new HttpError(400, `send up to ${MAX_MODELS} models`);
  const rows = input.map((r) => {
    if (typeof r?.model !== "string" || !r.model || r.model.length > MAX_ID) throw new HttpError(400, "name each model");
    const refused: string[] = Array.isArray(r.refused) ? r.refused.filter((x: unknown): x is string => typeof x === "string" && ID.test(x)).slice(0, 20) : [];
    return { ref: `${id}/${r.model}`, model: r.model as string, match: typeof r.match === "string" ? (r.match as string) : null, refused, price: r.price == null ? (r.price as null | undefined) : typedPrice(r.model, r.price) };
  });
  const { models } = await priceList();
  const listing = await store.get<Listing>(listingKey(id));
  const done = { accepted: 0, chosen: [] as string[], undone: [] as string[], typed: [] as (TypedPrice & { model: string })[], reset: [] as string[] };
  await store.orm.tx(async (db) => {
    const typed = { ...((await store.get<Record<string, TypedPrice>>("prices", db)) ?? {}) };
    const matches: Matches = (await store.get<Matches>(matchesKey(id), db)) ?? { checked: null, choices: {} };
    const at = Date.now();
    for (const r of rows) {
      const before = matches.choices[r.ref];
      const refused = [...new Set([...(before?.refused ?? []), ...r.refused])].filter((x) => x !== r.match).slice(-50);
      const who = { by: actor, at, refused };
      let next: PriceChoice | undefined;
      if (r.match === null) {
        if (r.refused.length) next = { state: "rejected", ...who };
      } else if (!before || before.state === "rejected" || before.id !== r.match) {
        const found = matchModel(c.type, r.model, models);
        const picked = listedModel(r.match, models);
        if (!before && found.hit?.id === r.match && !r.refused.length) next = { state: "accepted", id: r.match, how: found.how, ...who };
        // An entry the list doesn't have can't be picked; one it lost can only be kept.
        else if (picked && !picked.gone) next = { state: "chosen", id: r.match, ...who };
      }
      if (next) {
        matches.choices[r.ref] = next;
        if (next.state === "accepted") done.accepted++;
        else if (next.state === "chosen") done.chosen.push(`${r.model} = ${next.id}`);
        else done.undone.push(r.model);
      }
      if (r.price) {
        if (JSON.stringify(typed[r.ref]) !== JSON.stringify(r.price)) done.typed.push({ model: r.model, ...r.price });
        typed[r.ref] = r.price;
      } else if (r.price === null && typed[r.ref]) {
        delete typed[r.ref];
        done.reset.push(r.model);
      }
    }
    // Saving one model's price isn't a look at all of them: the new ones stay marked.
    const shown = new Set(rows.map((r) => r.ref));
    if (Object.keys(listing?.seen ?? {}).every((ref) => shown.has(ref))) matches.checked = at;
    await store.set("prices", typed, db);
    await store.set(matchesKey(id), matches, db);
  });
  const some = <T>(xs: T[]) => (xs.length ? xs.slice(0, 100) : undefined);
  const detail = { accepted: done.accepted || undefined, chosen: some(done.chosen), undone: some(done.undone), typed: some(done.typed), reset: some(done.reset) };
  if (Object.values(detail).some(Boolean)) await store.audit({ actor, action: "prices.set", target: id, detail });
  return { to_check: (await pricesToCheck(await store.connectors.list(), await prices(store)))[id] ?? 0 };
}

/** A removed connector's decisions go with it: another one with the same id starts with questions of its own. */
export async function forgetMatches(id: string) {
  await tenant().store.delete(matchesKey(id));
  await tenant().store.delete(listingKey(id));
}
