import type { TriggerHost } from "../shared/triggers";
import { withoutMarkers } from "./block";

// What a model wrote, made safe and honest before it goes on a PR (T-22). The prompt asks for
// all of this; nothing here trusts that it listened. Pure: no I/O.

/** The longest description each host takes, in characters. */
export const HOST_LIMIT: Record<TriggerHost, number> = {
  github: 65_536,
  // GitLab allows about a million; Bitbucket Cloud and Data Center 32,768; Gitea sets none.
  gitlab: 1_000_000,
  gitea: 65_536,
  bitbucket: 32_768,
  azure: 4_000,
};
export const HOST_NAME: Record<TriggerHost, string> = { github: "GitHub", gitlab: "GitLab", gitea: "Gitea", bitbucket: "Bitbucket", azure: "Azure DevOps" };

/** No draft is longer than this, whatever the host takes: people have to read it. */
export const DRAFT_MAX = 20_000;

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

interface Part {
  code: boolean;
  text: string;
}

/** Splits markdown into prose lines and fenced code blocks (fences included). */
export function parts(md: string): Part[] {
  const out: Part[] = [];
  let open: string | null = null;
  let closed = false;
  for (const line of md.split("\n")) {
    const f = FENCE.exec(line);
    const starts = !open && !!f && !(f[1]![0] === "`" && f[2]!.includes("`"));
    const ends = !!open && !!f && f[1]![0] === open[0] && f[1]!.length >= open.length && !f[2]!.trim();
    const code = !!open || starts;
    const last = out.at(-1);
    if (last && last.code === code && !starts && !closed) last.text += `\n${line}`;
    else out.push({ code, text: line });
    closed = ends;
    if (starts) open = f![1]!;
    else if (ends) open = null;
  }
  return out;
}

// Hosts disagree on what is code in odd markdown: a fence inside a list, a backtick without its
// partner, text right under an HTML tag. What corev takes for code and a host doesn't would go
// out unchecked. So the text is first put in a shape every host reads the same way.

/** What can stand before a block on its line: spaces, quote marks, list markers. */
const LEAD = String.raw`(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*`;
const LOOSE_FENCE = new RegExp(`^(${LEAD})(\`{3,}|~{3,})(.*)$`);
/** A line hosts may read as HTML up to the next blank line, where markdown (and \`code\`) means nothing. */
const HTML_LINE = new RegExp(`^${LEAD}<(?!https?:)[a-z/!?]`, "i");

/** Every code block starts at the margin and ends; nothing follows an HTML line without a blank one. */
function plainBlocks(md: string): string {
  const out: string[] = [];
  let open: { fence: string; lead: RegExp } | null = null;
  const last = () => out.at(-1) ?? "";
  for (const line of md.split("\n")) {
    if (open) {
      const l = line.replace(open.lead, "");
      out.push(l);
      const f = FENCE.exec(l);
      if (f && f[1]![0] === open.fence[0] && f[1]!.length >= open.fence.length && !f[2]!.trim()) open = null;
      continue;
    }
    const m = LOOSE_FENCE.exec(line);
    if (m && !(m[2]![0] === "`" && m[3]!.includes("`"))) {
      if (last().trim()) out.push("");
      out.push(m[2]! + m[3]!);
      open = { fence: m[2]!, lead: new RegExp(`^[ \\t>]{0,${m[1]!.length}}`) };
      continue;
    }
    if (line.trim() && HTML_LINE.test(last()) && !HTML_LINE.test(line)) out.push("");
    out.push(line);
  }
  if (open) out.push(open.fence);
  return out.join("\n");
}

const MASK = /\ue000(\d+)\ue001/g;
const TABLE_ROW = /^[\s>]*[|:-][\s|:-]*$/;

