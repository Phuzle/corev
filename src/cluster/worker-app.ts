import { Hono } from "hono";
import type { Capacity } from "../capacity";
import { healthRoutes } from "../health";
import { Metrics } from "../metrics";
import type { Cluster } from "./index";

/** What a worker replica serves besides calls from other replicas: health and metrics, no pages and no API. */
export function workerApp(cluster: Cluster, capacity: Capacity) {
  const app = new Hono();
  const metrics = new Metrics();
  cluster.useMetrics(metrics);
  metrics.attach({ workers: () => cluster.own(), workersMax: () => capacity.get("workers").value, capacity: () => capacity.stats(), draining: () => !!cluster.drain || !cluster.ready });
  healthRoutes(app, { metrics, ready: () => cluster.ready, hosts: new Set(), publicPort: 0 });
  return app;
}
