# Kubernetes

The Helm chart in [`deploy/helm/corev`](../deploy/helm/corev) runs either edition: one pod by default, or web and worker pods on PostgreSQL. It isn't in a chart repository yet, and corev has no released image, so build the [image](../Dockerfile), push it to a registry your cluster can read, and install the chart from this repository.

You need Kubernetes 1.27 or newer and Helm 3.12 or newer.

## One pod

Make the master key first, and keep a copy outside the cluster: without it, the saved secrets can't be read.

```bash
kubectl create namespace corev
```

```bash
kubectl -n corev create secret generic corev-master-key --from-literal=key="$(openssl rand -base64 32)"
```

```bash
helm install corev deploy/helm/corev -n corev \
  --set image.repository=registry.example.com/corev-enterprise --set image.tag=dev \
  --set masterKey.existingSecret=corev-master-key
```

Helm then prints how to open corev and where the setup link is. corev keeps SQLite on a 10 GiB volume, in the folder `corev`; `helm uninstall` leaves that volume, so delete the claim yourself when you want the data gone. There is always exactly one pod, and an upgrade stops the old one before it starts the new one.

## Web and worker pods

This needs PostgreSQL ([settings](postgresql.md)); [several servers](scaling.md) explains what each part does and what happens when one dies.

```bash
kubectl -n corev create secret generic corev-db --from-literal=url='postgres://corev:PASSWORD@db.example.com:5432/corev'
```

```yaml
# corev.yaml
image: { repository: registry.example.com/corev-enterprise, tag: dev }
mode: replicas
masterKey: { existingSecret: corev-master-key }
database:
  urlSecret: { name: corev-db }
host: corev.example.com
ingress:
  enabled: true
  className: nginx
  tlsSecret: corev-tls
```

```bash
helm install corev deploy/helm/corev -n corev -f corev.yaml
```

| | |
| --- | --- |
| **Ingress** | It must pass the original `Host` header, as they do by default. The page's live updates are one long response: if your controller buffers responses or cuts them after a minute, change that in `ingress.annotations`. The chart sets `COREV_TRUST_PROXY=1`, so nothing but the ingress should reach the web pods |
| **Stopping a worker pod** | It finishes its running reviews for up to `worker.drainSeconds` (600). Rolling out a new version can take that long per pod |
| **Autoscaling** | `web.autoscaling` and `worker.autoscaling` go by CPU. Workers mostly wait for models, so the reviews in the queue say more: `worker.autoscaling.queuePerPod` uses the `corev_queue_depth` metric, and needs an adapter in your cluster that serves it to the autoscaler. Scaling down is slow on purpose, because a pod that leaves moves its workspaces |
| **A workspace on one pod** | More worker pods help when several workspaces are busy. One busy workspace needs more `capacity` and memory instead |
| **Database connections** | See [the limits](scaling.md#limits-together-or-per-replica) before adding pods |

## Security

- Every secret is the name of a Secret you made. The chart refuses a `database.url` with a password in it, and `corev-enterprise` without a master key.
- The pods run as user 10001 with a read-only root filesystem, no capabilities and the runtime's seccomp profile. corev doesn't call the Kubernetes API, so no service account token is mounted.
- A network policy lets only the web pods, and what you list in `networkPolicy.metricsFrom`, reach the worker pods. It works only if your cluster's network plugin enforces policies.
- corev Personal has no sign-in. The chart refuses to put it behind an ingress unless you set `personal.exposeWithoutSignIn`, for a proxy that signs people in.

All values, with comments: [`values.yaml`](../deploy/helm/corev/values.yaml).
