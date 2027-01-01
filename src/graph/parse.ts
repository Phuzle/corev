/**
 * Reads one source file into its definitions, calls and imports, with tree-sitter.
 *
 * The parser is WebAssembly, so the same files work on every platform and nothing is installed or compiled.
 * It knows syntax, not types: src/graph/match.ts decides which definition a call means, and how sure that is.
 */
import { readFileSync } from "node:fs";
import type { Language, Node, Parser, Query } from "@vscode/tree-sitter-wasm";
import treeSitter from "@vscode/tree-sitter-wasm";
import runtime from "@vscode/tree-sitter-wasm/wasm/tree-sitter.wasm" with { type: "file" };
import goWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-go.wasm" with { type: "file" };
import pythonWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm" with { type: "file" };
import tsxWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-tsx.wasm" with { type: "file" };
import typescriptWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-typescript.wasm" with { type: "file" };

export const GRAPH_LANGS = ["typescript", "tsx", "go", "python"] as const;
export type GraphLang = (typeof GRAPH_LANGS)[number];

export type DefKind = "function" | "method" | "class" | "type";

export interface Def {
  name: string;
  kind: DefKind;
  line: number;
  endLine: number;
  /** Index in `defs` of the definition this one sits in, or -1. */
  parent: number;
  /** For a method: its class, or its receiver's type in Go. */
  owner?: string;
}

export interface Call {
  name: string;
  /** What it is called on (`fs` in `fs.read()`), or null for a bare call. */
  on: string | null;
  line: number;
  /** Index in `defs` of the innermost function or class that holds the call, or -1. */
  in: number;
  /** The call is on the object whose method holds it: `this`, `self`, `cls`, or a Go receiver. */
  self: boolean;
}

export interface Import {
  /** The name the file uses; `*` when everything is brought in unnamed. */
  local: string;
  /** The name in the source: `*` for the whole module, `default` for its default export. */
  name: string;
  from: string;
  /** TypeScript's `export … from`: passed on, not used here. */
  reexport?: boolean;
}

export interface ParsedFile {
  path: string;
  lang: GraphLang;
  lines: number;
  defs: Def[];
  calls: Call[];
  imports: Import[];
  /** The parser met code it doesn't know and went on after it, so some entries may be missing. */
  partial: boolean;
}

/** The parser a path needs, or null when corev doesn't index that language. */
export function graphLang(path: string): GraphLang | null {
  if (/\.(ts|mts|cts)$/i.test(path)) return "typescript";
  // The TSX grammar reads plain JavaScript too, with or without JSX.
  if (/\.(tsx|jsx|js|mjs|cjs)$/i.test(path)) return "tsx";
  if (/\.go$/i.test(path)) return "go";
  return /\.pyi?$/i.test(path) ? "python" : null;
}

const TYPESCRIPT = `
(function_declaration name: (identifier) @function) @def
(generator_function_declaration name: (identifier) @function) @def
(function_signature name: (identifier) @function) @def
(variable_declarator name: (identifier) @function value: [(arrow_function) (function_expression)]) @def
(class_declaration name: (type_identifier) @class) @def
(abstract_class_declaration name: (type_identifier) @class) @def
(interface_declaration name: (type_identifier) @type) @def
(type_alias_declaration name: (type_identifier) @type) @def
(enum_declaration name: (identifier) @type) @def
(method_definition name: [(property_identifier) (private_property_identifier)] @method) @def
(public_field_definition name: [(property_identifier) (private_property_identifier)] @method value: (arrow_function)) @def
(call_expression function: (identifier) @call)
(call_expression function: (member_expression object: (_) @on property: [(property_identifier) (private_property_identifier)] @call))
(new_expression constructor: (identifier) @call)
(new_expression constructor: (member_expression object: (_) @on property: (property_identifier) @call))
(import_statement) @import
(export_statement source: (string)) @import
`;

