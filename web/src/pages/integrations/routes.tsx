import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const integrationsRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations", staticData: { crumb: "Integrations", nav: "integrations" }, component: lazyRouteComponent(() => import("./integrations-page")) });

export const emailRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations/email", staticData: { crumb: "Email", nav: "integrations", parent: { label: "Integrations", to: "/w/$ws/integrations" } }, component: lazyRouteComponent(() => import("./email-page")) });

export const routes = [integrationsRoute, emailRoute];
