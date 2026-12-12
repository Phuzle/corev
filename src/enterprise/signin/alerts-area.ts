import type { ApiArea } from "../../api/types";
import { raise } from "../../alerts/worker";
import { type EventDataMap, isEventType } from "../../alerts/events";
import { HttpError } from "../../exec";

// `alerts.raise`: the main process raises sign-in and access alerts (auth.*) in a tenant's
// worker, where alert channels and subscriptions live. No HTTP route: src/auth/methods.ts
// marks it "webhook" (never a person), so `call()` refuses it and main uses `sup.call`.

export const signInAlerts: ApiArea = {
  routes() {},
  handlers: () => ({
    "alerts.raise": (p) => {
      const type = String(p.type ?? "");
      if (!type.startsWith("auth.") || !isEventType(type)) throw new HttpError(400, "only auth.* alerts are raised this way");
      raise(type, { data: (p.data ?? {}) as EventDataMap[typeof type] });
      return { ok: true };
    },
  }),
};
