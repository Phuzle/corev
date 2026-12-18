import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderBuiltinSkills } from "../../scripts/embed-skills";
import { annotateDiff } from "../../src/diff";
import { isLanguageId } from "../../src/engine/languages";
import { builtinSkills, lintSkill, loadSkillsFromDir, parseSkill, routeSkills, skillBody, skillIndex } from "../../src/engine/skills";

const root = join(import.meta.dir, "..", "..");
const builtinDir = join(root, "src", "skills", "builtin", "skills", "phuzle");
const fixturesDir = join(root, "src", "skills", "builtin", "fixtures", "phuzle");

/** The skills this suite holds to the full bar: ≥2 seeded fixtures and 1 clean one each. */
const CORE_SKILLS = [
  "formal-verification",
  "statechart",
  "unslop",
  "ui",
  "accessibility",
  "api-design",
  "security",
  "concurrency",
  "data-migrations",
  "error-handling",
];
const DOGFOOD = ["ui", "statechart", "unslop", "accessibility", "security"];

const dirs = (d: string) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : []);

describe("built-in skills", () => {
  const disk = loadSkillsFromDir(builtinDir, "builtin");

  test("every SKILL.md on disk parses", () => {
    expect(disk.errors).toEqual([]);
  });

  test("names match folders and every folder is a skill", () => {
    expect(disk.skills.map((s) => s.name).sort()).toEqual(dirs(builtinDir));
  });

  test("the core skills are all present", () => {
    const names = new Set(disk.skills.map((s) => s.name));
    expect(CORE_SKILLS.filter((n) => !names.has(n))).toEqual([]);
  });

  test("src/skills/builtin.gen.ts is up to date (bun scripts/embed-skills.ts)", () => {
    expect(readFileSync(join(root, "src", "skills", "builtin.gen.ts"), "utf8")).toBe(renderBuiltinSkills());
  });

  test("the embedded copies equal the files on disk", () => {
    const embedded = builtinSkills();
    expect(embedded.map((s) => s.name)).toEqual(disk.skills.map((s) => s.name));
    for (const s of embedded) {
      const d = disk.skills.find((x) => x.name === s.name)!;
      expect(s.body).toBe(d.body);
      expect(s.files).toEqual(d.files);
      expect(s.source).toBe("builtin");
      expect(s.origin).toBe(`builtin:${s.name}`);
    }
  });

  for (const s of disk.skills) {
    test(`${s.name} follows the house format`, () => {
      expect(lintSkill(s)).toEqual([]);
      expect(s.description.endsWith(".")).toBe(true);
      if (s.kind === "language") expect(s.languages.length).toBeGreaterThan(0);
    });
  }

  test("the index of all built-ins fits the default budget", () => {
    expect(skillIndex(disk.skills)).not.toContain("by name only");
  });

  test("every built-in body fits the default read_skill budget uncut", () => {
    for (const s of disk.skills) expect(skillBody(s)).not.toContain("cut to fit the budget");
  });
});

describe("dogfood copies in .claude/skills", () => {
  for (const name of DOGFOOD) {
    test(`${name} is a Claude Code skill with name and description only`, () => {
      const path = join(root, ".claude", "skills", name, "SKILL.md");
      expect(existsSync(path)).toBe(true);
      const s = parseSkill(readFileSync(path, "utf8"), { folder: name, origin: path });
      expect(s.extra).toEqual({});
      expect(s).toMatchObject({ kind: "review", default: "auto", languages: [], paths: [], agents: [] });
      const lines = s.body.split("\n").length;
      expect(lines).toBeGreaterThanOrEqual(30);
      expect(lines).toBeLessThanOrEqual(180);
    });
  }
});

// ---------------------------------------------------------------------------
// Eval fixtures

interface Fixture {
  description: string;
  language: string;
  diff: string;
  expect: { path: string; line: number; mentions: string[] }[];
  clean: boolean;
}

