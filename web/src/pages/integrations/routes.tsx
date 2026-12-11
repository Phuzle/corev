import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const integrationsRoute = createRoute({ getParentRoute: () => wsRoute, path: "integrations", staticData: { crumb: "Integrations", nav: "integrations" }, component: lazyRouteComponent(() => import("./integrations-page")) });

export const routes = [integrationsRoute];