const QUERIES: Record<GraphLang, string> = {
  typescript: TYPESCRIPT,
  tsx: `${TYPESCRIPT}
(jsx_opening_element name: (identifier) @call)
(jsx_self_closing_element name: (identifier) @call)
`,
  go: `
(function_declaration name: (identifier) @function) @def
(method_declaration receiver: (parameter_list) @receiver name: (field_identifier) @method) @def
(type_spec name: (type_identifier) @type) @def
(call_expression function: (identifier) @call)
(call_expression function: (selector_expression operand: (_) @on field: (field_identifier) @call))
(import_spec) @import
`,
  python: `
(function_definition name: (identifier) @function) @def
(class_definition name: (identifier) @class) @def
(call function: (identifier) @call)
(call function: (attribute object: (_) @on attribute: (identifier) @call))
(import_statement) @import
(import_from_statement) @import
`,
};

const WASM: Record<GraphLang, string> = { typescript: typescriptWasm, tsx: tsxWasm, go: goWasm, python: pythonWasm };

let started: Promise<void> | undefined;
const loaded = new Map<GraphLang, Promise<{ parser: Parser; query: Query }>>();

function load(lang: GraphLang) {
  let p = loaded.get(lang);
  if (!p) {
    p = (async () => {
      // `wasmBinary` keeps the library from looking for its .wasm next to a script, which a compiled binary has not.
      started ??= treeSitter.Parser.init({ wasmBinary: readFileSync(runtime), locateFile: () => runtime } as Parameters<typeof Parser.init>[0]);
      await started;
      const language: Language = await treeSitter.Language.load(new Uint8Array(readFileSync(WASM[lang])));
      const parser = new treeSitter.Parser();
      parser.setLanguage(language);
      return { parser, query: new treeSitter.Query(language, QUERIES[lang]) };
    })();
    loaded.set(lang, p);
  }
  return p;
}

/** A file that takes longer than this is left out: real code takes a few milliseconds. */
const DEADLINE_MS = 5_000;
/** `a.b.c()` keeps `a.b`; a long chain says nothing useful about what is called. */
const MAX_ON = 80;

