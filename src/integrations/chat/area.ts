import type { ApiArea } from "../../api/types";
import type { MethodRule } from "../../auth/methods-types";

// Worker methods and /api routes of the chat bots (Slack and the rest). Filled in by M7's chat parts.
export const chatArea: ApiArea = { routes() {}, handlers: () => ({}) };

/** What calling each chat method takes (merged into src/auth/methods.ts). */
export const CHAT_PERMS: Record<string, MethodRule> = {};
