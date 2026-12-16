import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";
import { validatePrsSearch } from "./lib";

export const prsOverviewRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "prs/overview",
  staticData: { crumb: "Overview", nav: "prs-overview" },
  component: lazyRouteComponent(() => import("./overview-page")),
});
export const prsRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "prs",
  validateSearch: validatePrsSearch,
  staticData: { crumb: "Pull requests", nav: "prs" },
  component: lazyRouteComponent(() => import("./prs-page")),
});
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

export const routes = [prsOverviewRoute, prsRoute, prGroupsRoute, prGroupRoute];
