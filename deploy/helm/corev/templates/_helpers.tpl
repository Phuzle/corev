{{- define "corev.name" -}}
{{- if contains .Chart.Name .Release.Name }}{{ .Release.Name | trunc 50 | trimSuffix "-" }}{{ else }}{{ printf "%s-%s" .Release.Name .Chart.Name | trunc 50 | trimSuffix "-" }}{{ end }}
{{- end }}

{{/* Labels that pick pods: they can't change after the first install. */}}
{{- define "corev.selector" -}}
app.kubernetes.io/name: corev
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "corev.labels" -}}
{{ include "corev.selector" . }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | trunc 63 | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end }}

{{- define "corev.serviceAccount" -}}
{{- if .Values.serviceAccount.create }}{{ .Values.serviceAccount.name | default (include "corev.name" .) }}{{ else }}{{ .Values.serviceAccount.name | default "default" }}{{ end }}
{{- end }}

{{- define "corev.image" -}}
{{- $repo := .Values.image.repository | default (eq .Values.edition "enterprise" | ternary "ghcr.io/phuzle/corev-enterprise" "ghcr.io/phuzle/corev") }}
{{- if .Values.image.digest }}{{ printf "%s@%s" $repo .Values.image.digest }}
{{- else }}
{{- $tag := .Values.image.tag | default (eq .Chart.AppVersion "0.0.0" | ternary "" .Chart.AppVersion) }}
{{- printf "%s:%s" $repo (required "corev has no release yet: set image.tag (and image.repository) to an image you built" $tag) }}
{{- end }}
{{- end }}

{{- define "corev.postgres" -}}
{{- if or .Values.database.url .Values.database.urlSecret.name }}yes{{ end }}
{{- end }}

{{/* Whether corev may look after its own pods from the System page. */}}
{{- define "corev.kubernetes" -}}
{{- if and .Values.system.kubernetes (eq .Values.mode "replicas") }}yes{{ end }}
{{- end }}

{{/* Mistakes better found now than in a pod's log. */}}
{{- define "corev.check" -}}
{{- if and (eq .Values.edition "enterprise") (not .Values.masterKey.existingSecret) }}{{ fail "corev-enterprise needs a master key: make a Secret and set masterKey.existingSecret (values.yaml shows how)" }}{{ end }}
{{- if and .Values.database.url .Values.database.urlSecret.name }}{{ fail "set database.url or database.urlSecret, not both" }}{{ end }}
{{- if regexMatch "^[a-z]+://[^/@]*:[^/@]+@" .Values.database.url }}{{ fail "database.url has a password in it: put the password in a Secret (database.passwordSecret), or the whole URL (database.urlSecret)" }}{{ end }}
{{- if eq .Values.mode "replicas" }}
{{- if not (include "corev.postgres" .) }}{{ fail "mode: replicas needs PostgreSQL: set database.urlSecret, or database.url" }}{{ end }}
{{- if not .Values.masterKey.existingSecret }}{{ fail "mode: replicas needs a master key all pods share: set masterKey.existingSecret" }}{{ end }}
{{- end }}
{{- if .Values.system.kubernetes }}
{{- if ne .Values.mode "replicas" }}{{ fail "system.kubernetes needs mode: replicas: a single pod has nothing to scale" }}{{ end }}
{{- if ne .Values.edition "enterprise" }}{{ fail "system.kubernetes needs edition: enterprise: Personal has no instance admins to keep it to" }}{{ end }}
{{- range $role := list "web" "worker" }}
{{- $l := index $.Values.system.limits $role }}
{{- $v := index $.Values $role }}
{{- if or (lt (int $l.min) 1) (lt (int $l.max) (int $l.min)) }}{{ fail (printf "system.limits.%s: min is at least 1, and max at least min" $role) }}{{ end }}
{{- if and (not $v.autoscaling.enabled) (or (lt (int $v.replicas) (int $l.min)) (gt (int $v.replicas) (int $l.max))) }}{{ fail (printf "%s.replicas is outside system.limits.%s" $role $role) }}{{ end }}
{{- end }}
{{- if and (not .Values.serviceAccount.create) (has (.Values.serviceAccount.name | default "default") (list "default")) }}{{ fail "system.kubernetes needs an account of corev's own: set serviceAccount.create or serviceAccount.name, or every pod in the namespace gets its rights" }}{{ end }}
{{- end }}
{{- if and .Values.metrics.enabled (not .Values.metrics.tokenSecret.name) (not .Values.metrics.allow) }}{{ fail "metrics.enabled needs metrics.tokenSecret or metrics.allow: without one, corev refuses to show them" }}{{ end }}
{{- if .Values.ingress.enabled }}
{{- if not .Values.host }}{{ fail "ingress needs host: the name people open corev at" }}{{ end }}
{{- if and (eq .Values.edition "personal") (not .Values.personal.exposeWithoutSignIn) }}{{ fail "corev Personal has no sign-in: anyone who reaches the ingress could use its keys. Use edition: enterprise, or set personal.exposeWithoutSignIn if a proxy in front signs people in" }}{{ end }}
{{- end }}
{{- end }}

