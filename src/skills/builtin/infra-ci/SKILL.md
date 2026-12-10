---
name: infra-ci
description: Reviews infrastructure and CI changes for security posture, blast radius and rollout safety, such as root or privileged containers, public buckets and open ingress, wildcard IAM and RBAC, secrets in images, manifests or state, pipeline injection, and destructive or all-at-once rollouts.
kind: review
languages: [dockerfile, kubernetes, terraform, ci]
paths: ["**/docker-compose*.yml", "**/docker-compose*.yaml", "**/compose.yml", "**/compose.yaml"]
agents: [infra, security]
default: auto
version: 1
---
Ask two questions of every infra or pipeline change: who can now reach, read or run something they couldn't before, and what happens to live traffic and stored data when it applies. Format details (layer caching, Helm quoting, `for_each`) belong to the `lang-*` packs; this skill is about exposure and consequences.

## What to look for

1. **CI running untrusted code with secrets.**
   - `pull_request_target`, or `workflow_run` and `issue_comment` jobs, that check out the PR head (`ref: ${{ github.event.pull_request.head.sha }}`, `head.ref`) and then install, build or test it. Fork code runs with repo secrets and a write-capable `GITHUB_TOKEN`.
   - Script injection: attacker-controlled `${{ github.event.pull_request.title }}`, `.body`, `github.event.issue.title`, `github.event.comment.body`, `github.head_ref`, `github.event.head_commit.message` expanded inside `run:` or `actions/github-script`. In a job with secrets or write scopes this is remote code execution.
   - Self-hosted runners reachable from public-repo PRs: fork code runs on your network and can persist on a non-ephemeral runner.
   - Cache poisoning: a `pull_request_target` or `workflow_run` job that runs PR code and then saves a cache. It runs in the base branch's cache scope, so release builds on `main` restore it.
   - GitLab deploy credentials not marked protected: any developer who pushes a branch can read them in a job.
2. **Secrets where they can be read.**
   - Dockerfile `ARG`/`ENV` holding tokens (kept in `docker history` and the image config); `COPY .env` or a key file removed in a later layer (still in the earlier one). Use `RUN --mount=type=secret`.
   - Kubernetes credentials in `env[].value`, in a `ConfigMap`, or in a committed `Secret` manifest (base64 is encoding, not encryption). Reference a `Secret` through `secretKeyRef`, and manage it with External Secrets, Sealed Secrets or SOPS.
   - Terraform secrets in committed `*.tfvars` or variable `default`s. Every resource argument lands in state in plain text, so the backend must be encrypted and access-controlled and `terraform.tfstate` never committed. Prefer services that generate and hold the secret (`manage_master_user_password = true` on `aws_db_instance`).
   - CI: `echo ${{ secrets.X }}`, `set -x` or `env` with secrets in the environment, secrets written into artifacts or images. Log masking only catches the exact string, not base64 or substrings.
3. **Permissions wider than the job.**
   - IAM `"Action": "*"`, `"Resource": "*"`, `s3:*` on every bucket, `iam:PassRole` on `*`, `AdministratorAccess` on a workload role. Trust policies with `"Principal": {"AWS": "*"}`, or a GitHub OIDC trust with no `token.actions.githubusercontent.com:sub` condition or one like `repo:org/*`.
   - Kubernetes RBAC `verbs: ["*"]`, `resources: ["*"]`, `apiGroups: ["*"]`; a `ClusterRole` where a namespaced `Role` would do; app service accounts bound to `cluster-admin`; cluster-wide `get`/`list` on `secrets`; `create` on `pods/exec`; bindings to `system:authenticated` or `system:anonymous`.
   - CI tokens: `permissions: write-all`, or no `permissions:` in a repo whose default token is read-write. A build job needs `contents: read`.
