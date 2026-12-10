---
name: lang-terraform
description: Terraform and OpenTofu edge cases that plan cleanly but hurt on apply, such as count index shifts, renames without moved blocks, lifecycle misuse, unpinned providers and modules, secrets in tfvars or plan output, values unknown until apply, and AWS S3 split resources.
kind: language
languages: [terraform]
default: auto
version: 1
---
Read each change as the plan it will produce: which addresses are created, updated in place, replaced or destroyed. Check `required_version` and which CLI the pipeline runs (`terraform` or `tofu`) before calling syntax unsupported: `moved` needs 1.1, `optional()` defaults 1.3, `import` and `check` blocks 1.5, `removed` 1.7, cross-variable validation 1.9.

## What to look for

1. **Instance keys that shift.**
   - `count = length(var.list)` over things with identity (buckets, users, subnets, DNS records): removing or reordering one element changes the index of everything after it, so the plan updates or replaces them. Use `for_each` over a map, or `toset()` of stable names.
   - Converting `count` to `for_each`, or changing `for_each` keys, without a `moved` block per instance: `moved { from = aws_iam_user.this[0] to = aws_iam_user.this["alice"] }`.
   - `for_each` keys built from resource attributes fail at plan (`Invalid for_each argument`, keys "cannot be determined until apply"). Key on input values; computed attributes can go in the map values.
   - `for_each` over a list fails (`must be a map, or set of strings`); `toset()` fixes that but silently merges duplicates.
   - A resource made conditional with `count = var.enabled ? 1 : 0` but still referenced as `aws_x.this.id`: use `aws_x.this[0].id`, or `one(aws_x.this[*].id)` to get `null` when disabled.
2. **Renames and moves that destroy.** Renaming a resource label, moving it into or out of a module, or renaming a module call changes the address. Without a `moved` block the plan destroys the old object and creates a new one: data loss for buckets and databases, downtime for load balancers and DNS. To stop managing something without deleting it, use a `removed` block with `lifecycle { destroy = false }`, not a deleted block.
3. **`lifecycle` misuse.**
   - `ignore_changes = all`, or on security-relevant arguments (`policy`, `ingress`, `kms_key_id`), hides drift and silently ignores your own later edits to those arguments.
   - `prevent_destroy = true` only protects while the block exists: removing the resource and its `lifecycle` together destroys it. It must be a literal; `prevent_destroy = var.protect` fails with "Variables may not be used here".
   - `create_before_destroy = true` on a resource with a fixed unique name (`name`, `bucket`, `identifier`) fails during replacement because the name is taken. Use `name_prefix` or a generated suffix. Without it, replacing something others depend on (launch templates, certificates, security groups) leaves a gap.
   - `replace_triggered_by` pointing at a value that changes every apply replaces the resource every run.
4. **Unpinned versions.**
   - A `required_providers` entry with no `version`, or `>= 4.0` in a root module: an `init` without the lockfile can pull a new major (AWS provider 4.0 and 5.0 both broke configurations). Root modules pin `~> 5.40` and commit `.terraform.lock.hcl`.
   - Module `source = "git::https://github.com/org/mod.git"` or `github.com/org/mod` with no `?ref=` follows the default branch. Pin `?ref=v1.4.2` or a commit SHA. Registry modules take `version = "~> 3.0"`.
5. **Secrets.**
   - Passwords, tokens or keys in committed `terraform.tfvars` or `*.auto.tfvars` (loaded automatically), or as a variable `default`. Pass them as `TF_VAR_name` from the CI secret store.
   - Secret variables without `sensitive = true` print in plan and apply output (CI logs) wherever they reach an argument the provider doesn't mark sensitive: tags, `user_data`, environment maps, `local-exec` commands. An output built from a sensitive value must be `sensitive = true` too; wrapping it in `nonsensitive()` to silence the error leaks it.
   - `sensitive` hides values from the CLI, not from state. On 1.10+ `ephemeral = true` variables, and on 1.11+ write-only arguments (named `*_wo` by providers), keep a secret out of state.
   - `*.tfplan` files contain every value in clear text: don't upload them as public artifacts.
6. **Values unknown until apply.**
   - A `data` source with `depends_on`, or one reading something created in the same apply, is deferred to apply whenever the dependency has changes. Everything built from it shows `(known after apply)`, which can turn in-place updates into replacements. Reference the resource attribute directly.
   - `count` or `for_each` built from such values fails with `Invalid count argument` or `Invalid for_each argument`. `-target` as a permanent workaround is a smell.
7. **`depends_on` overuse.** Redundant when an attribute reference already orders the two. On a whole module, it delays every data source inside the module until everything the module depends on is applied. It belongs only where no reference can express the dependency (`aws_s3_bucket_ownership_controls` before `aws_s3_bucket_acl`, an IAM attachment a Lambda needs at runtime).
8. **Functions that swallow errors.**
   - `try(jsondecode(file("${path.module}/config.json")), {})`: a syntax error in the file quietly becomes an empty config. `try(var.settings.retention_days, 30)` on a variable typed `any`: a wrong path or type quietly yields the fallback. Declare the shape (`object({ retention_days = optional(number, 30) })`, 1.3+) so wrong types fail at plan.
   - `lookup(map, key, "")` or `coalesce(...)` returning a default where a missing key is a bug. `coalesce` also skips empty strings and errors when every argument is null or empty.
   - `can()` belongs in `validation` conditions, not as a silent fallback in resource arguments.
