import { describe, expect, test } from "bun:test";
import { isStrictCompatible, parseJsonReply, validateSchema } from "../../src/connectors";

const FINDING = {
  type: "object",
  properties: {
    path: { type: "string", minLength: 1 },
    line: { type: "integer", minimum: 1 },
    severity: { type: "string", enum: ["critical", "major", "minor", "nit"] },
    tags: { type: "array", items: { type: "string" }, maxItems: 2 },
    note: { type: ["string", "null"] },
    confidence: { type: "number", exclusiveMinimum: 0, maximum: 1 },
  },
  required: ["path", "line", "severity"],
  additionalProperties: false,
};

describe("validateSchema", () => {
  test("accepts a valid value", () => {
    expect(validateSchema(FINDING, { path: "a.ts", line: 3, severity: "major", tags: ["x"], note: null, confidence: 0.5 })).toEqual([]);
  });

  test("reports each problem with its path", () => {
    const errors = validateSchema(FINDING, { path: "", line: 0.5, severity: "huge", tags: ["a", "b", 3], extra: true, confidence: 0 });
    expect(errors).toEqual(
      expect.arrayContaining([
        "path: shorter than 1",
        "line: expected integer, got number",
        'severity: must be one of "critical", "major", "minor", "nit"',
        "tags: more than 2 items",
        "tags[2]: expected string, got integer",
        "extra: unexpected property",
        "confidence: must be > 0",
      ]),
    );
    expect(validateSchema(FINDING, {})).toEqual(["path: required", "line: required", "severity: required"]);
    expect(validateSchema(FINDING, "nope")).toEqual(["value: expected object, got string"]);
  });

  test("anyOf / oneOf / allOf / not / const / pattern / $ref / nullable", () => {
    const schema = {
      $defs: { pos: { type: "integer", minimum: 1 } },
      type: "object",
      properties: {
        id: { $ref: "#/$defs/pos" },
        kind: { anyOf: [{ const: "a" }, { const: "b" }] },
        one: { oneOf: [{ type: "integer" }, { type: "number", minimum: 10 }] },
        all: { allOf: [{ type: "string" }, { pattern: "^x" }] },
        never: { not: { type: "string" } },
        maybe: { type: "string", nullable: true },
      },
    };
    expect(validateSchema(schema, { id: 2, kind: "a", one: 5, all: "xyz", never: 1, maybe: null })).toEqual([]);
    expect(validateSchema(schema, { id: 0, kind: "c", one: 12, all: "abc", never: "s" })).toEqual([
      "id: below 1",
      "kind: matches none of the allowed shapes",
      "one: must match exactly one allowed shape (matched 2)",
      "all: does not match ^x",
      "never: matches a forbidden shape",
    ]);
  });

  test("an empty or boolean schema", () => {
    expect(validateSchema({}, { anything: 1 })).toEqual([]);
    expect(validateSchema({ type: "object", properties: { x: false } } as never, { x: 1 })).toEqual(["x: not allowed"]);
  });
});

describe("isStrictCompatible", () => {
  test("needs closed objects with every property required, all the way down", () => {
    expect(isStrictCompatible({ type: "object", properties: { a: { type: "string" } }, required: ["a"], additionalProperties: false })).toBe(true);
    expect(isStrictCompatible({ type: "object", properties: { a: { type: "string" } }, required: [], additionalProperties: false })).toBe(false);
    expect(isStrictCompatible({ type: "object", properties: { a: { type: "string" } }, required: ["a"] })).toBe(false);
    expect(
      isStrictCompatible({
        type: "object",
        properties: { list: { type: "array", items: { type: "object", properties: { b: { type: "integer" } }, required: ["b"] } } },
        required: ["list"],
        additionalProperties: false,
      }),
    ).toBe(false);
  });
});

describe("parseJsonReply", () => {
  test("plain, fenced, and wrapped in prose", () => {
    expect(parseJsonReply('{"ok":true}')).toEqual({ ok: true });
    expect(parseJsonReply('```json\n{"ok": true}\n```')).toEqual({ ok: true });
    expect(parseJsonReply('Here you go: {"ok": true}. Done.')).toEqual({ ok: true });
    expect(parseJsonReply("[1, 2]")).toEqual([1, 2]);
    expect(parseJsonReply("no json here")).toBeUndefined();
  });
});
