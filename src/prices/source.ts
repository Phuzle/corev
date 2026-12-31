import { HttpError } from "../exec";
import { guardedFetch } from "../policy/outbound";
import { outboundFrom } from "../policy/outbound-fetch";
import { resolve } from "../policy/resolve";
import type { ControlStore } from "../store/control";
import { type ListedModel, PRICES_URL, readList } from "./openrouter";

// The price list, once for the whole instance. Main fetches it when a worker needs it and it's a day old,
// and keeps the last good copy in the control database. The request has no key and says nothing about
// this install or its models.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The list is about 1 MB. */
const MAX_BYTES = 10_000_000;
/** Entries kept after they left the list, for the models that use them. */
const MAX_GONE = 1000;
const KEY = "prices.list";
export const LIST_SETTING = "models.openrouter_prices";

interface Saved {
  tried: number;
  /** When `models` were fetched. */
  at: number | null;
  models: ListedModel[];
  error: string | null;
}

export interface PriceList {
  on: boolean;
  at: number | null;
  error: string | null;
  models: ListedModel[];
}

export interface PriceSourceOptions {
  /** $COREV_PRICES_URL: another address that answers like OpenRouter's, or "off". */
  url?: string;
  timeoutMs?: number;
  now?: () => number;
}

/** The new list, and the entries it no longer has with their last price. */
function withGone(now: ListedModel[], before: ListedModel[], at: number): ListedModel[] {
  const listed = new Set(now.map((m) => m.id));
  const gone = before.filter((m) => !listed.has(m.id)).map((m) => ({ ...m, gone: m.gone ?? at }));
  return [...now, ...gone.sort((a, b) => b.gone - a.gone).slice(0, MAX_GONE)];
}

export class PriceSource {
  private asking: Promise<void> | null = null;
  private url: string;

  constructor(private control: ControlStore, private o: PriceSourceOptions = {}) {
    this.url = o.url ?? (process.env.COREV_PRICES_URL?.trim() || PRICES_URL);
  }

  private now = () => this.o.now?.() ?? Date.now();
  private async layers() {
    return [{ name: "instance" as const, entries: await this.control.policyLayer("instance") }];
  }
  private async on() {
    return this.url !== "off" && resolve<boolean>(await this.layers(), LIST_SETTING).value !== false;
  }
  private async saved(): Promise<Saved> {
    return (await this.control.getSetting<Saved>(KEY)) ?? { tried: 0, at: null, models: [], error: null };
  }

  /** The list as it is now. A list that is a day old is fetched again meanwhile; only the very first one is waited for. */
  async get(): Promise<PriceList> {
    if (!(await this.on())) return { on: false, at: null, error: null, models: [] };
    let s = await this.saved();
    const age = this.now() - (s.at ?? 0);
    if (age > DAY && this.now() - s.tried > HOUR) {
      const asked = this.ask();
      if (!s.at) {
        await asked;
        s = await this.saved();
      }
    }
    return { on: true, at: s.at, error: s.error, models: s.models };
  }

  /** Someone pressed Refresh. */
  async refresh(): Promise<PriceList> {
    if (!(await this.on())) throw new HttpError(409, "the price list is turned off for this corev");
    // Many people pressing it are one request a minute.
    if (this.now() - (await this.saved()).tried > 60_000) await this.ask();
    return this.get();
  }

  private ask(): Promise<void> {
    return (this.asking ??= this.fetch()
      .catch((e) => console.error("[prices]", (e as Error).message))
      .finally(() => (this.asking = null)));
  }

  private async fetch() {
    const before = await this.saved();
    const tried = this.now();
    // Other servers on the same database leave it to this one.
    await this.control.setSetting(KEY, { ...before, tried });
    let next: Saved;
    try {
      next = { tried, at: tried, models: withGone(readList(await this.read()), before.models, tried), error: null };
    } catch (e) {
      next = { ...before, tried, error: (e as Error).message };
    }
    await this.control.setSetting(KEY, next);
  }

  private async read(): Promise<unknown> {
    const signal = AbortSignal.timeout(this.o.timeoutMs ?? 10_000);
    let text = "";
    try {
      // Bun would send its own version as the user agent.
      const res = await guardedFetch((i, init) => fetch(i, init), outboundFrom(await this.layers()))(this.url, { headers: { accept: "application/json", "user-agent": "corev" }, signal });
      if (!res.ok) throw new HttpError(502, `it answered ${res.status}`);
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const c of res.body ?? []) {
        size += c.length;
        if (size > MAX_BYTES) throw new HttpError(502, "the answer is too large");
        chunks.push(c);
      }
      text = Buffer.concat(chunks).toString("utf8");
    } catch (e) {
      throw e instanceof HttpError ? e : new Error("no answer");
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("the answer isn't a price list");
    }
  }
}
