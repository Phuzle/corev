import type { IntegrationDriver, IntegrationKind } from "./types";
import { slackDriver } from "./slack";
import { CHAT_DRIVERS } from "./chat/drivers";
import { ISSUE_DRIVERS } from "./issues";

// One driver per integration kind. Each part of M7 fills its own module:
//   Slack:                          src/integrations/slack/
//   Teams, Discord, Google Chat, Mattermost: src/integrations/chat/drivers.ts (and files beside it)
//   Jira, Linear, GitHub/GitLab Issues:      src/integrations/issues/

const ALL: IntegrationDriver[] = [...(slackDriver ? [slackDriver] : []), ...CHAT_DRIVERS, ...ISSUE_DRIVERS];

export const DRIVERS: Partial<Record<IntegrationKind, IntegrationDriver>> = Object.fromEntries(ALL.map((d) => [d.kind, d]));

export const driverOf = (kind: IntegrationKind): IntegrationDriver | undefined => DRIVERS[kind];
