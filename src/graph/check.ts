import { type GraphLang, parseSource } from "./parse";

/** One small file per language, with the calls the parser must find in it. */
const SAMPLES: Record<GraphLang, { path: string; text: string; calls: string }> = {
  typescript: { path: "a.ts", text: 'import { b } from "./b";\nexport const f = (n: number): number => b(n);\n', calls: "b" },
  tsx: { path: "a.tsx", text: "export const Page = () => <Card title={name()} />;\n", calls: "Card name" },
  go: { path: "a.go", text: 'package a\n\nimport "fmt"\n\nfunc (s *S) Run() { fmt.Println(s.next()) }\n', calls: "Println next" },
  python: { path: "a.py", text: "class A:\n    def run(self):\n        return self.next(len(x))\n", calls: "next len" },
};

/** `corev parser-check`: whether the code parser works in this binary, on this machine. */
export async function runParserCheck(): Promise<number> {
  let bad = 0;
  for (const [lang, s] of Object.entries(SAMPLES)) {
    try {
      const f = await parseSource(s.path, s.text);
      const calls = f?.calls.map((c) => c.name).join(" ");
      if (calls === s.calls && !f?.partial) continue;
      console.error(`${lang}: expected calls "${s.calls}", found "${calls}"`);
    } catch (e) {
      console.error(`${lang}: ${(e as Error).message}`);
    }
    bad++;
  }
  console.log(bad ? `the code parser failed for ${bad} language(s)` : `the code parser works (${Object.keys(SAMPLES).join(", ")})`);
  return bad ? 1 : 0;
}
