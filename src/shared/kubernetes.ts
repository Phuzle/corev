// System → Kubernetes: what corev reads about its own pods and Deployments (src/system/kubernetes.ts).

export type KubeRole = "web" | "worker";

export interface KubeAutoscale {
  min: number;
  max: number;
  /** What the autoscaler wants now; null while it can't tell. */
  desired: number | null;
  /** What it goes by: "CPU" 41% of 70%, say. `now` is null while it has no reading. */
  metrics: { label: string; now: string | null; target: string }[];
  /** Why it can't scale, in the autoscaler's words. */
  problem: string | null;
}

export interface KubeDeployment {
  name: string;
  role: KubeRole;
  image: string;
  /** Pods asked for. */
  replicas: number;
  ready: number;
  /** What the page may set, from the chart's values. */
  min: number;
  max: number;
  /** An autoscaler sets the number of pods. */
  autoscale: KubeAutoscale | null;
}

export interface KubePod {
  name: string;
  uid: string;
  role: KubeRole;
  node: string | null;
  status: string;
  tone: "ok" | "busy" | "bad";
  restarts: number;
  started_at: number | null;
  /** From metrics-server; null without it. */
  cpu_millis: number | null;
  memory_bytes: number | null;
  memory_limit_bytes: number | null;
  /** The pod that answered this request. */
  self: boolean;
}

export type KubernetesState =
  /** corev has no access: not on Kubernetes, one pod, or `system.kubernetes` is off in the chart. */
  | { state: "off" }
  | { state: "on"; namespace: string; release: string; chart: string | null; metrics_server: boolean; deployments: KubeDeployment[]; pods: KubePod[] };
