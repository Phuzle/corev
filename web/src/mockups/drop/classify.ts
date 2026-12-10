// Works out what was dropped or pasted on the app: from file names and types,
// `text/uri-list` and plain text. Nothing here acts on it; the overlay asks first.
import { bundleLinks, bundlePrs, demoPatch, demoRepoUrl, exportMeta, type HostId, importUpload, queue, recent, repos, review } from "../data";

export type DropSource = "drop" | "paste";
export type DropKind = "pr" | "prs" | "skill" | "patch" | "repo" | "export" | "unknown";
/** States the mockup screen can show: every kind, plus the drag itself. */
export type DemoKind = DropKind | "drag";
export const demoKinds: DemoKind[] = ["pr", "prs", "skill", "patch", "repo", "export", "unknown", "drag"];

export interface PrRef {
  host: HostId;
  /** owner/repo, or group/subgroup/repo, or org/project/repo. */
  repo: string;
  /** "#482" or "!311". */
  ref: string;
  url: string;
  title?: string;
  files?: number;
  additions?: number;
  deletions?: number;
}

export interface RepoRef {
  host: HostId;
  repo: string;
  /** host/owner/repo, as typed. */
  display: string;
  /** Already in Repositories. */
  added: boolean;
}

export interface PatchFile {
  path: string;
  add: number;
  del: number;
}

export interface FoundSkill {
  name: string;
  detail: string;
  /** Has a script, kept as a reference file and never run. */
  script?: boolean;
  /** Tool whose rules file is converted ("Cursor", "Claude Code"…). */
  via?: string;
}

interface Base {
  source: DropSource;
  /** Other dropped files corev can't use, left out. */
  ignored?: string[];
}

export type Recognised = Base &
  (
    | { kind: "pr"; pr: PrRef }
    | { kind: "prs"; prs: PrRef[] }
    | { kind: "skill"; name: string; tab: "upload" | "convert" | "paste"; skills: FoundSkill[] }
    | { kind: "patch"; name: string; files: PatchFile[] }
    | { kind: "repo"; repo: RepoRef }
    | { kind: "export"; name: string }
    | { kind: "unknown"; name: string }
  );

// ───────────── links ─────────────

const prPatterns: { re: RegExp; host: HostId; parts: (m: RegExpExecArray) => [repo: string, ref: string] }[] = [
  { re: /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i, host: "github", parts: (m) => [m[1], `#${m[2]}`] },
  { re: /^https?:\/\/[^/]*gitlab[^/]*\/(.+?)\/-\/merge_requests\/(\d+)/i, host: "gitlab", parts: (m) => [m[1], `!${m[2]}`] },
  { re: /^https?:\/\/(?:www\.)?bitbucket\.org\/([\w.-]+\/[\w.-]+)\/pull-requests\/(\d+)/i, host: "bitbucket", parts: (m) => [m[1], `#${m[2]}`] },
  { re: /^https?:\/\/dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+)\/pullrequest\/(\d+)/i, host: "azure", parts: (m) => [`${m[1]}/${m[2]}/${m[3]}`, `!${m[4]}`] },
  // Gitea, Forgejo, Codeberg
  { re: /^https?:\/\/[^/]+\/([\w.-]+\/[\w.-]+)\/pulls\/(\d+)/i, host: "gitea", parts: (m) => [m[1], `#${m[2]}`] },
  // GitHub Enterprise Server
  { re: /^https?:\/\/[^/]*github[^/]*\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i, host: "github", parts: (m) => [m[1], `#${m[2]}`] },
];

const knownPrs = [
  { host: review.host, repo: review.repo, ref: review.ref, title: review.title, files: review.files, additions: review.additions, deletions: review.deletions },
  ...queue.map((q) => ({ host: q.host, repo: q.repo, ref: q.ref, title: q.title, files: q.files, additions: q.additions, deletions: q.deletions })),
  ...recent.map((r) => ({ host: r.host, repo: r.repo, ref: r.ref, title: r.title })),
  ...bundlePrs(),
];

function withDetails(p: PrRef): PrRef {
  const k = knownPrs.find((x) => x.repo.toLowerCase() === p.repo.toLowerCase() && x.ref === p.ref);
  return k ? { ...p, ...k, host: p.host } : p;
}