{{/* A pod. Takes dict "root" $ "role" web|worker|all "v" the values of that role. */}}
{{- define "corev.pod" -}}
{{- $ := .root }}
{{- $role := .role }}
{{- $web := ne .role "worker" }}
{{- $name := include "corev.name" $ }}
metadata:
  labels:
    {{- include "corev.labels" $ | nindent 4 }}
    app.kubernetes.io/component: {{ .role }}
    {{- with $.Values.podLabels }}
    {{- toYaml . | nindent 4 }}
    {{- end }}
  {{- with $.Values.podAnnotations }}
  annotations:
    {{- toYaml . | nindent 4 }}
  {{- end }}
spec:
  serviceAccountName: {{ include "corev.serviceAccount" $ }}
  automountServiceAccountToken: {{ if and $web (include "corev.kubernetes" $) }}true{{ else }}false{{ end }}
  enableServiceLinks: false
  {{- with $.Values.imagePullSecrets }}
  imagePullSecrets:
    {{- toYaml . | nindent 4 }}
  {{- end }}
  {{- with $.Values.priorityClassName }}
  priorityClassName: {{ . }}
  {{- end }}
  # corev itself stops within seconds once its reviews are done or handed over.
  terminationGracePeriodSeconds: {{ if eq .role "worker" }}{{ add (int .v.drainSeconds) 60 }}{{ else }}45{{ end }}
  securityContext:
    runAsNonRoot: true
    runAsUser: 10001
    runAsGroup: 10001
    fsGroup: 10001
    fsGroupChangePolicy: OnRootMismatch
    seccompProfile:
      type: RuntimeDefault
  containers:
    - name: corev
      image: {{ include "corev.image" $ | quote }}
      imagePullPolicy: {{ $.Values.image.pullPolicy }}
      args: ["serve", "--host=0.0.0.0", "--port=4985"{{ if ne .role "all" }}, "--role={{ .role }}"{{ end }}]
      ports:
        - name: http
          containerPort: 4985
      env:
        # A folder of its own on the volume, which corev can make private; the volume itself belongs to root.
        - name: COREV_HOME
          value: /data/corev
        {{- if ne .role "all" }}
        - name: POD_IP
          valueFrom:
            fieldRef:
              fieldPath: status.podIP
        - name: COREV_REPLICA_URL
          value: "http://$(POD_IP):4985"
        {{- end }}
        {{- if $web }}
        {{- $hosts := concat (list $.Values.host) $.Values.extraHosts | compact }}
        {{- if $hosts }}
        - name: COREV_ALLOWED_HOSTS
          value: {{ join "," $hosts | quote }}
        - name: COREV_PUBLIC_PORT
          value: "443"
        {{- end }}
        {{- if $.Values.ingress.enabled }}
        - name: COREV_TRUST_PROXY
          value: "1"
        {{- end }}
        {{- end }}
        {{- if and $web (include "corev.kubernetes" $) }}
        {{- $l := $.Values.system.limits }}
        - name: COREV_KUBERNETES
          value: {{ dict "release" $.Release.Name "web" (dict "name" (printf "%s-web" $name) "min" (int $l.web.min) "max" (int $l.web.max)) "worker" (dict "name" (printf "%s-worker" $name) "min" (int $l.worker.min) "max" (int $l.worker.max)) | toJson | quote }}
        {{- end }}
        {{- if eq .role "worker" }}
        - name: COREV_DRAIN_SECONDS
          value: {{ .v.drainSeconds | quote }}
        {{- end }}
        {{- if $.Values.masterKey.existingSecret }}
        - name: COREV_MASTER_KEY_FILE
          value: /run/corev/master-key/key
        {{- end }}
        {{- if $.Values.database.urlSecret.name }}
        - name: COREV_DATABASE_URL
          valueFrom:
            secretKeyRef:
              name: {{ $.Values.database.urlSecret.name }}
              key: {{ $.Values.database.urlSecret.key }}
        {{- else if $.Values.database.url }}
        - name: COREV_DATABASE_URL
          value: {{ $.Values.database.url | quote }}
        {{- end }}
        {{- if and (include "corev.postgres" $) $.Values.database.passwordSecret.name }}
        - name: COREV_DATABASE_PASSWORD_FILE
          value: /run/corev/database/password
        {{- end }}
        {{- if and (include "corev.postgres" $) $.Values.database.caConfigMap.name }}
        - name: COREV_DATABASE_CA_FILE
          value: /run/corev/database-ca/ca.pem
        {{- end }}
        {{- with $.Values.database.pool }}
        - name: COREV_DATABASE_POOL
          value: {{ . | quote }}
        {{- end }}
        {{- range $k, $env := dict "workers" "COREV_WORKERS" "concurrency" "COREV_CONCURRENCY" "sandboxes" "COREV_SANDBOXES" }}
        {{- with index $.Values.capacity $k }}
        - name: {{ $env }}
          value: {{ . | quote }}
        {{- end }}
        {{- end }}
        {{- if $.Values.metrics.enabled }}
        - name: COREV_METRICS
          value: "1"
        {{- with $.Values.metrics.allow }}
        - name: COREV_METRICS_ALLOW
          value: {{ join "," . | quote }}
        {{- end }}
        {{- with $.Values.metrics.tokenSecret.name }}
        - name: COREV_METRICS_TOKEN
          valueFrom:
            secretKeyRef:
              name: {{ . }}
              key: {{ $.Values.metrics.tokenSecret.key }}
        {{- end }}
        {{- end }}
        {{- with $.Values.extraEnv }}
        {{- toYaml . | nindent 8 }}
        {{- end }}
      # Starting applies database migrations, which can take a while after an upgrade.
      startupProbe:
        httpGet: { path: /healthz, port: http }
        periodSeconds: 5
        failureThreshold: 120
      readinessProbe:
        httpGet: { path: /readyz, port: http }
        periodSeconds: 5
        timeoutSeconds: 3
        failureThreshold: 2
      livenessProbe:
        httpGet: { path: /healthz, port: http }
        periodSeconds: 20
        timeoutSeconds: 10
        failureThreshold: 6
      # Web: time for the load balancer to hear that this pod is going. Others: a pod deleted the moment it
      # starts would miss the signal to stop, which corev can only hear once it runs.
      lifecycle:
        preStop:
          exec:
            command: ["sleep", {{ eq .role "web" | ternary "5" "2" | quote }}]
      securityContext:
        allowPrivilegeEscalation: false
        readOnlyRootFilesystem: true
        capabilities:
          drop: ["ALL"]
      resources:
        {{- toYaml .v.resources | nindent 8 }}
      volumeMounts:
        - { name: data, mountPath: /data }
        - { name: tmp, mountPath: /tmp }
        {{- if $.Values.masterKey.existingSecret }}
        - { name: master-key, mountPath: /run/corev/master-key, readOnly: true }
        {{- end }}
        {{- if and (include "corev.postgres" $) $.Values.database.passwordSecret.name }}
        - { name: database, mountPath: /run/corev/database, readOnly: true }
        {{- end }}
        {{- if and (include "corev.postgres" $) $.Values.database.caConfigMap.name }}
        - { name: database-ca, mountPath: /run/corev/database-ca, readOnly: true }
        {{- end }}
  volumes:
    - name: data
      {{- if and (eq .role "all") .v.persistence.enabled }}
      persistentVolumeClaim:
        claimName: {{ .v.persistence.existingClaim | default (printf "%s-data" $name) }}
      {{- else }}
      emptyDir: {}
      {{- end }}
    - name: tmp
      emptyDir: {}
    {{- if $.Values.masterKey.existingSecret }}
    - name: master-key
      secret:
        secretName: {{ $.Values.masterKey.existingSecret }}
        defaultMode: 0440
        items:
          - { key: {{ $.Values.masterKey.key | quote }}, path: key }
    {{- end }}
    {{- if and (include "corev.postgres" $) $.Values.database.passwordSecret.name }}
    - name: database
      secret:
        secretName: {{ $.Values.database.passwordSecret.name }}
        defaultMode: 0440
        items:
          - { key: {{ $.Values.database.passwordSecret.key | quote }}, path: password }
    {{- end }}
    {{- if and (include "corev.postgres" $) $.Values.database.caConfigMap.name }}
    - name: database-ca
      configMap:
        name: {{ $.Values.database.caConfigMap.name }}
        items:
          - { key: {{ $.Values.database.caConfigMap.key | quote }}, path: ca.pem }
    {{- end }}
  {{- if ne .role "all" }}
  # Spread over nodes and zones when there are several.
  topologySpreadConstraints:
    {{- range list "kubernetes.io/hostname" "topology.kubernetes.io/zone" }}
    - maxSkew: 1
      topologyKey: {{ . }}
      whenUnsatisfiable: ScheduleAnyway
      labelSelector:
        matchLabels:
          {{- include "corev.selector" $ | nindent 10 }}
          app.kubernetes.io/component: {{ $role }}
    {{- end }}
  {{- end }}
  {{- with .v.nodeSelector }}
  nodeSelector:
    {{- toYaml . | nindent 4 }}
  {{- end }}
  {{- with .v.tolerations }}
  tolerations:
    {{- toYaml . | nindent 4 }}
  {{- end }}
  {{- with .v.affinity }}
  affinity:
    {{- toYaml . | nindent 4 }}
  {{- end }}
{{- end }}
