# Safe recipes

Each recipe keeps the old and the new code working at every step and avoids long strong locks. Most risky changes become two or three migrations spread over separate deploys.

## Running a migration outside a transaction

`CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`, batched backfills that commit per batch, and `ALTER TYPE ... ADD VALUE` before Postgres 12 can't run inside a transaction block.

| Tool | Switch |
| --- | --- |
| Rails | `disable_ddl_transaction!` in the migration class |
| Django | `atomic = False` on the `Migration` |
| Alembic | `with op.get_context().autocommit_block():` |
| Knex | `exports.config = { transaction: false }` |
| goose | `-- +goose NO TRANSACTION` |
| dbmate | `-- migrate:up transaction:false` |
| Flyway | `executeInTransaction=false` in the script's `.conf` file |
| Liquibase | `runInTransaction="false"` on the changeSet |
| Prisma, Drizzle, golang-migrate | edit the generated SQL and keep a `CONCURRENTLY` statement alone in its own file: several statements sent in one query string run as one implicit transaction |

Keep a non-transactional migration to one statement where possible, and make it re-runnable (`IF NOT EXISTS`, `IF EXISTS`), since a failure halfway leaves no rollback.

## Add an index (Postgres)

```sql
SET lock_timeout = '5s';
CREATE INDEX CONCURRENTLY IF NOT EXISTS events_account_created_idx ON events (account_id, created_at);
-- after a failed build: DROP INDEX CONCURRENTLY IF EXISTS events_account_created_idx; then retry
```

```ruby
class IndexEventsOnAccountCreated < ActiveRecord::Migration[7.1]
  disable_ddl_transaction!

  def change
    add_index :events, [:account_id, :created_at], algorithm: :concurrently, if_not_exists: true
  end
end
```

```python
# Django
from django.contrib.postgres.operations import AddIndexConcurrently

class Migration(migrations.Migration):
    atomic = False
    dependencies = [("analytics", "0012_event_account")]
    operations = [
        AddIndexConcurrently("event", models.Index(fields=["account", "created_at"], name="event_account_created_idx")),
    ]

# Alembic
def upgrade():
    with op.get_context().autocommit_block():
        op.create_index("ix_events_account_created", "events", ["account_id", "created_at"], postgresql_concurrently=True)
```

A unique constraint: `CREATE UNIQUE INDEX CONCURRENTLY ...`, then `ALTER TABLE t ADD CONSTRAINT t_key UNIQUE USING INDEX t_key_idx;` (brief). Remove duplicates first or the build fails.

## Add a column that must be NOT NULL

- Postgres 11+ with a constant default: one step is fine, `ADD COLUMN plan text NOT NULL DEFAULT 'free'`. The default lives in the database, so old code that omits the column still inserts.
- Django: use `db_default` (5.0+). A plain `default=` is applied by Django only, so old code inserting without the field fails the `NOT NULL`.
- No sensible default: add it nullable, deploy code that writes it, backfill in batches, then enforce `NOT NULL` with the recipe below.

## Set NOT NULL on an existing column (Postgres 12+)

```sql
-- migration 1 (brief lock, no scan)
ALTER TABLE invoices ADD CONSTRAINT invoices_org_id_not_null CHECK (org_id IS NOT NULL) NOT VALID;
-- migration 2
ALTER TABLE invoices VALIDATE CONSTRAINT invoices_org_id_not_null;  -- scans, writes keep flowing
ALTER TABLE invoices ALTER COLUMN org_id SET NOT NULL;               -- uses the valid check, no scan
ALTER TABLE invoices DROP CONSTRAINT invoices_org_id_not_null;
```

```ruby
# migration 1
add_check_constraint :invoices, "org_id IS NOT NULL", name: "invoices_org_id_not_null", validate: false
# migration 2
def up
  validate_check_constraint :invoices, name: "invoices_org_id_not_null"
  change_column_null :invoices, :org_id, false
  remove_check_constraint :invoices, name: "invoices_org_id_not_null"
end
```

Django 4.0+ has `AddConstraintNotValid` and `ValidateConstraint` in `django.contrib.postgres.operations` for the check.

## Add a foreign key

```sql
ALTER TABLE invoices ADD CONSTRAINT invoices_org_fk FOREIGN KEY (org_id) REFERENCES orgs (id) NOT VALID;
-- separate migration or transaction:
ALTER TABLE invoices VALIDATE CONSTRAINT invoices_org_fk;
-- and index the referencing column (Postgres doesn't), concurrently:
CREATE INDEX CONCURRENTLY IF NOT EXISTS invoices_org_id_idx ON invoices (org_id);
```

Rails: `add_foreign_key :invoices, :orgs, validate: false`, then `validate_foreign_key :invoices, :orgs` in the next migration. MySQL: InnoDB copies the table for `ADD FOREIGN KEY` unless `foreign_key_checks = 0`; on big tables use an online schema tool.

## Backfill a column

Commit per batch, walk the primary key, skip rows already done, and run outside the DDL migration.

