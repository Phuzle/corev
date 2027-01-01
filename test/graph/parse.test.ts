import { expect, test } from "bun:test";
import { runParserCheck } from "../../src/graph/check";
import { graphLang, parseSource } from "../../src/graph/parse";

const parse = async (path: string, text: string) => (await parseSource(path, text))!;
const defs = async (path: string, text: string) => (await parse(path, text)).defs.map((d) => `${d.owner ? `${d.owner}.` : ""}${d.name}:${d.kind}:${d.line}-${d.endLine}`);
const imports = async (path: string, text: string) => (await parse(path, text)).imports.map((i) => `${i.local}=${i.name}@${i.from}${i.reexport ? " (passed on)" : ""}`);

test("picks the parser by file name, and none for other languages", () => {
  expect(["a.ts", "a.d.mts", "a.tsx", "a.js", "A.GO", "a.pyi", "a.rs", "ts", "a.ts.snap"].map(graphLang)).toEqual(["typescript", "typescript", "tsx", "tsx", "go", "python", null, null, null]);
});

test("the built-in check passes", async () => {
  expect(await runParserCheck()).toBe(0);
});

test("TypeScript definitions, with the class of each method", async () => {
  const text = `export function a() {}
const b = async () => {};
class K extends B {
  #x = 1;
  m() { const inner = () => 1; }
  handler = () => {};
  get v() { return 1; }
}
interface I { f(): void }
type T = string;
enum E { A }`;
  expect(await defs("a.ts", text)).toEqual(["a:function:1-1", "b:function:2-2", "K:class:3-8", "K.m:method:5-5", "inner:function:5-5", "K.handler:method:6-6", "K.v:method:7-7", "I:type:9-9", "T:type:10-10", "E:type:11-11"]);
});

test("Go definitions, with the receiver's type of each method", async () => {
  const text = "package a\n\ntype S struct{}\n\nfunc New() *S { return nil }\n\nfunc (s *S) Run() {}\n\nfunc (S) Stop() {}\n\nfunc (l *List[T]) Push(v T) {}\n";
  expect(await defs("a.go", text)).toEqual(["S:type:3-3", "New:function:5-5", "S.Run:method:7-7", "S.Stop:method:9-9", "List.Push:method:11-11"]);
});

test("Python definitions: a function in a class is a method, one in a method is not", async () => {
  expect(await defs("a.py", "class A:\n    def m(self):\n        def inner(): pass\n\n    @classmethod\n    def c(cls): pass\n\nasync def f(): pass\n")).toEqual(["A:class:1-6", "A.m:method:2-3", "inner:function:3-3", "A.c:method:6-6", "f:function:8-8"]);
});

test("calls say what they are on, where they are, and whether that is the object itself", async () => {
  const show = async (path: string, text: string) => {
    const f = await parse(path, text);
    return f.calls.map((c) => `${c.on === null ? "" : `${c.on}.`}${c.name} in ${f.defs[c.in]?.name ?? "-"}${c.self ? " (self)" : ""}`);
  };
  expect(await show("a.ts", "top();\nclass K { m() { this.n(); fs.promises.read(new Map()); } }\nafter();")).toEqual(["top in -", "this.n in m (self)", "fs.promises.read in m", "Map in m", "after in -"]);
  expect(await show("a.tsx", "const P = () => <Card><Row /><div /></Card>;")).toEqual(["Card in P", "Row in P", "div in P"]);
  expect(await show("a.go", "package a\nfunc (s *S) Run() { s.next(); t.next(); func() { s.stop() }() }\nfunc f() { s.next() }\n")).toEqual(["s.next in Run (self)", "t.next in Run", "s.stop in Run (self)", "s.next in f"]);
  expect(await show("a.py", "class A:\n  def m(self):\n    self.x()\n    os.path.join(y())\n")).toEqual(["self.x in m (self)", "os.path.join in m", "y in m"]);
});

test("TypeScript imports", async () => {
  expect(
    await imports(
      "a.ts",
      `import d, { a, b as c, type T, type as q } from "./x";
import * as ns from './y';
import type { U } from "./z";
import def, * as all from "./w";
import "./side-effect";
import {
  one, // from the first
  two,
} from "./many";
export { e, default as f } from "./p";
export * from "./q";
export * as r from "./s";
export const local = 1;`,
    ),
  ).toEqual(["a=a@./x", "c=b@./x", "T=T@./x", "q=type@./x", "d=default@./x", "ns=*@./y", "U=U@./z", "all=*@./w", "def=default@./w", "one=one@./many", "two=two@./many", "e=e@./p (passed on)", "f=default@./p (passed on)", "*=*@./q (passed on)", "r=*@./s (passed on)"]);
});

test("Go imports are called by their last folder, or by the name given", async () => {
  expect(await imports("a.go", 'package a\nimport "fmt"\nimport (\n\tm "example.com/mux/v2"\n\t"example.com/mux/v2"\n\t_ "example.com/driver"\n\t. "example.com/dot"\n)\n')).toEqual(["fmt=*@fmt", "m=*@example.com/mux/v2", "mux=*@example.com/mux/v2", "*=*@example.com/dot"]);
});

test("Python imports", async () => {
  expect(await imports("a.py", "import os, numpy as np\nfrom .a import b as c, d\nfrom .. import e\nfrom pkg.mod import (\n    f,  # first\n    g,\n)\nfrom h import *\n")).toEqual(["os=*@os", "np=*@numpy", "c=b@.a", "d=d@.a", "e=e@..", "f=f@pkg.mod", "g=g@pkg.mod", "*=*@h"]);
});

test("broken code still gives what can be read, and says so", async () => {
  const f = await parse("a.ts", "function ok() { go(); }\nconst = = ;\nfunction also() {}\n");
  expect(f.partial).toBe(true);
  expect(f.defs.map((d) => d.name)).toContain("ok");
  expect((await parse("a.ts", "")).defs).toEqual([]);
});

test("a file that takes too long is left out, and the next one is read from its start", async () => {
  const long = "const a = [1, 2, 3].map((x) => f(x));\n".repeat(60_000);
  expect(await parseSource("long.ts", long, 5)).toBeNull();
  const next = await parse("b.ts", "function b() { c(); }");
  expect([next.defs.map((d) => d.name), next.calls.map((c) => c.name), next.partial]).toEqual([["b"], ["c"], false]);
});

test("line numbers and names are right after characters of several bytes", async () => {
  const f = await parse("a.ts", '// 日本語 🎉\nconst s = "é🎉";\nfunction naïve() { grüße(); }');
  expect(f.defs.map((d) => [d.name, d.line])).toEqual([["naïve", 3]]);
  expect(f.calls.map((c) => [c.name, c.line, c.in])).toEqual([["grüße", 3, 0]]);
});
