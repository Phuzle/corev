import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const memoryRoute = createRoute({ getParentRoute: () => wsRoute, path: "memory", staticData: { crumb: "Memory", nav: "memory" }, component: lazyRouteComponent(() => import("./memory-page")) });

export const routes = [memoryRoute];
