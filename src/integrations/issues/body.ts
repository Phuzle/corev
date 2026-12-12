import type { Finding, JobChange } from "../../review";
import { neverSend } from "../../policy/never-send";
import { redactText, type RedactOptions } from "../../policy/redact";
import type { IssueSeverity } from "../../shared/issues";

// What an issue says, built once as a small document and rendered per tracker:
// Markdown (Linear, GitHub, GitLab), Atlassian Document Format (Jira Cloud, REST v3)
// and wiki markup (Jira Data Center, REST v2).
//
// Never in an issue: a masked secret. Findings were written from redacted code, so they
// may quote «redacted:kind:n» placeholders; those become "[redacted]", a suggestion that
// holds one is left out, the whole text is redacted again with the repo's policy, and
// code from never-send paths isn't included.

export type Inline = { t: "text"; v: string; bold?: boolean; code?: boolean; link?: string };
export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "md"; v: string } // text the model wrote: Markdown, rendered as paragraphs elsewhere
  | { t: "h"; level: 2 | 3; c: Inline[] }
  | { t: "code"; v: string; lang?: string }
  | { t: "list"; items: Inline[][] }
  | { t: "tasks"; items: Inline[][] }
  | { t: "rule" }
  | { t: "small"; c: Inline[] };

export interface IssueDraft {
  title: string;
  doc: Block[];
  /** The most severe finding's severity. */
  severity: IssueSeverity;
  findings: string[];
}

export interface DraftEnv {
  ws: string;
  reviewId: string;
  /** corev's own address, for the link back to the review. */
  baseUrl: string;
  change: JobChange;
  /** Who it was filed for: a member's name; empty in Personal and for rules. */
  by: string;
  /** The repo's guardrails (redaction, never-send). */
  redact: RedactOptions;
  neverSend: readonly string[];
  includeSnippet: boolean;
  rule?: string;
}

const SEV_ORDER: IssueSeverity[] = ["nit", "minor", "major", "critical"];
export const sevRank = (s: string) => SEV_ORDER.indexOf(s as IssueSeverity);
const cap = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------- scrubbing

const MASK = /«redacted:[^»]{0,80}»/g;

/** Masks become "[redacted]"; then the policy's redaction runs again (a model may echo a secret it saw elsewhere). */
export function scrub(text: string, opts: RedactOptions): string {
  const once = text.replace(MASK, "[redacted]");
  const r = redactText(once, { ...opts, secrets: opts.secrets ?? true });
  return r.text.replace(MASK, "[redacted]");
}

function scrubDoc(doc: Block[], opts: RedactOptions): Block[] {
  const s = (v: string) => scrub(v, opts);
  const inl = (c: Inline[]) => c.map((x) => ({ ...x, v: s(x.v) }));
  return doc.map((b) => {
    switch (b.t) {
      case "p":
      case "h":
      case "small":
        return { ...b, c: inl(b.c) };
      case "md":
      case "code":
        return { ...b, v: s(b.v) };
      case "list":
      case "tasks":
        return { ...b, items: b.items.map(inl) };
      default:
        return b;
    }
  });
}

// ---------------------------------------------------------------- permalinks

/** A link to the finding's lines at the reviewed commit, or null when the host has no web view corev knows. */
export function permalink(c: Pick<JobChange, "provider" | "ref" | "repo" | "head_sha" | "base_sha" | "url">, f: Pick<Finding, "path" | "old_path" | "side" | "line" | "start_line">): string | null {
  const left = f.side === "LEFT";
  const sha = left ? c.base_sha : c.head_sha;
  const path = (left ? f.old_path || f.path : f.path).split("/").map(encodeURIComponent).join("/");
  const start = f.start_line && f.start_line < f.line ? f.start_line : 0;
  if (!sha || !path) return null;
  const host = c.ref.split("/")[0] ?? "";
  switch (c.provider) {
    case "github":
      return `https://${host}/${c.repo}/blob/${sha}/${path}#L${start ? `${start}-L${f.line}` : f.line}`;
    case "gitlab":
      return `https://${host}/${c.repo}/-/blob/${sha}/${path}#L${start ? `${start}-${f.line}` : f.line}`;
    case "gitea": {
      const repo = c.ref.slice(0, c.ref.lastIndexOf("#"));
      return `https://${repo}/src/commit/${sha}/${path}#L${start ? `${start}-L${f.line}` : f.line}`;
    }
    case "bitbucket": {
      const repo = c.ref.slice(0, c.ref.lastIndexOf("#"));
      if (host === "bitbucket.org") return `https://${repo}/src/${sha}/${path}#lines-${start ? `${start}:${f.line}` : f.line}`;
      const [, project, slug] = repo.split("/").slice(-3);
      const origin = c.url ? new URL(c.url).origin : `https://${host}`;
      return `${origin}/projects/${project}/repos/${slug}/browse/${path}?at=${sha}#${start ? `${start}-${f.line}` : f.line}`;
    }
    case "azure": {
      if (!c.url) return null;
      const m = /^(.*\/_git\/[^/]+)\/pullrequest\//.exec(c.url);
      if (!m) return null;
      return `${m[1]}?path=/${path}&version=GC${sha}&line=${start || f.line}&lineEnd=${f.line}&lineStartColumn=1&lineEndColumn=1`;
    }
    default:
      return null;
  }
}

