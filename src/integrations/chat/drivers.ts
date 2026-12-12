import type { IntegrationDriver } from "../types";
import { discordDriver } from "./discord";
import { googleChatDriver } from "./googlechat";
import { mattermostDriver } from "./mattermost";
import { teamsDriver } from "./teams";

// Chat bots other than Slack: Microsoft Teams, Discord, Google Chat, Mattermost. Each uses
// the shared chat runtime (./run.ts) for commands, members, permissions and progress.
//   Discord:     a Gateway connection (no public URL)            ./discord.ts
//   Mattermost:  the WebSocket API; buttons call back over HTTP  ./mattermost.ts
//   Teams:       Bot Framework activities over HTTP (public URL) ./teams.ts
//   Google Chat: Chat app events over HTTP (public URL)          ./googlechat.ts
// Inbound HTTP goes POST /hooks/chat/<ws>/<integration> (./main.ts) → worker "chat.hook" (./hooks.ts).
export const CHAT_DRIVERS: IntegrationDriver[] = [teamsDriver, discordDriver, googleChatDriver, mattermostDriver];
