import { memberIds } from "./members";
import type { Enterprise } from "../edition-ext";
import { approvals, approvalsArea } from "./approvals";
import { approvalPeople } from "./approvals/people";
import { enterpriseAuth, userTenants } from "./auth";
import { hostMembers } from "./host-members";
import { instanceSourceHandlers } from "./instance/skill-sources";
import { ENTERPRISE_ROUTES } from "./routes";
import { signInAlerts } from "./signin/alerts-area";
import { signInMeta } from "./signin/routes";
import { setupNeeded, setupNotice } from "./signin/setup";

// Everything core calls in the Enterprise edition. Only src/edition-ext.ts loadEdition()
// imports this file, and only in the Enterprise build.

export const ENTERPRISE: Enterprise = {
  auth: enterpriseAuth,
  userTenants,
  routes: ENTERPRISE_ROUTES,
  signInMeta,
  setupNeeded,
  setupNotice,
  adminCli: async (argv) => (await import("./admin-cli")).runAdminCli(argv),
  hostMembers,
  areas: [signInAlerts, approvalsArea],
  approvals,
  mainHandlers: (control, vault, tenant) => ({
    ...instanceSourceHandlers(control, vault),
    /** Everyone in the org, suspended or not (src/api/system.ts, once a day). */
    "members.ids": () => memberIds(control, tenant()),
    /** Who an approval rule can ask for, with their GitHub accounts (src/enterprise/approvals/people.ts). */
    "approvals.people": (p) => approvalPeople(control, tenant(), String(p.host ?? "")),
  }),
  seed: async (control, vault, demo) => (await import("./signin/seed")).seedEnterprise(control, vault, demo),
};
