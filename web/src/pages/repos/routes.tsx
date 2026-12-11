import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const reposRoute = createRoute({ getParentRoute: () => wsRoute, path: "repos", staticData: { crumb: "Repositories", nav: "repos" }, component: lazyRouteComponent(() => import("./repos-page")) });

export const routes = [reposRoute];
