import { createHash } from "node:crypto";
import { SKILL_LIMITS } from "../../engine/skills";
import { DEFAULT_ZIP_LIMITS, readZip, ZipError } from "../zip";
import { type MarketEntry, parseMarketIndex, skillChecksum } from "../market";
import { discoverSkills, type Found, stripTopFolder, tagsOf, textFiles } from "./discover";
import { type Fetch, SourceError, sourceFetch } from "./fetch";

// Private servers: an https index.json in the corev-skills format, and one zip per skill, so
// plain nginx, S3 or Artifactory can serve them. Each entry's zip is found at its `zip` field
// (a URL relative to the index) or at skills/<publisher>/<name>.zip next to the index. A zip
// holds the skill's folder (SKILL.md at its root, or in one top folder). Its files must match
// the entry's checksum, so the index and the zips can't disagree, and the install is pinned
// to the zip's sha256.

const INDEX_MAX = 2 * 1024 * 1024;
const ZIP_MAX = 8 * 1024 * 1024;
const SKILL_ZIP_LIMITS = { maxEntries: SKILL_LIMITS.filesPerSkill * 4, maxFileBytes: SKILL_LIMITS.fileBytes, maxTotalBytes: Math.min(DEFAULT_ZIP_LIMITS.maxTotalBytes, 16 * 1024 * 1024) };

export interface ServerAuth {
  /** Headers for the server's own host; sourceFetch drops them on a redirect elsewhere. */
  headers: Record<string, string>;
  ca: string | null;
}

export interface ServerEntry {
  entry: MarketEntry & { zip?: string };
  zipUrl: string;
}

export interface ServerIndex {
  /** sha256 of index.json, so a check knows when anything changed. */
  pin: string;
  entries: ServerEntry[];
}

export const sha256Hex = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

function request(indexUrl: string, auth: ServerAuth, fetch?: Fetch) {
  return { host: new URL(indexUrl).host, auth: auth.headers, ca: auth.ca, fetch };
}

/** Reads a server's index.json. */
export async function readServerIndex(indexUrl: string, auth: ServerAuth, fetch?: Fetch): Promise<ServerIndex> {
  const { bytes } = await sourceFetch(indexUrl, { ...request(indexUrl, auth, fetch), maxBytes: INDEX_MAX, headers: { accept: "application/json" } });
  let idx;
  try {
    idx = parseMarketIndex(new TextDecoder().decode(bytes));
  } catch (e) {
    throw new SourceError(502, (e as Error).message.slice(0, 500));
  }
  const entries = idx.skills.map((entry) => {
    const e = entry as MarketEntry & { zip?: string };
    const rel = typeof e.zip === "string" && e.zip ? e.zip : `skills/${e.publisher}/${e.name}.zip`;
    return { entry: e, zipUrl: new URL(rel, indexUrl).href };
  });
  return { pin: `sha256:${sha256Hex(bytes)}`, entries };
}

/** Downloads one skill's zip, checks it against the index, and returns it as found. */
export async function fetchServerSkill(e: ServerEntry, indexUrl: string, auth: ServerAuth, publisher: string, fetch?: Fetch): Promise<Found & { pin: string; version: number }> {
  const { bytes } = await sourceFetch(e.zipUrl, { ...request(indexUrl, auth, fetch), maxBytes: ZIP_MAX });
  let raw: Map<string, Uint8Array>;
  try {
    raw = stripTopFolder(readZip(bytes, SKILL_ZIP_LIMITS));
  } catch (err) {
    if (err instanceof ZipError) throw new SourceError(422, `${e.entry.name}.zip: ${err.message}`);
    throw err;
  }
  const files = textFiles(raw);
  const checksum = skillChecksum(Object.fromEntries(raw));
  if (checksum !== e.entry.checksum) throw new SourceError(422, `${e.entry.name}: the zip's files don't match the checksum in index.json`);
  const found = discoverSkills(files, { publisher });
  const skill = found.skills.find((f) => f.path === "" && f.skill.name === e.entry.name);
  if (!skill) throw new SourceError(422, `${e.entry.name}.zip: ${found.errors[0]?.message ?? "no SKILL.md for this skill at the zip's root"}`);
  return {
    ...skill,
    path: `skills/${e.entry.publisher}/${e.entry.name}`,
    publisher: e.entry.publisher,
    licence: skill.licence ?? (e.entry.licence || null),
    author: skill.author ?? (e.entry.author || null),
    ...tagsOf(skill.skill, e.entry),
    pin: `sha256:${sha256Hex(bytes)}`,
    version: e.entry.version,
  };
}
