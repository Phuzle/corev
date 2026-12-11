import type { ApiArea } from "./types";

// governance: routes and worker methods added during M4. Existing ones still live in
// src/server.ts and src/worker/handlers.ts.
export const governance: ApiArea = {
  routes() {},
  handlers: () => ({}),
};
