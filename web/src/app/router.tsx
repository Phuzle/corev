import type { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routes as account } from "@/pages/account/routes";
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
import { type EnterpriseUi, enterpriseUi } from "./edition";
import { indexRoute, rootRoute, wsRoute } from "./root";

// Each area owns its routes in src/pages/<area>/routes.tsx. Enterprise adds its own (./edition.ts), so the
// tree is built on first use, after main.tsx loaded them.
function buildTree() {
  const ent = enterpriseUi();
  const invite: EnterpriseUi["inviteRoute"][] = ent ? [ent.inviteRoute] : [];
  const entWs: EnterpriseUi["wsRoutes"] = ent?.wsRoutes ?? [];
  return rootRoute.addChildren([indexRoute, ...invite, wsRoute.addChildren([...reviews, ...prs, ...agents, ...skills, ...memory, ...connectors, ...repos, ...integrations, ...governance, ...settings, ...account, ...entWs])]);
}
let routeTree: ReturnType<typeof buildTree> | undefined;

export const makeRouter = (qc: QueryClient) =>
  createRouter({ routeTree: (routeTree ??= buildTree()), context: { qc }, defaultPreload: "intent", defaultPreloadStaleTime: 0, scrollRestoration: true });

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof makeRouter>;
  }
}
