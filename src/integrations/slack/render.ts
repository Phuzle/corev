import type { ChatReply, ChatReviewCard } from "../chat/types";

// ChatReply → a Slack message: Block Kit blocks plus the plain `text` Slack shows in
// notifications. Text from reviews and PRs is escaped (&, <, >), so it can't make links
// or mentions; corev's own links are added as <url|label>.

/** The Post to PR button's action id (block_actions). */
export const POST_ACTION = "corev_post";
export const OPEN_ACTION = "corev_open";
/** The Apply to the PR button of a drafted description. */
export const DESCRIBE_ACTION = "corev_describe";

/** That button's value: which draft, and of which PR. */
export function describeValue(v: string): { ref: string; seen: number } | null {
  const m = /^(\d{1,16})\|(\S{1,600})$/.exec(v);
  return m ? { seen: Number(m[1]), ref: m[2]! } : null;
}

const SECTION_MAX = 2900;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u.replace(/[<>|\s]/g, encodeURIComponent) : "");

/** Markdown from a review summary → Slack mrkdwn: escaped, **bold** → *bold*, headings bold, [t](https://…) → <url|t>. */
export function mrkdwn(md: string): string {
  return esc(md)
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, t: string, u: string) => `<${safeUrl(u.replace(/&amp;/g, "&"))}|${t.replace(/\|/g, "/")}>`);
}

const STATE: Record<ChatReviewCard["state"], [string, string]> = {
  queued: [":hourglass_flowing_sand:", "Queued"],
  waiting_ci: [":construction:", "Waiting for CI"],
  running: [":arrows_counterclockwise:", "Reviewing"],
  done: [":white_check_mark:", "Done"],
  failed: [":x:", "Failed"],
  cancelled: [":no_entry_sign:", "Cancelled"],
};

const LANE: Record<string, string> = { running: ":large_blue_circle:", done: ":white_check_mark:", failed: ":x:", skipped: ":white_circle:", queued: ":hourglass:" };
const SEV: [keyof NonNullable<ChatReviewCard["severities"]>, string][] = [
  ["critical", ":red_circle:"],
  ["major", ":large_orange_circle:"],
  ["minor", ":large_yellow_circle:"],
  ["nit", ":white_circle:"],
];

const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

function reviewBlocks(c: ChatReviewCard): unknown[] {
  const [emoji, label] = STATE[c.state];
  const link = safeUrl(c.url);
  const title = esc(cut(c.title, 200));
  const blocks: unknown[] = [{ type: "section", text: { type: "mrkdwn", text: `${emoji} *${link ? `<${link}|${title}>` : title}*\n${label}${c.changes ? ` · bundle of ${c.changes} changes` : ""}${c.posted ? " · posted to the PR" : ""}` } }];
  if (c.lanes?.length && c.state !== "done") {
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: cut(c.lanes.map((l) => `${LANE[l.state.split(" ")[0]!] ?? ":small_blue_diamond:"} ${esc(l.agent)} · ${esc(l.state)}`).join("    "), SECTION_MAX) }] });
  }
  if (c.severities) {
    const parts = SEV.filter(([k]) => c.severities![k]).map(([k, e]) => `${e} ${c.severities![k]} ${k}`);
    blocks.push({ type: "section", text: { type: "mrkdwn", text: parts.length ? parts.join("   ") : ":sparkles: No findings" } });
  }
  if (c.summary) blocks.push({ type: "section", text: { type: "mrkdwn", text: cut(mrkdwn(c.summary), SECTION_MAX) } });
  if (c.error) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `:warning: ${esc(cut(c.error, 500))}` }] });
  if (c.tokens) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `${tokens(c.tokens)} tokens` }] });
  return blocks;
}

export interface SlackMessage {
  text: string;
  blocks: unknown[];
}

export function renderSlack(r: ChatReply): SlackMessage {
  const blocks: unknown[] = r.review ? reviewBlocks(r.review) : [{ type: "section", text: { type: "mrkdwn", text: cut(esc(r.text), SECTION_MAX) } }];
  const buttons: unknown[] = [];
  for (const a of r.actions ?? []) {
    if (a.kind === "post" && a.review_id) {
      buttons.push({
        type: "button",
        action_id: POST_ACTION,
        value: a.review_id,
        style: "primary",
        text: { type: "plain_text", text: cut(a.label, 70), emoji: true },
        confirm: {
          title: { type: "plain_text", text: "Post to the PR?" },
          text: { type: "mrkdwn", text: "corev posts this review's findings to the pull request, as you. Policies still apply." },
          confirm: { type: "plain_text", text: "Post" },
          deny: { type: "plain_text", text: "Cancel" },
        },
      });
    } else if (a.kind === "describe" && a.ref && a.seen) {
      buttons.push({
        type: "button",
        action_id: DESCRIBE_ACTION,
        value: `${a.seen}|${a.ref}`,
        style: "primary",
        text: { type: "plain_text", text: cut(a.label, 70), emoji: true },
        confirm: {
          title: { type: "plain_text", text: "Apply to the PR?" },
          text: { type: "mrkdwn", text: `corev writes this into its part of the pull request's description. ${a.replaces ? "Someone changed that part: what they left there is replaced." : "The text around it stays as it is."} Policies still apply.` },
          confirm: { type: "plain_text", text: "Apply" },
          deny: { type: "plain_text", text: "Cancel" },
        },
      });
    } else if (a.kind === "link" && a.url && safeUrl(a.url)) {
      buttons.push({ type: "button", action_id: `${OPEN_ACTION}_${buttons.length}`, url: safeUrl(a.url), text: { type: "plain_text", text: cut(a.label, 70), emoji: true } });
    }
  }
  if (buttons.length) blocks.push({ type: "actions", elements: buttons.slice(0, 5) });
  // `text` is the notification and the fallback: plain, escaped, short.
  return { text: cut(esc(r.text), 3000), blocks };
}