/** Checks a unified diff strictly: headers in order and hunk line counts that match their @@ headers. */
function diffProblems(diff: string): string[] {
  const out: string[] = [];
  const lines = diff.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let i = 0;
  let files = 0;
  while (i < lines.length) {
    const header = lines[i];
    if (!/^diff --git a\/\S.* b\/\S.*$/.test(header)) {
      out.push(`line ${i + 1}: expected "diff --git a/… b/…", got ${JSON.stringify(header)}`);
      break;
    }
    files++;
    i++;
    while (i < lines.length && /^(new file mode|deleted file mode|old mode|new mode|index |similarity index|rename from|rename to|Binary files)/.test(lines[i])) i++;
    if (!/^--- (a\/\S|\/dev\/null)/.test(lines[i] ?? "") || !/^\+\+\+ (b\/\S|\/dev\/null)/.test(lines[i + 1] ?? "")) {
      out.push(`line ${i + 1}: expected ---/+++ file lines after ${header}`);
      break;
    }
    i += 2;
    let hunks = 0;
    while (i < lines.length && lines[i].startsWith("@@")) {
      const m = lines[i].match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (!m) {
        out.push(`line ${i + 1}: bad hunk header ${JSON.stringify(lines[i])}`);
        return out;
      }
      hunks++;
      let oldLeft = m[2] === undefined ? 1 : Number(m[2]);
      let newLeft = m[4] === undefined ? 1 : Number(m[4]);
      const at = i + 1;
      i++;
      while (i < lines.length && (oldLeft > 0 || newLeft > 0)) {
        const l = lines[i];
        if (l.startsWith("\\")) {
          i++;
          continue;
        }
        if (l.startsWith(" ") || l === "") {
          oldLeft--;
          newLeft--;
        } else if (l.startsWith("-")) oldLeft--;
        else if (l.startsWith("+")) newLeft--;
        else break;
        i++;
      }
      while (i < lines.length && lines[i].startsWith("\\")) i++;
      if (oldLeft !== 0 || newLeft !== 0) {
        out.push(`hunk at line ${at}: header counts don't match its lines (old off by ${oldLeft}, new off by ${newLeft})`);
        return out;
      }
    }
    if (hunks === 0) out.push(`${header}: no hunks`);
  }
  if (files === 0) out.push("no files in diff");
  return out;
}

/** New-side text of each file in a diff (context and added lines), for language sniffing. */
function newSide(diff: string): { path: string; content: string }[] {
  const out: { path: string; content: string }[] = [];
  let cur: { path: string; content: string } | null = null;
  for (const l of diff.split("\n")) {
    const m = l.match(/^\+\+\+ b\/(.+)$/);
    if (m) {
      cur = { path: m[1], content: "" };
      out.push(cur);
    } else if (cur && (l.startsWith("+") || l.startsWith(" "))) cur.content += l.slice(1) + "\n";
  }
  return out;
}

describe("eval fixtures", () => {
  const skills = builtinSkills();
  const skillNames = new Set(skills.map((s) => s.name));
  const fixtureSkills = dirs(fixturesDir);

  test("every fixture folder belongs to a built-in skill", () => {
    expect(fixtureSkills.filter((n) => !skillNames.has(n))).toEqual([]);
  });

  for (const name of CORE_SKILLS) {
    test(`${name} has at least 2 seeded cases and 1 clean case`, () => {
      const dir = join(fixturesDir, name);
      const all = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
      const parsed = all.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Fixture);
      expect(parsed.filter((f) => !f.clean && f.expect.length > 0).length).toBeGreaterThanOrEqual(2);
      expect(parsed.filter((f) => f.clean).length).toBeGreaterThanOrEqual(1);
    });
  }

  for (const name of fixtureSkills) {
    const dir = join(fixturesDir, name);
    for (const file of readdirSync(dir).sort()) {
      test(`${name}/${file}`, () => {
        expect(file).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.json$/);
        const raw = readFileSync(join(dir, file), "utf8");
        const f = JSON.parse(raw) as Fixture;

        expect(Object.keys(f).sort()).toEqual(["clean", "description", "diff", "expect", "language"]);
        expect(typeof f.description).toBe("string");
        expect(f.description.trim().length).toBeGreaterThan(10);
        expect(isLanguageId(f.language)).toBe(true);
        expect(typeof f.clean).toBe("boolean");
        expect(Array.isArray(f.expect)).toBe(true);
        expect(f.clean ? f.expect.length === 0 : f.expect.length > 0).toBe(true);

        expect(diffProblems(f.diff)).toEqual([]);
        const anchors = annotateDiff(f.diff).anchors;
        for (const e of f.expect) {
          expect(Object.keys(e).sort()).toEqual(["line", "mentions", "path"]);
          expect(Number.isInteger(e.line) && e.line > 0).toBe(true);
          const inHunk = anchors[e.path]?.hunks.some((h) => h.RIGHT.some((a) => a.line === e.line)) ?? false;
          if (!inHunk) throw new Error(`${e.path}:${e.line} is not a new-side line inside a hunk`);
          expect(e.mentions.length).toBeGreaterThan(0);
          // Evals match mentions case-insensitively as substrings of the finding text.
          for (const m of e.mentions) expect(typeof m === "string" && m.length > 0 && m.trim() === m).toBe(true);
        }

        // The skill must attach for this change (otherwise the eval can't measure it).
        const routed = routeSkills(skills, { files: newSide(f.diff) }).map((r) => r.skill.name);
        if (!routed.includes(name)) throw new Error(`skill ${name} is not routed for ${newSide(f.diff).map((x) => x.path).join(", ")}`);
      });
    }
  }
});