export function reviewLink(baseUrl: string, ws: string, id: string, finding?: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/w/${encodeURIComponent(ws)}/reviews/${encodeURIComponent(id)}${finding ? `?finding=${encodeURIComponent(finding)}` : ""}`;
}

// ---------------------------------------------------------------- drafts

const t = (v: string, o: Omit<Inline, "t" | "v"> = {}): Inline => ({ t: "text", v, ...o });

function where(f: Finding, env: DraftEnv): Inline[] {
  const loc = `${f.path}:${f.start_line && f.start_line < f.line ? `${f.start_line}-` : ""}${f.line}${f.side === "LEFT" ? " (removed line)" : ""}`;
  const link = permalink(env.change, f);
  return [t(loc, { code: true, ...(link ? { link } : {}) })];
}

function prLine(env: DraftEnv): Inline[] {
  const c = env.change;
  const pr = c.number ? `#${c.number}` : c.head_label || "change";
  return [
    t("Repository: ", { bold: true }), t(c.repo || c.ref, { code: true }),
    t(" · "), t(c.number ? "Pull request: " : "Change: ", { bold: true }),
    c.url ? t(`${pr} ${c.title}`.trim(), { link: c.url }) : t(`${pr} ${c.title}`.trim()),
    ...(c.head_sha ? [t(" · "), t("Commit: ", { bold: true }), t(c.head_sha.slice(0, 12), { code: true })] : []),
  ];
}

function snippetOf(f: Finding): string {
  return (f.snippet ?? []).map((l) => `${l.tag === " " || !l.tag ? " " : l.tag} ${l.text}`).join("\n");
}

function findingBlocks(f: Finding, env: DraftEnv, heading: boolean): Block[] {
  const blocked = !!neverSend(f.path, env.neverSend) || (f.old_path ? !!neverSend(f.old_path, env.neverSend) : false);
  const out: Block[] = [];
  if (heading) out.push({ t: "h", level: 3, c: [t(`${cap(f.severity)} · ${f.category}: ${f.title}`)] });
  else out.push({ t: "p", c: [t(`${cap(f.severity)} · ${f.category}`, { bold: true }), t(" finding from corev's review")] });
  out.push({ t: "p", c: [t("Where: ", { bold: true }), ...where(f, env)] });
  if (f.body.trim()) out.push({ t: "md", v: f.body.trim() });
  if (!blocked && env.includeSnippet && f.snippet?.length) out.push({ t: "code", v: snippetOf(f), lang: "diff" });
  if (!blocked && f.suggestion.trim() && !f.suggestion.includes("«redacted:")) {
    out.push({ t: "p", c: [t("Suggested change", { bold: true })] });
    out.push({ t: "code", v: f.suggestion.replace(/\n+$/, "") });
  }
  return out;
}

function footer(env: DraftEnv, ids: string[]): Block[] {
  return [
    { t: "rule" },
    { t: "p", c: prLine(env) },
    { t: "p", c: [t("Open the review in corev", { link: reviewLink(env.baseUrl, env.ws, env.reviewId, ids.length === 1 ? ids[0] : undefined) })] },
    { t: "small", c: [t(`Filed by corev (AI code review)${env.by ? ` for ${env.by}` : ""}${env.rule ? `, rule "${env.rule}"` : ""}. Written by an AI model: check it before acting on it. Finding ${ids.length === 1 ? "id" : "ids"}: ${ids.join(", ")}.`)] },
  ];
}

