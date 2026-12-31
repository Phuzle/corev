// Deterministic mock connector: runs the whole review pipeline with no key and no network.
//
// - With a `report_finding` tool and a unified diff anywhere in the conversation (raw `+` lines
//   or corev's annotated `R<n> +` lines), it reports a few added lines with rotating severities,
//   all in one turn (`mock`) or one per turn (`mock-serial`), then ends.
// - With no diff yet and a `get_diff` tool, it calls `get_diff` first.
// - Without tools it returns JSON matching `output_schema`, filled from the same diff.
// - Tool inputs and JSON replies are built from the caller's schemas, so they validate.
// - Special models: `mock-refuse` (stop: refusal), `mock-truncate` (stop: max_tokens),
//   `mock-invalid` (first report_finding call has invalid input), `mock-error-<code>` (throws
//   a ConnectorError with that code, e.g. `mock-error-rate_limit`).

import { ciDoctorReply } from "./mock-ci";
import { describeReply } from "./mock-describe";
import { skillFixturesReply } from "./mock-skill-fixtures";
import { skillReviewReply } from "./mock-skill-review";
import { writerReply } from "./mock-writer";
import { defaultCapabilities, presetFor } from "./presets";
import {
  ConnectorError,
  type Adapter,
  type ChatOptions,
  type ChatRequest,
  type ChatResult,
  type ConnectorConfig,
  type ErrorCode,
  type JsonSchema,
  type ModelInfo,
  type StopReason,
  type ToolCall,
  type ToolDef,
  type ToolUsePart,
} from "./types";

const ERROR_CODES: ErrorCode[] = ["auth", "not_found", "rate_limit", "bad_request", "unreachable", "refusal", "cut_off", "unsupported", "server", "invalid_output", "aborted"];
const DEFAULT_SEVERITIES = ["high", "medium", "low"];
const MAX_FINDINGS = 3;

export interface AddedLine {
  path: string;
  line: number;
  text: string;
  change?: number;
}

/** Added lines in a unified diff (raw or corev-annotated), in order. */
export function addedLines(text: string): AddedLine[] {
  const out: AddedLine[] = [];
  let path: string | null = null;
  let right: number | null = null;
  let change: number | undefined;
  for (const raw of text.split("\n")) {
    const ch = /<change number="(\d+)"/.exec(raw);
    if (ch) change = Number(ch[1]);
    if (raw.startsWith("diff --git ")) {
      path = null;
      right = null;
      continue;
    }
    if (raw.startsWith("+++ ")) {
      const p = raw.slice(4).trim();
      path = p === "/dev/null" ? null : p.replace(/^b\//, "");
      right = null;
      continue;
    }
    if (raw.startsWith("--- ")) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      right = Number(hunk[1]);
      continue;
    }
    if (!path) continue;
    const annotated = /^R(\d+)\s*\+(.*)$/.exec(raw);
    if (annotated) {
      out.push({ path, line: Number(annotated[1]), text: annotated[2]!, change });
      continue;
    }
    if (right === null) continue;
    if (raw.startsWith("+")) out.push({ path, line: right++, text: raw.slice(1), change });
    else if (raw.startsWith(" ")) right++;
  }
  return out;
}

/** A few evenly spaced, non-blank added lines. */
export function pickLines(lines: AddedLine[], max = MAX_FINDINGS): AddedLine[] {
  const candidates = lines.filter((l) => l.text.trim());
  const n = Math.min(max, candidates.length);
  return Array.from({ length: n }, (_, k) => candidates[Math.floor((k * candidates.length) / n)]!);
}

// ── Schema-driven values ──────────────────────────────────────────────────────

type S = Record<string, unknown>;
const isObj = (v: unknown): v is S => typeof v === "object" && v !== null && !Array.isArray(v);

interface Seed {
  index: number;
  line: AddedLine;
}

interface Ctx {
  seeds: Seed[];
  seed?: Seed;
  root: S;
  depth: number;
}

