import { HttpError } from "../exec";
import { splitHidden } from "../shared/hidden-text";
import type { PanelList, PanelPart, PanelReviewer, PanelRule, PanelRules, PanelThread, PrInfo } from "../shared/prs";
import { isBot } from "./next";

// The review panel of one PR (T-21): what every host's reader (src/providers/*) shares. A
// reader returns three parts, each read on its own, so one that fails leaves the others.
// Names, comments and links are written by strangers: `tidy` is the one place that checks
// their shape and caps them, and it keeps only links to the PR's own host.

export const LIMITS = {
  people: 50,
  rules: 20,
  threads: 200,
  login: 100,
  text: 300,
  file: 300,
  why: 300,
};
/** A part that takes longer is given up, so a slow host doesn't hold the rest back. */
const PART_MS = 20_000;

export interface HostReviewer extends PanelReviewer {
  /** The host's link to the review, to tell corev's own reviews from the account's. */
  url?: string | null;
}
/** `id` has the form the provider's PostResult.ids gives the comment that starts the thread. */
export type HostThread = Omit<PanelThread, "corev">;

/** What a provider reads for the panel. */
export interface HostPanel {
  people: PanelPart<PanelList<HostReviewer>>;
  rules: PanelPart<PanelRules>;
  threads: PanelPart<PanelList<HostThread>>;
  /** Hosts besides the PR's `host_name` that links may go to, from the account's own settings. */
  link_hosts?: string[];
}

export const ok = <T>(data: T): PanelPart<T> => ({ state: "ok", data });
export const cannot = (why: string): PanelPart<never> => ({ state: "cannot", why });
export const listOf = <T>(items: T[], more: Partial<PanelList<T>> = {}): PanelList<T> => ({ items, total: items.length, cut: false, ...more });
export const rulesOf = (source: string, items: PanelRule[]): PanelPart<PanelRules> => ok({ ...listOf(items), source });

/** "2 more approvals", "1 more approval" */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** An error as a part: a refusal by the host is "denied", anything else "failed". */
export function broken(e: unknown): PanelPart<never> {
  if (!(e instanceof HttpError)) return { state: "failed", why: "the host's answer wasn't in a form corev knows" };
  const denied = (e.status === 401 || e.status === 403 || e.status === 404) && !/rate limit/i.test(e.message);
  return { state: denied ? "denied" : "failed", why: e.message };
}

/** Reads one part; whatever goes wrong becomes that part's own state. */
export async function part<T>(read: () => Promise<PanelPart<T>>, ms = PART_MS): Promise<PanelPart<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<PanelPart<T>>((done) => {
    timer = setTimeout(() => done({ state: "failed", why: `the host didn't answer within ${Math.round(ms / 1000)} seconds` }), ms);
  });
  try {
    return await Promise.race([read(), late]);
  } catch (e) {
    return broken(e);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- outside text and links

/** Outside text on one line: no hidden characters, at most `max` characters. */
export function oneLine(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const seen = splitHidden(v.slice(0, 8000))
    .map((p) => (p.hidden ? "" : p.text))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return seen.length <= max ? seen : `${seen.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}

/** A Markdown comment as a line of plain text: without HTML comments, code fences and bold marks. */
export function commentText(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v
    .slice(0, 8000)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/^[ \t]*(?:```|~~~).*$/gm, " ")
    .replace(/\*\*([^*\n]{1,300})\*\*/g, "$1");
  return oneLine(t, LIMITS.text);
}

/** An http(s) link to one of `hosts` ("git.acme.test:3000"), or null. */
export function hostLink(v: unknown, hosts: readonly string[]): string | null {
  if (typeof v !== "string" || !v || v.length > 2000) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return null;
  return hosts.some((h) => h.toLowerCase() === u.host.toLowerCase()) ? u.href : null;
}

/** The host of a configured URL, for `link_hosts`. */
export function hostOfUrl(url: string | undefined): string[] {
  try {
    return url ? [new URL(url).host] : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- shape and caps

const lineOf = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null);
/** GitLab's project and group access tokens post as users with these names. */
const TOKEN_BOT = /^(?:project|group)_\d+_bot(?:_|$)/;

function capped<A, B>(p: PanelPart<PanelList<A>>, max: number, one: (a: A) => B | null): PanelPart<PanelList<B>> {
  if (p.state !== "ok") return { state: p.state, why: oneLine(p.why, LIMITS.why) };
  const items = p.data.items.map(one).filter((x) => x !== null) as B[];
  const over = items.length > max;
  const total = typeof p.data.total === "number" ? Math.max(p.data.total, items.length) : null;
  return ok({ items: items.slice(0, max), total, cut: p.data.cut || over, ...(p.data.note ? { note: oneLine(p.data.note, LIMITS.why) } : {}) });
}

/** A reader's answer with every string checked and capped, and links to other hosts dropped. */
export function tidy(raw: HostPanel, pr: Pick<PrInfo, "host_name" | "url">): Omit<HostPanel, "link_hosts"> {
  const hosts = [pr.host_name.split("/")[0]!, ...(raw.link_hosts ?? [])];
  const page = hostLink(pr.url, hosts);
  const rules = capped(raw.rules, LIMITS.rules, (r) => {
    const text = oneLine(r.text, LIMITS.text);
    return text ? { state: r.state, text } : null;
  });
  return {
    people: capped(raw.people, LIMITS.people, (r) => {
      const login = oneLine(r.login, LIMITS.login);
      if (!login) return null;
      return {
        login,
        state: r.state,
        ...(r.team ? { team: true } : {}),
        ...(r.bot || isBot(login) || TOKEN_BOT.test(login) ? { bot: true } : {}),
        ...(r.required ? { required: true } : {}),
        ...(r.stale ? { stale: true } : {}),
        ...(r.url ? { url: hostLink(r.url, hosts) } : {}),
      };
    }),
    rules: rules.state === "ok" ? ok({ ...rules.data, source: raw.rules.state === "ok" ? raw.rules.data.source : "" }) : rules,
    threads: capped(raw.threads, LIMITS.threads, (t) => ({
      id: String(t.id).slice(0, 200),
      author: oneLine(t.author, LIMITS.login),
      file: oneLine(t.file, LIMITS.file) || null,
      line: lineOf(t.line),
      text: commentText(t.text),
      state: t.state,
      url: hostLink(t.url, hosts) ?? page,
    })),
  };
}
