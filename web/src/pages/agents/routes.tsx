import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

/** `?tab=history` opens an agent's or group's run history. */
const tabSearch = (s: Record<string, unknown>): { tab?: "history" } => (s.tab === "history" ? { tab: "history" } : {});

export const agentsRoute = createRoute({ getParentRoute: () => wsRoute, path: "agents", staticData: { crumb: "Agents", nav: "agents" }, component: lazyRouteComponent(() => import("./agents-page")) });
export const agentRoute = createRoute({ getParentRoute: () => wsRoute, path: "agents/$id", validateSearch: tabSearch, staticData: { crumb: "Agent", nav: "agents", parent: { label: "Agents", to: "/w/$ws/agents" } }, component: lazyRouteComponent(() => import("./agent-page")) });
export const groupsRoute = createRoute({ getParentRoute: () => wsRoute, path: "groups", staticData: { crumb: "Agent groups", nav: "groups" }, component: lazyRouteComponent(() => import("./groups-page")) });
export const groupRoute = createRoute({ getParentRoute: () => wsRoute, path: "groups/$id", staticData: { crumb: "Group", nav: "groups", parent: { label: "Agent groups", to: "/w/$ws/groups" } }, component: lazyRouteComponent(() => import("./group-page")) });

export const routes = [agentsRoute, agentRoute, groupsRoute, groupRoute];
