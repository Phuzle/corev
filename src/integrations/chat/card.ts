import type { ChatReviewCard } from "./types";

// The parts of a review card every chat app shows the same way (labels, counts, colours);
// each adapter lays them out in its own format (embeds, Adaptive Cards, cards v2,
// message attachments).

export const STATE_LABEL: Record<ChatReviewCard["state"], string> = {
  queued: "Queued",
  waiting_ci: "Waiting for CI",
  running: "Reviewing",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

export const STATE_EMOJI: Record<ChatReviewCard["state"], string> = {
  queued: "⏳",
  waiting_ci: "🚧",
  running: "🔄",
  done: "✅",
  failed: "❌",
  cancelled: "🚫",
};

/** Hex colours: Plum while running, green done, red failed, grey otherwise. */
export const STATE_COLOR: Record<ChatReviewCard["state"], string> = {
  queued: "#8a8a8a",
  waiting_ci: "#c98a1b",
  running: "#8e4ec6",
  done: "#2f9e44",
  failed: "#e03131",
  cancelled: "#8a8a8a",
};

export const SEVERITIES = [
  ["critical", "🔴"],
  ["major", "🟠"],
  ["minor", "🟡"],
  ["nit", "⚪"],
] as const;

export const LANE_EMOJI: Record<string, string> = { running: "🔵", done: "✅", failed: "❌", skipped: "⚪", queued: "⏳" };

/** "2 critical · 1 minor", "No findings", or null while it runs. */
export function severityLine(c: ChatReviewCard, sep = " · "): string | null {
  if (!c.severities) return null;
  const parts = SEVERITIES.filter(([k]) => c.severities![k]).map(([k, e]) => `${e} ${c.severities![k]} ${k}`);
  return parts.length ? parts.join(sep) : "✨ No findings";
}

/** "Reviewing · bundle of 3 changes · posted to the PR". */
export function stateLine(c: ChatReviewCard): string {
  return [`${STATE_EMOJI[c.state]} ${STATE_LABEL[c.state]}`, c.changes ? `bundle of ${c.changes} changes` : "", c.posted ? "posted to the PR" : ""].filter(Boolean).join(" · ");
}

export function lanesLine(c: ChatReviewCard, sep = "   "): string | null {
  if (!c.lanes?.length || c.state === "done") return null;
  return c.lanes.map((l) => `${LANE_EMOJI[l.state.split(" ")[0]!] ?? "🔹"} ${l.agent} · ${l.state}`).join(sep);
}
