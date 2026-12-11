import { postCiSuggestions } from "../review";
import { type ApiArea, str } from "../api/types";
import { tenant } from "../worker/context";

// CI-aware reviews (plan §4a): posting the CI doctor's suggestions from the review's CI tab.
// The checks and suggestions themselves come with the review (`changes[i].ci`).
export const ci: ApiArea = {
  routes(app, call) {
    app.post("/api/w/:ws/reviews/:id/ci/post", async (c) => {
      const body = (await c.req.json().catch(() => ({}))) as { change?: unknown };
      return c.json(await call(c, "ci.post", { id: c.req.param("id"), change: Number(body.change) || 0 }));
    });
  },
  handlers: () => ({
    "ci.post": (p) => postCiSuggestions(tenant().id, str(p.id), Number(p.change) || 0),
  }),
};
