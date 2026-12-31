import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

export type SkillsTab = "library" | "market";
/** Multi-value filters on the library, comma-joined in the address (rules: Data views). */
const LISTS = ["source", "kind", "lang", "agent", "state"] as const;
type SkillsSearch = { tab?: SkillsTab; view?: "sources" } & Partial<Record<(typeof LISTS)[number], string>>;
/** The single ?filter= links from before map onto the lists. */
const LEGACY: Record<string, Partial<SkillsSearch>> = { builtin: { source: "builtin" }, yours: { source: "yours" }, language: { kind: "language" }, off: { state: "off" } };
const list = (v: unknown) => (typeof v === "string" && v ? v : Array.isArray(v) && v.length ? v.join(",") : undefined);

export const skillsRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "skills",
  staticData: { crumb: "Skills", nav: "skills" },
  validateSearch: (s: Record<string, unknown>): SkillsSearch => ({
    ...(typeof s.filter === "string" ? LEGACY[s.filter] : undefined),
    ...Object.fromEntries(LISTS.map((k) => [k, list(s[k])]).filter(([, v]) => v)),
    tab: s.tab === "market" ? "market" : undefined,
    view: s.tab === "market" && s.view === "sources" ? "sources" : undefined,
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

export const skillUpdateRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "skills/$name/update",
  staticData: { crumb: "Review update", nav: "skills", parent: { label: "Skills", to: "/w/$ws/skills" } },
  component: lazyRouteComponent(() => import("./update-page")),
});

export const skillPublishRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "skills/$name/publish",
  staticData: { crumb: "Publish", nav: "skills", parent: { label: "Skills", to: "/w/$ws/skills" } },
  component: lazyRouteComponent(() => import("./publish/publish-page")),
});

export const routes = [skillsRoute, newSkillRoute, skillRoute, skillUpdateRoute, skillPublishRoute];
