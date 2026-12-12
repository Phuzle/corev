import type { ApiArea } from "../api/types";
import type { MethodRule } from "../auth/methods-types";

// Worker methods and /api routes for running corev from CI (Integrations → CI). Filled in by M7's CI part.
export const ciCliArea: ApiArea = { routes() {}, handlers: () => ({}) };

/** What calling each CI method takes (merged into src/auth/methods.ts). */
export const CI_CLI_PERMS: Record<string, MethodRule> = {};
