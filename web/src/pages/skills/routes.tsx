import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export const skillsRoute = createRoute({ getParentRoute: () => wsRoute, path: "skills", staticData: { crumb: "Skills", nav: "skills" }, component: lazyRouteComponent(() => import("./skills-page")) });
export const skillRoute = createRoute({ getParentRoute: () => wsRoute, path: "skills/$name", staticData: { crumb: "Skill", nav: "skills", parent: { label: "Skills", to: "/w/$ws/skills" } }, component: lazyRouteComponent(() => import("./skill-page")) });

export const routes = [skillsRoute, skillRoute];
