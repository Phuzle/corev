import { createHash } from "node:crypto";

// corev's part of a PR description (T-22): the text between two markers. Everything outside
// them is the author's and is copied back byte for byte. Pure: no I/O.

export const START = "<!-- corev:start -->";
export const END = "<!-- corev:end -->";

const START_RE = /<!--[ \t]*corev:start[ \t]*-->/g;
const END_RE = /<!--[ \t]*corev:end[ \t]*-->/g;

export type Split =
  /** No markers: corev has written nothing here, or someone took its part out. */
  | { kind: "none" }
  | { kind: "block"; before: string; inner: string; after: string }
  /** A marker is missing, repeated or out of order: corev can't tell its text from the author's. */
  | { kind: "broken" };

export function splitBody(body: string): Split {
  const starts = [...body.matchAll(START_RE)];
  const ends = [...body.matchAll(END_RE)];
  if (!starts.length && !ends.length) return { kind: "none" };
  if (starts.length !== 1 || ends.length !== 1) return { kind: "broken" };
  const from = starts[0]!.index;
  const inside = from + starts[0]![0].length;
  const to = ends[0]!.index;
  if (to < inside) return { kind: "broken" };
  return { kind: "block", before: body.slice(0, from), inner: body.slice(inside, to), after: body.slice(to + ends[0]![0].length) };
}

/** Hosts change line endings and trailing spaces when they save: those aren't edits. */
export const sameText = (a: string, b: string) => tidy(a) === tidy(b);
const tidy = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();

/** corev's part as it is written: the markers, each on a line of its own, around `text`. */
export const blockOf = (text: string) => `${START}\n${text.trim()}\n${END}`;

/** `text` can't open or close corev's part itself. */
export function withoutMarkers(text: string): string {
  let out = text;
  // Again until none is left: taking one out can make another.
  for (let was = ""; was !== out; ) {
    was = out;
    out = out.replace(START_RE, "").replace(END_RE, "");
  }
  return out;
}

/**
 * The description with corev's part set to `text`. The author's text stays exactly as it is:
 * the part is replaced where it stands, or added at the end the first time. With broken
 * markers it throws, unless `repair` says a person asked to replace it: then the stray
 * markers go (only them), and the part is added at the end.
 */
export function putBlock(body: string, text: string, opts: { repair?: boolean } = {}): string {
  const s = splitBody(body);
  if (s.kind === "block") return `${s.before}${blockOf(text)}${s.after}`;
  if (s.kind === "broken") {
    if (!opts.repair) throw new Error("corev's markers in this description are damaged");
    return putBlock(withoutMarkers(body), text);
  }
  if (!body.trim()) return blockOf(text);
  const gap = /\n[ \t]*\r?\n[ \t]*$/.test(body) ? "" : /\n$/.test(body) ? "\n" : "\n\n";
  return `${body}${gap}${blockOf(text)}`;
}

/** Did the change touch corev's part only? Asked right before every write, whatever made `text`. */
export function onlyPart(was: string, now: string, text: string): boolean {
  const n = splitBody(now);
  if (n.kind !== "block" || !sameText(n.inner, text)) return false;
  const w = splitBody(was);
  if (w.kind === "block") return n.before === w.before && n.after === w.after;
  return n.after === "" && (n.before.startsWith(withoutMarkers(was)) || !was.trim());
}

/** The description without corev's part, and without the blank line corev put before it. */
export function dropBlock(body: string): string {
  const s = splitBody(body);
  if (s.kind !== "block") return body;
  if (!s.after.trim()) return s.before.replace(/\s+$/, "");
  return `${s.before.replace(/\n[ \t]*\r?\n$/, "\n")}${s.after}`;
}

/** The characters corev's part may use on this description, markers left out. */
export function roomFor(body: string, limit: number): number {
  const s = splitBody(body);
  const others = s.kind === "block" ? s.before.length + s.after.length : body.length + 2;
  return Math.max(0, limit - others - blockOf("").length);
}

/**
 * What stands where corev writes, as one short string: "none", or a hash of what is between the
 * markers. corev only overwrites a part whose signature it knows, so it never replaces a
 * person's words by accident.
 */
export function signature(body: string): string {
  const s = splitBody(body);
  if (s.kind === "none") return "none";
  const of = s.kind === "block" ? s.inner : body;
  return `${s.kind}:${createHash("sha256").update(tidy(of)).digest("hex").slice(0, 32)}`;
}
