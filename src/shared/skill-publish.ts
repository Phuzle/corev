// Publishing a workspace skill to corev-skills (T-25): what the API sends and takes, and the rules
// the page and the server both apply. The lint rules follow corev-skills' own scripts/check.ts.
import type { InstallReview } from "./skill-sources";

/** corev-skills' language ids. */
export const FIXTURE_LANGUAGES = [
  "typescript", "javascript", "python", "go", "rust", "java", "kotlin", "csharp", "c", "cpp", "ruby", "php",
  "swift", "sql", "shell", "terraform", "dockerfile", "kubernetes", "ci", "css", "html", "markdown", "json", "yaml",
] as const;

export const PUBLISH_LICENCES = [
  { id: "MIT", note: "Short and permissive. The registry's default." },
  { id: "Apache-2.0", note: "Permissive, with a patent grant." },
  { id: "MPL-2.0", note: "Changes to these files stay open." },
  { id: "CC-BY-4.0", note: "For text: anyone can reuse it with credit." },
] as const;

export const SKILL_CATEGORIES = ["Frameworks", "Languages", "Security", "Infra", "Data", "Payments", "Testing", "Docs"] as const;
export type SkillCategory = (typeof SKILL_CATEGORIES)[number];

/** What corev-skills asks of every skill. */
export const NEEDED = { seeded: 2, clean: 1 };
export const MAX_FIXTURES = 20;
const MAX_DIFF = 64 * 1024;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface FixtureExpect {
  path: string;
  line: number;
  mentions: string[];
}

export interface PublishFixture {
  /** File name without .json. */
  name: string;
  description: string;
  language: string;
  diff: string;
  clean: boolean;
  expect: FixtureExpect[];
  /** Written by a person, or drafted by the workspace's model and kept by one. */
  origin: "hand" | "model";
}

export interface PublishDetails {
  publisher: string;
  version: number;
  licence: string;
  category: string;
  changelog: string;
}

export type CheckStatus = "pass" | "warn" | "fail";

export interface PublishCheck {
  id: string;
  title: string;
  detail: string;
  status: CheckStatus;
  /** Each problem, when there is more to say than the detail. */
  items?: string[];
}

export interface PublishChecks {
  checks: PublishCheck[];
  review: InstallReview;
  /** A failing check or a blocking finding: nothing can be published. */
  blocked: boolean;
}

/** The person's own GitHub account. Never the token. */
export interface PublishAccount {
  /** own: a token this person connected for publishing. workspace: Personal's GitHub connection. */
  source: "own" | "workspace";
  login: string;
  /** Why it can't open the pull request. */
  problem: string | null;
  /** Something that may get in the way. */
  note: string | null;
}

export interface PublishedPr {
  number: number;
  url: string;
  branch: string;
  version: number;
  publisher: string;
  login: string;
  by: string;
  at: number;
  /** Read from GitHub just now; null when it couldn't be. */
  state: "open" | "merged" | "closed" | null;
  checks: "none" | "running" | "passed" | "failed" | null;
}

export interface PublishState {
  skill: { name: string; description: string; languages: string[]; agents: string[] };
  /** skills.publish_public, and who locked it. */
  policy: { allowed: boolean; source: string; locked: { layer: string; by: string | null } | null };
  /** Why this skill can't be published at all: it is someone else's. */
  ineligible: string | null;
  repo: { name: string; url: string };
  account: PublishAccount | null;
  /** Why the account couldn't be read just now. */
  account_error: string | null;
  /** Names this account may publish under: its login, then the organizations it is a public member of. */
  publishers: string[];
  /** The last version in corev-skills, per publisher in `publishers`. */
  last: Record<string, number>;
  /** Why the repo couldn't be read just now. */
  repo_error: string | null;
  details: Partial<PublishDetails>;
  fixtures: PublishFixture[];
  pr: PublishedPr | null;
  /** This person asked an admin to allow it. */
  asked_at: number | null;
}

export interface PublishFile {
  path: string;
  change: "added" | "modified" | "removed";
  note: string;
  /** The file as it will be sent; for index.json, this skill's entry (the rest stays as it is). */
  text: string;
}

