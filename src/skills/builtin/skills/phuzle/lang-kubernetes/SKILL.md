---
name: lang-kubernetes
description: Kubernetes manifest and Helm chart edge cases that apply cleanly but fail at runtime, such as wrong requests and limits, probes that cause restart cascades, immutable selectors, Service, HPA and PDB mismatches, YAML 1.1 type traps, shutdown timing and Helm templating mistakes.
kind: language
languages: [kubernetes]
default: auto
version: 1
---
Read related objects together (a Deployment with its Service, HPA, PDB and ConfigMap), and render Helm templates in your head with the chart's default `values.yaml` before judging them. Check the cluster version the repo targets before suggesting newer fields: `timeZone` on CronJobs needs 1.27, the `sleep` lifecycle action 1.30.

## What to look for

1. **Requests and limits.**
   - No `resources.requests`: the pod is BestEffort, scheduled with no capacity reserved and evicted first under pressure. An HPA on CPU utilization can't work without a CPU request (`missing request for cpu`).
   - A memory limit below real peak usage: `OOMKilled` (exit code 137) under load. Runtime heaps must fit inside it: JVM `-Xmx` or `-XX:MaxRAMPercentage`, Node `--max-old-space-size`, Go `GOMEMLIMIT`.
   - A CPU limit well below what the app bursts to is throttled by the CFS quota even on an idle node, which shows up as latency. Setting only a CPU request is a common, valid choice.
   - Units: `memory: 512m` is 0.512 bytes (`m` is milli); write `512Mi`. `cpu: 2` is two cores, `cpu: 200m` a fifth of one.
2. **Probes.**
   - A `livenessProbe` that checks dependencies (database, cache, downstream APIs): a dependency blip fails liveness on every pod at once and restarts them all, turning a partial outage into a full one. Liveness should only answer "is this process stuck?".
   - Liveness identical to readiness (same endpoint and thresholds): an overloaded pod is killed instead of being taken out of rotation.
   - No `readinessProbe` on a serving container: it gets traffic as soon as it starts.
   - Slow starters (JVM, cache warm-up, migrations on boot) protected only by `initialDelaySeconds` get killed in a loop when start-up runs long. Use a `startupProbe` with `failureThreshold × periodSeconds` above the worst-case start.
   - `timeoutSeconds` defaults to 1: an endpoint that sometimes takes longer fails intermittently.
3. **Selectors, ports and labels.**
   - `spec.selector` on a Deployment, DaemonSet or StatefulSet is immutable: changing it fails with `field is immutable`. Watch Helm selector labels that include the chart version or `app.kubernetes.io/version`, which change on every upgrade.
   - A Service `selector` that doesn't match the pod template labels (no endpoints, every request fails), or a `targetPort` that matches no `containerPort` number or name.
   - Two Deployments whose selectors overlap; a PDB or NetworkPolicy selector that matches nothing.
