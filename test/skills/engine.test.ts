import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  estimateTokens,
  compileGlob,
  lintSkill,
  loadRepoSkills,
  loadSkillsFromDir,
  loadSkillsFromFiles,
  matchGlob,
  mergeSkills,
  packSkills,
  parseSkill,
  READ_SKILL_TOOL,
  readSkill,
  routeSkills,
  SKILL_LIMITS,
  SkillError,
  skillBody,
  skillIndex,
  splitFrontmatter,
  type Skill,
} from "../../src/engine/skills";

function md(front: string, body = "## What to look for\n- x\n") {
  return `---\n${front}\n---\n${body}`;
}

function problems(text: string, folder?: string): string[] {
  try {
    parseSkill(text, { folder });
  } catch (e) {
    expect(e).toBeInstanceOf(SkillError);
    return (e as SkillError).problems;
  }
  throw new Error("expected a SkillError");
}

function skill(name: string, front: Partial<Skill> = {}): Skill {
  return {
    name,
    description: `${name} skill.`,
    kind: "review",
    languages: [],
    paths: [],
    agents: [],
    default: "auto",
    version: 1,
    extra: {},
    source: "builtin",
    publisher: null,
    ref: front.name ?? name,
    origin: `builtin:${name}`,
    body: `## What to look for\n- ${name}\n`,
    files: {},
    ...front,
  };
}

describe("parseSkill", () => {
  test("parses the full format with defaults and extra keys", () => {
    const s = parseSkill(
      md(
        [
          "name: formal-verification        # kebab-case",
          "description: >-",
          "  Checks invariants",
          "  and bounds.",
          "kind: review",
          "languages: [typescript, go]",
          'paths: ["**/*.sql", "migrations/**"]',
          "agents: [correctness, lang-*]",
          "default: on",
          "version: 2",
          "license: MIT",
        ].join("\n"),
      ),
      { folder: "formal-verification", source: "builtin", files: { "references/a.md": "A" } },
    );
    expect(s.name).toBe("formal-verification");
    expect(s.description).toBe("Checks invariants and bounds.");
    expect(s.languages).toEqual(["typescript", "go"]);
    expect(s.paths).toEqual(["**/*.sql", "migrations/**"]);
    expect(s.agents).toEqual(["correctness", "lang-*"]);
    expect(s.default).toBe("on");
    expect(s.version).toBe(2);
    expect(s.extra).toEqual({ license: "MIT" });
    expect(s.body).toBe("## What to look for\n- x\n");
    expect(s.files).toEqual({ "references/a.md": "A" });
  });

  test("defaults: review, auto, version 1, no triggers", () => {
    const s = parseSkill(md("name: a\ndescription: A."));
    expect(s).toMatchObject({ kind: "review", default: "auto", version: 1, languages: [], paths: [], agents: [], source: "tenant" });
  });

  test("accepts CRLF, a BOM and a single string for a list", () => {
    const s = parseSkill("﻿---\r\nname: a\r\ndescription: A.\r\nlanguages: go\r\n---\r\nBody\r\n");
    expect(s.languages).toEqual(["go"]);
    expect(s.body).toBe("Body\n");
  });

  test("missing or unclosed frontmatter", () => {
    expect(problems("# no frontmatter")[0]).toContain("must start with a frontmatter block");
    expect(problems("---\nname: a\n")[0]).toContain("not closed");
  });

  test("invalid YAML", () => {
    expect(problems("---\nname: [a\n---\nbody")[0]).toContain("not valid YAML");
    expect(problems("---\n- a\n---\nbody")[0]).toContain("must be YAML keys");
  });

  test("reports every problem at once, with suggestions", () => {
    const p = problems(
      md(
        [
          "name: Formal_Verification",
          "kind: lint",
          "languages: [golang, TypeScript, cobol]",
          'paths: ["src/{a,b"]',
          "agents: [Correctness]",
          "default: sometimes",
          "version: 0",
        ].join("\n"),
      ),
      "formal-verification",
    );
    const all = p.join("\n");
    expect(all).toContain("must be kebab-case");
    expect(all).toContain('must equal its folder name "formal-verification"');
    expect(all).toContain("description is required");
    expect(all).toContain("kind must be one of review, language");
    expect(all).toContain('unknown language "golang" (did you mean "go"?)');
    expect(all).toContain('ids are lower-case: "typescript"');
    expect(all).toContain('unknown language "cobol" (known: typescript');
    expect(all).toContain('unbalanced "{"');
    expect(all).toContain('"Correctness" is not an agent id');
    expect(all).toContain("default must be one of on, off, auto");
    expect(all).toContain("version must be a whole number");
    expect(p.length).toBeGreaterThanOrEqual(10);
  });

  test("language skills must name their languages; empty body is rejected", () => {
    expect(problems(md("name: lang-x\ndescription: X.\nkind: language")).join()).toContain("must list its languages");
    expect(problems("---\nname: a\ndescription: A.\n---\n\n").join()).toContain("body is empty");
  });

  test("boolean on/off from YAML 1.1 parsers", () => {
    expect(parseSkill(md("name: a\ndescription: A.\ndefault: true")).default).toBe("on");
    expect(parseSkill(md("name: a\ndescription: A.\ndefault: false")).default).toBe("off");
  });

  test("error message names the origin", () => {
    try {
      parseSkill(md("name: a"), { origin: ".corev/skills/a/SKILL.md" });
      throw new Error("unreachable");
    } catch (e) {
      expect((e as Error).message).toBe(".corev/skills/a/SKILL.md: description is required");
    }
  });

  test("splitFrontmatter keeps the body", () => {
    expect(splitFrontmatter("---\na: 1\n---\n\n# T\ntext\n")).toEqual({ frontmatter: "a: 1\n", body: "# T\ntext\n" });
  });
});

