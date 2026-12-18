# Terraform edge cases: before and after

## `count` over identities to `for_each`

```hcl
# Before: removing "initech" from ["globex", "initech", "umbrella"] moves "umbrella" from [2] to [1].
# The plan renames bucket [1] (forces replacement) and destroys [2].
resource "aws_s3_bucket" "tenant" {
  count  = length(var.tenants)
  bucket = "acme-uploads-${var.tenants[count.index]}"
}

# After: each instance is keyed by its name, so removing one touches only that one.
resource "aws_s3_bucket" "tenant" {
  for_each = toset(var.tenants)
  bucket   = "acme-uploads-${each.key}"
}

# One moved block per existing index keeps the current buckets (Terraform 1.1+).
moved {
  from = aws_s3_bucket.tenant[0]
  to   = aws_s3_bucket.tenant["globex"]
}
moved {
  from = aws_s3_bucket.tenant[1]
  to   = aws_s3_bucket.tenant["initech"]
}
```

References elsewhere change from `aws_s3_bucket.tenant[*].arn` to `[for b in aws_s3_bucket.tenant : b.arn]` or `values(aws_s3_bucket.tenant)[*].arn`.

## Renames and module moves

```hcl
# The PR renames the label and moves the database into a module.
# Without these blocks the plan is: destroy aws_db_instance.main, create module.orders_db.aws_db_instance.this.
moved {
  from = aws_s3_bucket.uploads
  to   = aws_s3_bucket.shared_uploads
}

moved {
  from = aws_db_instance.main
  to   = module.orders_db.aws_db_instance.this
}
```

Keep `moved` blocks for at least one release so every workspace and environment has applied them; removing one early brings the destroy back for any state that hasn't seen it.

## Stop managing without destroying

```hcl
# Before: deleting the resource block destroys the bucket on the next apply.
# After (Terraform 1.7+): Terraform forgets it and leaves the bucket in place.
removed {
  from = aws_s3_bucket.legacy_exports

  lifecycle {
    destroy = false
  }
}
```

## Deferred data source

```hcl
# Before: depends_on defers the read to apply whenever the bucket has changes,
# so the policy JSON shows (known after apply) and the role policy is updated every time.
data "aws_iam_policy_document" "assets" {
  depends_on = [aws_s3_bucket.assets]
  statement {
    actions   = ["s3:GetObject"]
    resources = ["arn:aws:s3:::${var.name}-assets/*"]
  }
}

# After: the reference carries the ordering and the value is known whenever the bucket exists.
data "aws_iam_policy_document" "assets" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.assets.arn}/*"]
  }
}
```

## S3 split resources (AWS provider v4+)

```hcl
# Before: deprecated inline block plus the separate resource. They overwrite each other on every apply.
resource "aws_s3_bucket" "logs" {
  bucket = "acme-logs"
  versioning {
    enabled = true
  }
}

resource "aws_s3_bucket_versioning" "logs" {
  bucket = aws_s3_bucket.logs.id
  versioning_configuration {
    status = "Enabled"
  }
}

# After: one owner per setting. Drop the inline block.
resource "aws_s3_bucket" "logs" {
  bucket = "acme-logs"
}
```

If the bucket really needs ACLs (log delivery from older services), enable them first and order the ACL after it:

```hcl
resource "aws_s3_bucket_ownership_controls" "logs" {
  bucket = aws_s3_bucket.logs.id
  rule {
    object_ownership = "BucketOwnerPreferred"
  }
}

resource "aws_s3_bucket_acl" "logs" {
  depends_on = [aws_s3_bucket_ownership_controls.logs]
  bucket     = aws_s3_bucket.logs.id
  acl        = "log-delivery-write"
}
```

## Typed defaults instead of `try()`

```hcl
# Before: `settings` is typed `any`. "30d" instead of 30, or a nested path that moved,
# silently falls back to 30, and a broken JSON file silently becomes {}.
locals {
  retention = try(var.settings.retention_days, 30)
  overrides = try(jsondecode(file("${path.module}/overrides.json")), {})
}

# After (Terraform 1.3+): wrong types fail at plan, defaults live in one place,
# and a malformed file fails loudly.
variable "settings" {
  type = object({
    retention_days = optional(number, 30)
    storage_class  = optional(string, "STANDARD_IA")
  })
  default = {}
}

locals {
  overrides = jsondecode(file("${path.module}/overrides.json"))
}
```

Object type conversion drops attributes the type doesn't declare, so a misspelled optional attribute still gets its default: the type catches wrong values, not wrong names.

## Secrets out of the plan output

```hcl
variable "db_password" {
  type      = string
  sensitive = true # redacted in plan and apply output; still stored in state
}

output "db_connection_string" {
  value     = "postgres://app:${var.db_password}@${aws_db_instance.main.address}/app"
  sensitive = true # required: the value is built from a sensitive variable
}
```
