import { SKILL_LIMITS } from "../../engine/skills";
import { safeEntryName, readZip, ZipError } from "../zip";
import { skillChecksum } from "../market";
import { discoverSkills, type Found, stripTopFolder, textFiles } from "./discover";
import { checkSourceUrl, type Fetch, SourceError, sourceFetch } from "./fetch";
import { sha256Hex } from "./server";

// One-time imports (T-18): a zip, a folder or the URL of one SKILL.md, read once and copied in.
// Nothing is followed afterwards: an import has no updates. The skills keep their own bare names
// (they are the workspace's own now), so a built-in's name is refused. The pin is the sha256 of
// what was read, so the save can check it is the same thing the preview showed.

export type { ImportKind } from "../../shared/skill-sources";
import type { ImportKind } from "../../shared/skill-sources";

export interface ImportInput {
  kind: ImportKind;
  /** zip: the file's bytes. */
  data?: Uint8Array;
  /** folder: every file, by its path in the folder. `left`: one the browser didn't send, and why. */
  files?: ({ path: string; text: string } | { path: string; left: LeftOut })[];
  /** zip or folder: its name, as the origin of each skill. */
  label?: string;
  /** url: an https URL of one SKILL.md (a GitHub file page works too). git: the repo. */
  url?: string;
  /** git: what to read, and how to sign in (none, token or a connected account; no deploy key). */
  ref?: string | null;
  subfolder?: string | null;
  auth?: "none" | "token" | "account";
  auth_user?: string | null;
  secret?: string | null;
}

/** Why a file of an upload isn't taken in. */
export type LeftOut = "large" | "binary";

export interface ImportRead {
  /** What was read: the zip, the folder or the URL, for the origin line. */
  label: string;
  /** sha256 of the zip, of the folder's manifest, or of the SKILL.md. */
  pin: string;
  found: Found[];
  errors: string[];
}

const ZIP_MAX = 16 * 1024 * 1024;
const FOLDER_FILES_MAX = 2000;
const FOLDER_BYTES_MAX = 16 * 1024 * 1024;
const LABEL_RE = /[^\w .()@+-]/g;

const cleanLabel = (s: string | undefined, fallback: string) => (s ?? "").replace(LABEL_RE, "").trim().slice(0, 100) || fallback;

/** github.com/o/r/blob/<ref>/<path> → raw.githubusercontent.com/o/r/<ref>/<path>, so a file page works. */
export function rawUrl(url: string): string {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(url);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : url;
}

/** Reads an import into skills, without storing anything. */
export async function readImport(input: ImportInput, fetch?: Fetch): Promise<ImportRead> {
  if (input.kind === "zip") {
    const data = input.data;
    if (!data?.length) throw new SourceError(400, "upload the zip");
    if (data.length > ZIP_MAX) throw new SourceError(413, `the zip is larger than ${ZIP_MAX / 1024 / 1024} MB`);
    let raw: Map<string, Uint8Array>;
    try {
      raw = stripTopFolder(readZip(data, { maxEntries: FOLDER_FILES_MAX, maxFileBytes: SKILL_LIMITS.fileBytes, maxTotalBytes: FOLDER_BYTES_MAX }));
    } catch (e) {
      if (e instanceof ZipError) throw new SourceError(422, e.message);
      throw e;
    }
    const text = textFiles(raw);
    const left = new Map([...raw.keys()].filter((p) => text[p] === undefined).map((p) => [p, "binary" as const]));
    return found(text, cleanLabel(input.label, "upload.zip"), `sha256:${sha256Hex(data)}`, left);
  }
  if (input.kind === "folder") {
    const list = input.files ?? [];
    if (!list.length) throw new SourceError(400, "pick a folder with a SKILL.md in it");
    if (list.length > FOLDER_FILES_MAX) throw new SourceError(413, `the folder has more than ${FOLDER_FILES_MAX} files`);
    const files = new Map<string, { text: string } | { left: LeftOut }>();
    let total = 0;
    for (const f of list) {
      const path = String(f?.path ?? "").replace(/\\/g, "/");
      if (!safeEntryName(path)) throw new SourceError(422, `unsafe path in the folder: ${JSON.stringify(path.slice(0, 200))}`);
      if (files.has(path)) throw new SourceError(422, `duplicate path in the folder: ${path}`);
      if ("left" in f) {
        files.set(path, { left: f.left === "large" ? "large" : "binary" });
        continue;
      }
      if (typeof f.text !== "string") throw new SourceError(400, `${path}: send text files only`);
      total += f.text.length;
      if (total > FOLDER_BYTES_MAX) throw new SourceError(413, "the folder is larger than 16 MB");
      files.set(path, f.text.length > SKILL_LIMITS.fileBytes ? { left: "large" } : f.text.includes("\u0000") ? { left: "binary" } : { text: f.text });
    }
    const flat: Record<string, string> = {};
    const left = new Map<string, LeftOut>();
    for (const [p, f] of stripTopFolder(files)) {
      if ("left" in f) left.set(p, f.left);
      else flat[p] = f.text;
    }
    return found(flat, cleanLabel(input.label, "folder"), skillChecksum(flat), left);
  }
  if (input.kind === "url") {
    const url = rawUrl(checkSourceUrl(String(input.url ?? "")).href);
    const u = new URL(url);
    const { bytes } = await sourceFetch(url, { host: u.host, fetch, maxBytes: SKILL_LIMITS.skillMdBytes });
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new SourceError(422, "that URL isn't a text file");
    }
    return found({ "SKILL.md": text }, `${u.host}${u.pathname}`.slice(0, 200), `sha256:${sha256Hex(bytes)}`);
  }
  if (input.kind === "git") throw new SourceError(500, "a git import is read by SkillSources");
  throw new SourceError(400, "import a zip, a folder or the URL of a SKILL.md");
}

const WHY: Record<LeftOut, string> = { large: `larger than ${SKILL_LIMITS.fileBytes / 1024} KB, so it was left out`, binary: "not a text file, so it was left out" };

function found(files: Record<string, string>, label: string, pin: string, left = new Map<string, LeftOut>()): ImportRead {
  // No publisher: an import's skills are the workspace's own, under their bare names.
  const d = discoverSkills(files, { publisher: "", topLevel: true });
  const errors = d.errors.map((e) => `${e.origin}: ${e.message}`);
  // Files left out of a skill that was found, or a SKILL.md that made one go missing: not the rest of the upload.
  for (const [p, why] of left) if (/(^|\/)SKILL\.md$/.test(p) || d.skills.some((f) => p.startsWith(f.path ? `${f.path}/` : ""))) errors.push(`${p}: ${WHY[why]}`);
  if (!d.skills.length && !errors.length) errors.push("no SKILL.md found: put one at the root, in <name>/ or in skills/<name>/");
  return { label, pin, found: d.skills, errors };
}
