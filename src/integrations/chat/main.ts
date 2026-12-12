import type { ControlStore } from "../../store/control";
import type { IntegrationRoutes } from "../main-routes";

// Main-process side of the chat bots: linking a chat account to a member (the bot sends a
// one-time link, control.db `chat_links`), finding the member behind a chat user for the
// worker (by a linked identity, or a verified email when the integration allows it), and
// inbound webhooks for apps that push to corev (Teams, Google Chat) under /hooks/chat/.
// Filled in by M7's chat parts.

export const registerChatMain: IntegrationRoutes = () => {};

/**
 * What a tenant worker may ask main about chat users (merged into the supervisor's main
 * handlers). `tenant()` is the asking worker's tenant, read at call time.
 */
export const chatMainHandlers = (_control: ControlStore, _tenant: () => string): Record<string, (p: any) => unknown> => ({});
