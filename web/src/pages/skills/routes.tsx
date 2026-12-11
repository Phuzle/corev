import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export type SkillsTab = "library" | "market";
export type SkillsFilter = "all" | "builtin" | "yours" | "language" | "off";
const FILTERS: SkillsFilter[] = ["all", "builtin", "yours", "language", "off"];

export const skillsRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "skills",
  staticData: { crumb: "Skills", nav: "skills" },
  validateSearch: (s: Record<string, unknown>): { tab?: SkillsTab; filter?: SkillsFilter } => ({
    tab: s.tab === "market" ? "market" : undefined,
    filter: FILTERS.includes(s.filter as SkillsFilter) && s.filter !== "all" ? (s.filter as SkillsFilter) : undefined,
  }),
  component: lazyRouteComponent(() => import("./skills-page")),
});

export const newSkillRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "skills/new",
  staticData: { crumb: "New skill", nav: "skills", parent: { label: "Skills", to: "/w/$ws/skills" } },
  component: lazyRouteComponent(() => import("./new-skill-page")),
});

export const skillRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "skills/$name",
  staticData: { crumb: "Skill", nav: "skills", parent: { label: "Skills", to: "/w/$ws/skills" } },
  // customize: a built-in opened in the editor; saving makes this workspace's edited copy.
  validateSearch: (s: Record<string, unknown>): { customize?: boolean } => ({ customize: s.customize === true || s.customize === "true" ? true : undefined }),
  component: lazyRouteComponent(() => import("./skill-page")),
});

export const routes = [skillsRoute, newSkillRoute, skillRoute];
