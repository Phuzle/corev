// Mock data for Settings → Instance → System (plan §1a) and its Database tab (§2).
import type { BrandId } from "@/components/brand-icon";
import type { Edition } from "../data";

/** Where corev runs, detected at startup. "kubernetes-ro" is the chart with `system.kubernetes: false`. */
export type Deploy = "kubernetes" | "kubernetes-ro" | "docker" | "binary";

export const deployLabel: Record<Deploy, string> = {
  kubernetes: "Kubernetes",
  "kubernetes-ro": "Kubernetes (read-only)",
  docker: "Docker",
  binary: "Single binary",
};

/** Mockup screen id for each deployment. */
export const deployScreen: Record<Deploy, string> = {
  kubernetes: "system",
  "kubernetes-ro": "system-readonly",
  docker: "system-docker",
  binary: "system-binary",
};

export function deployFor(screen: string, edition: Edition): Deploy {
  if (edition === "personal") return "binary";
  const found = (Object.keys(deployScreen) as Deploy[]).find((d) => deployScreen[d] === screen);
  return found ?? "kubernetes";
}

// ───────────────────────── overview ─────────────────────────

export interface Stat {
  label: string;
  value: string;
  detail: string;
  tone?: "ok" | "warn";
}

export function overviewStats(deploy: Deploy, edition: Edition): Stat[] {
  const k8s = deploy === "kubernetes" || deploy === "kubernetes-ro";
  const db = dbState(deploy, edition);
  return [
    { label: "Version", value: "2.0.0-dev", detail: edition === "enterprise" ? "corev-enterprise · a41c9e2" : "corev · a41c9e2" },
    { label: "Uptime", value: k8s ? "6 d 4 h" : edition === "personal" ? "2 h 14 min" : "11 d 2 h", detail: k8s ? "oldest web pod" : "since the last restart" },
    { label: "Database", value: db.backend === "postgres" ? "PostgreSQL 16.4" : "SQLite 3.47", detail: db.backend === "postgres" ? `healthy · ${db.latency}` : "healthy · WAL on", tone: "ok" },
    { label: "Queue", value: edition === "personal" ? "1 queued" : "7 queued", detail: edition === "personal" ? "oldest 12 s" : "oldest 42 s" },
    { label: "Reviews", value: edition === "personal" ? "1 running" : "3 running", detail: edition === "personal" ? "14 today" : "212 today" },
    { label: "Workers alive", value: k8s ? "4 of 4 pods" : edition === "personal" ? "2 of 3" : "2 of 2", detail: k8s ? "12 tenant workers" : "tenant workers", tone: "ok" },
    { label: "Error rate", value: edition === "personal" ? "0%" : "0.4%", detail: edition === "personal" ? "last hour" : "3 of 812 model calls, last hour", tone: edition === "personal" ? "ok" : "warn" },
    { label: "Restarts", value: k8s ? "2 this week" : "1 this week", detail: k8s ? "1 out of memory" : "manual", tone: k8s ? "warn" : undefined },
  ];
}

export function capacityUse(edition: Edition) {
  return edition === "personal"
    ? [
        { label: "Worker processes", used: 2, max: 8 },
        { label: "Model calls in flight", used: 3, max: 32 },
        { label: "Sandboxed subprocesses", used: 1, max: 8 },
      ]
    : [
        { label: "Worker processes", used: 12, max: 16 },
        { label: "Model calls in flight", used: 21, max: 32 },
        { label: "Sandboxed subprocesses", used: 5, max: 8 },
      ];
}

export function recentRestarts(deploy: Deploy) {
  if (deploy === "kubernetes" || deploy === "kubernetes-ro")
    return [
      { what: "corev-worker-6d9f7b8c5-q8m2x", why: "Out of memory (OOMKilled)", when: "2 h ago", by: "Kubernetes" },
      { what: "corev-web, corev-worker", why: "Rolled to 2.0.0-dev (a41c9e2)", when: "6 d ago", by: "Maya Chen" },
    ];
  return [{ what: "corev serve", why: "Restarted from System", when: "3 d ago", by: deploy === "binary" ? "you" : "Maya Chen" }];
}

// ───────────────────────── kubernetes ─────────────────────────

export interface Pod {
  name: string;
  role: "web" | "worker";
  node: string;
  status: "Running" | "Draining" | "Pending";
  restarts: number;
  cpu: string;
  memory: string;
  memPct: number;
  age: string;
  note?: string;
}

