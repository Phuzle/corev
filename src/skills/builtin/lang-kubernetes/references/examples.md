# Kubernetes and Helm edge cases: before and after

## HPA-managed replicas

```yaml
# Before: every apply sets 4 replicas, even when the HPA has scaled to 12 under load.
spec:
  replicas: 4

# After (plain manifests): no replicas field; the HPA owns the count.
spec:
  selector: ...

# After (Helm): only render replicas when autoscaling is off.
spec:
  {{- if not .Values.autoscaling.enabled }}
  replicas: {{ .Values.replicaCount }}
  {{- end }}
```

The first client-side `kubectl apply` without the field can scale the Deployment to 1 (the default), because apply deletes fields that were in the last-applied configuration. Remove it from the annotation first (`kubectl apply edit-last-applied deployment/<name>`), or make the switch when load is low.

## PodDisruptionBudget that allows drains

```yaml
# Before: with the HPA at minReplicas 4, zero pods may be evicted, so drains hang.
spec:
  minAvailable: 4

# After: one pod at a time may be evicted, whatever the replica count.
spec:
  maxUnavailable: 1
  selector:
    matchLabels:
      app.kubernetes.io/name: checkout
```

## Graceful shutdown

```yaml
spec:
  terminationGracePeriodSeconds: 45      # preStop (10) + app drain (up to 30) + margin
  containers:
    - name: api
      lifecycle:
        preStop:
          sleep:
            seconds: 10                  # 1.30+; lets endpoints and load balancers drop the pod first
```

On older clusters use `exec: { command: ["sleep", "10"] }`, which needs a `sleep` binary in the image. The app must still handle `SIGTERM`: stop accepting, finish in-flight requests, exit.

## CronJob and Job settings

```yaml
apiVersion: batch/v1
kind: CronJob
spec:
  schedule: "15 2 * * *"
  timeZone: "Europe/Berlin"              # 1.27+; otherwise the controller's zone, usually UTC
  concurrencyPolicy: Forbid              # default Allow overlaps long runs
  startingDeadlineSeconds: 600           # skip a run that can't start within 10 minutes
  successfulJobsHistoryLimit: 3
  failedJobsHistoryLimit: 3
  jobTemplate:
    spec:
      backoffLimit: 0                    # not idempotent: never retry automatically
      activeDeadlineSeconds: 3600
      ttlSecondsAfterFinished: 86400
      template:
        spec:
          restartPolicy: Never
```

## YAML typing in env and ConfigMaps

```yaml
# Before: fails to apply (numbers and booleans where strings are required).
env:
  - name: PORT
    value: 8080
  - name: FEATURE_X
    value: on
data:
  RETRIES: 3

# After
env:
  - name: PORT
    value: "8080"
  - name: FEATURE_X
    value: "on"
data:
  RETRIES: "3"
```

## Helm: quoting, defaults, indentation

```yaml
# Before
env:
  - name: SMTP_PORT
    value: {{ .Values.smtp.port }}                    # renders 587, a number
{{- if .Values.metrics.enabled | default true }}      # false is "empty", so always true
resources:
  {{ toYaml .Values.resources | indent 2 }}           # first line gets 4 spaces, the rest 2: invalid YAML

# After
env:
  - name: SMTP_PORT
    value: {{ .Values.smtp.port | quote }}
{{- if .Values.metrics.enabled }}                     # default lives in values.yaml: metrics.enabled: true
resources:
  {{- toYaml .Values.resources | nindent 2 }}
```

If the key may be absent from user values and `values.yaml` can't hold the default, test for it explicitly:

```yaml
{{- if or (not (hasKey .Values.metrics "enabled")) .Values.metrics.enabled }}
```

## Helm: selector labels must be stable

```yaml
# Before: the selector changes on every release, and the upgrade fails with "field is immutable".
selector:
  matchLabels:
    app.kubernetes.io/name: {{ include "notifier.name" . }}
    app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}

# After: version labels go on the pod template and metadata, never in the selector.
selector:
  matchLabels:
    app.kubernetes.io/name: {{ include "notifier.name" . }}
    app.kubernetes.io/instance: {{ .Release.Name }}
```

## Helm: roll pods when config changes

```yaml
spec:
  template:
    metadata:
      annotations:
        checksum/config: {{ include (print $.Template.BasePath "/configmap.yaml") . | sha256sum }}
```
