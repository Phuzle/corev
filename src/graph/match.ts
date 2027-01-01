/**
 * Decides which definition a call means, from names, scopes and imports, without types.
 *
 * Every answer says how it was found. The first four ways are close to certain: measured against the Go type
 * checker, TypeScript's language server and Python itself, 99% or more were right. "name" is a guess. A name
 * that many things share (`get`, `close`) is almost always the wrong one, so those calls are counted, not listed.
 */
import { posix } from "node:path";
import type { Call, Def, ParsedFile } from "./parse";

/** scope: same file · self: on its own object · import: through an import · package: same Go package · name: a guess. */
export type How = "scope" | "self" | "import" | "package" | "name";

export interface Caller {
  path: string;
  line: number;
  /** The function the call is in, or null at the top of the file. */
  in: string | null;
  how: How;
}

export interface Callers {
  callers: Caller[];
  /** Calls to something of this name that may be another definition. */
  unlisted: number;
}

/** What the repo's own config says about import paths. */
export interface ImportRoots {
  /** From go.mod files: module path and the folder that holds it ("" for the root). */
  goModules?: { module: string; dir: string }[];
  /** From tsconfig `paths`: `@/*` with the folder it means, as prefix and folder without the star. */
  aliases?: { prefix: string; dir: string; /** Only for files under this folder. */ within: string }[];
}

/** A guess is listed only when at most this many places define the name. */
const MAX_RIVALS = 3;
/** Files that only pass a name on (`index.ts`, `__init__.py`) are followed this far. */
const MAX_HOPS = 5;

const dirOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const join = (...parts: string[]) => {
  const p = posix.join(...parts);
  return p === "." ? "" : p;
};
const isScript = (f: ParsedFile) => f.lang === "typescript" || f.lang === "tsx";

type Place<T> = { file: ParsedFile; item: T };

export class CodeGraph {
  private files = new Map<string, ParsedFile>();
  private defs = new Map<string, Place<Def>[]>();
  private calls = new Map<string, Place<Call>[]>();
  /** Imports under another name (`run as go`), by the name in the source. */
  private renamed = new Map<string, { file: ParsedFile; local: string }[]>();
  private known = new Map<string, Set<string>>();
  private goModules: { module: string; dir: string }[];

  constructor(files: Iterable<ParsedFile>, private roots: ImportRoots = {}) {
    this.goModules = [...(roots.goModules ?? [])].sort((a, b) => b.module.length - a.module.length);
    const add = <T extends { name: string }>(map: Map<string, Place<T>[]>, file: ParsedFile, items: T[]) => {
      for (const item of items) {
        const list = map.get(item.name);
        if (list) list.push({ file, item });
        else map.set(item.name, [{ file, item }]);
      }
    };
    for (const f of files) {
      this.files.set(f.path, f);
      add(this.defs, f, f.defs);
      add(this.calls, f, f.calls);
      for (const i of f.imports) {
        if (i.local === i.name || i.name === "*" || i.name === "default" || i.reexport) continue;
        const list = this.renamed.get(i.name);
        if (list) list.push({ file: f, local: i.local });
        else this.renamed.set(i.name, [{ file: f, local: i.local }]);
      }
    }
  }

  definitions(name: string): Place<Def>[] {
    return this.defs.get(name) ?? [];
  }

  callers(file: ParsedFile, def: Def): Callers {
    const out: Callers = { callers: [], unlisted: 0 };
    const common = this.rivals(file, def) > MAX_RIVALS;
    for (const { file: g, item: call } of this.calls.get(def.name) ?? []) {
      if (isScript(g) !== isScript(file) || (!isScript(g) && g.lang !== file.lang)) continue;
      const how = def.kind === "method" ? this.methodCall(g, call, file, def) : this.plainCall(g, call, file, def);
      if (!how) continue;
      if (how === "name" && (common || !this.knows(g, file))) out.unlisted++;
      else out.callers.push({ path: g.path, line: call.line, in: holder(g, call), how });
    }
    if (def.kind === "method") return out;
    for (const { file: g, local } of this.renamed.get(def.name) ?? []) {
      for (const call of g.calls) {
        if (call.name !== local || call.on !== null || this.plainCall(g, call, file, def) !== "import") continue;
        out.callers.push({ path: g.path, line: call.line, in: holder(g, call), how: "import" });
      }
    }
    return out;
  }

  private plainCall(g: ParsedFile, call: Call, file: ParsedFile, def: Def): How | null {
    if (call.on === null) {
      const near = visible(g, call);
      if (near) return near === def ? "scope" : null;
      // Go sees the whole package, and a file per platform may each define the function.
      if (g.lang === "go" && dirOf(g.path) === dirOf(file.path) && def.parent < 0) return "package";
      const named = g.imports.find((i) => i.local === call.name && !i.reexport);
      if (named) return this.reaches(g, named.from, named.name, file, def) ? "import" : null;
      return g.imports.some((i) => i.local === "*" && !i.reexport && this.reaches(g, i.from, call.name, file, def)) ? "import" : null;
    }
    const module = g.imports.find((i) => i.local === call.on && !i.reexport);
    if (!module) return null;
    if (module.name === "*") return this.reaches(g, module.from, def.name, file, def) ? "import" : null;
    // Python's `from pkg import module`, then `module.run()`.
    return g.lang === "python" && this.reaches(g, submodule(module.from, module.name), def.name, file, def) ? "import" : null;
  }

