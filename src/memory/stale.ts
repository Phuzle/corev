import { matchGlob } from "../engine/skills";
import type { MemoryEntry } from "./types";

const DAY = 24 * 60 * 60 * 1000;

export type StaleReason = "paths_gone" | "unused" | "review_due";

export interface StaleEntry {
  id: string;
  reasons: StaleReason[];
  /** Globs that match no file. */
  dead_paths: string[];
}

/**
 * Flags entries that need upkeep: a path glob that matches no file any more,
 * no use in `unusedDays` (counted from creation when never used), or a
 * review-by date that has passed. Pass `existingPaths: null` when the file
 * list is unknown, e.g. for tenant-wide entries, to skip the path check.
 */
export function staleEntries(entries: readonly MemoryEntry[], existingPaths: readonly string[] | null, now: number, unusedDays: number): StaleEntry[] {
  const out: StaleEntry[] = [];
  for (const e of entries) {
    const reasons: StaleReason[] = [];
    const dead = existingPaths ? e.paths.filter((g) => !existingPaths.some((p) => matchGlob(g, p))) : [];
    if (dead.length) reasons.push("paths_gone");
    if ((e.last_used ?? e.created) < now - unusedDays * DAY) reasons.push("unused");
    if (e.review_by !== null && e.review_by <= now) reasons.push("review_due");
    if (reasons.length) out.push({ id: e.id, reasons, dead_paths: dead });
  }
  return out;
}
