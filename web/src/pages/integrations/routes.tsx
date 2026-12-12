import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

const parent = { label: "Integrations", to: "/w/$ws/integrations" } as const;

export const integrationsRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations", staticData: { crumb: "Integrations", nav: "integrations" }, component: lazyRouteComponent(() => import("./integrations-page")) });

export const emailRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations/email", staticData: { crumb: "Email", nav: "integrations", parent }, component: lazyRouteComponent(() => import("./email-page")) });

// M7: each part owns its page file.
export const slackRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations/slack", staticData: { crumb: "Slack", nav: "integrations", parent }, component: lazyRouteComponent(() => import("./slack-page")) });
/** Microsoft Teams, Discord, Google Chat, Mattermost: `$kind` is the integration kind. */
export const chatAppRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations/chat/$kind", staticData: { crumb: "Chat", nav: "integrations", parent }, component: lazyRouteComponent(() => import("./chat-app-page")) });
export const issuesRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations/issues", staticData: { crumb: "Issue trackers", nav: "integrations", parent }, component: lazyRouteComponent(() => import("./issues-page")) });
export const ciRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations/ci", staticData: { crumb: "CI", nav: "integrations", parent }, component: lazyRouteComponent(() => import("./ci-page")) });
export const mcpRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations/mcp", staticData: { crumb: "MCP server", nav: "integrations", parent }, component: lazyRouteComponent(() => import("./mcp-page")) });
/** Opened from the link a chat bot sends: connects that chat account to the signed-in member. */
export const chatLinkRoute = createRoute({ getParentRoute: () => wsRoute, path: "link/chat/$token", staticData: { crumb: "Link chat account" }, component: lazyRouteComponent(() => import("./chat-link-page")) });

export const routes = [integrationsRoute, emailRoute, slackRoute, chatAppRoute, issuesRoute, ciRoute, mcpRoute, chatLinkRoute];