function deref(schema: unknown, root: S): S {
  let s = schema;
  for (let i = 0; i < 8 && isObj(s) && typeof s.$ref === "string"; i++) {
    const path = s.$ref.replace(/^#\//, "").split("/");
    let node: unknown = root;
    for (const key of path) node = isObj(node) ? node[key] : undefined;
    s = node;
  }
  if (!isObj(s)) return {};
  if (Array.isArray(s.anyOf) && s.anyOf.length) return deref(s.anyOf.find((x) => isObj(x) && x.type !== "null") ?? s.anyOf[0], root);
  if (Array.isArray(s.oneOf) && s.oneOf.length) return deref(s.oneOf[0], root);
  if (Array.isArray(s.allOf) && s.allOf.length) return Object.assign({}, ...s.allOf.map((x) => deref(x, root)), { ...s, allOf: undefined });
  return s;
}

function typeOfSchema(s: S): string | undefined {
  if (typeof s.type === "string") return s.type;
  if (Array.isArray(s.type)) return (s.type as string[]).find((t) => t !== "null");
  if (isObj(s.properties)) return "object";
  if (s.items !== undefined) return "array";
  return undefined;
}

function clampNumber(s: S, wanted: number, integer: boolean): number {
  let v = wanted;
  if (typeof s.minimum === "number") v = Math.max(v, s.minimum);
  if (typeof s.exclusiveMinimum === "number") v = Math.max(v, s.exclusiveMinimum + (integer ? 1 : 0.01));
  if (typeof s.maximum === "number") v = Math.min(v, s.maximum);
  if (typeof s.exclusiveMaximum === "number") v = Math.min(v, s.exclusiveMaximum - (integer ? 1 : 0.01));
  return integer ? Math.round(v) : v;
}

function fitString(s: S, text: string): string {
  let v = text;
  if (typeof s.maxLength === "number") v = v.slice(0, s.maxLength);
  if (typeof s.minLength === "number" && v.length < s.minLength) v = v.padEnd(s.minLength, ".");
  return v;
}

/** A value for property `key` when the schema doesn't pin it down, from the current finding seed. */
function hinted(key: string, s: S, ctx: Ctx): unknown {
  const k = key.toLowerCase();
  const seed = ctx.seed;
  const t = typeOfSchema(s);
  const enumVals = Array.isArray(s.enum) ? s.enum : undefined;
  if (enumVals?.length) {
    if (k === "side" && enumVals.includes("RIGHT")) return "RIGHT";
    // Rotate severities (and categories) through the allowed values.
    return enumVals[(seed?.index ?? 0) % enumVals.length];
  }
  if (t === "string") {
    if (k === "severity" || k === "level" || k === "priority") return DEFAULT_SEVERITIES[(seed?.index ?? 0) % DEFAULT_SEVERITIES.length];
    if (seed) {
      if (["path", "file", "file_path", "filepath", "filename"].includes(k)) return fitString(s, seed.line.path);
      if (k === "side") return "RIGHT";
      if (k === "title" || k === "summary" || k === "name") return fitString(s, `Mock finding ${String(seed.index + 1).padStart(3, "0")}`);
      if (["body", "message", "description", "comment", "explanation", "details", "rationale"].includes(k)) {
        return fitString(s, `Deterministic mock finding on ${seed.line.path}:${seed.line.line}: \`${seed.line.text.trim().slice(0, 80)}\``);
      }
      if (k === "suggestion" || k === "fix" || k === "recommendation") return fitString(s, "");
      if (k === "category" || k === "kind" || k === "type") return fitString(s, "correctness");
      if (k === "code" || k === "snippet" || k === "quote") return fitString(s, seed.line.text);
    }
    if (k === "summary" || k === "overview") {
      const files = new Set(ctx.seeds.map((x) => x.line.path)).size;
      return fitString(s, `Mock review: ${ctx.seeds.length} finding(s) in ${files} file(s).`);
    }
    return fitString(s, "mock");
  }
  if (t === "integer" || t === "number") {
    const integer = t === "integer";
    if (seed) {
      if (["line", "end_line", "line_number", "lineno", "start_line"].includes(k)) return clampNumber(s, seed.line.line, integer);
      if (k === "change") return clampNumber(s, seed.line.change ?? 1, integer);
    }
    if (k === "change") return clampNumber(s, ctx.seeds[0]?.line.change ?? 1, integer);
    if (k === "confidence" || k === "score") return clampNumber(s, integer ? 1 : 0.5, integer);
    return clampNumber(s, 0, integer);
  }
  return undefined;
}

const looksLikeFinding = (s: S) => {
  const props = isObj(s.properties) ? Object.keys(s.properties).map((k) => k.toLowerCase()) : [];
  return props.some((p) => ["path", "file", "file_path", "filename"].includes(p)) && props.some((p) => ["line", "line_number", "start_line", "end_line"].includes(p));
};

/** Build a value that satisfies `schema`, filled from finding seeds where property names suggest it. */
export function fromSchema(schema: unknown, ctx: Ctx, key = ""): unknown {
  const s = deref(schema, ctx.root);
  if (ctx.depth > 12) return null;
  if ("const" in s) return s.const;
  const t = typeOfSchema(s);
  if (t === "object" || (t === undefined && isObj(s.properties))) {
    const props = isObj(s.properties) ? s.properties : {};
    const required = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
    const out: S = {};
    for (const [k, sub] of Object.entries(props)) {
      const subS = deref(sub, ctx.root);
      const h = hinted(k, subS, ctx);
      if (!required.has(k) && h === undefined) continue;
      out[k] = h !== undefined ? h : fromSchema(subS, { ...ctx, depth: ctx.depth + 1 }, k);
    }
    return out;
  }
  if (t === "array") {
    const items = deref(s.items ?? {}, ctx.root);
    const min = typeof s.minItems === "number" ? s.minItems : 0;
    const max = typeof s.maxItems === "number" ? s.maxItems : Infinity;
    if (looksLikeFinding(items) && !ctx.seed) {
      const n = Math.max(min, Math.min(max, ctx.seeds.length));
      return Array.from({ length: n }, (_, i) => fromSchema(items, { ...ctx, seed: ctx.seeds[i % Math.max(1, ctx.seeds.length)], depth: ctx.depth + 1 }));
    }
    const n = Math.min(max, Math.max(min, 1));
    return Array.from({ length: n }, () => fromSchema(items, { ...ctx, depth: ctx.depth + 1 }));
  }
  const h = hinted(key, s, ctx);
  if (h !== undefined) return h;
  if (t === "boolean") return true;
  if (t === "null") return null;
  if (t === "string") return fitString(s, "mock");
  if (t === "integer" || t === "number") return clampNumber(s, 0, t === "integer");
  return null;
}

function seedsFrom(lines: AddedLine[]): Seed[] {
  return pickLines(lines).map((line, index) => ({ index, line }));
}

// ── Chat ──────────────────────────────────────────────────────────────────────

function allText(req: ChatRequest): string {
  const parts: string[] = [req.system ?? ""];
  for (const m of req.messages) {
    if (typeof m.content === "string") {
      parts.push(m.content);
      continue;
    }
    for (const p of m.content) {
      if (p.type === "text") parts.push(p.text);
      else if (p.type === "tool_result") parts.push(p.content);
    }
  }
  return parts.join("\n");
}

function priorCalls(req: ChatRequest): ToolUsePart[] {
  return req.messages.flatMap((m) => (m.role === "assistant" && typeof m.content !== "string" ? m.content.filter((p): p is ToolUsePart => p.type === "tool_use") : []));
}

function priorErrors(req: ChatRequest): number {
  return req.messages.reduce((n, m) => n + (m.role === "user" && typeof m.content !== "string" ? m.content.filter((p) => p.type === "tool_result" && p.is_error).length : 0), 0);
}

const tokens = (chars: number) => Math.ceil(chars / 4);

function result(req: ChatRequest, text: string, tool_calls: ToolCall[], stop: StopReason, model: string): ChatResult {
  const parts: Array<{ type: "text"; text: string } | ToolUsePart> = [];
  if (text) parts.push({ type: "text", text });
  for (const c of tool_calls) parts.push({ type: "tool_use", id: c.id, name: c.name, input: c.input });
  const out: ChatResult = {
    text,
    tool_calls,
    stop,
    usage: {
      input_tokens: tokens(allText(req).length + JSON.stringify(req.tools ?? []).length),
      output_tokens: tokens(text.length + JSON.stringify(tool_calls.map((c) => c.input)).length),
      cache_read_tokens: 0,
      cache_write_tokens: 0,
    },
    model,
    message: { role: "assistant", content: parts },
  };
  if (stop === "refusal") out.refusal = { category: "mock", explanation: "the mock connector refuses every request for this model" };
  return out;
}

function emitText(text: string, opts: ChatOptions): void {
  if (!opts.onText || !text) return;
  let chars = 0;
  for (let i = 0; i < text.length; i += 32) {
    const delta = text.slice(i, i + 32);
    chars += delta.length;
    opts.onText(delta, chars);
  }
}

async function chat(cfg: ConnectorConfig, req: ChatRequest, opts: ChatOptions): Promise<ChatResult> {
  presetFor(cfg);
  if (opts.signal?.aborted) throw new ConnectorError("aborted", "the request was cancelled");
  const model = req.model.trim() || "mock";

  const err = /^mock-error-([a-z_]+)$/.exec(model);
  if (err) {
    const code = (ERROR_CODES as string[]).includes(err[1]!) ? (err[1] as ErrorCode) : "bad_request";
    throw new ConnectorError(code, `mock error: ${code}`);
  }
  if (model === "mock-refuse") return result(req, "", [], "refusal", model);

  const turn = req.messages.filter((m) => m.role === "assistant").length + 1;
  const seeds = seedsFrom(addedLines(allText(req)));
  const ctx: Ctx = { seeds, root: {}, depth: 0 };

  if (model === "mock-truncate") {
    const partial = req.output_schema ? JSON.stringify(fromSchema(req.output_schema, { ...ctx, root: req.output_schema })).slice(0, 24) : "Mock reply cut off mid-";
    emitText(partial, opts);
    return result(req, partial, [], "max_tokens", model);
  }

  const doctored = ciDoctorReply(req);
  if (doctored) {
    emitText(doctored, opts);
    return result(req, doctored, [], "end", model);
  }
  const described = describeReply(req);
  if (described !== null) {
    emitText(described, opts);
    return result(req, described, [], "end", model);
  }
  const writer = writerReply(req, turn);
  if (writer?.call) return result(req, "", [writer.call], "tool_use", model);
  if (writer?.text) {
    emitText(writer.text, opts);
    return result(req, writer.text, [], "end", model);
  }
  const skillReview = skillReviewReply(req) ?? skillFixturesReply(req);
  if (skillReview !== null) {
    emitText(skillReview, opts);
    return result(req, skillReview, [], "end", model);
  }

  const tools = new Map((req.tools ?? []).map((t): [string, ToolDef] => [t.name, t]));
  const report = tools.get("report_finding");
  if (report && req.tool_choice !== "none") {
    const prior = priorCalls(req);
    const id = (i: number) => `mock_${turn}_${i}`;
    const input = (schema: JsonSchema, seed?: Seed) => fromSchema(schema, { ...ctx, seed, root: schema });

    const getDiff = tools.get("get_diff");
    if (!seeds.length && getDiff && !prior.some((c) => c.name === "get_diff")) {
      return result(req, "", [{ id: id(0), name: "get_diff", input: input(getDiff.input_schema) }], "tool_use", model);
    }
    if (model === "mock-invalid" && priorErrors(req) === 0 && seeds.length) {
      return result(req, "", [{ id: id(0), name: "report_finding", input: {} }], "tool_use", model);
    }
    const reported = prior.filter((c) => c.name === "report_finding").length - (model === "mock-invalid" ? 1 : 0);
    const remaining = seeds.slice(Math.max(0, reported));
    if (remaining.length) {
      const batch = model === "mock-serial" ? remaining.slice(0, 1) : remaining;
      const calls = batch.map((seed, i) => ({ id: id(i), name: "report_finding", input: input(report.input_schema, seed) }));
      return result(req, "", calls, "tool_use", model);
    }
    const text = req.output_schema
      ? JSON.stringify(fromSchema(req.output_schema, { ...ctx, root: req.output_schema }))
      : `Reported ${seeds.length} finding(s).`;
    emitText(text, opts);
    return result(req, text, [], "end", model);
  }

  const text = req.output_schema
    ? JSON.stringify(fromSchema(req.output_schema, { ...ctx, root: req.output_schema }))
    : seeds.length
      ? `Mock reply: ${seeds.length} notable added line(s), first at ${seeds[0]!.line.path}:${seeds[0]!.line.line}.`
      : "Mock reply: OK.";
  emitText(text, opts);
  return result(req, text, [], "end", model);
}

async function listModels(cfg: ConnectorConfig): Promise<ModelInfo[]> {
  const caps = defaultCapabilities(cfg);
  return (presetFor(cfg).static_models ?? ["mock"]).map((id) => ({ id, context_window: 200_000, capabilities: { ...caps } }));
}

export const mockAdapter: Adapter = { chat, listModels };
