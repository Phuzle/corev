import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 300) : undefined);

export const gitAccountsRoute = createRoute({
  getParentRoute: () => wsRoute,
  path: "git-accounts",
  // How connecting ended, from GitHub's way back (src/server.ts).
  validateSearch: (s: Record<string, unknown>): { github?: "connected" | "failed"; why?: string } => ({ github: s.github === "connected" || s.github === "failed" ? s.github : undefined, why: text(s.why) }),
  staticData: { crumb: "Your git accounts" },
  component: lazyRouteComponent(() => import("./git-accounts-page")),
});

export const routes = [gitAccountsRoute];