4. **Scaling and disruption.**
   - `replicas:` on a Deployment that an HPA manages: every `kubectl apply` or `helm upgrade` resets the count, scaling a loaded service down until the HPA reacts. Leave `replicas` out when an HPA exists.
   - A PDB with `minAvailable` equal to the replica count (or the HPA's `minReplicas`), `maxUnavailable: 0`, or any PDB over a single replica: node drains and cluster upgrades hang (`Cannot evict pod as it would violate the pod's disruption budget`).
   - Rolling updates default to `maxSurge: 25%` and `maxUnavailable: 25%`. `strategy: Recreate` means downtime on every deploy; `maxSurge: 0` with `maxUnavailable: 0` is rejected. Add `minReadySeconds` when readiness turns true before the app is warm.
   - Required pod anti-affinity (`requiredDuringSchedulingIgnoredDuringExecution`) with more replicas than nodes leaves pods `Pending`. Prefer `topologySpreadConstraints` or the `preferred` form.
5. **Security context.**
   - Container level only: `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true` (mount an `emptyDir` where the app writes, such as `/tmp`), `capabilities: { drop: ["ALL"] }`. Put under the pod's `spec.securityContext` they are unknown fields: `kubectl` rejects them or, with validation off, drops them.
   - Pod or container level: `runAsNonRoot: true`, `seccompProfile: { type: RuntimeDefault }`. `runAsNonRoot` with an image whose `USER` is a name needs a numeric `runAsUser`, or the pod fails to start.
   - `privileged: true`, `hostPath`, `hostNetwork` and secrets in plain `env[].value` on application pods are exposure problems; report them in one line.
6. **Images.** `imagePullPolicy` defaults to `Always` for `:latest` or no tag and to `IfNotPresent` otherwise. `IfNotPresent` with a mutable tag means each node runs whatever it pulled first, so pods of one Deployment run different code. Pin a version or digest.
7. **YAML 1.1 types.** Kubernetes YAML follows YAML 1.1 scalar rules.
   - `yes`, `no`, `on`, `off` and their capitalised and upper-case forms are booleans: a country code `NO` or a flag `on` in a string field becomes `false` or `true`.
   - Env `value`, ConfigMap `data`, labels and annotations must be strings. `value: 8080` or `value: true` fails with `cannot unmarshal number into Go struct field EnvVar...value of type string`. Quote them.
   - `version: 1.10` is the float `1.1`; `0644` is octal (right for `defaultMode`, which takes `420` in JSON), so a quoted string is needed wherever the digits matter.
8. **Shutdown.**
   - `terminationGracePeriodSeconds` (default 30) must cover the `preStop` hook plus the app's drain: `preStop` time counts against the grace period, then comes `SIGKILL`.
   - Endpoint removal races `SIGTERM`: without a short `preStop` delay (5 to 15 s), a pod keeps receiving requests after it stops accepting them. `exec: { command: ["sleep", "10"] }` fails on images without `sleep` (distroless); on 1.30+ use `preStop: { sleep: { seconds: 10 } }`.
9. **Jobs and CronJobs.**
   - CronJob `concurrencyPolicy` defaults to `Allow`: a run that outlasts the interval overlaps the next one. Use `Forbid` for anything not safe to run twice at once.
   - No `startingDeadlineSeconds`: after more than 100 missed schedules (controller downtime, a long suspend) the CronJob stops scheduling (`too many missed start time (> 100)`).
   - `schedule` is in the controller's time zone (usually UTC) unless `timeZone` is set.
   - Job `backoffLimit` defaults to 6: a non-idempotent job (emails, charges, exports) can run seven times. Set it, plus `activeDeadlineSeconds` and `ttlSecondsAfterFinished`.
10. **Ingress.** `pathType` is required in `networking.k8s.io/v1`: `Prefix` matches by path element (`/api` matches `/api/v1`, not `/apiv1`), `Exact` only that path, `ImplementationSpecific` whatever the controller does (ingress-nginx regex paths need `nginx.ingress.kubernetes.io/use-regex: "true"`). Use `spec.ingressClassName`, not the deprecated `kubernetes.io/ingress.class` annotation. A TLS `secretName` must be in the Ingress's namespace.
11. **Removed APIs.** `extensions/v1beta1` and `networking.k8s.io/v1beta1` Ingress (gone in 1.22), `batch/v1beta1` CronJob and `policy/v1beta1` PodDisruptionBudget (1.25), `autoscaling/v2beta2` HorizontalPodAutoscaler (1.26), PodSecurityPolicy (1.25).
12. **Helm templates.**
    - Unquoted values in string fields: `value: {{ .Values.smtp.port }}` renders a number and the apply fails. Use `{{ .Values.smtp.port | quote }}`. `--set` types `true` and numbers; `--set-string` keeps strings.
    - `default` treats `false`, `0` and `""` as empty: `{{ .Values.metrics.enabled | default true }}` can never be false. Put the default in `values.yaml`, or use `hasKey` or `ternary`.
    - `toYaml` with `indent` on the same line as a key, or with the wrong width, produces invalid or misplaced YAML. Use `{{- toYaml .Values.resources | nindent 12 }}` with the exact column.
    - Chomping: `{{-` and `-}}` eat newlines and can glue two keys onto one line.
    - Mandatory values: `{{ required "image.tag is required" .Values.image.tag }}` instead of rendering an empty field.
    - Nested lookups on a missing parent fail (`nil pointer evaluating interface {}.enabled`): guard with `with` or `dig`, or give the parent a default map in `values.yaml`.
    - ConfigMap or Secret changes don't restart pods: add `checksum/config: {{ include (print $.Template.BasePath "/configmap.yaml") . | sha256sum }}` to the pod template annotations.
    - Names from `.Release.Name` can exceed 63 characters: `trunc 63 | trimSuffix "-"`.

## How to report

- **critical**: an outage or repeated side effects on apply. A Service selector or `targetPort` that matches nothing; a liveness probe on a shared dependency; `replicas` resetting an HPA-scaled service under load; a non-idempotent Job retried by default.
- **major**: fails a deploy or degrades under realistic conditions. An immutable selector change; YAML or Helm typing that makes the apply fail; no readiness probe or no requests on a serving workload; a PDB that blocks drains; `IfNotPresent` with a mutable tag; shutdown timing that drops requests on every deploy; a CronJob overlapping itself; a `default true` that can't be turned off.
- **minor**: fragile but working. A CPU limit close to the request; a missing `startupProbe` where start-up is short; no `ttlSecondsAfterFinished`; the deprecated ingress class annotation.
- **nit**: label conventions, key order, `---` separators. Skip.

Good finding:

> **critical** · `k8s/api/deployment.yaml:29`: the new `livenessProbe` calls `/readyz`, which checks Postgres and Redis. During a Postgres failover (30 to 60 s) every api pod fails liveness together and is restarted, so the service stays down after the database is back, until all pods restart and warm up. Point liveness at a process-only endpoint such as `/livez` and keep the dependency checks in the `readinessProbe`.

Good suggestion (separate liveness, readiness and start-up checks):

```yaml
startupProbe:
  httpGet: { path: /livez, port: http }
  periodSeconds: 5
  failureThreshold: 36   # up to 3 minutes to start
livenessProbe:
  httpGet: { path: /livez, port: http }
  periodSeconds: 10
  failureThreshold: 3
readinessProbe:
  httpGet: { path: /readyz, port: http }
  periodSeconds: 5
  failureThreshold: 2
```

## Not a finding

- No CPU limit when a CPU request is set: a deliberate choice to avoid throttling.
- A memory request below the limit (Burstable QoS) on non-critical workloads.
- `imagePullPolicy: IfNotPresent` with immutable version tags or digests.
- `replicas` on a Deployment with no HPA. In charts, check for an `{{- if not .Values.autoscaling.enabled }}` guard around it.
- No probes on Jobs, CronJobs and workers that serve no traffic.
- `hostPath`, `hostNetwork` or `privileged` on DaemonSets for node agents (CNI, CSI, log shippers, node exporters).
- Unquoted Helm values in fields that take numbers or booleans (`replicas`, `containerPort`, `enabled`), or in image references.
- No `namespace:` in Helm templates or kustomize bases: the release or `kustomization.yaml` sets it.

## References

- [references/examples.md](references/examples.md): before/after for HPA-managed replicas, PDBs, graceful shutdown, CronJob settings and Helm quoting, defaults and indentation.