/** The `code spans` of one line, or null when a backtick has no partner on it. */
function spansOf(line: string): [number, number][] | null {
  if (line.includes("\\`")) return null;
  const runs = [...line.matchAll(/`+/g)];
  const out: [number, number][] = [];
  for (let i = 0; i < runs.length; ) {
    const j = runs.findIndex((r, k) => k > i && r[0].length === runs[i]![0].length);
    if (j < 0) return null;
    out.push([runs[i]!.index, runs[j]!.index + runs[j]![0].length]);
    i = j + 1;
  }
  return out;
}

/**
 * Runs `fn` over the prose only: code blocks and `code spans` stay as they are. On a line where
 * hosts wouldn't agree on what is code, the backticks go and all of it is prose.
 */
function prose(md: string, fn: (s: string) => string): string {
  return parts(md)
    .map((p) => {
      if (p.code) return p.text;
      const kept: string[] = [];
      const lines = p.text.split("\n");
      const table = lines.some((l) => TABLE_ROW.test(l) && l.includes("-") && /[|:]/.test(l));
      const masked = lines.map((line) => {
        const spans = HTML_LINE.test(line) ? null : spansOf(line);
        // In a table, | ends the cell even inside backticks.
        if (!spans || (table && spans.some(([a, b]) => line.slice(a, b).includes("|")))) return line.replace(/\\*`/g, "");
        let out = "";
        let at = 0;
        for (const [a, b] of spans) {
          out += `${line.slice(at, a)}\ue000${kept.push(line.slice(a, b)) - 1}\ue001`;
          at = b;
        }
        return out + line.slice(at);
      });
      return fn(masked.join("\n")).replace(MASK, (_, i: string) => kept[Number(i)] ?? "");
    })
    .join("\n");
}

