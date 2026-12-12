import type { ChatChannel, ChatConfig } from "./types";

// The settings every chat integration shares (ChatConfig in ./types.ts): checked when an
// integration is saved (each app's driver `validate` calls `chatConfigProblems`) and read
// with `chatConfig`, which drops anything malformed instead of trusting it.

const ID_RE = /^[\w.:@-]{1,128}$/;
/** "acme/web", "gitlab.com/group/sub/app", "git.acme.test:8443/a/b": a ref without its number. */
const REPO_RE = /^[\w.-]+(?::\d+)?(?:\/[\w.-]+)+$/;
const GROUP_RE = /^[\w.-]{1,64}$/;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function chatConfigProblems(config: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (config.allow !== undefined) {
    if (!Array.isArray(config.allow)) out.push("allow must be a list of chat user ids");
    else {
      if (config.allow.length > 500) out.push("allow can hold at most 500 user ids");
      for (const u of config.allow) if (typeof u !== "string" || !ID_RE.test(u.trim())) out.push(`"${String(u)}" isn't a chat user id`);
    }
  }
  if (config.match_email !== undefined && typeof config.match_email !== "boolean") out.push("match_email must be true or false");
  if (config.channels !== undefined) {
    const ch = obj(config.channels);
    if (!ch) out.push("channels must map a channel id to its defaults");
    else {
      if (Object.keys(ch).length > 200) out.push("at most 200 channels");
      for (const [id, raw] of Object.entries(ch)) {
        if (!ID_RE.test(id)) out.push(`"${id}" isn't a channel id`);
        const c = obj(raw);
        if (!c) {
          out.push(`channel ${id}: expected an object`);
          continue;
        }
        if (c.name !== undefined && (typeof c.name !== "string" || c.name.length > 80)) out.push(`channel ${id}: name must be text (80 characters at most)`);
        if (c.repos !== undefined) {
          if (!Array.isArray(c.repos) || c.repos.length > 20) out.push(`channel ${id}: repos must be a list (20 at most)`);
          else for (const r of c.repos) if (typeof r !== "string" || !REPO_RE.test(r.trim())) out.push(`channel ${id}: "${String(r)}" isn't a repo (owner/repo, or host/group/project)`);
        }
        if (c.group !== undefined && c.group !== "" && (typeof c.group !== "string" || !GROUP_RE.test(c.group))) out.push(`channel ${id}: "${String(c.group)}" isn't an agent group id`);
      }
    }
  }
  return out;
}

/** The shared chat settings of a record's config, cleaned. */
export function chatConfig(config: Record<string, unknown>): Required<Pick<ChatConfig, "allow" | "match_email" | "channels">> {
  const allow = Array.isArray(config.allow) ? config.allow.filter((u): u is string => typeof u === "string" && ID_RE.test(u.trim())).map((u) => u.trim()) : [];
  const channels: Record<string, ChatChannel> = {};
  for (const [id, raw] of Object.entries(obj(config.channels) ?? {})) {
    const c = obj(raw);
    if (!c || !ID_RE.test(id)) continue;
    const repos = Array.isArray(c.repos) ? c.repos.filter((r): r is string => typeof r === "string" && REPO_RE.test(r.trim())).map((r) => r.trim()) : [];
    channels[id] = {
      ...(typeof c.name === "string" && c.name ? { name: c.name.slice(0, 80) } : {}),
      ...(repos.length ? { repos } : {}),
      ...(typeof c.group === "string" && GROUP_RE.test(c.group) ? { group: c.group } : {}),
    };
  }
  return { allow, match_email: config.match_email === true, channels };
}

/**
 * Bare "#123" / "!7" in a channel with default repos become "<repo>#123" / "<repo>!7"
 * (the first default repo). Full refs and links are left alone.
 */
export function expandShortRefs(text: string, channel: ChatChannel | undefined): string {
  const repo = channel?.repos?.[0];
  if (!repo) return text;
  return text.replace(/(^|[\s(,])([#!])(\d{1,9})\b/g, (_m, pre: string, sigil: string, n: string) => `${pre}${repo}${sigil}${n}`);
}
