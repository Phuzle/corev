import type { ApiArea } from "./types";

// M5 triggers: per-repo trigger settings, polling, webhooks (POST /hooks/:ws/:provider in
// server.ts lands in "triggers.webhook" here), PR comment commands and the trigger log.
// Filled in by the triggers work; the webhook answers 501 until then.

export const triggers: ApiArea = {
  routes() {},
  handlers: () => ({
    "triggers.webhook": () => ({ status: 202, outcome: "ignored: triggers aren't set up yet" }),
  }),
};