export interface PublishPlan {
  /** Names exactly this plan: opening it with another one is refused. */
  digest: string;
  login: string;
  repo: string;
  base: string;
  /** The fork that will hold the branch; null: corev makes one. */
  fork: string | null;
  branch: string;
  title: string;
  body: string;
  /** The description was edited on GitHub: `body` is what it says there, and it isn't sent. */
  keeps_body: boolean;
  /** Everything the pull request changes in corev-skills, whatever an earlier try left on the branch. */
  files: PublishFile[];
  /** False: the branch has exactly these files already, so only the title and description are sent. */
  pushes: boolean;
  /** The open pull request this updates. */
  updates: { number: number; url: string } | null;
  /** Why it can't be opened as it is. */
  problems: string[];
  notes: string[];
}

export interface PublishInput {
  details: PublishDetails;
  fixtures: PublishFixture[];
}

/** A publisher folder from a GitHub login or organization, or null when it has no kebab-case form. */
export function publisherOf(login: string): string | null {
  const p = login.toLowerCase();
  return KEBAB.test(p) ? p : null;
}

// ---------------------------------------------------------------- diffs

/** `diff -u` writes a time after a file name and git a tab after one with a space; corev-skills reads both as part of the name. */
const fileLine = (l: string) => l.split("\t")[0].trimEnd();

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

/**
 * A pasted diff as corev-skills wants it: LF, a `diff --git` line per file, and hunk headers that
 * count their lines. Only headers change; code lines stay as they are.
 */
export function tidyDiff(input: string): string {
  const lines = input.replace(/\r\n?/g, "\n").replace(/^\n+/, "").trimEnd().split("\n");
  const out: string[] = [];
  const isFile = (i: number) => /^--- (a\/\S|\/dev\/null)/.test(lines[i] ?? "") && /^\+\+\+ (b\/\S|\/dev\/null)/.test(lines[i + 1] ?? "");
  let i = 0;
  let git = false;
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith("diff --git ")) {
      git = true;
      out.push(l);
      i++;
    } else if (isFile(i)) {
      if (!git) {
        const from = fileLine(lines[i]).slice(4);
        const to = fileLine(lines[i + 1]).slice(4);
        const path = to === "/dev/null" ? from.slice(2) : to.slice(2);
        out.push(`diff --git a/${path} b/${path}`);
      }
      git = false;
      out.push(fileLine(l), fileLine(lines[i + 1]));
      i += 2;
    } else if (HUNK.test(l)) {
      const m = HUNK.exec(l)!;
      const body: string[] = [];
      i++;
      while (i < lines.length && !HUNK.test(lines[i]) && !lines[i].startsWith("diff --git ") && !isFile(i)) {
        // An editor that trims line ends leaves an empty context line without its space.
        body.push(lines[i] === "" ? " " : lines[i]);
        i++;
      }
      const old = body.filter((x) => x[0] === " " || x[0] === "-").length;
      const now = body.filter((x) => x[0] === " " || x[0] === "+").length;
      out.push(`@@ -${m[1]},${old} +${m[3]},${now} @@${m[5]}`, ...body);
    } else {
      out.push(l);
      i++;
    }
  }
  return `${out.join("\n")}\n`;
}

/** corev-skills' own shape check (scripts/lib/diff.ts): headers in order, hunks that add up. */
export function diffProblems(diff: string): string[] {
  const out: string[] = [];
  const lines = diff.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let i = 0;
  let files = 0;
  while (i < lines.length) {
    const header = lines[i];
    if (!/^diff --git a\/\S.* b\/\S.*$/.test(header)) {
      out.push(`line ${i + 1}: expected a file header (--- a/file, then +++ b/file), got ${JSON.stringify(header.slice(0, 60))}`);
      break;
    }
    files++;
    i++;
    while (i < lines.length && /^(new file mode|deleted file mode|old mode|new mode|index |similarity index|rename from|rename to|Binary files)/.test(lines[i])) i++;
    if (!/^--- (a\/\S|\/dev\/null)/.test(lines[i] ?? "") || !/^\+\+\+ (b\/\S|\/dev\/null)/.test(lines[i + 1] ?? "")) {
      out.push(`line ${i + 1}: expected --- a/file and +++ b/file after ${header}`);
      break;
    }
    if (lines[i].includes("\t") || lines[i + 1].includes("\t")) {
      out.push(`line ${i + 1}: remove the tab and what follows it after the file name`);
      break;
    }
    i += 2;
    let hunks = 0;
    while (i < lines.length && lines[i].startsWith("@@")) {
      const m = HUNK.exec(lines[i]);
      if (!m) return [...out, `line ${i + 1}: bad hunk header ${JSON.stringify(lines[i].slice(0, 60))}`];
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
      if (oldLeft !== 0 || newLeft !== 0) return [...out, `the part starting at line ${at} has a line that doesn't start with a space, + or -`];
    }
    if (hunks === 0) out.push(`${header}: has no @@ part`);
  }
  if (files === 0 && !out.length) out.push("no files in the diff");
  return out;
}

