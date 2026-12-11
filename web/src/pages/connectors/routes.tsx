import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const connectorsRoute = createRoute({ getParentRoute: () => wsRoute, path: "connectors", staticData: { crumb: "Models", nav: "connectors" }, component: lazyRouteComponent(() => import("./connectors-page")) });
export const gitHostsRoute = createRoute({ getParentRoute: () => wsRoute, path: "git-hosts", staticData: { crumb: "Git hosts", nav: "git-hosts" }, component: lazyRouteComponent(() => import("./git-hosts-page")) });

export const routes = [connectorsRoute, gitHostsRoute];
