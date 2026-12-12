import type { IntegrationDriver } from "../types";

// Chat bots other than Slack: Microsoft Teams, Discord, Google Chat, Mattermost.
// Each uses the shared chat runtime (src/integrations/chat/). Filled in by its M7 part.
export const CHAT_DRIVERS: IntegrationDriver[] = [];