export const pods: Pod[] = [
  { name: "corev-web-7c9d8b6f4-2xkqp", role: "web", node: "ip-10-0-12-34", status: "Running", restarts: 0, cpu: "120m", memory: "310 Mi", memPct: 30, age: "6 d" },
  { name: "corev-web-7c9d8b6f4-h7tzn", role: "web", node: "ip-10-0-14-08", status: "Running", restarts: 0, cpu: "96m", memory: "288 Mi", memPct: 28, age: "6 d" },
  { name: "corev-worker-6d9f7b8c5-4kd9w", role: "worker", node: "ip-10-0-12-34", status: "Running", restarts: 0, cpu: "1.4", memory: "1.9 Gi", memPct: 48, age: "6 d", note: "3 tenant workers · 1 review" },
  { name: "corev-worker-6d9f7b8c5-q8m2x", role: "worker", node: "ip-10-0-14-08", status: "Running", restarts: 1, cpu: "2.1", memory: "3.4 Gi", memPct: 85, age: "2 h", note: "OOMKilled 2 h ago · 2 reviews" },
  { name: "corev-worker-6d9f7b8c5-v2c7j", role: "worker", node: "ip-10-0-15-61", status: "Running", restarts: 0, cpu: "0.6", memory: "1.1 Gi", memPct: 28, age: "6 d", note: "4 tenant workers · idle" },
  { name: "corev-worker-6d9f7b8c5-zx81p", role: "worker", node: "ip-10-0-15-61", status: "Draining", restarts: 0, cpu: "0.3", memory: "0.8 Gi", memPct: 20, age: "6 d", note: "finishing 1 review, then exits" },
];

export interface Deployment {
  name: string;
  role: "web" | "worker";
  replicas: number;
  ready: number;
  min: number;
  max: number;
  image: string;
}

export const deployments: Deployment[] = [
  { name: "corev-web", role: "web", replicas: 2, ready: 2, min: 1, max: 6, image: "ghcr.io/phuzle/corev:2.0.0-dev" },
  { name: "corev-worker", role: "worker", replicas: 4, ready: 4, min: 1, max: 20, image: "ghcr.io/phuzle/corev:2.0.0-dev" },
];

export const cluster = { namespace: "corev", chart: "corev 0.9.0", serviceAccount: "corev-system", metrics: true };

export const autoscaleEngines: { id: "keda" | "hpa"; label: string; brand: BrandId; hint: string }[] = [
  { id: "keda", label: "KEDA ScaledObject", brand: "keda", hint: "Scales on corev_queue_depth from Prometheus, down to the minimum when the queue is empty." },
  { id: "hpa", label: "HorizontalPodAutoscaler", brand: "kubernetes", hint: "Needs a custom metrics adapter (prometheus-adapter) to read the queue depth." },
];

// ───────────────────────── docker / single binary ─────────────────────────

export const container = {
  name: "corev-corev-1",
  image: "ghcr.io/phuzle/corev:2.0.0-dev",
  status: "running (healthy)",
  restart: "unless-stopped",
  cpu: { used: 1.3, limit: 4 },
  memory: { used: 2.1, limit: 8 },
  volume: "corev-data → /var/lib/corev",
};

export const composeScale = `services:
  corev-web:
    image: ghcr.io/phuzle/corev:2.0.0-dev
    command: serve --role=web
    env_file: corev.env        # COREV_DATABASE_URL=postgres://…
    ports: ["4985:4985"]
  corev-worker:
    image: ghcr.io/phuzle/corev:2.0.0-dev
    command: serve --role=worker
    env_file: corev.env
    deploy:
      replicas: 3`;

export function processes(edition: Edition) {
  return edition === "personal"
    ? { server: { pid: 48102, memory: "142 MB", uptime: "2 h 14 min" }, host: { used: 0.42, total: 16 } }
    : { server: { pid: 2087, memory: "236 MB", uptime: "11 d 2 h" }, host: { used: 0.78, total: 8 } };
}

export function dataFolder(edition: Edition) {
  const path = edition === "personal" ? "~/.config/corev" : "/var/lib/corev";
  return {
    path,
    free: edition === "personal" ? "212 GB free" : "38 GB free",
    parts: [
      { label: "Clones", path: "tenants/*/clones", size: 1.21, note: "shallow clones, kept 7 days" },
      { label: "Tenant databases", path: "tenants/*/tenant.db", size: 0.22 },
      { label: "Logs", path: "tenants/*/logs", size: 0.18, note: "kept 14 days" },
      { label: "Sandbox homes", path: "tenants/*/home", size: 0.09 },
      { label: "Skills", path: "tenants/*/skills", size: 0.02 },
      { label: "control.db", path: "control.db", size: 0.004 },
    ],
  };
}

// ───────────────────────── database ─────────────────────────

export type DbAuth = "password" | "file" | "iam";
export type DbProvider = "postgres" | "docker" | "rds" | "cloudsql" | "azure" | "neon" | "supabase";

export const dbProviders: { id: DbProvider; label: string; brand: BrandId; host: string; note: string }[] = [
  { id: "rds", label: "AWS RDS / Aurora", brand: "aws", host: "corev-prod.cluster-c8x2abcd.eu-central-1.rds.amazonaws.com", note: "RDS IAM auth and the RDS CA bundle work out of the box." },
  { id: "cloudsql", label: "Google Cloud SQL", brand: "googlecloud", host: "10.20.0.3", note: "Private IP, or the Cloud SQL Auth Proxy on localhost." },
  { id: "azure", label: "Azure Database for PostgreSQL", brand: "azure", host: "corev-prod.postgres.database.azure.com", note: "Flexible Server. TLS is required." },
  { id: "neon", label: "Neon", brand: "neon", host: "ep-cool-river-a5x2k1.eu-central-1.aws.neon.tech", note: "Use the pooled host for many workers." },
  { id: "supabase", label: "Supabase", brand: "supabase", host: "db.qwxzyabcdefgh.supabase.co", note: "Use the session pooler on port 5432." },
  { id: "docker", label: "Postgres in Docker", brand: "docker", host: "db", note: "The compose file and the Helm chart can start one." },
  { id: "postgres", label: "Self-hosted PostgreSQL", brand: "postgresql", host: "pg.internal.acme.dev", note: "PostgreSQL 14 or newer." },
];

