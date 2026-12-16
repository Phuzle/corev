import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const prGroupsRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "pr-groups",
  staticData: { crumb: "PR groups", nav: "pr-groups" },
  component: lazyRouteComponent(() => import("./groups-page")),
});
export const prGroupRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "pr-groups/$id",
  staticData: { crumb: "PR group", nav: "pr-groups", parent: { label: "PR groups", to: "/w/$ws/pr-groups" } },
  component: lazyRouteComponent(() => import("./group-page")),
});

export const routes = [prGroupsRoute, prGroupRoute];