describe("lintSkill", () => {
  const body = (n: number, sections = ["What to look for", "How to report", "Not a finding"]) =>
    sections.map((s) => `## ${s}\n`).join("") + "line\n".repeat(n);

  test("a well-formed skill has no problems", () => {
    const s = skill("a", { body: body(70) + "## References\n- [A](references/a.md)\n", files: { "references/a.md": "A" } });
    expect(lintSkill(s)).toEqual([]);
  });

  test("sections, length, links and stray references", () => {
    const s = skill("a", { body: body(10, ["How to report", "What to look for"]) + "[B](references/b.md)\n", files: { "references/c.md": "C" } });
    const p = lintSkill(s).join("\n");
    expect(p).toContain("sections must be exactly");
    expect(p).toContain("keep it between 60 and 180");
    expect(p).toContain("links to references/b.md, which is not in the skill folder");
    expect(p).toContain("references/c.md is never linked");
  });

  test("headings inside code fences don't count", () => {
    const s = skill("a", { body: body(70) + "```md\n## Not a section\n```\n" });
    expect(lintSkill(s)).toEqual([]);
  });
});

describe("globs", () => {
  const cases: [string, string, boolean][] = [
    ["**/*.sql", "db/x.sql", true],
    ["**/*.sql", "x.sql", true],
    ["*.sql", "deep/dir/x.sql", true],
    ["*.sql", "x.sqlite", false],
    ["migrations/**", "migrations/001.sql", true],
    ["migrations/**", "db/migrations/001.sql", false],
    ["**/migrations/**", "db/migrations/001.sql", true],
    ["src/*.ts", "src/a.ts", true],
    ["src/*.ts", "src/x/a.ts", false],
    ["src/**/*.ts", "src/a.ts", true],
    ["src/**/*.ts", "src/x/y/a.ts", true],
    ["**/*.{tsx,jsx}", "web/App.jsx", true],
    ["**/*.{tsx,jsx}", "web/App.ts", false],
    ["**/*{payment,billing}*", "src/billing/x.ts", false],
    ["**/*{payment,billing}*{,/**}", "src/billing/x.ts", true],
    ["**/*{payment,billing}*{,/**}", "src/paymentService.ts", true],
    ["*{worker,queue}*", "jobs/email_worker.py", true],
    ["file?.go", "file1.go", true],
    ["file[0-9].go", "file7.go", true],
    ["file[!0-9].go", "file7.go", false],
    [".github/workflows/*.yml", ".github/workflows/ci.yml", true],
    ["Dockerfile", "svc/api/Dockerfile", true],
    ["a.b", "axb", false],
    ["**/*controller*", "src/UserController.java", true],
    ["**/*.SQL", "db/x.sql", true],
    ["**", "anything/at/all", true],
    ["infra/**", "infra/a\nb.tf", true],
    ["**/*.sql", "d\nb/x.sql", true],
    ["a/**/**/b", "a/b", true],
    ["a[!x]b", "a/b", false],
    ["a/*/c", "a/b/b/c", false],
  ];
  for (const [pattern, path, want] of cases) {
    test(`${pattern} ${want ? "matches" : "does not match"} ${path}`, () => expect(matchGlob(pattern, path)).toBe(want));
  }

  test("a long name can't make a pattern slow", () => {
    const began = performance.now();
    expect(matchGlob(`${"**/*a*a*a/".repeat(12)}b`, `${"aaaa/".repeat(800)}c`)).toBe(false);
    expect(matchGlob(`${"*a".repeat(30)}b`, "a".repeat(4000))).toBe(false);
    expect(performance.now() - began).toBeLessThan(2000);
  });

  test("malformed globs throw", () => {
    expect(() => compileGlob("{a,b")).toThrow('unbalanced "{"');
    expect(() => compileGlob("a}")).toThrow('unbalanced "}"');
    expect(() => compileGlob("[ab")).toThrow('unclosed "["');
    expect(() => compileGlob(" ")).toThrow("empty glob");
  });
});

