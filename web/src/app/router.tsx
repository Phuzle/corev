import type { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routes as reviews } from "@/pages/reviews/routes";
import { routes as prs } from "@/pages/prs/routes";
import { routes as agents } from "@/pages/agents/routes";
import { routes as skills } from "@/pages/skills/routes";
import { routes as memory } from "@/pages/memory/routes";
import { routes as connectors } from "@/pages/connectors/routes";
import { routes as repos } from "@/pages/repos/routes";
import { routes as integrations } from "@/pages/integrations/routes";
import { routes as governance } from "@/pages/governance/routes";
import { routes as settings } from "@/pages/settings/routes";
import { inviteRoute, routes as org } from "@/enterprise/org/routes";
import { routes as signin } from "@/enterprise/signin/routes";
import { indexRoute, rootRoute, wsRoute } from "./root";

// Each area owns its routes in src/pages/<area>/routes.tsx.
const routeTree = rootRoute.addChildren([indexRoute, inviteRoute, wsRoute.addChildren([...reviews, ...prs, ...agents, ...skills, ...memory, ...connectors, ...repos, ...integrations, ...governance, ...settings, ...org, ...signin])]);

export const makeRouter = (qc: QueryClient) =>
  createRouter({ routeTree, context: { qc }, defaultPreload: "intent", defaultPreloadStaleTime: 0, scrollRestoration: true });

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof makeRouter>;
  }
}