  private methodCall(g: ParsedFile, call: Call, file: ParsedFile, def: Def): How | null {
    if (call.on === null) return null;
    if (call.self) {
      const owner = ownerOf(g, call);
      const own = (f: ParsedFile) => f.defs.some((d) => d.kind === "method" && d.name === call.name && d.owner === owner);
      const same = g.lang === "go" ? dirOf(g.path) === dirOf(file.path) : g === file;
      if (owner && same && def.owner === owner) return "self";
      // Its own class has the method, so it isn't this one. Otherwise it may be inherited.
      if (owner && (g.lang === "go" ? this.definitions(call.name).some((p) => dirOf(p.file.path) === dirOf(g.path) && p.item.owner === owner) : own(g))) return null;
      return "name";
    }
    // `fs.read()` with `fs` imported as a module is a function of that module.
    return g.imports.some((i) => i.local === call.on && i.name === "*") ? null : "name";
  }

  /** How many places define this name as something that can be called. One Go package counts once. */
  private rivals(file: ParsedFile, def: Def): number {
    const places = this.definitions(def.name).filter((p) => p.item.kind !== "type" && isScript(p.file) === isScript(file));
    return new Set(places.map((p) => `${p.file.lang === "go" ? dirOf(p.file.path) : p.file.path}:${p.item.owner ?? ""}`)).size;
  }

  /** Whether `g` is or imports `file`, so an object from there can be in its hands. */
  private knows(g: ParsedFile, file: ParsedFile): boolean {
    if (g === file || (g.lang === "go" && dirOf(g.path) === dirOf(file.path))) return true;
    let set = this.known.get(g.path);
    if (!set) {
      set = new Set(g.imports.flatMap((i) => [...this.targets(g, i.from), ...(g.lang === "python" && i.name !== "*" ? this.targets(g, submodule(i.from, i.name)) : [])]));
      this.known.set(g.path, set);
    }
    return set.has(g.lang === "go" ? dirOf(file.path) : file.path);
  }

  /** What an import path means in this repo: files, or folders in Go. Empty for anything outside it. */
  private targets(g: ParsedFile, from: string): string[] {
    if (g.lang === "go") {
      const m = this.goModules.find((x) => from === x.module || from.startsWith(`${x.module}/`));
      return m ? [join(m.dir, from.slice(m.module.length + 1))] : [];
    }
    const exists = (p: string) => this.files.has(p);
    if (g.lang === "python") {
      const dots = /^\.*/.exec(from)![0].length;
      const path = from.slice(dots).replaceAll(".", "/");
      const at = (dir: string) => [`${join(dir, path)}.py`, join(dir, path, "__init__.py"), `${join(dir, path)}.pyi`].filter(exists).slice(0, 1);
      if (dots) return at(join(dirOf(g.path), ...Array<string>(dots - 1).fill("..")));
      // An absolute import starts at a folder above the file, or at a `src` in one of them.
      for (let dir = dirOf(g.path); ; dir = dirOf(dir)) {
        const hit = [...at(dir), ...at(join(dir, "src"))];
        if (hit.length || !dir) return hit.slice(0, 1);
      }
    }
    const bases = from.startsWith(".") ? [join(dirOf(g.path), from)] : this.aliased(g, from);
    for (const base of bases) {
      const stem = base.replace(/\.(js|mjs|cjs|jsx)$/, "");
      const hit = [base, ...[".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs"].map((e) => stem + e), ...["ts", "tsx", "js", "jsx"].map((e) => join(base, `index.${e}`))].find(exists);
      if (hit) return [hit];
    }
    return [];
  }

  private aliased(g: ParsedFile, from: string): string[] {
    return (this.roots.aliases ?? [])
      .filter((a) => from.startsWith(a.prefix) && (!a.within || g.path.startsWith(`${a.within}/`)))
      .sort((a, b) => b.within.length - a.within.length || b.prefix.length - a.prefix.length)
      .map((a) => join(a.dir, from.slice(a.prefix.length)));
  }

  /** Whether `name`, taken from `from`, is `def`, also through files that only pass it on. */
  private reaches(g: ParsedFile, from: string, name: string, file: ParsedFile, def: Def, hops = 0): boolean {
    for (const t of this.targets(g, from)) {
      if (g.lang === "go") {
        if (t === dirOf(file.path) && name === def.name) return true;
        continue;
      }
      if (t === file.path) {
        // Which definition is the default export isn't known, so it has to be used under its own name.
        if (def.parent < 0 && (name === def.name || name === "default")) return true;
        continue;
      }
      const via = this.files.get(t)!;
      if (hops >= MAX_HOPS || visibleAt(via, name, -1)) continue;
      for (const i of via.imports) {
        if (via.lang !== "python" && !i.reexport) continue;
        if (i.local !== name && i.local !== "*") continue;
        if (this.reaches(via, i.from, i.local === "*" ? name : i.name, file, def, hops + 1)) return true;
      }
    }
    return false;
  }
}

const submodule = (from: string, name: string) => (from.endsWith(".") ? from + name : `${from}.${name}`);

function visibleAt(f: ParsedFile, name: string, scope: number): Def | null {
  return f.defs.findLast((d) => d.parent === scope && d.name === name && d.kind !== "method" && d.kind !== "type") ?? null;
}

/** The function a bare call means inside its own file: the nearest one around it. */
function visible(f: ParsedFile, call: Call): Def | null {
  for (let s = call.in; ; s = f.defs[s]!.parent) {
    const d = visibleAt(f, call.name, s);
    if (d || s < 0) return d;
  }
}

function ownerOf(f: ParsedFile, call: Call): string | null {
  for (let s = call.in; s >= 0; s = f.defs[s]!.parent) {
    const d = f.defs[s]!;
    if (d.kind === "method" && d.owner) return d.owner;
    if (d.kind === "class") return d.name;
  }
  return null;
}

function holder(f: ParsedFile, call: Call): string | null {
  for (let s = call.in; s >= 0; s = f.defs[s]!.parent) if (f.defs[s]!.kind !== "type") return f.defs[s]!.name;
  return null;
}
