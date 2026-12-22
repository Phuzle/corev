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
  /** folder: every file, by its path in the folder. */
  files?: { path: string; text: string }[];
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
    return found(textFiles(raw), cleanLabel(input.label, "upload.zip"), `sha256:${sha256Hex(data)}`);
  }
  if (input.kind === "folder") {
    const list = input.files ?? [];
    if (!list.length) throw new SourceError(400, "pick a folder with a SKILL.md in it");
    if (list.length > FOLDER_FILES_MAX) throw new SourceError(413, `the folder has more than ${FOLDER_FILES_MAX} files`);
    const files = new Map<string, string>();
    let total = 0;
    for (const f of list) {
      const path = String(f?.path ?? "").replace(/\\/g, "/");
      if (!safeEntryName(path)) throw new SourceError(422, `unsafe path in the folder: ${JSON.stringify(path.slice(0, 200))}`);
      if (typeof f.text !== "string") throw new SourceError(400, `${path}: send text files only`);
      if (files.has(path)) throw new SourceError(422, `duplicate path in the folder: ${path}`);
      total += f.text.length;
      if (total > FOLDER_BYTES_MAX) throw new SourceError(413, "the folder is larger than 16 MB");
      if (f.text.length <= SKILL_LIMITS.fileBytes && !f.text.includes("\u0000")) files.set(path, f.text);
    }
    const flat = Object.fromEntries(stripTopFolder(files));
    return found(flat, cleanLabel(input.label, "folder"), skillChecksum(flat));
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

function found(files: Record<string, string>, label: string, pin: string): ImportRead {
  // No publisher: an import's skills are the workspace's own, under their bare names.
  const d = discoverSkills(files, { publisher: "", topLevel: true });
  const errors = d.errors.map((e) => `${e.origin}: ${e.message}`);
  if (!d.skills.length && !errors.length) errors.push("no SKILL.md found: put one at the root, in <name>/ or in skills/<name>/");
  return { label, pin, found: d.skills, errors };
}
