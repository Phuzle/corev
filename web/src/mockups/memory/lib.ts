// Helpers for the memory screens (no components here, so fast refresh keeps working).
import { BookA, Blocks, CircleSlash, LifeBuoy, Lightbulb, ListChecks, type LucideIcon, ScanSearch, ShieldHalf, SlidersHorizontal, Sparkles, StickyNote, ThumbsDown, ThumbsUp, UsersRound } from "lucide-react";
import type { Edition } from "../data";
import { type MemEntry, type MemScope, memEntries, memScopes, memTabs, type ProposalFrom, type ScopeLevel, type TabIconId } from "./data";

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** 840 → "840", 1700 → "1.7k", 8000 → "8k". */
export function fmtTokens(n: number) {
  if (n < 1000) return String(Math.round(n));
  return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

/** Rough token count for a note: about 4 characters per token. */
export const estimateTokens = (text: string) => Math.max(10, Math.round(text.length / 4 / 5) * 5);

/** Personal has one user: every person is "You" there. */
export function who(name: string, edition: Edition) {
  if (name === "corev") return "corev";
  return edition === "personal" ? "You" : name;
}

export const tabIcons: Record<TabIconId, { icon: LucideIcon; label: string }> = {
  architecture: { icon: Blocks, label: "Architecture" },
  conventions: { icon: ListChecks, label: "Conventions" },
  exceptions: { icon: CircleSlash, label: "Exceptions" },
  glossary: { icon: BookA, label: "Glossary" },
  ownership: { icon: UsersRound, label: "Ownership" },
  security: { icon: ShieldHalf, label: "Security" },
  runbook: { icon: LifeBuoy, label: "Runbook" },
  notes: { icon: StickyNote, label: "Notes" },
  preferences: { icon: SlidersHorizontal, label: "Preferences" },
  ideas: { icon: Lightbulb, label: "Ideas" },
};

export const levelLabel: Record<ScopeLevel, string> = { workspace: "Workspace", org: "Org", team: "Team", repo: "Repo" };

export const fromMeta: Record<ProposalFrom, { icon: LucideIcon; label: string }> = {
  rejected: { icon: ThumbsDown, label: "Rejected findings" },
  accepted: { icon: ThumbsUp, label: "Accepted findings" },
  profile: { icon: ScanSearch, label: "Repo profile" },
  cori: { icon: Sparkles, label: "Cori" },
};

// ── Lookups ──

export const scopeById = (id: string) => memScopes.find((s) => s.id === id);
export const tabById = (id: string) => memTabs.find((t) => t.id === id);
export const scopesFor = (edition: Edition) => memScopes.filter((s) => s.editions.includes(edition));

/** The scopes a review of a repo reads, broadest first. */
export function layersFor(repo: MemScope, edition: Edition): MemScope[] {
  const top = edition === "enterprise" ? scopeById("org-acme") : scopeById("ws-personal");
  const team = edition === "enterprise" && repo.team ? scopeById(`team-${repo.team.toLowerCase()}`) : undefined;
  return [top, team, repo].filter((s): s is MemScope => !!s);
}

export function findRepoScope(repo: string) {
  return memScopes.find((s) => s.level === "repo" && (s.name === repo || s.id === repo || s.id === `repo-${repo}`));
}

const langMatch = (e: MemEntry, langs: string[]) => e.languages.length === 0 || e.languages.some((l) => langs.some((x) => x.toLowerCase() === l.toLowerCase()));

export interface RunPick {
  entry: MemEntry;
  tabName: string;
  fits: boolean;
}

/** Which entries a run of this repo would include, per scope, within each scope's run budget. */
export function planRunMemory(repo: MemScope, edition: Edition, entries: MemEntry[] = memEntries) {
  const langs = repo.languages ?? [];
  return layersFor(repo, edition).map((scope) => {
    const candidates = entries
      .filter((e) => e.scope === scope.id && e.stale?.reason !== "paths" && langMatch(e, langs))
      .sort((a, b) => b.uses - a.uses);
    let used = 0;
    const picks: RunPick[] = candidates.map((entry) => {
      const fits = used + entry.tokens <= scope.runBudget;
      if (fits) used += entry.tokens;
      return { entry, tabName: tabById(entry.tab)?.name ?? "", fits };
    });
    return { scope, picks, used };
  });
}

// ── Dates: data uses "15 Jan 2027", <input type="date"> uses "2027-01-15" ──

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function toIso(display?: string) {
  const m = display?.match(/^(\d{1,2}) (\w{3}) (\d{4})$/);
  if (!m) return "";
  return `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

export function fromIso(iso: string) {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return undefined;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** 90 days after today (10 Dec 2026). */
export const NEXT_REVIEW = "10 Mar 2027";

// ── Redaction runs on save ──

const SECRET = /\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|xox[bp]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{12,})\b/g;

export function redact(text: string) {
  let count = 0;
  const out = text.replace(SECRET, () => {
    count++;
    return "[redacted]";
  });
  return { text: out, count };
}

// ── Link to a .corev/memory file on the repo's host ──

export function fileUrl(scope: MemScope, path: string, ref: string) {
  switch (scope.host) {
    case "github":
      return `https://github.com/${scope.name}/blob/${ref}/${path}`;
    case "gitlab":
      return `https://gitlab.acme.dev/${scope.name}/-/blob/${ref}/${path}`;
    case "gitea":
      return `https://git.acme.dev/${scope.name}/src/branch/${ref}/${path}`;
    case "bitbucket":
      return `https://bitbucket.org/${scope.name}/src/${ref}/${path}`;
    case "azure": {
      const [org, project, repo] = scope.name.split("/");
      return `https://dev.azure.com/${org}/${project}/_git/${repo}?path=/${path}&version=GB${ref}`;
    }
    default:
      return undefined;
  }
}

export interface EntryDraft {
  scope: string;
  tab: string;
  title: string;
  body: string;
  paths: string[];
  languages: string[];
  tags: string[];
  /** yyyy-mm-dd or "". */
  reviewBy: string;
}

export function draftOf(e: Pick<MemEntry, "scope" | "tab" | "title" | "body" | "paths" | "languages" | "tags" | "reviewBy">): EntryDraft {
  return { scope: e.scope, tab: e.tab, title: e.title, body: e.body, paths: e.paths, languages: e.languages, tags: e.tags, reviewBy: toIso(e.reviewBy) };
}