4. **Network exposure.**
   - `cidr_blocks = ["0.0.0.0/0"]`, `cidr_ipv4 = "0.0.0.0/0"` or `::/0` on SSH (22), RDP (3389), databases (5432, 3306, 1433, 6379, 27017, 9200) or admin UIs; GCP firewall `source_ranges = ["0.0.0.0/0"]`; `publicly_accessible = true` on RDS; `internal = false` on a load balancer for an internal service.
   - Public object storage: `acl = "public-read"`, an `aws_s3_bucket_public_access_block` removed or set to `false`, bucket policies with `"Principal": "*"`, GCS `allUsers` or `allAuthenticatedUsers` members.
   - Kubernetes `hostNetwork: true`, `hostPort`, a `LoadBalancer` or `NodePort` Service for something internal, a `NetworkPolicy` deleted or widened.
   - Compose `ports: ["5432:5432"]` publishes on every host interface, and Docker's iptables rules bypass `ufw`. With `POSTGRES_PASSWORD: postgres` or a Redis without `requirepass`, the database is open on any host with a public IP. Bind `127.0.0.1:5432:5432`, or drop `ports` (services reach each other on the compose network).
5. **Containers with more privilege than they need.**
   - No `USER` in the final Dockerfile stage (runs as root); `user: root` in compose; `runAsUser: 0`.
   - `privileged: true`, `allowPrivilegeEscalation` not `false`, `capabilities.add` with `SYS_ADMIN`, `NET_ADMIN` or `ALL`, `hostPID`, `hostIPC`.
   - `hostPath` mounts of `/`, `/etc`, `/var/lib/kubelet` or `/var/run/docker.sock` (each is root on the node), and the same socket mounted in compose.
   - New workloads with no `securityContext` at all, which the `restricted` Pod Security Standard rejects.
6. **New workloads missing production basics.** A new Deployment or StatefulSet with no `resources.requests` and memory limit (BestEffort pods are evicted first and starve neighbours) or no `readinessProbe` on a serving container (traffic arrives before it can serve). Probe and limit tuning belongs to `lang-kubernetes`.
7. **Pins that decide what runs.**
   - Third-party actions on a tag or branch (`@v3`, `@main`) in a job with secrets or write scopes. Tags are mutable, and a moved tag runs with those secrets (the `tj-actions/changed-files` compromise, March 2025). Pin a full commit SHA.
   - Shipped images `FROM` `latest` or no tag; GitLab `include:` of another project or a remote URL with no pinned `ref`; Terraform modules from git with no `?ref=`.
   - `curl ... | sh` installers in Dockerfiles and pipelines with no checksum check.
8. **Unencrypted or unrecoverable data.**
   - `aws_db_instance` and `aws_rds_cluster` without `storage_encrypted = true` (default false), `aws_ebs_volume` with `encrypted = false`, `aws_efs_file_system` without `encrypted = true`. Turning encryption on later forces replacement, so catch it at creation.
   - `backup_retention_period = 0`, `skip_final_snapshot = true`, `deletion_protection = false` on production databases; versioning off on state or audit buckets; `force_destroy = true` on a bucket whose objects must survive.
9. **Changes that destroy or replace stateful resources.** Read the change as its plan.
   - Terraform: an argument that forces replacement on a database, volume, bucket, cluster, KMS key or DNS zone (`identifier`, `engine`, `storage_encrypted`, `kms_key_id`, `availability_zone`, a bucket name); a resource renamed or moved into a module with no `moved` block; a `count` list edited in the middle. Stateful resources should carry `lifecycle { prevent_destroy = true }`.
   - Kubernetes: `spec.selector` and StatefulSet `volumeClaimTemplates` are immutable (apply fails, and the usual fix is delete and recreate); renaming a StatefulSet orphans its PVCs; deleting a `Namespace` deletes everything in it; `reclaimPolicy: Delete` behind a database.
   - See [references/blast-radius.md](references/blast-radius.md) for the replacement tables.
