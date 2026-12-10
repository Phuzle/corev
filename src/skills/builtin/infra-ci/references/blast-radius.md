# Blast radius: what replaces, what can't change, how to roll out

Confirm before calling a change destructive. In a Terraform plan, replacement shows as `-/+` (or `+/-` with `create_before_destroy`) and the argument carries `# forces replacement`. In Kubernetes, a change to an immutable field fails at apply with `field is immutable`; nothing is replaced until someone deletes the object.

## Terraform: arguments that force replacement

Most common cases with the AWS, Google and Azure providers. The plan is the authority; this table tells you where to look.

| Resource | Replaced when this changes | What is lost |
| --- | --- | --- |
| `aws_db_instance` | `identifier`, `engine`, `username`, `storage_encrypted`, `kms_key_id`, `availability_zone`, `character_set_name` | the database, unless a final snapshot is taken (`skip_final_snapshot = false`) or `deletion_protection` blocks the apply |
| `aws_rds_cluster` | `cluster_identifier`, `engine`, `master_username`, `database_name`, `storage_encrypted`, `kms_key_id`, `availability_zones` | the cluster and its instances |
| `aws_ebs_volume` | `availability_zone`, `encrypted`, `kms_key_id`, `snapshot_id` | the volume |
| `aws_efs_file_system` | `encrypted`, `kms_key_id`, `performance_mode`, `creation_token` | the file system |
| `aws_s3_bucket` | `bucket`, `bucket_prefix` | the objects; destroy fails on a non-empty bucket unless `force_destroy = true`, which deletes them |
| `aws_dynamodb_table` | `name`, `hash_key`, `range_key` | the table |
| `aws_elasticache_replication_group` | `replication_group_id` | the cache contents |
| `aws_instance` | `ami`, `subnet_id`, `availability_zone` | the instance and its root volume (`delete_on_termination` defaults to true) |
| `aws_route53_zone` | `name` | every record, and the zone gets new name servers that the registrar doesn't know |
| `google_sql_database_instance` | `name`, `region` | the instance (Terraform-side `deletion_protection` defaults to true) |
| `google_storage_bucket` | `name`, `location` | the objects |
| most `azurerm_*` resources | `name`, `location`, `resource_group_name` | the resource |

Other ways a plan destroys something:

- **Address changes.** Renaming a resource label, moving a resource into or out of a module, renaming a module call, or switching `count` to `for_each`. Without a `moved` block (Terraform 1.1+) the old address is destroyed and the new one created. `terraform state mv` in a runbook works but isn't reviewed with the code.
- **Index shifts.** Removing an item from the middle of a list used with `count` changes the index of everything after it.
- **Deleted blocks.** Removing a resource block destroys the object. To stop managing it without deleting it, use a `removed` block with `lifecycle { destroy = false }` (Terraform 1.7+).
- **KMS keys.** Destroying `aws_kms_key` schedules deletion after `deletion_window_in_days` (7 to 30); after that, everything encrypted with the key is unreadable.
- **Backend changes.** A new backend `bucket` or `key` without `terraform init -migrate-state` starts from empty state, and the next apply tries to create everything again.

`lifecycle { prevent_destroy = true }` makes any plan that destroys the resource fail. It only protects while the block is in the configuration: deleting the resource together with its `lifecycle` block in one PR still destroys it.

## Kubernetes: fields you can't change in place

| Object | Immutable | Notes |
| --- | --- | --- |
| Deployment, ReplicaSet, DaemonSet (`apps/v1`) | `spec.selector` | Helm charts that put the chart version or `app.kubernetes.io/version` in selector labels break every upgrade. |
| StatefulSet | everything except `replicas`, `template`, `updateStrategy`, `persistentVolumeClaimRetentionPolicy`, `minReadySeconds`, `ordinals` | `volumeClaimTemplates`, `serviceName` and `podManagementPolicy` included. `kubectl delete sts --cascade=orphan` then re-apply keeps the pods and PVCs. |
| Job | `spec.template`, `spec.selector` | Jobs are replaced, not edited. |
| Service | `spec.clusterIP` once set | Switching `type` away from `LoadBalancer` releases the external IP. |
| PersistentVolumeClaim | `storageClassName`, `accessModes`, most of `spec` | Size can only grow, and only when the StorageClass has `allowVolumeExpansion: true`. |
| ConfigMap, Secret with `immutable: true` | `data`, `binaryData` | Create a new name and roll the pods. |

Deletions that take data with them:

- Deleting a `Namespace` deletes every object in it, PVCs included.
- PVCs with a StorageClass `reclaimPolicy: Delete` (the default for dynamic provisioning) delete the disk when the claim is deleted.
- `helm uninstall`, or removing a template from a chart, deletes the objects it rendered, PVCs too, unless they carry `helm.sh/resource-policy: keep`. PVCs created from a StatefulSet's `volumeClaimTemplates` are not deleted by Helm.

## Rollout patterns that bound the damage

- **Expand, then contract.** Add the new Secret key, queue, IAM permission or column first; deploy code that uses it; remove the old one in a later change.
- **Config before code.** Ship the ConfigMap, Secret or parameter before the code that reads it, or make the code tolerate its absence for one release.
- **One blast zone at a time.** Separate applies or jobs per environment and region; promote the same artifact (an image digest) instead of rebuilding per environment.
- **Cheap rollback.** Immutable image tags or digests, `revisionHistoryLimit` above zero, feature flags for behaviour changes, `create_before_destroy` for replaceable infrastructure.
- **Guarded production deploys.** GitHub `environment:` with required reviewers and a `concurrency` group without `cancel-in-progress`; GitLab protected environments and `resource_group`.