```sql
-- Postgres 11+: a procedure can COMMIT between batches (CALL it outside a transaction block)
CREATE PROCEDURE backfill_invoice_org(batch int DEFAULT 5000) LANGUAGE plpgsql AS $$
DECLARE
  last_id bigint := 0;
  max_id  bigint;
BEGIN
  SELECT max(id) INTO max_id FROM invoices;
  WHILE last_id < max_id LOOP
    UPDATE invoices i SET org_id = c.org_id
    FROM customers c
    WHERE c.id = i.customer_id AND i.id > last_id AND i.id <= last_id + batch AND i.org_id IS NULL;
    last_id := last_id + batch;
    COMMIT;
  END LOOP;
END $$;

-- MySQL: repeat until it reports 0 rows affected
UPDATE invoices SET org_id = (SELECT org_id FROM customers WHERE customers.id = invoices.customer_id)
WHERE org_id IS NULL ORDER BY id LIMIT 5000;
```

```ruby
class BackfillInvoicesOrgId < ActiveRecord::Migration[7.1]
  disable_ddl_transaction!

  class Invoice < ActiveRecord::Base  # a bare model, not app/models/invoice.rb
    self.table_name = "invoices"
  end

  def up
    Invoice.where(org_id: nil).in_batches(of: 5_000) do |batch|
      batch.update_all("org_id = (SELECT org_id FROM customers WHERE customers.id = invoices.customer_id)")
    end
  end

  def down; end
end
```

```python
# Django: historical models via apps.get_model, autocommit per batch
def backfill(apps, schema_editor):
    Invoice = apps.get_model("billing", "Invoice")
    Customer = apps.get_model("crm", "Customer")
    org = Subquery(Customer.objects.filter(id=OuterRef("customer_id")).values("org_id")[:1])
    last = 0
    while ids := list(Invoice.objects.filter(id__gt=last, org__isnull=True).order_by("id").values_list("id", flat=True)[:5000]):
        Invoice.objects.filter(id__in=ids).update(org_id=org)
        last = ids[-1]

class Migration(migrations.Migration):
    atomic = False
    dependencies = [("billing", "0057_invoice_org")]
    operations = [migrations.RunPython(backfill, migrations.RunPython.noop)]
```

For very large tables, prefer a background job with throttling and progress logging over a migration.

## Rename a column or table

If only the name in code should change, don't touch the database: map the new name to the old column (Prisma `@map("full_name")`, Django `db_column="full_name"`, JPA `@Column(name = "full_name")`, Rails `alias_attribute :display_name, :full_name`).

Otherwise expand and contract across releases:

1. Add the new column (nullable). Deploy code that writes both columns (or add a trigger that copies writes).
2. Backfill the new column in batches. Deploy code that reads the new column.
3. Deploy code that stops writing the old column; in Rails also add it to `ignored_columns`.
4. Drop the old column in a later migration.

A Prisma schema rename generates `DROP COLUMN` plus `ADD COLUMN` and loses the data. Use `prisma migrate dev --create-only` and fix the SQL, or use `@map`.

## Change a column type

Binary-compatible widenings (Postgres `varchar(n)` to larger `n` or to `text`; MySQL `VARCHAR` within the same length-byte size) are safe in place. Everything else, including `int` to `bigint` on a big table, follows the rename recipe: new column of the new type, dual write, batched backfill, build indexes concurrently, switch reads, then swap or drop in one short migration. For a primary key, build the unique index concurrently on the new column first and attach it with `ADD CONSTRAINT ... PRIMARY KEY USING INDEX`.

## Drop a column or table

1. Deploy code that no longer reads or writes it. Rails: `self.ignored_columns += ["legacy_flag"]`. Django: remove the field with `SeparateDatabaseAndState(state_operations=[RemoveField(...)], database_operations=[])`.
2. In a later release, drop it. Keep a backup or an archive table if the data may be needed again, and say in the down step that the data can't come back.

## Enum values

- Postgres: `ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'disputed';` in its own migration (outside a transaction before 12). Deploy readers that understand the value before writers that produce it.
- Removing or renaming a value needs a new type and `ALTER COLUMN ... TYPE new_type USING status::text::new_type`, which rewrites the table. A `text` column with a `CHECK (status IN (...))` (replaced with `NOT VALID` + `VALIDATE`) is easier to evolve.
- MySQL: add new `ENUM` members only at the end of the list (instant); anything else copies the table.

## Deploy order cheat sheet

| Change | Migration | Code |
| --- | --- | --- |
| Add a table, nullable column or index | before the deploy | new code uses it after |
| Add a `NOT NULL` column | with a database default before the deploy, or nullable then enforce later | writers set it before `NOT NULL` is enforced |
| Add or tighten a constraint | after code stops writing violating rows; `NOT VALID` then `VALIDATE` | first |
| Add an enum value | before code writes it | readers first |
| Rename a column or table | expand, migrate, contract over three releases | reads and writes switch in between |
| Drop a column or table | after the release that stopped using it | first |
