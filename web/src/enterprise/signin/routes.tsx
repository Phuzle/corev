import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { wsRoute } from "@/app/root";

// Enterprise sign-in pages inside the workspace shell: the instance admin's Sign-in
// providers and Email pages, and everyone's My sessions. The sign-in screen itself is not a
// route: EnterpriseGate (gate.tsx) shows it before the router while nobody is signed in.

const page = <P extends string>(path: P, crumb: string, nav: string, load: () => Promise<{ default: React.ComponentType }>) =>
  createRoute({ getParentRoute: () => wsRoute, path, staticData: { crumb, nav }, component: lazyRouteComponent(load) });

// Nav ids as in src/app/nav.ts INSTANCE_NAV.
export const routes = [
  page("instance/signin", "Sign-in providers", "instance-signin", () => import("./providers-page")),
  page("instance/email", "Instance email", "instance-email", () => import("./email-page")),
  page("account/sessions", "My sessions", "account-sessions", () => import("./sessions-page")),
];