export function parsePr(token: string): PrRef | null {
  const t = token.trim().replace(/[),.;]+$/, "");
  for (const p of prPatterns) {
    const m = p.re.exec(t);
    if (m) {
      const [repo, ref] = p.parts(m);
      return withDetails({ host: p.host, repo, ref, url: t });
    }
  }
  // Shorthand: owner/repo#123 or group/repo!12
  const s = /^([\w.-]+(?:\/[\w.-]+)+)([#!])(\d+)$/.exec(t);
  if (s) {
    const known = repos.find((r) => r.name.toLowerCase() === s[1].toLowerCase());
    return withDetails({ host: known?.host ?? "github", repo: s[1], ref: `${s[2]}${s[3]}`, url: t });
  }
  return null;
}

const repoHosts: [RegExp, HostId][] = [
  [/github/i, "github"],
  [/gitlab/i, "gitlab"],
  [/bitbucket/i, "bitbucket"],
  [/codeberg|gitea|forgejo/i, "gitea"],
];

export function parseRepo(token: string): RepoRef | null {
  const t = token.trim().replace(/[),.;]+$/, "");
  const m = /^(?:https?:\/\/|git@)([^/:]+)[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob|-\/tree)\/.*)?\/?$/i.exec(t);
  if (!m) return null;
  const host = repoHosts.find(([re]) => re.test(m[1]))?.[1];
  if (!host) return null;
  const repo = `${m[2]}/${m[3]}`;
  return { host, repo, display: `${m[1].replace(/^www\./, "")}/${repo}`, added: repos.some((r) => r.name.toLowerCase() === repo.toLowerCase()) };
}

// ───────────── patches ─────────────

export function isDiff(text: string) {
  return /^diff --git /m.test(text) || (/^--- \S/m.test(text) && /^\+\+\+ \S/m.test(text) && /^@@ /m.test(text));
}

