// Integrations (plan §7) as the API and the web app see them: chat bots and issue
// trackers, one record per connection. Server side: src/integrations/.

export const INTEGRATION_KINDS = [
  // chat: commands and replies (alerts to chat go through alert channels, src/alerts)
  "slack", "teams", "discord", "googlechat", "mattermost",
  // issue trackers
  "jira", "linear", "github_issues", "gitlab_issues",
] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];
export const isIntegrationKind = (k: unknown): k is IntegrationKind => typeof k === "string" && (INTEGRATION_KINDS as readonly string[]).includes(k);

export type IntegrationCategory = "chat" | "issues";

/** Connection state, set by the driver (or the framework when start fails). */
export interface IntegrationStatus {
  state: "connected" | "connecting" | "error" | "off";
  detail?: string;
  at: number;
}

/** What the API returns: never a secret's value, only which ones are set. */
export interface IntegrationRecord {
  id: string;
  kind: IntegrationKind;
  name: string;
  enabled: boolean;
  /** Non-secret settings; the driver's shape. */
  config: Record<string, unknown>;
  /** Names of the secret fields that hold a value. */
  secrets: string[];
  status: IntegrationStatus;
  created_at: number;
  updated_at: number;
  created_by?: string;
}

export interface IntegrationTest {
  ok: boolean;
  /** One line for the UI: "Connected as @corev in Acme", or what went wrong. */
  detail: string;
}

