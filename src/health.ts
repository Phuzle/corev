import type { Hono } from "hono";
import { clientIp, ipAllowed } from "./auth/client-ip";
import { EDITION, VERSION } from "./edition";
import { checkMetricsAccess, type Metrics, metricsAccess } from "./metrics";

export interface HealthDeps {
  metrics: Metrics;
  ready?: () => boolean;
  /** Host headers /metrics answers to without a token, besides plain IP addresses. */
  hosts: Set<string>;
  publicPort: number;
}

/** For load balancers, Kubernetes and Prometheus: the same on every kind of server. */
export function healthRoutes(app: Hono, d: HealthDeps) {
  app.get("/healthz", (c) => c.json({ ok: true, version: VERSION }));

  /** Alive, but should it get traffic? No while it's leaving or can't reach the database (src/cluster/). */
  app.get("/readyz", (c) => (d.ready?.() ?? true ? c.json({ ok: true }) : c.json({ ok: false }, 503)));

  // Prometheus scrapes (src/metrics.ts): off unless COREV_METRICS=1. Before the Host check, which it
  // does itself: a bearer token or an IP-literal Host can't come from a DNS-rebinding page.
  app.get("/metrics", (c) => {
    const access = metricsAccess();
    const host = c.req.header("host") ?? "";
    const ipHost = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])(:\d+)?$/i.test(host);
    if (!access.token && !ipHost && !d.hosts.has(host)) return c.json({ error: `open corev at http://corev.localhost:${d.publicPort}` }, 403);
    const denied = checkMetricsAccess(access, { authorization: c.req.header("authorization"), ip: clientIp(c) }, { enterprise: EDITION === "enterprise", ipAllowed });
    if (denied) return c.json({ error: denied.error }, denied.status);
    c.header("Cache-Control", "no-store");
    return c.body(d.metrics.render(), 200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
  });
}
