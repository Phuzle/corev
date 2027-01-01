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

This needs PostgreSQL ([settings](postgresql.md)); [several servers](scaling.md) explains what each part does and what happens when one dies. corev insists on TLS with a certificate it can check: give the server's CA in `database.caConfigMap` if it isn't a public one. For a server without TLS on a private network, in the same cluster say, end the URL with `?sslmode=disable`.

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

Helm prints the command that makes a setup link for the first admin. It works in any web pod; until there is an admin, a web pod that starts ends the link, so make another one then.

| | |
| --- | --- |
| **Ingress** | It must pass the original `Host` header, as they do by default. The page's live updates are one long response: if your controller buffers responses or cuts them after a minute, change that in `ingress.annotations`. The chart sets `COREV_TRUST_PROXY=1`, so nothing but the ingress should reach the web pods |
| **Stopping a worker pod** | It finishes its running reviews for up to `worker.drainSeconds` (600). Rolling out a new version can take that long per pod |
| **Autoscaling** | `web.autoscaling` and `worker.autoscaling` go by CPU. Workers mostly wait for models, so the reviews in the queue say more: `worker.autoscaling.queuePerPod` uses the `corev_queue_depth` metric, and needs an adapter in your cluster that serves it to the autoscaler. Scaling down is slow on purpose, because a pod that leaves moves its workspaces. Turning it on for a running release can drop that role to one pod until the autoscaler raises it to `min`, usually within a minute: do it in a quiet moment |
| **A workspace on one pod** | More worker pods help when several workspaces are busy. One busy workspace needs more `capacity` and memory instead |
| **Database connections** | See [the limits](scaling.md#limits-together-or-per-replica) before adding pods |

## Pods on the System page

In Enterprise, with `mode: replicas` and `system.kubernetes: true`, instance admins see corev's pods and Deployments under **System → Kubernetes**, and can:

- **Scale** the web and worker pods within `system.limits`. A `helm upgrade` goes by the chart's values, so before the next one set `web.replicas` or `worker.replicas` to the new number too ([below](#upgrading-after-a-scale)). Pods the chart's autoscaler looks after are scaled only by it; corev doesn't know about an autoscaler you add yourself.
- **Drain** a worker pod: it takes no new work, finishes its reviews (up to `worker.drainSeconds`) and stops, and Kubernetes starts a new one.
- **Restart** a pod at once. Reviews on a worker pod then start again on another one; a review that was cut short three times ends with an error.

Behind a proxy (`HTTPS_PROXY`), add the cluster's API address (`KUBERNETES_SERVICE_HOST`) to `NO_PROXY`. CPU and memory show when the cluster has metrics-server. To replace all pods with the same version, use `kubectl rollout restart`.

It is off by default, because it gives the web pods a token with these rights in corev's namespace: read and scale this release's two Deployments, read their autoscalers, and list and delete pods. Kubernetes can't limit deleting to corev's own pods. corev only deletes those, but someone who took over a web pod could delete any pod there, so give corev a namespace of its own. The worker pods, which run git and read pull requests, get no token.

### Upgrading after a scale

What happens when the values still have another number depends on how Helm applies the release:

- **Helm 4, for a release it installed**: the upgrade fails with `conflict with "corev" with subresource "scale"`. It can fail half way, with the worker pods on the new version and the web pods on the old one. Set the number in the values and run it again, or pass `--force-conflicts` to go back to the number in the values.
- **Helm 3, or a release that Helm 3 installed**: the upgrade sets the number in the values without a word.

## Security

- Every secret is the name of a Secret you made. The chart refuses a `database.url` with a password in it, and `corev-enterprise` without a master key.
- The pods run as user 10001 with a read-only root filesystem, no capabilities and the runtime's seccomp profile. No service account token is mounted, unless you turn on [`system.kubernetes`](#pods-on-the-system-page), and then only in the web pods.
- A network policy lets only the web pods, and what you list in `networkPolicy.metricsFrom`, reach the worker pods. It works only if your cluster's network plugin enforces policies.
- corev Personal has no sign-in. The chart refuses to put it behind an ingress unless you set `personal.exposeWithoutSignIn`, for a proxy that signs people in.

All values, with comments: [`values.yaml`](../deploy/helm/corev/values.yaml).
