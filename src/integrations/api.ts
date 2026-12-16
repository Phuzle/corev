import type { Context } from "hono";
import { actorOf, type ApiArea, str } from "../api/types";
import { HttpError } from "../exec";
import { inWorker, tenant } from "../worker/context";
import { driverOf } from "./registry";
import { contextFor, integrations, syncIntegrations } from "./runtime";
import { isIntegrationKind, type IntegrationRecord } from "./types";

// The connections every M7 integration shares: list, add, change, remove and test.
// Kind-specific routes (Slack's manifest link, a tracker's projects) live with the kind.

const body = async (c: Context) => (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Secret fields being set (strings) or cleared (null), limited to the driver's own. */
function secretsOf(fields: readonly string[], v: unknown): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [k, x] of Object.entries(obj(v))) {
    if (!fields.includes(k)) throw new HttpError(400, `"${k}" isn't a secret field of this integration`);
    if (x === null || x === "") out[k] = null;
    else if (typeof x === "string") out[k] = x.trim();
    else throw new HttpError(400, `"${k}" must be a string`);
  }
  return out;
}

const setOnly = (s: Record<string, string | null>) => Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v === "string")) as Record<string, string>;

function check(kind: IntegrationRecord["kind"], config: Record<string, unknown>, secrets: Record<string, string | null>) {
  const problems = driverOf(kind)!.validate(config, setOnly(secrets));
  if (problems.length) throw new HttpError(400, problems.join("; "));
}

export const integrationsCore: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/integrations/items", async (c) => c.json(await call(c, "integrations.items.list", { kind: c.req.query("kind") })));
    app.post("/api/w/:ws/integrations/items", async (c) => c.json(await call(c, "integrations.items.create", await body(c)), 201));
    app.put("/api/w/:ws/integrations/items/:id", async (c) => c.json(await call(c, "integrations.items.update", { id: c.req.param("id"), ...(await body(c)) })));
    app.delete("/api/w/:ws/integrations/items/:id", async (c) => c.json(await call(c, "integrations.items.remove", { id: c.req.param("id") })));
    app.post("/api/w/:ws/integrations/items/:id/test", async (c) => c.json(await call(c, "integrations.items.test", { id: c.req.param("id") }, 60_000)));
  },
  handlers: () => {
    // The worker starts (or restarts) the enabled connections as soon as it is up.
    if (inWorker()) setTimeout(() => void syncIntegrations().catch((e) => console.error("[integrations] start:", (e as Error).message)), 0);
    return {
      "integrations.items.list": (p) => {
        const kind = str(p.kind);
        return integrations().list(isIntegrationKind(kind) ? kind : undefined);
      },
      "integrations.items.create": async (p) => {
        const kind = p.kind;
        if (!isIntegrationKind(kind) || !driverOf(kind)) throw new HttpError(400, `unknown integration "${String(kind)}"`);
        const d = driverOf(kind)!;
        const name = str(p.name).trim() || d.name;
        const config = obj(p.config);
        const secrets = secretsOf(d.secretFields, p.secrets);
        check(kind, config, secrets);
        const s = integrations();
        const r = await s.create(kind, { name, config, enabled: p.enabled !== false, created_by: actorOf(p) });
        for (const [f, v] of Object.entries(secrets)) await s.setSecret(r.id, f, v);
        await tenant().store.audit({ actor: actorOf(p), action: "integration.created", target: r.id, detail: { kind, name, secrets: Object.keys(secrets) } });
        await syncIntegrations();
        return s.get(r.id);
      },
      "integrations.items.update": async (p) => {
        const s = integrations();
        const cur = await s.require(str(p.id));
        const d = driverOf(cur.kind);
        if (!d) throw new HttpError(400, `"${cur.kind}" isn't available in this build`);
        const config = p.config === undefined ? cur.config : obj(p.config);
        const secrets = secretsOf(d.secretFields, p.secrets);
        check(cur.kind, config, secrets);
        for (const [f, v] of Object.entries(secrets)) await s.setSecret(cur.id, f, v);
        const r = await s.update(cur.id, {
          ...(typeof p.name === "string" && p.name.trim() ? { name: p.name.trim() } : {}),
          ...(typeof p.enabled === "boolean" ? { enabled: p.enabled } : {}),
          config,
        });
        await tenant().store.audit({
          actor: actorOf(p), action: "integration.updated", target: cur.id,
          detail: { kind: cur.kind, ...(typeof p.enabled === "boolean" && p.enabled !== cur.enabled ? { enabled: p.enabled } : {}), secrets: Object.fromEntries(Object.entries(secrets).map(([k, v]) => [k, v === null ? "cleared" : "replaced"])) },
        });
        await syncIntegrations();
        return r;
      },
      "integrations.items.remove": async (p) => {
        const s = integrations();
        const cur = await s.require(str(p.id));
        await s.remove(cur.id);
        await tenant().store.audit({ actor: actorOf(p), action: "integration.removed", target: cur.id, detail: { kind: cur.kind, name: cur.name } });
        await syncIntegrations();
        return { ok: true };
      },
      "integrations.items.test": async (p) => {
        const s = integrations();
        const cur = await s.require(str(p.id));
        const d = driverOf(cur.kind);
        if (!d) throw new HttpError(400, `"${cur.kind}" isn't available in this build`);
        const r = await d.test(await contextFor(cur)).catch((e) => ({ ok: false, detail: (e as Error).message }));
        // A request-only integration (a tracker) has no connection: the last test is its status.
        if (!d.start) await s.setStatus(cur.id, { state: r.ok ? "connected" : "error", detail: r.detail });
        await tenant().store.audit({ actor: actorOf(p), action: "integration.tested", target: cur.id, detail: { ok: r.ok } });
        return r;
      },
    };
  },
};
