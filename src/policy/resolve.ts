import { HttpError } from "../exec";
import { SETTINGS, type SettingDef } from "./registry";

// Policies resolve through layers, highest first:
//   instance → tenant (workspace / organization) → team → repo → run
// At each layer an admin sets a value as a default (lower layers may change it)
// or locks it (lower layers can't). How values from different layers combine
// depends on the setting: see `merge` in registry.ts.

export const LAYERS = ["instance", "tenant", "team", "repo", "run"] as const;
export type LayerName = (typeof LAYERS)[number];

export interface PolicyEntry {
  value: unknown;
  locked?: boolean;
  /** Who set it (user or "flag:--workers"), for the "locked by" tooltip. */
  by?: string;
}

export interface Layer {
  name: LayerName;
  /** e.g. the team or repo it applies to; "" for instance/tenant/run. */
  scope?: string;
  entries: Record<string, PolicyEntry>;
}

export interface Resolved<T = unknown> {
  value: T;
  /** The layer whose value won ("default" when no layer set it). */
  source: LayerName | "default";
  /** Set when a layer locked it: lower layers' values were ignored. */
  locked_by?: { layer: LayerName; scope?: string; by?: string };
}

/** Resolves one setting. Layers must be ordered highest first. */
export function resolve<T = unknown>(layers: Layer[], key: string): Resolved<T> {
  const def = SETTINGS[key];
  if (!def) throw new Error(`unknown setting ${key}`);
  // union/append build on the default; override/min/max start from the first layer that sets a value.
  const accumulates = def.merge === "union" || def.merge === "append";
  let value: unknown = def.default;
  let source: Resolved["source"] = "default";
  let lockedBy: Resolved["locked_by"];
  for (const layer of layers) {
    const e = layer.entries[key];
    if (!e) continue;
    const v = coerce(def, e.value);
    value = source === "default" && !accumulates ? v : combine(def, value, v);
    source = layer.name;
    if (e.locked) {
      lockedBy = { layer: layer.name, scope: layer.scope || undefined, by: e.by };
      break;
    }
  }
  return { value: value as T, source, ...(lockedBy ? { locked_by: lockedBy } : {}) };
}

export function resolveAll(layers: Layer[]): Record<string, Resolved> {
  return Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, resolve(layers, k)]));
}

function combine(def: SettingDef, upper: unknown, lower: unknown): unknown {
  switch (def.merge) {
    case "override":
      return lower;
    case "union":
      return [...new Set([...(upper as unknown[]), ...(lower as unknown[])])];
    case "append":
      return [upper, lower].filter((s) => typeof s === "string" && s.trim()).join("\n\n");
    case "min":
      return ordered(def, upper) <= ordered(def, lower) ? upper : lower;
    case "max":
      return ordered(def, upper) >= ordered(def, lower) ? upper : lower;
  }
}

/** Numbers compare as numbers; enums by their position (e.g. effort low < max). */
function ordered(def: SettingDef, v: unknown): number {
  if (def.type === "enum") return def.options!.indexOf(v as string);
  return v === null ? Infinity : Number(v);
}

/** Validates a value for a setting, throwing a 400 with a clear message. */
export function coerce(def: SettingDef, v: unknown): unknown {
  const bad = (why: string) => new HttpError(400, `${def.key}: ${why}`);
  switch (def.type) {
    case "boolean":
      if (typeof v !== "boolean") throw bad("expected true or false");
      return v;
    case "number": {
      if (v === null && def.nullable) return null;
      const n = Number(v);
      if (!Number.isFinite(n)) throw bad("expected a number");
      if (def.min !== undefined && n < def.min) throw bad(`must be at least ${def.min}`);
      if (def.max !== undefined && n > def.max) throw bad(`must be at most ${def.max}`);
      return def.integer ? Math.round(n) : n;
    }
    case "string":
      if (typeof v !== "string") throw bad("expected text");
      if (v.length > 20_000) throw bad("too long");
      return v;
    case "enum":
      if (!def.options!.includes(v as string)) throw bad(`expected one of ${def.options!.join(", ")}`);
      return v;
    case "string[]":
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw bad("expected a list of text");
      return [...new Set(v.map((x: string) => x.trim()).filter(Boolean))];
  }
}

/**
 * Checks that `layer` may set `key`: the setting must allow the layer, and no
 * higher layer may have locked it. Returns the coerced value.
 */
export function checkWrite(higher: Layer[], layer: LayerName, key: string, value: unknown): unknown {
  const def = SETTINGS[key];
  if (!def) throw new HttpError(400, `unknown setting ${key}`);
  if (!def.layers.includes(layer)) throw new HttpError(400, `${key} can't be set per ${layer}`);
  const r = resolve(higher, key);
  if (r.locked_by) throw new HttpError(403, `${key} is locked at the ${r.locked_by.layer} level${r.locked_by.by ? ` by ${r.locked_by.by}` : ""}`);
  return coerce(def, value);
}
