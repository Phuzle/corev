// Data for the System page: instance info, capacity, database (src/api/system.ts, src/server.ts).
import type { InstanceCapacity, InstanceDatabase, InstanceInfo } from "@shared/connections";
import type { KubernetesState } from "@shared/kubernetes";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client";

export const capacityKey = ["instance", "capacity"];
export const infoKey = ["instance", "info"];
export const databaseKey = ["instance", "database"];
export const kubernetesKey = ["instance", "kubernetes"];

export const useCapacity = () => useQuery({ queryKey: capacityKey, queryFn: ({ signal }) => api<InstanceCapacity>("/api/instance/capacity", { signal }), refetchInterval: 5000 });
export const useInfo = () => useQuery({ queryKey: infoKey, queryFn: ({ signal }) => api<InstanceInfo>("/api/instance/info", { signal }), refetchInterval: 5000 });
export const useDatabase = () => useQuery({ queryKey: databaseKey, queryFn: ({ signal }) => api<InstanceDatabase>("/api/instance/database", { signal }), refetchInterval: 30_000 });
/** Asks the cluster each time, so only while there is something to see. */
export const useKubernetes = () =>
  useQuery({ queryKey: kubernetesKey, queryFn: ({ signal }) => api<KubernetesState>("/api/instance/kubernetes", { signal }), retry: false, refetchInterval: (q) => (q.state.data?.state === "off" ? false : 5000) });

export const deployLabel: Record<InstanceInfo["deploy"]["kind"], string> = { binary: "This machine", docker: "Docker", kubernetes: "Kubernetes" };
