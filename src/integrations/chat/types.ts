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
  /** The same counts in corev's own severities (critical, major, minor, nit); renderers prefer these. */
  severities?: { critical: number; major: number; minor: number; nit: number };
  /** How many changes (PRs) the review covers; more than one is a bundle. */
  changes?: number;
  summary?: string;
  tokens?: number;
  posted?: boolean;
  /** Why it failed or stopped, when it did. */
  error?: string;
}

export interface ChatAction {
  /**
   * "post": post the review to the PR (needs review.post). "link": open a URL.
   * "describe": put a drafted PR description on the PR (needs review.edit_description).
   */
  kind: "post" | "link" | "describe";
  label: string;
  review_id?: string;
  url?: string;
  /** For "describe": the PR, and which draft of it this message shows. */
  ref?: string;
  seen?: number;
  /** It would take the place of words a person wrote there. */
  replaces?: boolean;
}

export interface ChatReply {
  /** Plain-text fallback for notifications and apps without rich messages. */
  text: string;
  review?: ChatReviewCard;
  actions?: ChatAction[];
  /** Only the asker should see it (Slack ephemeral, Discord ephemeral, a DM elsewhere). */
  private?: boolean;
}

/**
 * What a chat app gives the runtime (src/integrations/chat/run.ts): a way to answer in a
 * place and to edit the bot's own earlier message. One per running connection, attached
 * with `chatRuntime().attach(record, adapter)`.
 */
export interface ChatAdapter {
  /**
   * Posts `reply` in the place's thread and returns the new message's id (for edits).
   * A `private` reply goes only to `to` (an ephemeral message, or a DM) and may return null.
   */
  send(place: ChatPlace, reply: ChatReply, to: ChatUser): Promise<string | null>;
  /** Replaces the bot's earlier message `message` in that place. */
  edit(place: ChatPlace, message: string, reply: ChatReply): Promise<void>;
  /**
   * The user's email as the app vouches for it, for Enterprise email matching (Slack
   * users:read.email). Optional: without it only linked identities match.
   */
  email?(user: ChatUser): Promise<{ email: string; verified: boolean } | null>;
}

/** A button press on one of the bot's messages. */
export type ChatActionEvent = { kind: "post"; review_id: string } | { kind: "describe"; ref: string; seen: number };

/**
 * The settings every chat integration shares (`record.config`); an app may add its own.
 *   allow:        Personal: the chat user ids that may use the bot.
 *   match_email:  Enterprise: also match a chat user to a member by the verified email the app gives.
 *   channels:     conversation id → default repos (for "#123") and agent group.
 */
export interface ChatConfig {
  allow?: string[];
  match_email?: boolean;
  channels?: Record<string, ChatChannel>;
}

export interface ChatChannel {
  /** A label for the settings page ("#payments"). */
  name?: string;
  /** Repos a bare "#123" (or "!7") means here, first one first: "acme/web", "gitlab.com/group/app". */
  repos?: string[];
  /** The agent group used when the command names none. */
  group?: string;
}
