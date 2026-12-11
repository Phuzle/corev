import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const settingsRoute = createRoute({ getParentRoute: () => wsRoute, path: "settings", staticData: { crumb: "Settings", nav: "settings" }, component: lazyRouteComponent(() => import("./settings-page")) });
export const systemRoute = createRoute({ getParentRoute: () => wsRoute, path: "system", staticData: { crumb: "System", nav: "system" }, component: lazyRouteComponent(() => import("./system-page")) });

export const routes = [settingsRoute, systemRoute];