const TITLE_MAX = 240;
const clip = (s: string, n = TITLE_MAX) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** One issue for one finding. */
export function draftOne(f: Finding, env: DraftEnv): IssueDraft {
  const doc = [...findingBlocks(f, env, false), ...footer(env, [f.id])];
  return {
    title: scrub(clip(`[corev] ${cap(f.severity)}: ${f.title}`), env.redact),
    doc: scrubDoc(doc, env.redact),
    severity: f.severity as IssueSeverity,
    findings: [f.id],
  };
}

/** One issue for several findings: a checklist, then each finding's details. */
export function draftMany(fs: Finding[], env: DraftEnv): IssueDraft {
  if (fs.length === 1) return draftOne(fs[0]!, env);
  const sorted = [...fs].sort((a, b) => sevRank(b.severity) - sevRank(a.severity));
  const top = sorted[0]!.severity as IssueSeverity;
  const c = env.change;
  const name = c.number ? `${c.repo}#${c.number}` : c.repo || c.ref;
  const doc: Block[] = [
    { t: "p", c: [t(`corev found ${fs.length} problems in `), c.url ? t(name, { link: c.url }) : t(name, { code: true }), t(". Tick each one off as it's fixed.")] },
    { t: "tasks", items: sorted.map((f) => [t(`${cap(f.severity)} · ${f.category}: `, { bold: true }), t(f.title), t(" — "), ...where(f, env)]) },
    { t: "h", level: 2, c: [t("Details")] },
    ...sorted.flatMap((f) => findingBlocks(f, env, true)),
    ...footer(env, sorted.map((f) => f.id)),
  ];
  return {
    title: scrub(clip(`[corev] ${fs.length} findings in ${name}${c.title ? `: ${c.title}` : ""}`), env.redact),
    doc: scrubDoc(doc, env.redact),
    severity: top,
    findings: sorted.map((f) => f.id),
  };
}

/** Keeps a document under a tracker's size limit: details go first, then the code blocks. */
export function fitDoc(doc: Block[], render: (d: Block[]) => string, max: number): Block[] {
  if (render(doc).length <= max) return doc;
  const lean = doc.filter((b) => b.t !== "code");
  if (render(lean).length <= max) return lean;
  const detailsAt = lean.findIndex((b) => b.t === "h" && b.level === 2);
  const foot = lean.slice(lean.findIndex((b) => b.t === "rule"));
  const short: Block[] = [...(detailsAt >= 0 ? lean.slice(0, detailsAt) : lean.slice(0, 3)), { t: "p", c: [t("(Details are in the corev review: the full text was too long for this tracker.)")] }, ...foot];
  return short;
}

// ---------------------------------------------------------------- Markdown

const mdEscape = (s: string) => s.replace(/([\\`*_[\]<>|])/g, "\\$1");

/** `**x **` isn't bold in CommonMark (nor `*x *` in Jira): keep edge spaces outside the markers. */
const wrap = (s: string, mark: string) => {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)!;
  return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : s;
};

function mdInline(c: Inline[]): string {
  return c
    .map((x) => {
      let s = x.code ? `\`${x.v.replace(/`/g, "'")}\`` : mdEscape(x.v);
      if (x.bold && !x.code) s = wrap(s, "**");
      if (x.link) s = `[${s}](${x.link.replace(/[()\s]/g, encodeURIComponent)})`;
      return s;
    })
    .join("");
}

const fence = (v: string) => "`".repeat(Math.max(3, ...[...v.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));

export function toMarkdown(doc: Block[]): string {
  return doc
    .map((b) => {
      switch (b.t) {
        case "p":
          return mdInline(b.c);
        case "md":
          return b.v;
        case "h":
          return `${"#".repeat(b.level)} ${mdInline(b.c)}`;
        case "code": {
          const f = fence(b.v);
          return `${f}${b.lang ?? ""}\n${b.v}\n${f}`;
        }
        case "list":
          return b.items.map((i) => `- ${mdInline(i)}`).join("\n");
        case "tasks":
          return b.items.map((i) => `- [ ] ${mdInline(i)}`).join("\n");
        case "rule":
          return "---";
        case "small":
          return `<sub>${mdInline(b.c)}</sub>`;
      }
    })
    .join("\n\n");
}

// ---------------------------------------------------------------- the model's Markdown, read lightly

/** `code`, **bold** and [text](url) in a line of the model's text; everything else stays text. */
export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0;
  for (const m of s.matchAll(re)) {
    if (m.index! > last) out.push(t(s.slice(last, m.index)));
    if (m[1] !== undefined) out.push(t(m[1], { code: true }));
    else if (m[2] !== undefined) out.push(t(m[2], { bold: true }));
    else out.push(t(m[3]!, { link: m[4] }));
    last = m.index! + m[0].length;
  }
  if (last < s.length) out.push(t(s.slice(last)));
  return out;
}