describe("routeSkills", () => {
  const skills = [
    skill("sec", { default: "on", agents: ["security"] }),
    skill("mig", { languages: ["sql"], paths: ["**/migrations/**"], agents: ["data", "correctness"] }),
    skill("go-pack", { kind: "language", languages: ["go"] }),
    skill("ui", { paths: ["**/*.{tsx,jsx}"], languages: ["css"] }),
    skill("formal", { default: "off" }),
    skill("repo-guide", {}),
    skill("lang-any", { agents: ["lang-*"], languages: ["go", "python"] }),
  ];
  const names = (r: ReturnType<typeof routeSkills>) => r.map((x) => `${x.skill.name}:${x.reason}`);

  test("languages, paths, on and untriggered, without an agent filter", () => {
    const r = routeSkills(skills, { files: ["cmd/main.go", "db/migrations/002_add.rb"] });
    expect(names(r)).toEqual(["sec:on", "mig:path", "go-pack:language", "lang-any:language", "repo-guide:untriggered"]);
    expect(r.find((x) => x.skill.name === "mig")!.files).toEqual(["db/migrations/002_add.rb"]);
    expect(r.find((x) => x.skill.name === "go-pack")!.files).toEqual(["cmd/main.go"]);
  });

  test("path match also lists files matched by language", () => {
    const r = routeSkills(skills, { files: ["web/App.tsx", "web/app.css", "README.md"] });
    expect(r.find((x) => x.skill.name === "ui")).toMatchObject({ reason: "path", files: ["web/App.tsx", "web/app.css"] });
  });

  test("agents filter, with wildcards", () => {
    const files = ["db/001.sql", "a.go"];
    expect(names(routeSkills(skills, { files, agentId: "security" }))).toEqual(["sec:on", "go-pack:language", "repo-guide:untriggered"]);
    expect(names(routeSkills(skills, { files, agentId: "data" }))).toEqual(["go-pack:language", "mig:language", "repo-guide:untriggered"]);
    expect(names(routeSkills(skills, { files, agentId: "lang-go", languages: ["go"] }))).toEqual(["go-pack:language", "lang-any:language", "repo-guide:untriggered"]);
  });

  test("explicit languages override detection (language agents)", () => {
    const r = routeSkills(skills, { files: ["a.go", "b.sql"], languages: ["go"], agentId: "correctness" });
    expect(names(r)).toEqual(["go-pack:language", "repo-guide:untriggered"]);
  });

  test("default off needs include; include beats triggers; exclude beats everything", () => {
    expect(names(routeSkills(skills, { files: ["x.md"] }))).not.toContain("formal:picked");
    const r = routeSkills(skills, { files: ["x.md"], include: ["formal", "mig"], exclude: ["sec", "mig"] });
    expect(names(r)).toEqual(["formal:picked", "repo-guide:untriggered"]);
  });

  test("include still respects agents", () => {
    expect(names(routeSkills(skills, { files: ["x.md"], include: ["mig"], agentId: "security" }))).toEqual(["sec:on", "repo-guide:untriggered"]);
  });

  test("no files: only on and untriggered skills", () => {
    expect(names(routeSkills(skills, { files: [] }))).toEqual(["sec:on", "repo-guide:untriggered"]);
  });

  test("shebang content feeds language triggers", () => {
    const r = routeSkills([skill("sh", { languages: ["shell"] })], { files: [{ path: "bin/deploy", content: "#!/bin/bash\n" }] });
    expect(names(r)).toEqual(["sh:language"]);
  });
});