/** New-side line numbers inside hunks (added and context lines), per file. */
export function newSideLines(diff: string): Map<string, Map<number, string>> {
  const out = new Map<string, Map<number, string>>();
  let cur: Map<number, string> | null = null;
  let line = 0;
  let left = 0;
  for (const l of diff.split("\n")) {
    if (left <= 0) {
      const file = /^\+\+\+ b\/([^\t]+)/.exec(l);
      if (file) {
        cur = new Map();
        out.set(file[1], cur);
        continue;
      }
      if (l.startsWith("diff --git ")) cur = null;
    }
    const h = HUNK.exec(l);
    if (h) {
      line = Number(h[3]);
      left = h[4] === undefined ? 1 : Number(h[4]);
      continue;
    }
    if (cur && (l.startsWith("+") || l.startsWith(" "))) {
      cur.set(line++, l.slice(1));
      left--;
    }
  }
  return out;
}

/** Whether a hunk adds a line that starts with "++ ", which then reads "+++ " as a file header does. */
function addedPlusPlus(diff: string): boolean {
  let left = 0;
  for (const l of diff.split("\n")) {
    const h = HUNK.exec(l);
    if (h && left <= 0) left = h[4] === undefined ? 1 : Number(h[4]);
    else if (left > 0 && /^[+ ]/.test(l)) {
      if (l.startsWith("+++ ")) return true;
      left--;
    }
  }
  return false;
}

/** Everything corev-skills' fixture check would say about one fixture. Empty: it passes. */
export function fixtureProblems(f: PublishFixture): string[] {
  const out: string[] = [];
  if (!KEBAB.test(f.name) || f.name.length > 60) out.push("name it in lower-case letters, digits and single hyphens");
  if (typeof f.description !== "string" || f.description.trim().length <= 10) out.push("describe the case in a sentence");
  if (!(FIXTURE_LANGUAGES as readonly string[]).includes(f.language)) out.push(`unknown language "${f.language}"`);
  if (f.clean ? f.expect.length !== 0 : f.expect.length === 0) out.push(f.clean ? "a clean fixture expects nothing" : "a seeded fixture needs at least one expected finding");
  if (f.diff.length > MAX_DIFF) return [...out, "the diff is larger than 64 KB"];
  const dp = f.diff.trim() ? diffProblems(f.diff) : ["paste or write a unified diff"];
  out.push(...dp.map((p) => `diff: ${p}`));
  if (dp.length) return out;
  // Its own line count skips these, so every line after one would be off.
  if (addedPlusPlus(f.diff)) out.push('corev-skills can\'t count an added line that starts with "++ ": write it another way');
  const lines = newSideLines(f.diff);
  for (const e of f.expect) {
    if (!Number.isInteger(e.line) || !lines.get(e.path)?.has(e.line)) out.push(`${e.path || "(no file)"}:${e.line || "?"} isn't a new line in the diff`);
    if (!e.mentions.length || e.mentions.some((m) => !m || m.trim() !== m)) out.push(`${e.path}:${e.line}: give at least one word the finding must contain`);
  }
  return out;
}

/** What is still missing from a list of fixtures. Empty: enough. */
export function missingFixtures(list: PublishFixture[]): string[] {
  const seeded = list.filter((f) => !f.clean).length;
  const clean = list.length - seeded;
  const out: string[] = [];
  if (seeded < NEEDED.seeded) out.push(`${NEEDED.seeded - seeded} more seeded fixture${NEEDED.seeded - seeded === 1 ? "" : "s"}`);
  if (clean < NEEDED.clean) out.push(`${NEEDED.clean - clean} clean fixture`);
  return out;
}

/** The fixture as its file in corev-skills. */
export const fixtureFile = (f: PublishFixture) =>
  `${JSON.stringify({ description: f.description.trim(), language: f.language, diff: f.diff, clean: f.clean, expect: f.expect.map((e) => ({ path: e.path, line: e.line, mentions: e.mentions })) }, null, 2)}\n`;
