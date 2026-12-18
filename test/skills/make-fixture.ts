// Builds skill eval fixtures from before/after file contents, so the diff and
// line numbers are always valid.
//
//   bun test/skills/make-fixture.ts spec.json [more.json ...]
//
// spec: { publisher?, skill, case, description, language, clean,
//         files: [{ path, before: string | null, after: string }],
//         expect: [{ path, find?: string, line?: number, mentions: string[] }] }
// Writes src/skills/builtin/fixtures/<publisher>/<skill>/<case>.json (publisher defaults to phuzle).
// Link src/skills/builtin to your corev-skills clone first, so the fixture lands there.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { annotateDiff } from "../../src/diff";

interface Spec {
  publisher?: string;
  skill: string;
  case: string;
  description: string;
  language: string;
  clean?: boolean;
  files: { path: string; before: string | null; after: string }[];
  expect: { path: string; find?: string; line?: number; mentions: string[] }[];
}

const root = join(import.meta.dir, "..", "..");

function fileDiff(path: string, before: string | null, after: string): string {
  const dir = mkdtempSync(join(tmpdir(), "corev-fixture-"));
  try {
    const a = join(dir, "a");
    const b = join(dir, "b");
    writeFileSync(a, before ?? "");
    writeFileSync(b, after);
    const r = Bun.spawnSync(["git", "diff", "--no-index", "--no-color", "--unified=3", a, b]);
    const out = r.stdout.toString();
    const at = out.indexOf("\n@@");
    if (at < 0) throw new Error(`${path}: before and after are identical`);
    const hunks = out.slice(at + 1);
    const head = before === null
      ? `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n`
      : `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n`;
    return head + (hunks.endsWith("\n") ? hunks : hunks + "\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const specPath of process.argv.slice(2)) {
  const spec = JSON.parse(readFileSync(specPath, "utf8")) as Spec;
  const diff = spec.files.map((f) => fileDiff(f.path, f.before, f.after)).join("");
  const anchors = annotateDiff(diff).anchors;
  const expect = spec.expect.map((e) => {
    const file = spec.files.find((f) => f.path === e.path);
    if (!file) throw new Error(`${specPath}: expect path ${e.path} is not in files`);
    let line = e.line;
    if (e.find !== undefined) {
      const idx = file.after.split("\n").findIndex((l) => l.includes(e.find!));
      if (idx < 0) throw new Error(`${specPath}: "${e.find}" not found in ${e.path}`);
      line = idx + 1;
    }
    if (!line) throw new Error(`${specPath}: expect needs find or line`);
    const ok = anchors[e.path]?.hunks.some((h) => h.RIGHT.some((a) => a.line === line));
    if (!ok) throw new Error(`${specPath}: ${e.path}:${line} is not inside a hunk of the diff`);
    return { path: e.path, line, mentions: e.mentions };
  });
  const clean = spec.clean ?? expect.length === 0;
  const fixture = { description: spec.description, language: spec.language, diff, expect, clean };
  const rel = `src/skills/builtin/fixtures/${spec.publisher ?? "phuzle"}/${spec.skill}`;
  const outDir = join(root, rel);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${spec.case}.json`), JSON.stringify(fixture, null, 2) + "\n");
  console.log(`wrote ${rel}/${spec.case}.json (${expect.length} expected finding(s))`);
}