9. **Provisioners and `null_resource`.**
   - `local-exec` runs on whatever machine runs apply (a laptop or a CI runner) with its credentials and tools. It isn't in the plan, runs only on create unless `triggers` change, and a failure taints the resource so the next apply replaces it.
   - Deploys, migrations or `kubectl apply` inside `local-exec` are side effects Terraform can't track or undo. Use the provider resource or a pipeline step.
   - Destroy-time provisioners (`when = destroy`) may reference only `self`, `count.index` and `each.key`.
   - On 1.4+ `terraform_data` replaces `null_resource` without the extra provider.
10. **AWS provider specifics.**
    - Since provider v4, S3 bucket settings live in separate resources (`aws_s3_bucket_versioning`, `aws_s3_bucket_server_side_encryption_configuration`, `aws_s3_bucket_lifecycle_configuration`, `aws_s3_bucket_policy`, `aws_s3_bucket_acl`, `aws_s3_bucket_public_access_block`). Setting the same thing inline on `aws_s3_bucket` (deprecated `versioning`, `acl`, `lifecycle_rule`) and in the separate resource makes them fight, with a diff every plan.
    - Buckets created since April 2023 have ACLs disabled (`BucketOwnerEnforced`): `aws_s3_bucket_acl` fails with `AccessControlListNotSupported` unless `aws_s3_bucket_ownership_controls` allows ACLs. Prefer bucket policies.
    - `default_tags` reaches every taggable resource except `aws_autoscaling_group`; ASGs and their instances need `tag` blocks with `propagate_at_launch = true`.
    - Inline `ingress`/`egress` on `aws_security_group` mixed with separate rule resources for the same group: each apply overwrites the other.
    - `timestamp()` or `uuid()` in `tags` or names: a new value every plan, so a permanent diff, or a replacement when the argument forces one.
11. **State, backends and workspaces.**
    - No locking: an S3 backend without `use_lockfile = true` (1.10+) or `dynamodb_table`; scripts with `-lock=false` or `force-unlock`. Concurrent applies corrupt state.
    - Backend blocks can't use variables or locals: per-environment values go in `-backend-config` files.
    - `terraform.workspace` selecting settings with a fallback (`lookup(local.sizes, terraform.workspace, "small")`): the `default` or a mistyped workspace silently gets the fallback. Workspaces share a backend and credentials, so they don't isolate production.
    - Committed `terraform.tfstate`, `*.tfstate.backup` or `.terraform/`.
12. **Validation.** Variables that feed names, CIDRs or enums with no `validation` block (`contains(["dev", "prod"], var.env)`, `can(cidrhost(var.cidr, 0))`); `nullable = false` where `null` would break the module; `precondition` and `postcondition` (1.2+) for assumptions about other resources.
13. **Security defaults, one line each.** `0.0.0.0/0` ingress on admin or database ports; `Action = "*"` or `Resource = "*"` in IAM; `acl = "public-read"`; `publicly_accessible = true`; RDS without `storage_encrypted = true`. Prefer `aws_iam_policy_document` or `jsonencode` over heredoc JSON so policies are checked and diff cleanly. Exposure and blast radius are covered in depth by the `infra-ci` skill.

## How to report

- **critical**: the apply destroys data or opens access. An index shift or rename that replaces a bucket, database or subnet in use; a secret committed in tfvars; a backend without locking used by CI; a public bucket or an open database port.
- **major**: breaks or drifts under normal use. An unpinned provider or module in a root module; `ignore_changes = all`; a deferred data source that makes plans show replacements; `local-exec` doing deploy work; inline and split S3 settings fighting; `timestamp()` in tags.
- **minor**: fragile but harmless today. A redundant `depends_on`; a `try()` fallback that could hide a typo; missing `validation`; `null_resource` where `terraform_data` would do.
- **nit**: interpolation-only strings (`"${var.name}"`), argument order, anything `terraform fmt` fixes. Skip.

Good finding:

> **critical** · `modules/tenants/main.tf:29`: `aws_s3_bucket.tenant` uses `count = length(var.tenants)` and names each bucket from `var.tenants[count.index]`. Removing a tenant from the middle of the list moves every later tenant to a new index, so the plan replaces their buckets with new names and tries to destroy the old ones with the data still in them. Use `for_each = toset(var.tenants)` and add a `moved` block for each existing index.

Good suggestion (stable keys, existing instances kept):

```hcl
resource "aws_s3_bucket" "tenant" {
  for_each = toset(var.tenants)
  bucket   = "acme-uploads-${each.key}"
}

moved {
  from = aws_s3_bucket.tenant[0]
  to   = aws_s3_bucket.tenant["globex"]
}
```

## Not a finding

- `count = var.enabled ? 1 : 0` toggles: a single instance can't shift.
- `>=` lower bounds in reusable modules (the root module pins), and no `.terraform.lock.hcl` in a module-only repository.
- `ignore_changes` on arguments another system owns by design: `desired_capacity` on an autoscaled ASG, `desired_count` or `task_definition` on an ECS service that CI deploys, `tags` managed by an external tagger.
- `depends_on` where no reference exists but order matters (ownership controls before an ACL, IAM attachments before the service that uses them).
- No `aws_s3_bucket_server_side_encryption_configuration`: S3 encrypts new objects with SSE-S3 by default since January 2023. Report it only if KMS is required.
- Sensitive values in state: expected. The question is how the backend is protected.
- Interpolation-only strings and other style that `terraform fmt` or `tflint` handle.
- `.terraform.lock.hcl` hash additions from `terraform providers lock` for more platforms, and generated docs (terraform-docs) changing with the code.

## References

- [references/examples.md](references/examples.md): before/after for `count` to `for_each` with `moved`, renames, `removed`, deferred data sources, the S3 split resources and `optional()` defaults.