export const tlsModes = [
  { id: "disable", label: "disable", hint: "Only for a database on the same host." },
  { id: "require", label: "require", hint: "Encrypted, but the server's certificate isn't checked." },
  { id: "verify-ca", label: "verify-ca", hint: "Checks the certificate against the CA bundle." },
  { id: "verify-full", label: "verify-full", hint: "Also checks the host name. Default for hosts that aren't local." },
];

export interface DbState {
  backend: "sqlite" | "postgres";
  provider?: DbProvider;
  host?: string;
  database?: string;
  user?: string;
  auth?: DbAuth;
  tls?: string;
  caBundle?: string;
  pool?: { used: number; size: number };
  version: string;
  latency: string;
  migrations: { applied: number; total: number; last: string };
}

export function dbState(deploy: Deploy, edition: Edition): DbState {
  if (edition === "personal" || deploy === "binary" || deploy === "docker")
    return { backend: "sqlite", version: "SQLite 3.47 (bun:sqlite)", latency: "0.1 ms", migrations: { applied: 42, total: 42, last: "0042_review_links · 3 d ago" } };
  return {
    backend: "postgres",
    provider: "rds",
    host: "corev-prod.cluster-c8x2abcd.eu-central-1.rds.amazonaws.com:5432",
    database: "corev",
    user: "corev_app",
    auth: "iam",
    tls: "verify-full",
    caBundle: "/etc/corev/rds-global-bundle.pem",
    pool: { used: 7, size: 20 },
    version: "PostgreSQL 16.4 (Aurora 16.4)",
    latency: "1.8 ms",
    migrations: { applied: 42, total: 42, last: "0042_review_links · 6 d ago" },
  };
}

export const tenantSchemas = [
  { schema: "control", owner: "instance", size: "18 MB", role: "corev_app" },
  { schema: "t_acme", owner: "Acme Inc.", size: "1.4 GB", role: "corev_t_acme" },
  { schema: "t_globex", owner: "Globex Labs", size: "212 MB", role: "corev_t_globex" },
];

export const sqliteFiles = (edition: Edition) => {
  const root = edition === "personal" ? "~/.config/corev" : "/var/lib/corev";
  return edition === "personal"
    ? [
        { path: `${root}/control.db`, size: "4 MB" },
        { path: `${root}/tenants/personal/tenant.db`, size: "168 MB" },
        { path: `${root}/tenants/northwind/tenant.db`, size: "41 MB" },
        { path: `${root}/tenants/side/tenant.db`, size: "9 MB" },
      ]
    : [
        { path: `${root}/control.db`, size: "12 MB" },
        { path: `${root}/tenants/acme/tenant.db`, size: "1.1 GB" },
        { path: `${root}/tenants/globex/tenant.db`, size: "180 MB" },
      ];
};

export const migrateSteps = [
  { title: "Back up the SQLite files", cmd: "corev backup --out ./corev-backup-2026-12-11" },
  { title: "Stop new reviews", cmd: "corev admin read-only on", note: "Or switch on read-only mode under Maintenance. Running reviews finish." },
  { title: "Copy every tenant to PostgreSQL", cmd: "corev db migrate --from sqlite --to $COREV_DATABASE_URL", note: "Creates one schema per tenant, copies the rows, then checks row counts table by table." },
  { title: "Point corev at PostgreSQL and restart", cmd: "export COREV_DATABASE_URL=postgres://corev_app@db.acme.dev:5432/corev?sslmode=verify-full" },
  { title: "Check, then turn read-only off", cmd: "corev db check && corev admin read-only off", note: "The SQLite files stay where they are until you delete them." },
];

export const migrateOutput = `$ corev db migrate --from sqlite --to $COREV_DATABASE_URL
→ control.db        → schema control    1 204 rows   ✓ counts match
→ tenants/acme      → schema t_acme     2.1 M rows   ✓ counts match
→ tenants/globex    → schema t_globex   318 k rows   ✓ counts match
Done in 4 min 12 s. SQLite files kept in /var/lib/corev.`;

// ───────────────────────── updates ─────────────────────────

export const update = {
  current: "2.0.0-dev",
  next: "2.1.0",
  published: "9 Dec 2026",
  notes: ["Bitbucket Data Center: inline comments on renamed files", "Faster large-diff chunking (about 30% fewer model calls)", "Migration 0043 adds an index on findings(repo, state)"],
  migrations: 1,
};
