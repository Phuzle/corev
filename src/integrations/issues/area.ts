import type { ApiArea } from "../../api/types";
import type { MethodRule } from "../../auth/methods-types";

// Worker methods and /api routes of the issue trackers. Filled in by M7's issues part.
export const issuesArea: ApiArea = { routes() {}, handlers: () => ({}) };

/** What calling each issues method takes (merged into src/auth/methods.ts). */
export const ISSUES_PERMS: Record<string, MethodRule> = {};
