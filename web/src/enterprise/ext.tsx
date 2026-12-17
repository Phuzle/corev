import type { EnterpriseUi } from "@/app/edition";
import { inviteRoute, routes as orgRoutes } from "./org/routes";
import { EnterpriseSignIn, enterpriseMode, leaveSignInUrls } from "./signin/gate";
import { routes as signinRoutes } from "./signin/routes";

// Everything the page's core calls in the Enterprise build. Only web/src/app/edition.ts
// loadEdition() imports this file, and only when __COREV_ENTERPRISE__ is true.

export const ENTERPRISE_UI: EnterpriseUi = {
  wsRoutes: [...orgRoutes, ...signinRoutes],
  inviteRoute,
  gate(meta) {
    const mode = enterpriseMode(meta);
    if (mode) return <EnterpriseSignIn mode={mode} />;
    leaveSignInUrls(meta);
    return null;
  },
};
