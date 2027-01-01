import { expect, test } from "bun:test";
import { CodeGraph, type ImportRoots } from "../../src/graph/match";
import { parseSource } from "../../src/graph/parse";

/** Callers of `name` in `path`, as "file:line how", and how many calls are only counted. */
async function callers(files: Record<string, string>, path: string, name: string, roots?: ImportRoots) {
  const parsed = await Promise.all(Object.entries(files).map(async ([p, t]) => (await parseSource(p, t))!));
  const f = parsed.find((x) => x.path === path)!;
  const r = new CodeGraph(parsed, roots).callers(f, f.defs.find((d) => d.name === name)!);
  return { callers: r.callers.map((c) => `${c.path}:${c.line} ${c.how}`), unlisted: r.unlisted };
}
const found = async (...a: Parameters<typeof callers>) => (await callers(...a)).callers.sort();

test("TypeScript: through imports, renames, a module name, and files that pass it on", async () => {
  const files = {
    "src/a.ts": "export function run() {}\nexport default function main() {}",
    "src/index.ts": 'export { run as start } from "./a";\nexport * from "./a";',
    "src/b.ts": 'import { run } from "./a";\nrun();',
    "src/c.ts": 'import { run as go } from "./a.js";\ngo();\nrun();',
    "src/d.ts": 'import * as a from "./a";\na.run();\nb.run();',
    "src/e.ts": 'import { run } from ".";\nrun();',
    "src/f.ts": 'import { run } from "elsewhere";\nrun();',
    "src/g.ts": 'import { run } from "./a";\nfunction run2() { const run = () => 1; run(); }\nrun();',
    "src/h.ts": "run();",
  };
  expect(await found(files, "src/a.ts", "run")).toEqual(["src/b.ts:2 import", "src/c.ts:2 import", "src/d.ts:2 import", "src/e.ts:2 import", "src/g.ts:3 import"]);
});

test("TypeScript: aliases from tsconfig apply only in their own project", async () => {
  const files = { "web/src/lib/a.ts": "export const api = () => 1;", "web/src/p.tsx": 'import { api } from "@/lib/a";\napi();', "site/p.ts": 'import { api } from "@/lib/a";\napi();' };
  expect(await found(files, "web/src/lib/a.ts", "api", { aliases: [{ prefix: "@/", dir: "web/src", within: "web" }] })).toEqual(["web/src/p.tsx:2 import"]);
  expect(await found(files, "web/src/lib/a.ts", "api")).toEqual([]);
});

test("a nested function hides one of the same name outside it", async () => {
  const files = { "a.ts": "function f() {}\nfunction g() {\n  function f() {}\n  f();\n}\nf();" };
  expect(await found(files, "a.ts", "f")).toEqual(["a.ts:6 scope"]);
});

test("Go: the package, its importers, and one function per platform", async () => {
  const files = {
    "pkg/a_linux.go": "package pkg\nfunc Open() {}",
    "pkg/a_windows.go": "package pkg\nfunc Open() {}",
    "pkg/b.go": "package pkg\nfunc use() { Open() }",
    "main.go": 'package main\nimport "example.com/app/pkg"\nfunc main() { pkg.Open(); os.Open() }',
    "other/c.go": "package other\nfunc use() { Open() }",
  };
  const roots = { goModules: [{ module: "example.com/app", dir: "" }] };
  expect(await found(files, "pkg/a_windows.go", "Open", roots)).toEqual(["main.go:3 import", "pkg/b.go:2 package"]);
});

test("Python: relative and absolute imports, modules, packages and a src folder", async () => {
  const files = {
    "src/app/util.py": "def load(): pass",
    "src/app/__init__.py": "from .util import load",
    "src/app/a.py": "from .util import load\nload()",
    "src/app/sub/b.py": "from ..util import load as l\nl()\nload()",
    "src/app/c.py": "from . import util\nutil.load()",
    "tests/test_d.py": "from app import load\nload()",
    "tests/test_e.py": "import app.util\napp.util.load()",
    "tests/test_f.py": "from app.util import *\nload()",
  };
  expect(await found(files, "src/app/util.py", "load")).toEqual(["src/app/a.py:2 import", "src/app/c.py:2 import", "src/app/sub/b.py:2 import", "tests/test_d.py:2 import", "tests/test_e.py:2 import", "tests/test_f.py:2 import"]);
});

test("a call on the object itself is its own class's method, not another's", async () => {
  const ts = { "a.ts": "class A { go() {} m() { this.go(); } }\nclass B { go() {} m() { this.go(); } }" };
  expect(await found(ts, "a.ts", "go")).toEqual(["a.ts:1 self"]);
  const go = { "p/a.go": "package p\nfunc (a *A) next() {}\nfunc (b *B) next() {}", "p/b.go": "package p\nfunc (a *A) Run() { a.next() }\nfunc (b *B) Run() { b.next() }" };
  expect(await found(go, "p/a.go", "next")).toEqual(["p/b.go:2 self"]);
});

test("a guess is listed only for a rare name, from a file that can have the object", async () => {
  const files: Record<string, string> = {
    "a.ts": "export class Store { flushAll() {} get() {} }",
    "b.ts": 'import { Store } from "./a";\nconst s = new Store();\ns.flushAll();\ns.get();',
    "c.ts": "x.flushAll();",
    "d.ts": "class A { get() {} }\nclass B { get() {} }\nclass C { get() {} }",
  };
  expect(await callers(files, "a.ts", "flushAll")).toEqual({ callers: ["b.ts:3 name"], unlisted: 1 });
  expect(await callers(files, "a.ts", "get")).toEqual({ callers: [], unlisted: 1 });
});

test("imports that go round in a circle end", async () => {
  const files = { "a.ts": 'export * from "./b";', "b.ts": 'export * from "./a";', "c.ts": "export function f() {}", "d.ts": 'import { f } from "./a";\nf();' };
  expect(await found(files, "c.ts", "f")).toEqual([]);
});

test("names every object has are not special", async () => {
  const files = { "a.ts": "export function constructor2() {}\nexport function toString() {}", "b.ts": 'import { toString } from "./a";\ntoString();\nconstructor();' };
  expect(await found(files, "a.ts", "toString")).toEqual(["b.ts:2 import"]);
});
