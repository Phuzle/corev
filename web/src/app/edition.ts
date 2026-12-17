import type { ReactNode } from "react";
import type { inviteRoute, routes as orgRoutes } from "@/enterprise/org/routes";
import type { routes as signinRoutes } from "@/enterprise/signin/routes";
import type { Meta } from "./meta";

// The page's only way into Enterprise code. web/src/enterprise/** is under a different licence
// (PolyForm Noncommercial), so core imports it for types only: loadEdition() imports
// web/src/enterprise/ext.tsx in the Enterprise build, and core asks enterpriseUi() for it.
// vite.config.ts defines __COREV_ENTERPRISE__ from COREV_BUILD_EDITION, so the Personal build
// drops the import. scripts/check-edition.ts fails when Enterprise code reaches that bundle.

declare const __COREV_ENTERPRISE__: boolean;

export interface EnterpriseUi {
  /** Pages inside the workspace shell. */
  wsRoutes: ((typeof orgRoutes)[number] | (typeof signinRoutes)[number])[];
  /** `/invite/<token>`, outside the shell. */
  inviteRoute: typeof inviteRoute;
  /** What to show instead of the router (sign-in, first-run setup, a blocked org); null to go on. */
  gate(meta: Meta): ReactNode | null;
}

let loaded: EnterpriseUi | null = null;

/** Loads the Enterprise pages in the Enterprise build; does nothing in Personal. main.tsx calls it before rendering. */
export async function loadEdition(): Promise<void> {
  if (__COREV_ENTERPRISE__) loaded ??= (await import("@/enterprise/ext")).ENTERPRISE_UI;
}

/** The Enterprise pages in the Enterprise build, null in Personal. */
export const enterpriseUi = (): EnterpriseUi | null => loaded;