/** Files and added/removed lines in a unified diff. */
export function parsePatch(text: string): PatchFile[] {
  const lines = text.split(/\r?\n/);
  const files: PatchFile[] = [];
  let cur: PatchFile | null = null;
  let header = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const git = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (git) {
      cur = { path: git[2], add: 0, del: 0 };
      files.push(cur);
      header = true;
      continue;
    }
    if (line.startsWith("@@")) {
      header = false;
      continue;
    }
    // A file header is "--- a/x" directly followed by "+++ b/x"; a removed "-- comment" line is not.
    if (line.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ")) {
      if (!header) {
        const path = lines[i + 1].slice(4).split("\t")[0].replace(/^b\//, "");
        cur = { path: path === "/dev/null" ? line.slice(4).replace(/^a\//, "") : path, add: 0, del: 0 };
        files.push(cur);
      }
      header = true;
      i += 1;
      continue;
    }
    if (!cur || header) continue;
    if (line.startsWith("+")) cur.add += 1;
    else if (line.startsWith("-")) cur.del += 1;
  }
  return files;
}

// ───────────── skills ─────────────

const rulesFiles: [RegExp, string][] = [
  [/\.mdc$/i, "Cursor"],
  [/(^|\/)claude\.md$/i, "Claude Code"],
  [/(^|\/)agents\.md$/i, "AGENTS.md"],
  [/copilot-instructions\.md$/i, "GitHub Copilot"],
  [/\.windsurfrules$/i, "Windsurf"],
  [/\.clinerules$/i, "Cline"],
];

const isExport = (name: string) => /corev-export.*\.zip$/i.test(name);
const isPatch = (name: string) => /\.(patch|diff)$/i.test(name);
const rulesTool = (name: string) => rulesFiles.find(([re]) => re.test(name))?.[1];

/** A file or folder the Skills page import understands. */
export function isSkillFile(name: string, dir = false) {
  if (isExport(name) || isPatch(name)) return false;
  return dir || /\.(zip|md)$/i.test(name) || !!rulesTool(name);
}

const isSkillMd = (text: string) => /^---\r?\n[\s\S]*?^name:\s*\S/m.test(text) && text.trimStart().startsWith("---");

/** Skills in a zip or folder. The mockup can't look inside, so it uses the sample upload. */
const uploadSkills: FoundSkill[] = [...new Set(importUpload.entries.filter((e) => e.path.endsWith("SKILL.md") && !e.path.startsWith("__MACOSX")).map((e) => e.path.split("/")[0]))].map((name) => {
  const files = importUpload.entries.filter((e) => e.path.startsWith(`${name}/`));
  return { name, detail: `${files.length} ${files.length === 1 ? "file" : "files"}`, script: files.some((f) => /\/scripts\//.test(f.path)) };
});

const baseName = (name: string) =>
  name
    .split("/")
    .pop()!
    .replace(/\.(md|mdc)$/i, "")
    .replace(/^\./, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");

// ───────────── what was dropped ─────────────

export interface InFile {
  name: string;
  dir: boolean;
  file?: File | null;
}

function fromText(text: string, source: DropSource): Recognised | null {
  const t = text.trim();
  if (!t) return null;
  if (isDiff(t)) return { kind: "patch", source, name: "the pasted diff", files: parsePatch(t) };
  if (isSkillMd(t)) {
    const name = /^name:\s*(.+)$/m.exec(t)?.[1].trim() ?? "pasted skill";
    return { kind: "skill", source, name: "the pasted SKILL.md", tab: "paste", skills: [{ name, detail: "SKILL.md" }] };
  }
  const tokens = t.split(/\s+/).filter((x) => x && !x.startsWith("#"));
  const prs: PrRef[] = [];
  for (const tok of tokens) {
    const p = parsePr(tok);
    if (p && !prs.some((x) => x.repo === p.repo && x.ref === p.ref)) prs.push(p);
  }
  if (prs.length === 1) return { kind: "pr", source, pr: prs[0] };
  if (prs.length > 1) return { kind: "prs", source, prs };
  const repo = tokens.map(parseRepo).find(Boolean);
  if (repo) return { kind: "repo", source, repo };
  return null;
}

async function fromFiles(files: InFile[], source: DropSource): Promise<Recognised | null> {
  if (files.length === 0) return null;
  const used = new Set<InFile>();
  const ignoredOf = () => files.filter((f) => !used.has(f)).map((f) => f.name);

  const exp = files.find((f) => !f.dir && isExport(f.name));
  if (exp) {
    used.add(exp);
    return { kind: "export", source, name: exp.name, ignored: ignoredOf() };
  }

  const patch = files.find((f) => !f.dir && isPatch(f.name));
  if (patch) {
    used.add(patch);
    let parsed: PatchFile[] = [];
    try {
      if (patch.file && patch.file.size < 2_000_000) parsed = parsePatch(await patch.file.text());
    } catch {
      /* unreadable: show the name only */
    }
    return { kind: "patch", source, name: patch.name, files: parsed, ignored: ignoredOf() };
  }

  const skillFiles = files.filter((f) => isSkillFile(f.name, f.dir));
  if (skillFiles.length > 0) {
    const skills: FoundSkill[] = [];
    for (const f of skillFiles) {
      used.add(f);
      const via = rulesTool(f.name);
      if (via) skills.push({ name: baseName(f.name), detail: `${f.name}, converted`, via });
      else if (f.dir || /\.zip$/i.test(f.name)) skills.push(...uploadSkills.map((s) => ({ ...s, detail: `${f.name} · ${s.detail}` })));
      else skills.push({ name: /^skill$/i.test(baseName(f.name)) ? "dropped-skill" : baseName(f.name), detail: f.name });
    }
    const tab = skillFiles.some((f) => rulesTool(f.name)) ? "convert" : "upload";
    return { kind: "skill", source, name: skillFiles[0].name, tab, skills, ignored: ignoredOf() };
  }

  return { kind: "unknown", source, name: files.length === 1 ? files[0].name : `${files.length} files`, ignored: files.length > 1 ? files.map((f) => f.name) : undefined };
}

/** Files first (they're what the user meant), then links and text. */
export async function recognise(files: InFile[], text: string, source: DropSource): Promise<Recognised> {
  const t = text.trim();
  const name = /^https?:\/\/\S+$/.test(t) ? t : t ? "this text" : "this";
  return (await fromFiles(files, source)) ?? fromText(text, source) ?? { kind: "unknown", source, name };
}

/** Reads a drop. Entries must be read before the event handler returns, so call this synchronously. */
export function recogniseTransfer(dt: DataTransfer, source: DropSource): Promise<Recognised> {
  const files: InFile[] = [];
  for (const item of Array.from(dt.items)) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    const file = item.getAsFile();
    files.push({ name: entry?.name ?? file?.name ?? "file", dir: !!entry?.isDirectory, file });
  }
  if (files.length === 0) for (const f of Array.from(dt.files)) files.push({ name: f.name, dir: false, file: f });
  const text = dt.getData("text/uri-list") || dt.getData("text/plain");
  return recognise(files, text, source);
}

export function recogniseClipboard(cd: DataTransfer): Promise<Recognised> | null {
  const files: InFile[] = Array.from(cd.files).map((f) => ({ name: f.name, dir: false, file: f }));
  const text = cd.getData("text/uri-list") || cd.getData("text/plain");
  if (files.length === 0 && !text.trim()) return null;
  return recognise(files, text, "paste");
}

/** One state of the overlay, for the mockup screen. */
export function demoItem(kind: DropKind): Recognised {
  switch (kind) {
    case "pr":
      return { kind: "pr", source: "paste", pr: parsePr(review.url)! };
    case "prs":
      return { kind: "prs", source: "paste", prs: bundleLinks.map((u) => parsePr(u)!) };
    case "skill":
      return { kind: "skill", source: "drop", name: importUpload.fileName, tab: "upload", skills: uploadSkills.map((s) => ({ ...s, detail: `${importUpload.fileName} · ${s.detail}` })) };
    case "patch":
      return { kind: "patch", source: "drop", name: demoPatch.name, files: demoPatch.files };
    case "repo":
      return { kind: "repo", source: "paste", repo: parseRepo(demoRepoUrl)! };
    case "export":
      return { kind: "export", source: "drop", name: exportMeta.file };
    case "unknown":
      return { kind: "unknown", source: "drop", name: "invoice.pdf" };
  }
}