10. **Rollout order and rollback.**
    - Order: code that needs a new Secret key, ConfigMap entry, queue, IAM permission or schema must ship after it. A pod referencing a missing Secret key fails with `CreateContainerConfigError`; an app deployed before its IAM policy gets `AccessDenied`. When one PR carries both, say what applies first and whether the pipeline enforces it.
    - Rollback: mutable tags (`:latest`, `:main`) make "roll back" redeploy the same image; a replaced database or deleted volume can't be restored by reverting the PR.
    - All at once: `strategy: Recreate` or `maxUnavailable: 100%` on a serving workload; one apply or job changing every region or environment together; a production deploy job with no `environment:` protection (required reviewers) or concurrency guard; `cancel-in-progress: true` on a deploy group, which can stop a deploy halfway.

## How to report

State the exposure or the consequence concretely: who gains what access, or which resource is replaced and what data goes with it.

- **critical**: exploitable or destructive on merge. A `pull_request_target` job running fork code with secrets; injection into `run:` in a job with secrets; a public bucket or `0.0.0.0/0` on a database or SSH port; `"Action": "*"` on `"Resource": "*"` for a workload role; a privileged pod or `docker.sock` mount in a shared cluster; a plan that replaces a production database or volume.
- **major**: a real weakness one step from exploitation, or a risky rollout. Root containers in production; a third-party action on a mutable tag in a job with secrets; RBAC wildcards; secrets in `ENV`, ConfigMaps or committed tfvars; new production workloads with no limits or readiness; a deploy order that fails on first apply; no `prevent_destroy` on a new production database.
- **minor**: hardening with a compensating control. Missing `readOnlyRootFilesystem` or `drop: ["ALL"]`; a base image on a version tag without a digest; `cancel-in-progress` on a staging deploy.
- **nit**: naming, label conventions, key order. Skip.

Lower the severity for dev, sandbox and ephemeral environments, and say which environment the file targets.

Good finding:

> **critical** · `.github/workflows/preview.yml:16`: the workflow triggers on `pull_request_target` and checks out `github.event.pull_request.head.sha`, then runs `npm ci` and `npm run build`. A fork PR can change the `package.json` scripts, and they run in the same job that later receives `VERCEL_TOKEN`, with a `GITHUB_TOKEN` that can write to the repo. Build on `pull_request` (no secrets) and deploy the uploaded artifact from a separate `workflow_run` job that never executes PR code.

Good suggestion (reach the database from the app's security group only):

```hcl
resource "aws_vpc_security_group_ingress_rule" "db_from_app" {
  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}
```

## Not a finding

- `0.0.0.0/0` on 80 and 443 of a public load balancer, CDN origin or ingress controller meant to be public.
- Root in the build stages of a multi-stage Dockerfile when the final stage sets `USER`.
- `privileged`, `hostPath`, `hostNetwork` or `hostPID` on node agents that need them (CNI plugins, CSI drivers, log shippers, node exporters), usually DaemonSets in a system namespace. Check that the mount matches the agent's job instead of flagging the flag.
- `Resource: "*"` on actions with no resource-level permissions (`ec2:Describe*`, `ecs:RegisterTaskDefinition`, `sts:GetCallerIdentity`), or wildcards narrowed by a `Condition`, permission boundary or SCP.
- `id-token: write` on deploy jobs that use OIDC: it replaces long-lived cloud keys. Review the cloud-side trust condition instead.
- `pull_request_target` workflows that only label, comment or triage and never check out or run PR code.
- `${{ secrets.X }}` passed through `env:` and never printed.
- Default passwords in compose files for local development or CI service containers when the port is unpublished or bound to `127.0.0.1`.
- GitHub-owned actions (`actions/*`, `github/*`) on a major tag. Mention it only when the repo pins everything else by SHA.
- An S3 bucket with no explicit encryption configuration: S3 encrypts new objects with SSE-S3 by default since January 2023. Report it only when the data needs KMS keys.
- Secrets present in Terraform state: unavoidable for most resources. The finding is an unprotected backend, not the value.

## References

- [references/blast-radius.md](references/blast-radius.md): arguments that force replacement, immutable Kubernetes fields, and rollout patterns that bound the damage.
