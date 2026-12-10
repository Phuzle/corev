// A small JSON Schema validator for tool inputs and structured replies. It covers the subset
// tool schemas use: type (incl. arrays of types and `nullable`), enum, const, properties,
// required, additionalProperties, items, min/max (Items, Length, imum), exclusive bounds,
// pattern, anyOf / oneOf / allOf / not, and local `$ref` into `$defs` / `definitions`.
// Unknown keywords (format, description, ...) are ignored.

import type { JsonSchema } from "./types";

type S = Record<string, unknown>;

const isObj = (v: unknown): v is S => typeof v === "object" && v !== null && !Array.isArray(v);

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function matchesType(v: unknown, t: string): boolean {
  const actual = typeOf(v);
  if (t === "number") return actual === "number" || actual === "integer";
  return actual === t;
}

function resolveRef(ref: string, root: S): S | undefined {
  if (!ref.startsWith("#/")) return undefined;
  let node: unknown = root;
  for (const raw of ref.slice(2).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isObj(node)) return undefined;
    node = node[key];
  }
  return isObj(node) ? node : undefined;
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function at(path: string, key: string | number): string {
  return typeof key === "number" ? `${path}[${key}]` : path ? `${path}.${key}` : key;
}

function check(schema: unknown, v: unknown, path: string, root: S, errors: string[], depth: number): void {
  if (schema === true || schema === undefined) return;
  if (schema === false) {
    errors.push(`${path || "value"}: not allowed`);
    return;
  }
  if (!isObj(schema) || depth > 64) return;
  const label = path || "value";

  if (typeof schema.$ref === "string") {
    const target = resolveRef(schema.$ref, root);
    if (target) check(target, v, path, root, errors, depth + 1);
    return;
  }

  let types: string[] | undefined;
  if (typeof schema.type === "string") types = [schema.type];
  else if (Array.isArray(schema.type)) types = schema.type.filter((t): t is string => typeof t === "string");
  if (types && schema.nullable === true && !types.includes("null")) types = [...types, "null"];
  if (types && !types.some((t) => matchesType(v, t))) {
    errors.push(`${label}: expected ${types.join(" or ")}, got ${typeOf(v)}`);
    return;
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((e) => equal(e, v))) {
    errors.push(`${label}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(", ")}`);
  }
  if ("const" in schema && !equal(schema.const, v)) errors.push(`${label}: must equal ${JSON.stringify(schema.const)}`);

  if (typeof v === "string") {
    if (typeof schema.minLength === "number" && v.length < schema.minLength) errors.push(`${label}: shorter than ${schema.minLength}`);
    if (typeof schema.maxLength === "number" && v.length > schema.maxLength) errors.push(`${label}: longer than ${schema.maxLength}`);
    if (typeof schema.pattern === "string") {
      try {
        if (!new RegExp(schema.pattern, "u").test(v)) errors.push(`${label}: does not match ${schema.pattern}`);
      } catch {
        // An invalid pattern in the schema is the schema's problem, not the value's.
      }
    }
  }

  if (typeof v === "number") {
    if (typeof schema.minimum === "number" && v < schema.minimum) errors.push(`${label}: below ${schema.minimum}`);
    if (typeof schema.maximum === "number" && v > schema.maximum) errors.push(`${label}: above ${schema.maximum}`);
    if (typeof schema.exclusiveMinimum === "number" && v <= schema.exclusiveMinimum) errors.push(`${label}: must be > ${schema.exclusiveMinimum}`);
    if (typeof schema.exclusiveMaximum === "number" && v >= schema.exclusiveMaximum) errors.push(`${label}: must be < ${schema.exclusiveMaximum}`);
  }

  if (Array.isArray(v)) {
    if (typeof schema.minItems === "number" && v.length < schema.minItems) errors.push(`${label}: fewer than ${schema.minItems} items`);
    if (typeof schema.maxItems === "number" && v.length > schema.maxItems) errors.push(`${label}: more than ${schema.maxItems} items`);
    if (schema.items !== undefined && !Array.isArray(schema.items)) {
      v.forEach((item, i) => check(schema.items, item, at(path, i), root, errors, depth + 1));
    }
  }

  if (isObj(v)) {
    const props = isObj(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === "string" && !(key in v)) errors.push(`${at(path, key)}: required`);
      }
    }
    for (const [key, val] of Object.entries(v)) {
      if (key in props) check(props[key], val, at(path, key), root, errors, depth + 1);
      else if (schema.additionalProperties === false) errors.push(`${at(path, key)}: unexpected property`);
      else if (isObj(schema.additionalProperties)) check(schema.additionalProperties, val, at(path, key), root, errors, depth + 1);
    }
  }

  if (Array.isArray(schema.allOf)) for (const sub of schema.allOf) check(sub, v, path, root, errors, depth + 1);
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some((sub) => validate(sub, v, root, depth + 1).length === 0)) {
    errors.push(`${label}: matches none of the allowed shapes`);
  }
  if (Array.isArray(schema.oneOf)) {
    const n = schema.oneOf.filter((sub) => validate(sub, v, root, depth + 1).length === 0).length;
    if (n !== 1) errors.push(`${label}: must match exactly one allowed shape (matched ${n})`);
  }
  if (schema.not !== undefined && validate(schema.not, v, root, depth + 1).length === 0) errors.push(`${label}: matches a forbidden shape`);
}

function validate(schema: unknown, v: unknown, root: S, depth: number): string[] {
  const errors: string[] = [];
  check(schema, v, "", root, errors, depth);
  return errors;
}

/** Validate `value` against `schema`. Returns a list of `path: problem` strings; empty means valid. */
export function validateSchema(schema: JsonSchema, value: unknown): string[] {
  return validate(schema, value, schema, 0);
}

/**
 * True when a schema meets OpenAI strict-mode rules (every object closed with
 * `additionalProperties: false` and every property required), so `strict: true` is safe to send.
 */
export function isStrictCompatible(schema: unknown, depth = 0): boolean {
  if (!isObj(schema) || depth > 32) return true;
  const props = isObj(schema.properties) ? schema.properties : undefined;
  if (schema.type === "object" || props) {
    if (schema.additionalProperties !== false) return false;
    const required = Array.isArray(schema.required) ? schema.required : [];
    if (props && Object.keys(props).some((k) => !required.includes(k))) return false;
  }
  const children: unknown[] = [];
  if (props) children.push(...Object.values(props));
  if (schema.items !== undefined) children.push(schema.items);
  for (const key of ["anyOf", "allOf", "oneOf"] as const) if (Array.isArray(schema[key])) children.push(...(schema[key] as unknown[]));
  for (const key of ["$defs", "definitions"] as const) if (isObj(schema[key])) children.push(...Object.values(schema[key] as S));
  return children.every((c) => isObj(c) ? isStrictCompatible(c, depth + 1) : true);
}

/**
 * Parse a JSON reply from a model. Tolerates a surrounding ```json fence or prose before/after the
 * object, which models without native structured output sometimes add. Returns undefined when nothing parses.
 */
export function parseJsonReply(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // fall through
    }
  }
  const start = trimmed.search(/[{[]/);
  const end = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      // fall through
    }
  }
  return undefined;
}
