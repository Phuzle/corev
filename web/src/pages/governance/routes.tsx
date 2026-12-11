import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const policiesRoute = createRoute({ getParentRoute: () => wsRoute, path: "policies", staticData: { crumb: "Policies", nav: "policies" }, component: lazyRouteComponent(() => import("./policies-page")) });
export const limitsRoute = createRoute({ getParentRoute: () => wsRoute, path: "limits", staticData: { crumb: "Limits & guardrails", nav: "limits" }, component: lazyRouteComponent(() => import("./limits-page")) });
export const alertsRoute = createRoute({ getParentRoute: () => wsRoute, path: "alerts", staticData: { crumb: "Alerts", nav: "alerts" }, component: lazyRouteComponent(() => import("./alerts-page")) });
export const usageRoute = createRoute({ getParentRoute: () => wsRoute, path: "usage", staticData: { crumb: "Usage", nav: "usage" }, component: lazyRouteComponent(() => import("./usage-page")) });

export const routes = [policiesRoute, limitsRoute, alertsRoute, usageRoute];