/** Null when the language isn't indexed or the file takes too long to parse. */
export async function parseSource(path: string, text: string, deadlineMs = DEADLINE_MS): Promise<ParsedFile | null> {
  const lang = graphLang(path);
  if (!lang) return null;
  const { parser, query } = await load(lang);
  const until = performance.now() + deadlineMs;
  const late = () => performance.now() > until;
  const tree = parser.parse(text, null, { progressCallback: late });
  if (!tree) {
    // A stopped parser would go on from there with the next file.
    parser.reset();
    return null;
  }
  try {
    const found: { def: Def; from: number; to: number; self?: string }[] = [];
    const calls: { call: Call; at: number }[] = [];
    const imports: Import[] = [];
    for (const m of query.matches(tree.rootNode, { progressCallback: late })) {
      const at: Record<string, Node> = {};
      for (const c of m.captures) at[c.name] = c.node;
      if (at.def) {
        const kind = (["function", "method", "class", "type"] as const).find((k) => at[k])!;
        const r = at.receiver && /^\(\s*(?:(\w+)\s+)?\*?\s*(\w+)/.exec(at.receiver.text);
        const def: Def = { name: at[kind]!.text, kind, line: at[kind]!.startPosition.row + 1, endLine: at.def.endPosition.row + 1, parent: -1 };
        if (r) def.owner = r[2];
        found.push({ def, from: at.def.startIndex, to: at.def.endIndex, self: r ? r[1] : undefined });
      } else if (at.call) {
        const on = at.on ? (at.on.endIndex - at.on.startIndex > MAX_ON ? "…" : at.on.text) : null;
        calls.push({ call: { name: at.call.text, on, line: at.call.startPosition.row + 1, in: -1, self: false }, at: at.call.startIndex });
      } else if (at.import) imports.push(...readImport(lang, at.import.text));
    }
    if (late()) return null;
    nest(lang, found, calls);
    return { path, lang, lines: text.split("\n").length, defs: found.map((f) => f.def), calls: calls.map((c) => c.call), imports, partial: tree.rootNode.hasError };
  } finally {
    tree.delete();
  }
}

/** Fills in which definition holds each definition and each call, in one pass from the top of the file. */
function nest(lang: GraphLang, found: { def: Def; from: number; to: number; self?: string }[], calls: { call: Call; at: number }[]) {
  found.sort((a, b) => a.from - b.from || b.to - a.to);
  calls.sort((a, b) => a.at - b.at);
  const open: number[] = [];
  const inside = (at: number) => {
    while (open.length && found[open.at(-1)!]!.to <= at) open.pop();
    return open.at(-1) ?? -1;
  };
  let next = 0;
  const holds = (c: { call: Call; at: number }) => {
    c.call.in = inside(c.at);
    const on = c.call.on;
    if (on === null) return;
    c.call.self = lang === "go" ? open.some((i) => found[i]!.self === on) : lang === "python" ? on === "self" || on === "cls" : on === "this";
  };
  found.forEach((f, i) => {
    while (next < calls.length && calls[next]!.at < f.from) holds(calls[next++]!);
    f.def.parent = inside(f.from);
    const p = found[f.def.parent]?.def;
    if (p?.kind === "class" && f.def.kind !== "class" && f.def.kind !== "type") {
      f.def.kind = "method";
      f.def.owner = p.name;
    }
    open.push(i);
  });
  while (next < calls.length) holds(calls[next++]!);
}

function readImport(lang: GraphLang, text: string): Import[] {
  if (lang === "go") {
    const m = /^(?:([\w.]+)\s+)?["`](.+)["`]/.exec(text);
    if (!m || m[1] === "_") return [];
    // A package is called by its last folder, without a version: example.com/mux/v2 is `mux`.
    return [{ local: m[1] === "." ? "*" : (m[1] ?? m[2]!.replace(/\/v\d+$/, "").split("/").pop()!), name: "*", from: m[2]! }];
  }
  return lang === "python" ? pythonImport(text) : scriptImport(text);
}

function pythonImport(text: string): Import[] {
  const flat = text.replace(/#.*$/gm, "").replace(/[()\\\s]+/g, " ").trim();
  const pair = (s: string) => s.trim().split(/ as /) as [string, string?];
  const from = /^from (\.* ?[\w.]*) import (.+)$/.exec(flat);
  const names = (from ? from[2]! : flat.replace(/^import /, "")).split(",").filter((s) => s.trim());
  if (!from) return names.map(pair).map(([n, as]) => ({ local: as ?? n, name: "*", from: n }));
  const module = from[1]!.replace(" ", "");
  return names.map(pair).map(([n, as]) => ({ local: as ?? n, name: n, from: module }));
}

function scriptImport(text: string): Import[] {
  const m = /(?:\bfrom\s*|^import\s*)(["'])([^"']+)\1/.exec(text);
  if (!m) return [];
  const from = m[2]!;
  const reexport = text.startsWith("export") || undefined;
  const add = (local: string, name: string): Import => (reexport ? { local, name, from, reexport } : { local, name, from });
  const head = text.slice(0, m.index).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "").replace(/^(import|export)\s+(type\s+(?!from\b|,))?/, "");
  const out: Import[] = [];
  for (const part of /\{([\s\S]*)\}/.exec(head)?.[1]!.split(",") ?? []) {
    const [n, as] = part.trim().replace(/^type\s+(?!as\b)/, "").split(/\s+as\s+/);
    if (n) out.push(add(as ?? n, n));
  }
  const rest = head.replace(/\{[\s\S]*\}/, "");
  const all = /\*(?:\s*as\s+([\w$]+))?/.exec(rest);
  if (all) out.push(add(all[1] ?? "*", "*"));
  const main = /^\s*([\w$]+)\s*(,|$)/.exec(rest);
  if (main && !reexport) out.push(add(main[1]!, "default"));
  return out;
}
