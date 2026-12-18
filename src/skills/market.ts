// The skills marketplace (Phuzle/corev-skills): its index.json format, skill names with a
// publisher, checksums, and how the two sets of state decide whether a skill is on.
//
// Two sets of state, never mixed:
// - the marketplace's, the same for everyone: publisher, verified, version, licence,
//   checksum, preinstalled, default_on, status and reason (index.json, embedded for
//   preinstalled skills);
// - the workspace's or org's: installed, enabled, pinned version, source, forked, who
//   changed it (the tenant table skill_state, src/skills/store.ts).
import { createHash } from "node:crypto";

/** Phuzle's skills are addressed by their bare name; every other publisher's as `publisher/name`. */
export const DEFAULT_PUBLISHER = "phuzle";
/** Names corev keeps for itself, so no publisher can take them. */
export const RESERVED_PUBLISHERS = ["corev", "builtin", "tenant", "repo", "local", "workspace", "org", "new", "import"] as const;
export const SKILL_STATUSES = ["active", "deprecated", "revoked"] as const;
export type SkillStatus = (typeof SKILL_STATUSES)[number];

const PART_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface MarketPublisher {
  name: string;
  verified: boolean;
  url: string | null;
}

/** One skill in index.json. */
export interface MarketEntry {
  publisher: string;
  name: string;
  version: number;
  description: string;
  kind: string;
  author: string;
  licence: string;
  languages: string[];
  /** `sha256:` + hex of the folder's manifest (skillChecksum). */
  checksum: string;
  /** Built into the binary. */
  preinstalled: boolean;
  /** On in a workspace that hasn't chosen. */
  default_on: boolean;
  status: SkillStatus;
  reason: string | null;
}

export interface MarketIndex {
  schema: number;
  publishers: Record<string, MarketPublisher>;
  skills: MarketEntry[];
}

/** The index schema this corev reads. */
export const MARKET_SCHEMA = 1;

/**
 * A skill's library name: the bare name for the workspace's own skills, repo skills and
 * Phuzle's, `publisher/name` for anyone else's. It is the key everywhere (merging, routing,
 * read_skill, per-workspace state), so a third-party skill can never take a built-in's place
 * by sharing its name.
 */
export function skillRef(publisher: string | null | undefined, name: string): string {
  return !publisher || publisher === DEFAULT_PUBLISHER ? name : `${publisher}/${name}`;
}

/** Splits a library name into publisher and name. A bare name has no publisher. Null when malformed. */
export function parseSkillRef(ref: string): { publisher: string | null; name: string } | null {
  const parts = ref.split("/");
  if (parts.length === 1) return PART_RE.test(parts[0]) && parts[0].length <= 64 ? { publisher: null, name: parts[0] } : null;
  if (parts.length !== 2 || !parts.every((p) => PART_RE.test(p) && p.length <= 64)) return null;
  if ((RESERVED_PUBLISHERS as readonly string[]).includes(parts[0])) return null;
  return { publisher: parts[0] === DEFAULT_PUBLISHER ? null : parts[0], name: parts[1] };
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/**
 * A skill folder's checksum, as corev-skills computes it: sha256 of a manifest with one
 * `<sha256 of file>  <path>` line per file, sorted by path (what `sha256sum` prints).
 */
export function skillChecksum(files: Record<string, string | Uint8Array>): string {
  const manifest = Object.keys(files)
    .sort()
    .map((p) => `${sha256(files[p])}  ${p}\n`)
    .join("");
  return `sha256:${sha256(manifest)}`;
}

/** Parses and checks index.json. Throws with every problem found. */
export function parseMarketIndex(text: string): MarketIndex {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`index.json is not valid JSON: ${(e as Error).message}`);
  }
  const problems: string[] = [];
  const idx = raw as MarketIndex;
  if (!idx || typeof idx !== "object") throw new Error("index.json must be an object");
  if (idx.schema !== MARKET_SCHEMA) problems.push(`index.json has schema ${JSON.stringify(idx.schema)}; this corev reads schema ${MARKET_SCHEMA}`);
  if (!idx.publishers || typeof idx.publishers !== "object") problems.push("index.json has no publishers");
  if (!Array.isArray(idx.skills)) problems.push("index.json has no skills list");
  for (const e of Array.isArray(idx.skills) ? idx.skills : []) {
    const id = `${e?.publisher}/${e?.name}`;
    if (!PART_RE.test(String(e?.publisher)) || !PART_RE.test(String(e?.name))) problems.push(`${id}: publisher and name are kebab-case`);
    if (!idx.publishers?.[e.publisher]) problems.push(`${id}: unknown publisher`);
    if (!(SKILL_STATUSES as readonly string[]).includes(e.status)) problems.push(`${id}: unknown status ${JSON.stringify(e.status)}`);
    if (typeof e.checksum !== "string" || !/^sha256:[0-9a-f]{64}$/.test(e.checksum)) problems.push(`${id}: bad checksum`);
    if (typeof e.preinstalled !== "boolean" || typeof e.default_on !== "boolean") problems.push(`${id}: preinstalled and default_on are true or false`);
  }
  if (problems.length) throw new Error(problems.join("; "));
  return idx;
}

/** Why a skill is on or off, in the order that decides it. */
export type EnabledBecause = "revoked" | "locked" | "workspace" | "default";

export interface EnabledInput {
  /** The marketplace's state; null for the workspace's own skills. */
  market: Pick<MarketEntry, "status" | "default_on"> | null;
  /** A locked policy's choice for this skill, if a policy locks it. */
  locked?: boolean | null;
  /** The workspace's choice; null when it hasn't chosen. */
  enabled?: boolean | null;
  /** An admin turned this revoked skill back on. */
  allowRevoked?: boolean;
}

/**
 * Whether a skill is on: revoked (unless an admin turned it back on), then a locked policy,
 * then the workspace's choice, then the marketplace's default_on. The workspace's own skills
 * are on by default.
 */
export function resolveEnabled(i: EnabledInput): { enabled: boolean; because: EnabledBecause } {
  if (i.market?.status === "revoked" && !i.allowRevoked) return { enabled: false, because: "revoked" };
  if (typeof i.locked === "boolean") return { enabled: i.locked, because: "locked" };
  if (typeof i.enabled === "boolean") return { enabled: i.enabled, because: "workspace" };
  return { enabled: i.market ? i.market.default_on : true, because: "default" };
}
