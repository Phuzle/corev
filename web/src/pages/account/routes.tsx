import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";
import { WHY, type Why } from "./why";

export const gitAccountsRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "git-accounts",
  // How connecting ended, from GitHub's way back (src/server.ts).
  validateSearch: (s: Record<string, unknown>): { github?: "connected" | "failed"; why?: Why } => ({ github: s.github === "connected" || s.github === "failed" ? s.github : undefined, why: typeof s.why === "string" && Object.hasOwn(WHY, s.why) ? (s.why as Why) : undefined }),
  staticData: { crumb: "Your git accounts" },
  component: lazyRouteComponent(() => import("./git-accounts-page")),
});

export const routes = [gitAccountsRoute];
