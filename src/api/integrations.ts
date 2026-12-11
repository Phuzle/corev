import type { ApiArea } from "./types";

// integrations: routes and worker methods added during M4. Existing ones still live in
// src/server.ts and src/worker/handlers.ts.
export const integrations: ApiArea = {
  routes() {},
  handlers: () => ({}),
};
