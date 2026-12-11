import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const queueRoute = createRoute({ getParentRoute: () => wsRoute, path: "/", staticData: { crumb: "Queue", nav: "queue" }, component: lazyRouteComponent(() => import("./queue-page")) });
export const getStartedRoute = createRoute({ getParentRoute: () => wsRoute, path: "start", staticData: { crumb: "Get started", nav: "queue", parent: { label: "Queue", to: "/w/$ws" } }, component: lazyRouteComponent(() => import("./get-started-page")) });
export const reviewRoute = createRoute({ getParentRoute: () => wsRoute, path: "reviews/$id", staticData: { crumb: "Review", nav: "review", parent: { label: "Queue", to: "/w/$ws" } }, component: lazyRouteComponent(() => import("./review-page")) });

export const routes = [queueRoute, getStartedRoute, reviewRoute];
