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

/** Runs `fn` over the prose only: fenced blocks and `inline code` stay as they are. */
function prose(md: string, fn: (s: string) => string): string {
  return parts(md)
    .map((p) => (p.code ? p.text : p.text.split(/(`+[^`\n]+`+)/).map((s, i) => (i % 2 ? s : fn(s))).join("")))
    .join("\n");
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`)\]]+/gi;
const cleanUrl = (u: string) => u.replace(/[.,;:!?*_]+$/, "");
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

/** Links to places nobody showed the model: it made them up, or was told to send something there. */
export function strangeLinks(md: string, s: Sources): string[] {
  const home = s.prUrl ? hostOf(s.prUrl) : "";
  const seen = s.seen.join("\n");
  const urls = [...new Set([...md.matchAll(URL_RE)].map((m) => cleanUrl(m[0])))];
  return urls.filter((u) => !(home && hostOf(u) === home) && !seen.includes(u));
}

const CLOSES = /\b(close[sd]?|closing|fix(?:e[sd])?|fixing|resolve[sd]?|resolving|implement(?:s|ed|ing)?)(\s*:?\s+)((?:[\w.-]+(?:\/[\w.-]+)+)?[#!]\d+|https?:\/\/\S+\/(?:issues|work_items|_workitems\/edit)\/\d+|[A-Z][A-Z0-9]+-\d+)/gi;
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

/**
 * The draft as it may go on a PR:
 *   - no HTML comments (nobody would see them) and no copy of corev's markers;
 *   - links and images only to places the model was shown;
 *   - @names don't notify anyone, and "Fixes #12" doesn't close an issue, unless the author wrote it;
 *   - no line a host or a bot would run as a command (`/approve`);
 *   - every chart says it wasn't model-checked.
 */
export function clean(md: string, s: Sources): string {
  let out = withoutMarkers(md.replace(/\r\n?/g, "\n"));
  // Again until none is left: taking one out can make another.
  while (/<!--[\s\S]*?-->/.test(out)) out = out.replace(/<!--[\s\S]*?-->/g, "");
  out = out.replace(/<!--/g, "&lt;!--");
  const bad = strangeLinks(out, s);
  // Longest first, so one link inside another doesn't leave its tail behind.
  for (const u of bad.sort((a, b) => b.length - a.length)) out = out.replaceAll(u, "(link removed)");
  out = out.replace(/!?\[([^\]\n]*)\]\(\s*<?\(link removed\)[^)\n]*\)?/g, "$1 (link removed)");
  out = prose(out, (t) =>
    t
      .replace(/(^|[^\w/@.])@([a-z\d](?:[\w.-]*\w)?(?:\/\w(?:[\w.-]*\w)?)?)/gi, (all, pre: string, name: string) => (hasMention(s.author, name) ? all : `${pre}\`@${name}\``))
      .replace(CLOSES, (all, word: string, _gap: string, ref: string) => (s.author.toLowerCase().includes(all.toLowerCase()) ? all : `${word} the issue in ${ref}`)),
  );
  out = out.replace(/^\/(?=\w+(?:\s|$))/gm, " /");
  out = out.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return noteCharts(out);
}

const hasMention = (author: string, name: string) => new RegExp(`@${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(author);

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

/** Cuts at the last heading or paragraph that fits; an open code block never survives the cut. */
export function cutTo(md: string, max: number): string {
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
    const kept = at > 0 ? room.slice(0, at) : out ? "" : room.slice(0, Math.max(0, room.lastIndexOf(" ")) || room.length);
    out = out && kept ? `${out}\n${kept}` : out || kept;
    break;
  }
  // A heading with nothing under it any more goes too.
  return out.replace(/(?:\n|^)#{1,6} [^\n]*\s*$/, "").trimEnd();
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
  const said = oneLine(input.left_out).replace(/[_*`]/g, "").slice(0, 200);
  if (!said && whole.length <= input.room) return { text: whole, left_out: null };
  const cutNote = said || "The end is left out.";
  const text = said ? `${whole}\n\n${note(said)}` : whole;
  if (said && text.length <= input.room) return { text, left_out: said };
  const body = cutTo(input.body, input.room - input.header.length - note(cutNote).length - 4);
  if (body.length < 40) return null;
  return { text: [input.header, body, note(cutNote)].join("\n\n"), left_out: cutNote };
}
