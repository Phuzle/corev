// Chat commands, the same on every chat app (plan §7, §7a):
//   @corev review <links…> [quick|standard|deep] [post]   several links make a bundle
//   @corev status                                          what's running
//   @corev link | unlink                                   connect this chat account to a member
//   @corev help
// Adapters strip the bot mention first and pass the rest. Slack-style `<url|label>`
// and `<url>` links are unwrapped here, so every adapter gets the same refs.

export type ChatGroup = "quick" | "standard" | "deep";

export type ChatCommand =
  | { cmd: "review"; refs: string[]; group?: ChatGroup; post: boolean }
  | { cmd: "status" }
  | { cmd: "link" }
  | { cmd: "unlink" }
  | { cmd: "help"; unknown?: string };

/** `<https://x|label>` and `<https://x>` → `https://x`; user and channel mentions are dropped. */
export function unwrapLinks(text: string): string {
  return text
    .replace(/<((?:https?|mailto):[^>|\s]+)(?:\|[^>]*)?>/g, "$1")
    .replace(/<[@#!][^>]*>/g, " ");
}

const URL_RE = /https?:\/\/[^\s<>()"'`]+/g;
// owner/repo#12, group/sub/project!7, codeberg.org/acme/app#3 (as the ⌘K palette reads them)
const SHORT_RE = /(?<![\w/.:-])[\w.-]+(?::\d+)?(?:\/[\w.-]+)+[#!]\d+\b/g;

/** Links and short refs in order, without duplicates; trailing punctuation is dropped. */
export function refsIn(text: string): string[] {
  const out: string[] = [];
  const add = (r: string) => {
    const v = r.replace(/[.,;:!?)\]]+$/, "");
    if (v && !out.includes(v)) out.push(v);
  };
  const rest = text.replace(URL_RE, (u) => {
    add(u);
    return " ";
  });
  for (const m of rest.matchAll(SHORT_RE)) add(m[0]);
  return out;
}

export function parseChatCommand(raw: string): ChatCommand {
  const text = unwrapLinks(raw).replace(/^\s*@?corev\b[:,]?/i, "").trim();
  const [verb = "", ...rest] = text.split(/\s+/);
  const v = verb.toLowerCase().replace(/^\//, "");
  if (v === "" || v === "help" || v === "?") return { cmd: "help" };
  if (v === "status") return { cmd: "status" };
  if (v === "link") return { cmd: "link" };
  if (v === "unlink") return { cmd: "unlink" };
  if (v === "review" || v === "rev") {
    const body = rest.join(" ");
    const words = body.toLowerCase().split(/\s+/);
    const group = (["quick", "standard", "deep"] as const).find((g) => words.includes(g));
    return { cmd: "review", refs: refsIn(body), ...(group ? { group } : {}), post: words.includes("post") };
  }
  // A bare link is a review request too.
  const refs = refsIn(text);
  if (refs.length) return parseChatCommand(`review ${text}`);
  return { cmd: "help", unknown: verb };
}

export const CHAT_HELP = [
  "`@corev review <PR link> [quick|standard|deep] [post]`: review a pull request (several links make a bundle). `post` posts the findings when it's done, if you may.",
  "`@corev status`: reviews running now.",
  "`@corev link`: connect your chat account to your corev account.",
].join("\n");