/** The model's Markdown as plain blocks: fenced code, bullet lists and paragraphs. */
export function mdBlocks(md: string): Block[] {
  const out: Block[] = [];
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    const f = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(line);
    if (f) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(f[1]!)) body.push(lines[i++]!);
      i++;
      out.push({ t: "code", v: body.join("\n"), ...(f[2] ? { lang: f[2] } : {}) });
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) items.push(parseInline(lines[i++]!.replace(/^\s*[-*]\s+/, "")));
      out.push({ t: "list", items });
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^\s*([-*]\s+|`{3,}|~{3,})/.test(lines[i]!)) para.push(lines[i++]!.trim());
    out.push({ t: "p", c: parseInline(para.join(" ").replace(/^#+\s*/, "")) });
  }
  return out;
}

const expand = (doc: Block[]): Exclude<Block, { t: "md" }>[] => doc.flatMap((b) => (b.t === "md" ? (mdBlocks(b.v) as Exclude<Block, { t: "md" }>[]) : [b]));

// ---------------------------------------------------------------- Jira Cloud: ADF

type Adf = Record<string, unknown>;

function adfInline(c: Inline[]): Adf[] {
  return c
    .filter((x) => x.v)
    .map((x) => {
      const marks: Adf[] = [];
      if (x.bold) marks.push({ type: "strong" });
      if (x.code) marks.push({ type: "code" });
      if (x.link) marks.push({ type: "link", attrs: { href: x.link } });
      return { type: "text", text: x.v, ...(marks.length ? { marks } : {}) };
    });
}

const para = (c: Inline[]): Adf => ({ type: "paragraph", content: adfInline(c) });

export function toAdf(doc: Block[]): Adf {
  let n = 0;
  const content = expand(doc).map((b): Adf => {
    switch (b.t) {
      case "p":
        return para(b.c);
      case "h":
        return { type: "heading", attrs: { level: b.level }, content: adfInline(b.c) };
      case "code":
        return { type: "codeBlock", ...(b.lang ? { attrs: { language: b.lang } } : {}), content: b.v ? [{ type: "text", text: b.v }] : [] };
      case "list":
        return { type: "bulletList", content: b.items.map((i) => ({ type: "listItem", content: [para(i)] })) };
      case "tasks":
        return { type: "taskList", attrs: { localId: `corev-tasks-${++n}` }, content: b.items.map((i, k) => ({ type: "taskItem", attrs: { localId: `corev-task-${n}-${k + 1}`, state: "TODO" }, content: adfInline(i) })) };
      case "rule":
        return { type: "rule" };
      case "small":
        return { type: "paragraph", content: adfInline(b.c).map((x) => (x.marks ? x : { ...x, marks: [{ type: "em" }] })) };
    }
  });
  return { type: "doc", version: 1, content };
}

// ---------------------------------------------------------------- Jira Data Center: wiki markup

const wikiEscape = (s: string) => s.replace(/([{}[\]*_|^~+?\\-])/g, "\\$1");

function wikiInline(c: Inline[]): string {
  return c
    .map((x) => {
      let s = x.code ? `{{${x.v.replace(/[{}]/g, "")}}}` : wikiEscape(x.v);
      if (x.bold && !x.code) s = wrap(s, "*");
      if (x.link) s = `[${s}|${x.link.replace(/[|\]\s]/g, encodeURIComponent)}]`;
      return s;
    })
    .join("");
}

export function toWiki(doc: Block[]): string {
  return expand(doc)
    .map((b) => {
      switch (b.t) {
        case "p":
          return wikiInline(b.c);
        case "h":
          return `h${b.level}. ${wikiInline(b.c)}`;
        case "code":
          return `{noformat}\n${b.v.replace(/\{noformat\}/g, "{ noformat}")}\n{noformat}`;
        case "list":
          return b.items.map((i) => `* ${wikiInline(i)}`).join("\n");
        case "tasks":
          return b.items.map((i) => `* (?) ${wikiInline(i)}`).join("\n");
        case "rule":
          return "----";
        case "small":
          return `~${wikiInline(b.c)}~`;
      }
    })
    .join("\n\n");
}