const URL_RE = /(?:[a-z][a-z0-9+.-]{1,20}:\/\/|www\.)[^\s<>"'`)\]|\ue000]+/gi;
const cleanUrl = (u: string) => u.replace(/[.,;:!?*_~]+$/, "");
const hostOf = (u: string) => {
  try {
    return new URL(u).host.toLowerCase();
  } catch {
    return "";
  }
};

export interface Sources {
  /** Text the model was given: a link from here may appear in what it writes. */
  seen: string[];
  /** The PR's own address, or its host: links there are fine. */
  prUrl: string | null;
  /** The author's text and the repo's template: mentions and closing words from here may be repeated. */
  author: string;
}

/** Is `u` in `text` as an address of its own, or the start of one? Not `docs.example.co` for `docs.example.com`. */
function shown(text: string, u: string): boolean {
  for (let i = text.indexOf(u); i >= 0; i = text.indexOf(u, i + 1)) {
    if (/^(?:$|[^\w.\-%@:\\]|[.:]+(?:$|[^\w]))/.test(text.slice(i + u.length, i + u.length + 8))) return true;
  }
  return false;
}

/** Links to places nobody showed the model: it made them up, or was told to send something there. */
export function strangeLinks(md: string, s: Sources): string[] {
  const home = s.prUrl ? hostOf(s.prUrl) : "";
  const seen = s.seen.join("\n");
  const known = new Map<string, boolean>();
  const isKnown = (u: string) => {
    // Markdown drops a backslash that a browser reads as a slash.
    if (!known.has(u)) known.set(u, (!!home && !u.includes("\\") && hostOf(u) === home) || shown(seen, u));
    return known.get(u)!;
  };
  const out = new Set<string>();
  for (const m of md.matchAll(URL_RE)) if (!isKnown(cleanUrl(m[0]))) out.add(cleanUrl(m[0]));
  // `https://known.example'.evil.test`: the quote ends the match, but not the host a browser reads.
  prose(md, (t) => {
    for (const m of t.matchAll(URL_RE)) {
      if (!/^[a-z]+:\/\/[^/?#]*$/i.test(m[0])) continue;
      const after = t.slice(m.index + m[0].length, m.index + m[0].length + 200);
      if (/\]\(<?$/.test(t.slice(Math.max(0, m.index - 3), m.index)) && /^>?\)/.test(after)) continue;
      if (/^["')\]|][^\s<\ue000]*[\w&%(@]/.test(after)) out.add(cleanUrl(m[0]));
    }
    return t;
  });
  return [...out];
}

/** Where a markdown link may point besides a full address that was checked: this page, or a path on the same host. */
const okTarget = (raw: string) => {
  const t = raw.replace(/^<|>$/g, "");
  return !/[\\\s]/.test(t) && /^(?:https?:\/\/|#|\.{0,2}\/(?!\/)|[\w-]+(?:[./][\w.-]*)*(?:$|[#?]))/i.test(t);
};

const CLOSES = /(?<![a-z0-9])(close[sd]?|closing|fix(?:e[sd])?|fixing|resolve[sd]?|resolving|implement(?:s|ed|ing)?)([\s:*_~[(]{1,10})(?:(?:issues?|bugs?|tickets?)\s+)?((?:[\w.-]+(?:\/[\w.-]+)*)?[#!]\d+|https?:\/\/[^\s)\]]+\/(?:issues|work_items|_workitems\/edit)\/\d+|[a-z][a-z0-9]+-\d+)/gi;
/** Turns "Fixes #12" into words that close nothing. */
const closesNothing = (md: string, author: string) =>
  md.replace(CLOSES, (all: string, word: string, gap: string, ref: string) => {
    // Only a tracker's key is in capitals: "fixes utf-8" is a sentence.
    if (/^[a-z]\w*-\d+$/i.test(ref) && ref !== ref.toUpperCase()) return all;
    if (quotes(author, all)) return all;
    const g = gap.replace(/:/g, "");
    return `${word} the issue in${/^[\s*_~]/.test(g) ? g : ` ${g}`}${ref}`;
  });
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Did the author write this, as whole words? "Fixes #12" isn't in "Fixes #123". */
const quotes = (author: string, text: string) => new RegExp(`(?<!\\w)${literal(text)}(?![\\w/-])`, "i").test(author);
const RAN = /\b(?:I|we|corev)(?:'ve| have| has)?\s+(?:also\s+)?(?:ran|run|executed|tested|benchmarked|model[- ]checked|built and ran)\b/i;

/** What is wrong with a draft, each as an instruction the model can act on. */
export function problems(md: string, s: Sources, maxChars: number): string[] {
  const out: string[] = [];
  if (!md.trim()) return ["the text is empty"];
  if (md.length > maxChars) out.push(`it is ${md.length} characters and at most ${maxChars} fit: leave out the least useful parts and say so in left_out`);
  const links = strangeLinks(md, s);
  if (links.length) out.push(`these links aren't in anything you were shown: ${links.slice(0, 3).join(", ")}. Use only links you were given`);
  if (md.includes("«redacted:")) out.push("it contains a masked value («redacted:…»): leave it out");
  const claim = RAN.exec(prose(md, (x) => x));
  if (claim) out.push(`"${claim[0]}" says something was run. corev never runs code: name the CI check that did, or list it as not run`);
  return out;
}

/** HTML that only formats. Without attributes: those can hide text or load things. */
const TAGS = "details|summary|sub|sup|kbd|b|i|em|strong|s|del|ins|code|p|ul|ol|li|table|thead|tbody|tr|th|td";
const OK_TAG = new RegExp(`<(?:/?(?:${TAGS})|details open|(?:br|hr) ?/?|https?://[^\\s<>]+)>`, "iy");
const PAIRED = new RegExp(`<(/?)(${TAGS})(?: open)?>`, "gi");

const okTags = (t: string) =>
  t.replace(/<(?![\s=]|$)/g, (c, at: number) => {
    OK_TAG.lastIndex = at;
    return OK_TAG.test(t) ? c : "&lt;";
  });

/** Follows tags over the prose: `stray` replaces an end without a start. Returns the text, and the tags still open. */
function follow(md: string, stray: (tag: string) => string): { md: string; open: string[] } {
  const open: string[] = [];
  const out = prose(md, (t) =>
    t.replace(PAIRED, (tag, end: string, name: string) => {
      const n = name.toLowerCase();
      if (!end) return open.push(n), tag;
      const i = open.lastIndexOf(n);
      if (i < 0) return stray(tag);
      open.length = i;
      return tag;
    }),
  );
  return { md: out, open };
}

/** Ends a code block or a <details> left open, so the text after corev's part isn't swallowed. */
export function closed(md: string): string {
  let out = md;
  let open: string | null = null;
  for (const line of md.split("\n")) {
    const f = FENCE.exec(line);
    if (!f) continue;
    if (!open) open = f[1]![0] === "`" && f[2]!.includes("`") ? null : f[1]!;
    else if (f[1]![0] === open[0] && f[1]!.length >= open.length && !f[2]!.trim()) open = null;
  }
  if (open) out += `\n${open}`;
  const tags = follow(out, (t) => t).open;
  return tags.length ? `${out}\n\n${tags.reverse().map((t) => `</${t}>`).join("")}` : out;
}

/** Names that would notify someone, unless the author named them too. */
const pingsNobody = (md: string, author: string) =>
  md
    .split("\n")
    .map((line) => {
      const urls: string[] = [];
      // A checked address may hold an @ of its own.
      // A bare address goes on into the code right after it, so they are set apart.
      const l = line.replace(/((?:https?:\/\/|www\.)[^\s<\ue000]*)(?=\ue000)/gi, "$1 ").replace(/(?<![a-z0-9])https?:\/\/[^\s<>"'`)\]|\ue000]+/gi, (u) => `\ue002${urls.push(u) - 1}\ue003`);
      return l
        // The second name of "a@b.com@name" stands on its own once a host links the address.
        .replace(/(@[\w./-]*)(?=@)/g, "$1 ")
        .replace(/(?<![a-z0-9])@(\w(?:[\w.@/-]*\w)?)/gi, (all, name: string, at: number, l: string) => {
          if (quotes(author, all)) return all;
          const next = l[at + all.length];
          // Next to other code the backticks would run together, and in HTML they mean nothing.
          const safe = HTML_LINE.test(l) || l[at - 1] === "\ue001" || next === "\ue000" ? name.replaceAll("@", " ") : `\`${all}\``;
          // Right behind a bare address it would become part of it.
          return /(?:https?:\/\/|www\.|\ue003)[^\s<]*$/i.test(l.slice(0, at)) ? ` ${safe}` : safe;
        })
        .replace(/\ue002(\d+)\ue003/g, (_, i: string) => urls[Number(i)] ?? "");
    })
    .join("\n");

/**
 * The draft as it may go on a PR:
 *   - no HTML comments (nobody would see them), no copy of corev's markers, no hidden text;
 *   - links and images only to places the model was shown;
 *   - @names don't notify anyone, and "Fixes #12" doesn't close an issue, unless the author wrote it;
 *   - no line a host or a bot would run as a command (`/approve`);
 *   - code blocks and <details> end, so the author's text after them stays visible;
 *   - every chart says it wasn't model-checked.
 */
export function clean(md: string, s: Sources): string {
  let out = md
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029\u0085\v\f]/g, " ")
    // Nothing that turns text around, and none of the characters used as placeholders here.
    .replace(/[\0\u202a-\u202e\u2066-\u2069\ue000-\ue003]/g, "");
  out = withoutMarkers(out);
  // Again until none is left: taking one out can make another.
  while (/<!--[\s\S]*?-->/.test(out)) out = out.replace(/<!--[\s\S]*?-->/g, "");
  out = plainBlocks(out.replace(/<!--/g, "&lt;!--"));
  out = prose(out, (t) =>
    okTags(
      t
        // Escapes and entities that spell a link or a name.
        .replace(/\\+([/:@&]|#(?=\d))/g, "$1")
        .replace(/\\+</g, "&lt;")
        .replace(/&(?!(?:lt|gt|amp|quot|nbsp|ndash|mdash|hellip|times|rarr|larr);)(?=#?\w+;)/g, "&amp;")
        // Not a link definition: those can hide text, and point a link elsewhere.
        .replace(/\]:/g, "] :"),
    ),
  );
  // Longest first, so one link inside another doesn't leave its tail behind.
  for (const u of strangeLinks(out, s).sort((a, b) => b.length - a.length)) out = out.replaceAll(u, "(link removed)");
  out = prose(out, (t) =>
    t
      .replace(/!?\[([^\]\n]*)\]\(\s*<?\(link removed\)[^)\n]*\)?/g, "$1 (link removed)")
      .replace(/<\(link removed\)>/g, "(link removed)")
      .replace(/<(?=\(link removed\))/g, " &lt;")
      .replace(/([^\s([])(?=\(link removed\))/g, "$1 "),
  );
  // Tags that turned into text may have hidden where a block starts.
  out = plainBlocks(follow(out, (t) => t.replace("<", " &lt;")).md);
  out = prose(out, (t) => pingsNobody(closesNothing(t.replace(/\]\((?=\s*(<[^>]*>|[^\s)]*))/g, (all, to: string) => (okTarget(to) ? all : "] (")), s.author), s.author));
  out = out.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return noteCharts(closed(out.replace(/^\/(?=\w+(?:\s|$))/gm, " /")));
}

/** One sentence from a model, as words only: nothing in it can link, notify, close or run. */
export const words = (s: string) =>
  oneLine(
    closesNothing(s.replace(/<!--|-->|\S*(?:\/\/|www\.)\S*/gi, " "), "")
      .replace(/^\s*\//, "")
      .replace(/[^\p{L}\p{N}\s.,;:'"%()+/–—-]/gu, " "),
  ).replace(/ +([.,;:)])/g, "$1");

export const CHART_NOTE = "_Drawn from the code. Not model-checked._";

/** corev has no model checker, so a chart must not look like proof. */
function noteCharts(md: string): string {
  const ps = parts(md);
  return ps
    .map((p, i) => {
      if (!p.code || !/^ {0,3}[`~]{3,}\s*(mermaid|tla|tlaplus|alloy|statechart|plantuml)\b/i.test(p.text)) return p.text;
      const near = `${ps[i - 1]?.text.slice(-300) ?? ""}\n${ps[i + 1]?.text.slice(0, 300) ?? ""}`;
      return /not (?:been )?model[- ]checked/i.test(near) ? p.text : `${CHART_NOTE}\n\n${p.text}`;
    })
    .join("\n");
}

export interface CiRun {
  name: string;
  url: string | null;
  state: string;
}

export const NOT_RUN = "corev reviews without running code.";
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * What the skill asked for and corev can't do, and the CI checks the draft leans on. The model
 * writes them where the skill has a place for them; whatever it left out is added here.
 */
export function withChecks(md: string, notRun: string[], ran: CiRun[]): string {
  const add: string[] = [];
  // A check that is only named gets its link too, so people can look for themselves.
  const runs = ran.map((r) => ({ name: r.name, url: r.url?.replace(/[\s()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`) ?? null }));
  const missingRuns = runs.filter((r) => (r.url ? !md.includes(r.url) : !md.includes(r.name)));
  if (missingRuns.length) add.push(`**Ran in CI:** ${missingRuns.map((r) => (r.url ? `[${esc(r.name)}](${r.url})` : esc(r.name))).join(", ")}`);
  const items = notRun.map(oneLine).filter(Boolean);
  const missing = items.filter((n) => !md.includes(n));
  if (missing.length) add.push(`**Not run:**\n${missing.map((n) => `- ${n}`).join("\n")}`);
  if (items.length && !md.includes(NOT_RUN)) add.push(NOT_RUN);
  return [md, ...add].join("\n\n").trim();
}
const esc = (s: string) => oneLine(s).replace(/[[\]\\`*_<>]/g, "\\$&");

/** Cuts at the last heading or paragraph that fits. What the cut leaves open is closed, inside `max`. */
export function cutTo(md: string, max: number): string {
  for (let room = max; room > 0; ) {
    const out = closed(cutAt(md, room));
    if (out.length <= max) return out;
    room -= out.length - max;
  }
  return "";
}

function cutAt(md: string, max: number): string {
  if (md.length <= max) return md;
  if (max <= 0) return "";
  const ps = parts(md);
  let out = "";
  for (const p of ps) {
    const next = out ? `${out}\n${p.text}` : p.text;
    if (next.length <= max) {
      out = next;
      continue;
    }
    if (p.code) break;
    const room = p.text.slice(0, max - (out ? out.length + 1 : 0));
    const at = Math.max(room.lastIndexOf("\n\n"), room.lastIndexOf("\n#"), room.lastIndexOf("\n- "));
    const kept = at > 0 ? room.slice(0, at) : out ? "" : wholeWords(room);
    out = out && kept ? `${out}\n${kept}` : out || kept;
    break;
  }
  // A heading with nothing under it any more goes too.
  return out.replace(/(?:\n|^)#{1,6} [^\n]*\s*$/, "").trimEnd();
}

/** Up to a space that isn't inside `code` or a tag: half of either means something else. */
function wholeWords(s: string): string {
  for (let at = s.lastIndexOf(" "); at > 0; at = s.lastIndexOf(" ", at - 1)) {
    const out = s.slice(0, at);
    if (spansOf(out.slice(out.lastIndexOf("\n") + 1)) && !/<[^>]*$/.test(out)) return out;
  }
  return "";
}

export interface Fitted {
  text: string;
  /** What had to go, in a few words; null when all of it fits. */
  left_out: string | null;
}

/** corev's part as it goes on the PR: who wrote it, the draft, and a note when it was shortened. At most `room` characters. */
export function fit(input: { body: string; header: string; left_out: string; room: number; host: TriggerHost }): Fitted | null {
  const limit = HOST_LIMIT[input.host].toLocaleString("en-US");
  const note = (what: string) => `_Shortened: ${HOST_NAME[input.host]} takes ${limit} characters. ${what}_`;
  const whole = [input.header, input.body].join("\n\n");
  const said = words(input.left_out).slice(0, 200).trim();
  if (!said && whole.length <= input.room) return { text: whole, left_out: null };
  const cutNote = said || "The end is left out.";
  const text = said ? `${whole}\n\n${note(said)}` : whole;
  if (said && text.length <= input.room) return { text, left_out: said };
  const body = cutTo(input.body, input.room - input.header.length - note(cutNote).length - 4);
  if (body.length < 40) return null;
  return { text: [input.header, body, note(cutNote)].join("\n\n"), left_out: cutNote };
}
