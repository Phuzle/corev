/**
 * Unified-diff helpers: label every line with its number so the model can cite
 * it, and record which lines a review comment may be attached to.
 */

export type Side = "RIGHT" | "LEFT";

/** One commentable line: its number on `side`, and its number on the other side (context lines have both). */
export interface AnchorLine {
  line: number;
  other: number | null;
  kind: "add" | "del" | "ctx";
  text: string;
}

/** Per file: hunks, each a list of commentable lines per side. */
export type Anchors = Record<string, { old_path: string; hunks: { RIGHT: AnchorLine[]; LEFT: AnchorLine[] }[] }>;

export interface AnnotatedDiff {
  text: string;
  anchors: Anchors;
  files: { path: string; old_path: string; status: "added" | "deleted" | "modified" | "renamed"; additions: number; deletions: number; binary: boolean }[];
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function annotateDiff(diff: string): AnnotatedDiff {
  const out: string[] = [];
  const anchors: Anchors = {};
  const files: AnnotatedDiff["files"] = [];
  let file: AnnotatedDiff["files"][number] | null = null;
  let path: string | null = null;
  let oldPath: string | null = null;
  let left = 0;
  let right = 0;
  let inHunk = false;

  const startFile = (p: string, op: string) => {
    path = p;
    anchors[p] ??= { old_path: op, hunks: [] };
    file = { path: p, old_path: op, status: "modified", additions: 0, deletions: 0, binary: false };
    files.push(file);
  };

  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      inHunk = false;
      path = oldPath = null;
      file = null;
      out.push(raw);
      // Binary files have no ---/+++ lines; take the name from the header.
      const m = raw.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (m) oldPath = m[1];
      continue;
    }
    if (!inHunk && raw.startsWith("--- ")) {
      const p = raw.slice(4).trim();
      oldPath = p.startsWith("a/") ? p.slice(2) : p === "/dev/null" ? null : p;
      out.push(raw);
      continue;
    }
    if (!inHunk && raw.startsWith("+++ ")) {
      const p = raw.slice(4).trim();
      const newPath = p.startsWith("b/") ? p.slice(2) : p === "/dev/null" ? null : p;
      startFile(newPath ?? oldPath ?? "unknown", oldPath ?? newPath ?? "unknown");
      if (!newPath) file!.status = "deleted";
      else if (!oldPath) file!.status = "added";
      else if (oldPath !== newPath) file!.status = "renamed";
      out.push(raw);
      continue;
    }
    if (!inHunk && raw.startsWith("Binary files ")) {
      const m = raw.match(/ and b\/(.+) differ$/);
      if (m && !path) {
        startFile(m[1], oldPath ?? m[1]);
        file!.binary = true;
      }
      out.push(raw);
      continue;
    }
    const h = raw.match(HUNK);
    if (h && path) {
      inHunk = true;
      left = Number(h[1]);
      right = Number(h[2]);
      anchors[path].hunks.push({ RIGHT: [], LEFT: [] });
      out.push(raw);
      continue;
    }
    if (!inHunk || !path) {
      out.push(raw);
      continue;
    }
    const hunk = anchors[path].hunks.at(-1)!;
    const tag = raw[0];
    const text = raw.slice(1);
    if (tag === "+") {
      hunk.RIGHT.push({ line: right, other: null, kind: "add", text });
      out.push(`R${String(right).padEnd(5)}+${text}`);
      file!.additions++;
      right++;
    } else if (tag === "-") {
      hunk.LEFT.push({ line: left, other: null, kind: "del", text });
      out.push(`L${String(left).padEnd(5)}-${text}`);
      file!.deletions++;
      left++;
    } else if (tag === " " || raw === "") {
      if (raw === "" ) {
        // A blank line ends the diff or separates files; don't count it.
        out.push(raw);
        continue;
      }
      hunk.RIGHT.push({ line: right, other: left, kind: "ctx", text });
      hunk.LEFT.push({ line: left, other: right, kind: "ctx", text });
      out.push(`R${String(right).padEnd(5)} ${text}`);
      left++;
      right++;
    } else if (tag === "\\") {
      out.push(raw);
    } else {
      inHunk = false;
      out.push(raw);
    }
  }
  return { text: out.join("\n"), anchors, files };
}

export interface Anchor {
  ok: boolean;
  start_line: number;
  /** The anchored line(s) and a little context, for showing in the UI. */
  snippet: { tag: "+" | "-" | " "; old: number | null; new: number | null; text: string; hit: boolean }[];
  /** For GitLab positions: both numbers of the anchored line(s). */
  line_pair?: { old: number | null; new: number | null };
  start_pair?: { old: number | null; new: number | null };
}

/** Can a comment go on `path` at `line` (and optionally from `start`) on `side`? */
export function findAnchor(anchors: Anchors, path: string, side: Side, line: number, start = 0): Anchor {
  const f = anchors[path];
  for (const hunk of f?.hunks ?? []) {
    const lines = hunk[side];
    const i = lines.findIndex((l) => l.line === line);
    if (i < 0) continue;
    const s = start && start < line && lines.some((l) => l.line === start) ? start : 0;
    const pair = (l: AnchorLine) =>
      l.kind === "ctx"
        ? side === "RIGHT" ? { old: l.other, new: l.line } : { old: l.line, new: l.other }
        : side === "RIGHT" ? { old: null, new: l.line } : { old: l.line, new: null };
    const startIdx = s ? lines.findIndex((l) => l.line === s) : i;
    return {
      ok: true,
      start_line: s,
      snippet: snippet(hunk, side, s || line, line),
      line_pair: pair(lines[i]),
      start_pair: s ? pair(lines[startIdx]) : undefined,
    };
  }
  return { ok: false, start_line: 0, snippet: [] };
}

/** The hunk lines around [from, to] on `side`, in diff order, with 3 lines of context. */
function snippet(hunk: { RIGHT: AnchorLine[]; LEFT: AnchorLine[] }, side: Side, from: number, to: number) {
  // Rebuild the hunk in diff order: walk both sides by their shared context lines.
  const rows: Anchor["snippet"] = [];
  const r = hunk.RIGHT;
  const l = hunk.LEFT;
  let i = 0;
  let j = 0;
  while (i < r.length || j < l.length) {
    if (j < l.length && l[j].kind === "del") {
      rows.push({ tag: "-", old: l[j].line, new: null, text: l[j].text, hit: false });
      j++;
    } else if (i < r.length && r[i].kind === "add") {
      rows.push({ tag: "+", old: null, new: r[i].line, text: r[i].text, hit: false });
      i++;
    } else if (i < r.length) {
      rows.push({ tag: " ", old: r[i].other, new: r[i].line, text: r[i].text, hit: false });
      i++;
      j++;
    } else {
      j++;
    }
  }
  const num = (x: (typeof rows)[number]) => (side === "RIGHT" ? x.new : x.old);
  let first = -1;
  let last = -1;
  rows.forEach((x, k) => {
    const n = num(x);
    if (n !== null && n >= from && n <= to) {
      x.hit = true;
      if (first < 0) first = k;
      last = k;
    }
  });
  if (first < 0) return [];
  return rows.slice(Math.max(0, first - 3), Math.min(rows.length, last + 4));
}
