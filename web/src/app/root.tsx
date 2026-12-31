import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, createRoute, lazyRouteComponent, Outlet, redirect } from "@tanstack/react-router";
import { lastWorkspace, metaQuery } from "./meta";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Breadcrumb label; a page can replace the last one with useCrumb(). */
    crumb?: string;
    /** Sidebar item to highlight. */
    nav?: string;
    /** The list page a detail page belongs to, shown before its crumb. */
    parent?: { label: string; to: string; search?: Record<string, string> };
  }
}

export const rootRoute = createRootRouteWithContext<{ qc: QueryClient }>()({ component: Outlet });

/** `/`: the last workspace used, or the first one. */
export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: async ({ context }) => {
    const meta = await context.qc.ensureQueryData(metaQuery);
    const last = lastWorkspace();
    const ws = meta.workspaces.find((w) => w.id === last) ?? meta.workspaces[0];
    if (ws) throw redirect({ to: "/w/$ws", params: { ws: ws.id } });
  },
  component: lazyRouteComponent(() => import("./no-workspace")),
});

/** Every workspace page renders inside the shell. */
export const wsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "w/$ws",
  beforeLoad: async ({ context, params }) => {
    const meta = await context.qc.ensureQueryData(metaQuery);
    if (!meta.workspaces.some((w) => w.id === params.ws)) throw redirect({ to: "/" });
  },
  component: lazyRouteComponent(() => import("./shell"), "AppShell"),
});
