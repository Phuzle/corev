import type { ProposalInput } from "./store";

/** A finding a reviewer rejected, with the reason they gave. */
export interface Rejection {
  /** The finding id, kept as evidence. */
  id?: string;
  path: string;
  category: string;
  title: string;
  reason: string;
}

export type ProposalDraft = Omit<ProposalInput, "scope">;

export const EXCEPTIONS_TAB = "Accepted exceptions";
const MAX_REASONS = 5;
const MAX_LINKS = 50;

const clip = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max - 1).trimEnd() + "…");
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const normPath = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");

/** The file itself, then each folder above it, then "" (the whole repo). */
function prefixes(path: string): string[] {
  const parts = path.split("/");
  const out = [path];
  for (let i = parts.length - 1; i > 0; i--) out.push(parts.slice(0, i).join("/"));
  out.push("");
  return out;
}

const depth = (prefix: string) => (prefix ? prefix.split("/").length : 0);

/**
 * Groups rejected findings by category and the deepest path prefix that holds
 * at least `minCount` of them (a file, a folder, or the whole repo), and
 * drafts one proposal per group with the reasons and finding ids as evidence.
 * Pure: no model, no store. Pass the drafts to MemoryStore.propose, whose
 * proposal keys keep a dismissed group from coming back.
 */
export function proposeFromRejections(rejections: readonly Rejection[], opts: { minCount?: number } = {}): ProposalDraft[] {
  const minCount = Math.max(2, opts.minCount ?? 3);
  const byCategory = new Map<string, Rejection[]>();
  for (const r of rejections) {
    const category = clip(oneLine(r.category).toLowerCase().replace(/`/g, ""), 40);
    const path = normPath(r.path);
    if (!category || !path) continue;
    byCategory.set(category, [...(byCategory.get(category) ?? []), { ...r, category, path }]);
  }

  const drafts: ProposalDraft[] = [];
  for (const [category, list] of [...byCategory].sort(([a], [b]) => a.localeCompare(b))) {
    const under = new Map<string, number[]>();
    list.forEach((r, i) => {
      for (const p of prefixes(r.path)) under.set(p, [...(under.get(p) ?? []), i]);
    });
    const candidates = [...under.keys()].sort((a, b) => depth(b) - depth(a) || under.get(b)!.length - under.get(a)!.length || a.localeCompare(b));
    const claimed = new Set<number>();
    for (const prefix of candidates) {
      const group = under.get(prefix)!.filter((i) => !claimed.has(i));
      if (group.length < minCount) continue;
      group.forEach((i) => claimed.add(i));
      drafts.push(draft(category, prefix, group.map((i) => list[i]), list));
    }
  }
  return drafts;
}

function draft(category: string, prefix: string, group: Rejection[], all: Rejection[]): ProposalDraft {
  const isFile = all.some((r) => r.path === prefix);
  const paths = prefix === "" ? [] : [isFile ? prefix : `${prefix}/**`];
  const where = paths.length ? `in \`${paths[0]}\`` : "in this repo";

  const reasons = new Map<string, { text: string; n: number }>();
  for (const r of group) {
    const text = clip(oneLine(r.reason), 200);
    if (!text) continue;
    const k = text.toLowerCase();
    reasons.set(k, { text: reasons.get(k)?.text ?? text, n: (reasons.get(k)?.n ?? 0) + 1 });
  }
  const top = [...reasons.values()].sort((a, b) => b.n - a.n || a.text.localeCompare(b.text)).slice(0, MAX_REASONS);

  const body = [
    `Don't report \`${category}\` findings ${where}: reviewers rejected ${group.length} of them.`,
    ...(top.length ? ["", "Reasons given:", ...top.map((r) => `- ${r.text}${r.n > 1 ? ` (${r.n}×)` : ""}`)] : []),
  ].join("\n");

  const titles = [...new Set(group.map((r) => clip(oneLine(r.title), 120)).filter(Boolean))];
  return {
    tab_name: EXCEPTIONS_TAB,
    body,
    paths,
    languages: [],
    tags: [category],
    source: "proposed:rejected_findings",
    evidence: {
      text: clip(`${group.length} rejected findings: ${titles.join("; ")}`, 1_000),
      links: [...new Set(group.flatMap((r) => (r.id ? [`finding:${r.id}`] : [])))].slice(0, MAX_LINKS),
    },
    key: `rejected:${category}:${prefix || "*"}`,
  };
}
