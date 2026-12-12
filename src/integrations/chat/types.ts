// The shared chat runtime's contract: what an adapter (Slack, Teams, Discord, Google
// Chat, Mattermost) hands in and gets back. The runtime (src/integrations/chat/run.ts,
// written with the Slack part) parses the command, finds the member, checks permissions
// and limits, starts or reports reviews, and answers in this platform-neutral shape;
// each adapter renders it in its own format (Block Kit, Adaptive Cards, embeds…).

import type { IntegrationKind } from "../types";

/** The person who wrote the message, as the chat app names them. */
export interface ChatUser {
  provider: Extract<IntegrationKind, "slack" | "teams" | "discord" | "googlechat" | "mattermost">;
  /** The app's stable user id (Slack "U…", a Teams AAD object id, a Discord snowflake). */
  id: string;
  /** Workspace/tenant/guild/server id where the app has one. */
  team?: string;
  name?: string;
  /** Only when the app vouches for it (Slack users:read.email, Teams AAD). */
  email?: string;
  emailVerified?: boolean;
}

/** Where the message was, so replies go in its thread and progress edits find it. */
export interface ChatPlace {
  conversation: string;
  /** The thread root (the message itself when it starts a thread). */
  thread: string;
  /** Direct message rather than a channel. */
  direct?: boolean;
}

export interface ChatReviewCard {
  id: string;
  url: string;
  title: string;
  state: "queued" | "waiting_ci" | "running" | "done" | "failed" | "cancelled";
  /** One line per agent while running ("Security · reading files"). */
  lanes?: { agent: string; state: string }[];
  findings?: { critical: number; high: number; medium: number; low: number; info: number };
  summary?: string;
  tokens?: number;
  posted?: boolean;
}

export interface ChatAction {
  /** "post": post the review to the PR (needs review.post). "link": open a URL. */
  kind: "post" | "link";
  label: string;
  review_id?: string;
  url?: string;
}

export interface ChatReply {
  /** Plain-text fallback for notifications and apps without rich messages. */
  text: string;
  review?: ChatReviewCard;
  actions?: ChatAction[];
  /** Only the asker should see it (Slack ephemeral, Discord ephemeral, a DM elsewhere). */
  private?: boolean;
}