describe("loading", () => {
  const SKILL = (name: string, extra = "") => md(`name: ${name}\ndescription: ${name}.${extra}`);

  test("from a file map: folders, nested files, errors don't stop the rest", () => {
    const r = loadSkillsFromFiles(
      {
        "a/SKILL.md": SKILL("a"),
        "a/references/x.md": "X",
        "a/scripts/run.sh": "rm -rf /",
        "group/b/SKILL.md": SKILL("b"),
        "group/b/inner/c/SKILL.md": SKILL("c"),
        "group/b/inner/c/notes.md": "C",
        "bad/SKILL.md": SKILL("not-bad"),
        "loose.md": "ignored",
      },
      { source: "tenant" },
    );
    expect(r.skills.map((s) => s.name)).toEqual(["a", "b", "c"]);
    expect(r.skills[0].files).toEqual({ "references/x.md": "X", "scripts/run.sh": "rm -rf /" });
    expect(r.skills[1].files).toEqual({});
    expect(r.skills[2].files).toEqual({ "notes.md": "C" });
    expect(r.skills[0].origin).toBe("a/SKILL.md");
    expect(r.errors).toEqual([{ origin: "bad/SKILL.md", message: 'name "not-bad" must equal its folder name "bad"' }]);
  });

  test("duplicate names and size limits", () => {
    const r = loadSkillsFromFiles(
      {
        "x/a/SKILL.md": SKILL("a"),
        "y/a/SKILL.md": SKILL("a"),
        "big/SKILL.md": SKILL("big") + "x".repeat(70 * 1024),
        "many/SKILL.md": SKILL("many"),
        ...Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`many/f${i}.md`, "f"])),
      },
      { source: "repo" },
    );
    expect(r.skills.map((s) => s.name)).toEqual(["a"]);
    const msgs = r.errors.map((e) => `${e.origin}: ${e.message}`).join("\n");
    expect(msgs).toContain("big/SKILL.md: SKILL.md is larger than 64 KB");
    expect(msgs).toContain("more than 50 files");
    expect(msgs).toContain('another skill named "a" is already loaded from x/a/SKILL.md');
  });

  test("a SKILL.md at the root of an upload has no folder check", () => {
    const r = loadSkillsFromFiles({ "SKILL.md": SKILL("solo"), "references/r.md": "R" }, { source: "tenant" });
    expect(r.skills.map((s) => [s.name, Object.keys(s.files)])).toEqual([["solo", ["references/r.md"]]]);
  });

  test("repo skills: only .corev and .claude, .corev wins", () => {
    const r = loadRepoSkills({
      ".corev/skills/style/SKILL.md": SKILL("style"),
      ".claude/skills/style/SKILL.md": SKILL("style"),
      ".claude/skills/guide/SKILL.md": SKILL("guide"),
      ".claude/skills/broken/SKILL.md": "nope",
      "docs/skills/other/SKILL.md": SKILL("other"),
    });
    expect(r.skills.map((s) => `${s.name}@${s.origin}`)).toEqual(["style@.corev/skills/style/SKILL.md", "guide@.claude/skills/guide/SKILL.md"]);
    expect(r.skills.every((s) => s.source === "repo")).toBe(true);
    expect(r.errors.map((e) => e.origin).sort()).toEqual([".claude/skills/broken/SKILL.md", ".claude/skills/style/SKILL.md"]);
  });

  test("from a directory on disk, skipping binaries", () => {
    const dir = mkdtempSync(join(tmpdir(), "corev-skills-"));
    try {
      mkdirSync(join(dir, "a", "references"), { recursive: true });
      writeFileSync(join(dir, "a", "SKILL.md"), SKILL("a"));
      writeFileSync(join(dir, "a", "references", "r.md"), "R");
      writeFileSync(join(dir, "a", "logo.png"), new Uint8Array([137, 80, 78, 71, 0]));
      writeFileSync(join(dir, "a", "data.bin.txt"), "a\u0000b");
      const r = loadSkillsFromDir(dir, "tenant");
      expect(r.errors).toEqual([]);
      expect(Object.keys(r.skills[0].files)).toEqual(["references/r.md"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Windows needs a privilege to make symlinks; junctions cover the folder cases there.
  const link = (target: string, path: string, kind: "file" | "dir") => {
    try {
      symlinkSync(target, path, kind === "dir" ? "junction" : "file");
      return true;
    } catch (e) {
      if (process.platform === "win32" && (e as NodeJS.ErrnoException).code === "EPERM") return false;
      throw e;
    }
  };

  test("from a directory on disk, links are refused and never read", () => {
    const outside = mkdtempSync(join(tmpdir(), "corev-secret-"));
    const dir = mkdtempSync(join(tmpdir(), "corev-skills-"));
    try {
      writeFileSync(join(outside, "master.key"), "SECRET-KEY-MATERIAL");
      mkdirSync(join(outside, "other"));
      writeFileSync(join(outside, "other", "SKILL.md"), SKILL("other"));
      mkdirSync(join(dir, "a", "references"), { recursive: true });
      writeFileSync(join(dir, "a", "SKILL.md"), SKILL("a"));
      const made = [
        link(join(outside, "master.key"), join(dir, "a", "references", "key.md"), "file"),
        link(outside, join(dir, "a", "ssh"), "dir"),
        link(join(outside, "other"), join(dir, "other"), "dir"),
      ];
      mkdirSync(join(dir, "b"));
      const mdLinked = link(join(outside, "other", "SKILL.md"), join(dir, "b", "SKILL.md"), "file");
      const r = loadSkillsFromDir(dir, "tenant");
      expect(r.skills.map((s) => s.name)).toEqual(["a"]);
      expect(Object.keys(r.skills[0].files)).toEqual([]);
      expect(JSON.stringify(r)).not.toContain("SECRET-KEY-MATERIAL");
      const refused = ["a/references/key.md", "a/ssh", "other"].filter((_, i) => made[i]);
      if (mdLinked) refused.push("b/SKILL.md");
      expect(r.errors.filter((e) => e.message.startsWith("links are not allowed")).map((e) => e.origin).sort()).toEqual(refused.sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("from a directory on disk, the folder itself may be a link", () => {
    const real = mkdtempSync(join(tmpdir(), "corev-skills-"));
    const parent = mkdtempSync(join(tmpdir(), "corev-link-"));
    try {
      mkdirSync(join(real, "a"));
      writeFileSync(join(real, "a", "SKILL.md"), SKILL("a"));
      if (!link(real, join(parent, "skills"), "dir")) return;
      const r = loadSkillsFromDir(join(parent, "skills"), "tenant");
      expect(r.errors).toEqual([]);
      expect(r.skills.map((s) => s.name)).toEqual(["a"]);
    } finally {
      rmSync(parent, { recursive: true, force: true });
      rmSync(real, { recursive: true, force: true });
    }
  });

  test("from a directory on disk, an oversized file is skipped before it is read", () => {
    const dir = mkdtempSync(join(tmpdir(), "corev-skills-"));
    try {
      mkdirSync(join(dir, "a", "references"), { recursive: true });
      writeFileSync(join(dir, "a", "SKILL.md"), SKILL("a"));
      writeFileSync(join(dir, "a", "references", "big.md"), "x".repeat(SKILL_LIMITS.fileBytes + 1));
      const r = loadSkillsFromDir(dir, "tenant");
      expect(r.skills.map((s) => s.name)).toEqual(["a"]);
      expect(r.errors.map((e) => e.origin)).toEqual(["a/references/big.md"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("mergeSkills: tenant forks a built-in, repo can't replace either", () => {
    const b = [skill("security"), skill("ui")];
    const t = [skill("ui", { source: "tenant", origin: "tenant:ui" })];
    const r = [skill("security", { source: "repo", origin: ".claude/skills/security/SKILL.md" }), skill("house-rules", { source: "repo" })];
    const m = mergeSkills(b, t, r);
    expect(m.skills.map((s) => `${s.name}:${s.source}`)).toEqual(["security:builtin", "ui:tenant", "house-rules:repo"]);
    expect(m.shadowed.map((x) => `${x.skill.origin} by ${x.by.origin}`)).toEqual([
      "builtin:ui by tenant:ui",
      ".claude/skills/security/SKILL.md by builtin:security",
    ]);
  });
});

describe("progressive disclosure", () => {
  const many = Array.from({ length: 40 }, (_, i) =>
    skill(`skill-${String(i).padStart(2, "0")}`, { description: `Checks thing number ${i} in great detail. `.repeat(6).trim() }),
  );

  test("index lists name and description in order", () => {
    const idx = skillIndex([skill("a", { description: "Checks A." }), { skill: skill("b"), reason: "on", files: [] }]);
    expect(idx).toBe("- a: Checks A.\n- b: b skill.");
    expect(skillIndex([])).toBe("");
  });

  test("index stays within its budget: shortens, then lists names only", () => {
    for (const budget of [2000, 400, 150, 60]) {
      const idx = skillIndex(many, { budgetTokens: budget });
      expect(estimateTokens(idx)).toBeLessThanOrEqual(budget);
    }
    const mid = skillIndex(many, { budgetTokens: 400 });
    expect(mid).toContain("- skill-00: ");
    expect(mid).toContain("…");
    const small = skillIndex(many, { budgetTokens: 150 });
    expect(small).toContain("more skills, by name only: ");
    expect(small).toContain("skill-39");
  });

  test("body includes the file list and is cut to budget with a marker", () => {
    const s = skill("big", { body: "line of text\n".repeat(2000), files: { "references/b.md": "B", "references/a.md": "A" } });
    const full = skillBody(s, { budgetTokens: 100_000 });
    expect(full.startsWith("# Skill: big\n\n")).toBe(true);
    expect(full).toContain('read_skill(name: "big", path): references/a.md, references/b.md');
    const cut = skillBody(s, { budgetTokens: 500 });
    expect(estimateTokens(cut)).toBeLessThanOrEqual(560);
    expect(cut).toContain("[skill big cut to fit the budget:");
    expect(cut).toContain("references/a.md");
  });

  test("readSkill: body, files and helpful errors", () => {
    const s = skill("a", { files: { "references/r.md": "R text" } });
    expect(readSkill([s], "a")).toEqual({ ok: true, text: skillBody(s) });
    expect(readSkill([s], "a", "./references/r.md")).toEqual({ ok: true, text: "R text" });
    expect(readSkill([s], "zz")).toEqual({ ok: false, text: 'No skill named "zz". Available: a.' });
    expect(readSkill([s], "a", "nope.md")).toEqual({ ok: false, text: 'Skill "a" has no file "nope.md". Files: references/r.md.' });
    expect(READ_SKILL_TOOL.input_schema.required).toEqual(["name"]);
  });

  test("packSkills inlines bodies while they fit and indexes the rest", () => {
    const list = [skill("one", { body: "a".repeat(2000) }), skill("two", { body: "b".repeat(2000) }), skill("three", { body: "c".repeat(2000) })];
    const all = packSkills(list, { budgetTokens: 10_000 });
    expect(all.inlined).toEqual(["one", "two", "three"]);
    expect(all.indexed).toEqual([]);
    const some = packSkills(list, { budgetTokens: 1_200 });
    expect(some.inlined).toEqual(["one", "two"]);
    expect(some.indexed).toEqual(["three"]);
    expect(some.text).toContain("# Other skills (not loaded)\n\n- three: three skill.");
    expect(estimateTokens(some.text)).toBeLessThanOrEqual(1_200);
    expect(packSkills(list, { budgetTokens: 50 }).inlined).toEqual([]);
  });
});
