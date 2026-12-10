---
name: data-migrations
description: Finds schema and data migrations that lock big tables, lose data or break the running code (indexes without CONCURRENTLY, constraints without NOT VALID, one-shot backfills, renames, drops, missing downs) in SQL and ORM migrations for Postgres and MySQL.
kind: review
languages: [sql]
paths:
  - "**/migrations/**"
  - "**/migrate/**"
  - "**/alembic/**"
  - "**/flyway/**"
  - "**/liquibase/**"
  - "**/drizzle/**"
  - "**/db/schema/**"
  - "**/db/schema.ts"
  - "**/*.prisma"
  - "**/schema.rb"
  - "**/structure.sql"
  - "**/models.py"
  - "**/models/*.py"
  - "**/*.entity.ts"
  - "**/*Entity.{java,kt}"
  - "**/*.migration.ts"
agents: [data, correctness]
default: auto
version: 1
---
Assume the table is large and the app is live: the old version of the code keeps serving traffic while the migration runs and until the rollout finishes, and the new version may be rolled back. For each statement ask what lock it takes, for how long, what queues behind it, and whether both the old and the new code still work afterwards. Use hints about size in the repo (table names like `events`, `audit_log`, `messages`; comments; seed volumes). When you can't tell, say what size you assumed.

## What to look for

1. **Locks on big, hot tables.**
   - Postgres: most `ALTER TABLE` forms take `ACCESS EXCLUSIVE`, which blocks reads as well as writes. Metadata-only changes are quick once they get the lock, but they wait behind any long query, and every later query waits behind them. Look for `SET lock_timeout` on DDL against hot tables.
   - Table rewrites that hold that lock for the whole copy: `ALTER COLUMN ... TYPE` (except widening `varchar` or moving to `text`), `ADD COLUMN ... DEFAULT` with a volatile value (`gen_random_uuid()`, `clock_timestamp()`), any `ADD COLUMN ... DEFAULT` before Postgres 11, `VACUUM FULL`, `CLUSTER`.
   - MySQL/InnoDB: operations that fall back to `ALGORITHM=COPY` (changing a column type, changing charset, dropping the primary key) block writes for the copy. Ask for an explicit `ALGORITHM=INSTANT` or `ALGORITHM=INPLACE, LOCK=NONE` so the statement fails instead of silently copying, or gh-ost / pt-online-schema-change for big tables.
   ```sql
   ALTER TABLE orders MODIFY COLUMN amount DECIMAL(14,2) NOT NULL;            -- type change: COPY, writes blocked
   ALTER TABLE orders ADD COLUMN note VARCHAR(200) NULL, ALGORITHM=INSTANT;   -- errors instead of copying
   ```
2. **Index builds without `CONCURRENTLY` (Postgres).** `CREATE INDEX` holds a `SHARE` lock that blocks every insert, update and delete for the whole build; `DROP INDEX` takes `ACCESS EXCLUSIVE`.
   - Rails `add_index` without `algorithm: :concurrently` and `disable_ddl_transaction!`; Django `AddIndex` instead of `AddIndexConcurrently` with `atomic = False`; Alembic `op.create_index` without `postgresql_concurrently=True` inside `autocommit_block()`; Prisma and Drizzle generated SQL left as plain `CREATE INDEX`.
   - `CONCURRENTLY` inside a transaction fails. A failed concurrent build leaves an `INVALID` index behind; the retry needs `DROP INDEX CONCURRENTLY IF EXISTS` first. Unique indexes fail on existing duplicates: check for a dedupe step.
3. **Constraints validated under a strong lock.**
   - `ADD FOREIGN KEY` scans the table under `SHARE ROW EXCLUSIVE` on both tables; `ADD CHECK` scans under `ACCESS EXCLUSIVE`; `SET NOT NULL` scans under `ACCESS EXCLUSIVE`.
   - Safe form: `ADD CONSTRAINT ... NOT VALID`, then `VALIDATE CONSTRAINT` in a separate transaction (it takes `SHARE UPDATE EXCLUSIVE` and lets writes through).
   - `NOT NULL` on Postgres 12+: add `CHECK (col IS NOT NULL) NOT VALID`, validate it, then `SET NOT NULL` (no scan), then drop the check. Rails: `change_column_null` straight away is the unsafe form.
   ```sql
   ALTER TABLE invoices ADD CONSTRAINT invoices_org_fk FOREIGN KEY (org_id) REFERENCES orgs (id) NOT VALID;
   ALTER TABLE invoices VALIDATE CONSTRAINT invoices_org_fk;  -- separate migration or transaction
   ```
4. **Backfills.**
   - `UPDATE big_table SET ...` in one statement: every row locked until commit, a huge WAL or binlog burst, replica lag, and table bloat. Worse when it runs in the same transaction as DDL that holds `ACCESS EXCLUSIVE`.
   - Data migrations that import application models (`from app.models import User`, `User.find_each` with the current model class) break when the model changes later. Use `apps.get_model` in Django and a bare model class in Rails migrations.
   ```python
   def forwards(apps, schema_editor):
       from billing.models import Invoice      # today's model, not the historical one
       for inv in Invoice.objects.all():       # whole table inside the migration's transaction
           inv.org_id = inv.customer.org_id    # and one extra query per row
           inv.save()
   ```
   - Fix: batches of 1k to 10k rows by primary key range, a commit per batch, idempotent (`WHERE new_col IS NULL`) so it can resume, run outside the DDL transaction or as a separate job.
5. **Deploy order (expand and contract).** The old code runs against the new schema, and the new code may meet the old one.
   - Dropping or renaming a column or table in the same release as the code that stops using it: old instances still select it and fail during the rollout. Rails caches columns, so first `self.ignored_columns += ["phone"]`, then drop in a later release. Django: remove the field from the model first (`SeparateDatabaseAndState` keeps the column), drop it later.
     ```ruby
     class User < ApplicationRecord
       self.ignored_columns += ["phone"]  # release N; remove_column :users, :phone ships in release N+1
     end
     ```
   - `RENAME COLUMN` / `RENAME TABLE` are instant but break every running query that uses the old name. Expand: add the new column, write both, backfill, switch reads, stop writing the old one, then drop it.
   - New code that reads a column added by a migration that runs after the new code starts.
6. **NOT NULL and defaults that break old writers.**
   - Django `AddField(..., default=x)` without `null=True`: the default exists only in Python, so old code inserting rows without the field fails. Use `db_default` (Django 5.0+) or add the column nullable first.
     ```python
     migrations.AddField("user", "is_verified", models.BooleanField(default=False))  # NOT NULL, no DB default
     migrations.AddField("user", "is_verified", models.BooleanField(default=False, db_default=False))  # safe
     ```
   - `ADD COLUMN x NOT NULL` with no default fails on a non-empty table. Setting `NOT NULL` before every writer fills the column makes inserts from old code fail.
7. **Data loss and irreversible steps.** `DROP COLUMN`, `DROP TABLE`, `TRUNCATE`, `DELETE` without a tight `WHERE`; narrowing types (`text` to `varchar(50)`, `bigint` to `int`, `timestamptz` to `timestamp`; MySQL without strict mode truncates silently); a Prisma rename generated as `DROP COLUMN` plus `ADD COLUMN`. Check the down step: missing, `pass`, or a down that re-adds an empty column without saying the data is gone.
   ```sql
   -- prisma migrate dev after renaming fullName to displayName in schema.prisma
   ALTER TABLE "User" DROP COLUMN "fullName",
   ADD COLUMN "displayName" TEXT NOT NULL;
   ```
8. **Missing indexes for new foreign keys and query columns.** Postgres does not index foreign key columns: every delete on the parent scans the child, and joins on the new column scan. A new `WHERE` or `ORDER BY` column on a big table in the same PR needs an index (built concurrently).
9. **Enum changes.** Postgres `ALTER TYPE ... ADD VALUE` can't be used in the same transaction that adds it (and before 12 can't run in a transaction block at all); removing or renaming a value means a new type and a rewrite. MySQL `ENUM`: adding at the end is instant, inserting in the middle or reordering copies the table. Old code that doesn't know the new value may crash on read.
   ```sql
   ALTER TYPE order_status ADD VALUE 'disputed';
   UPDATE orders SET status = 'disputed' WHERE id = 42;  -- same transaction: "unsafe use of new value"
   ```
10. **Timeouts and transaction size.** No `lock_timeout` on DDL against hot tables; a `statement_timeout` that will kill a legitimate long build (set it per migration); several hot tables altered in one transaction, holding all their locks until commit. MySQL `lock_wait_timeout` defaults to one year: set it low for DDL.

## How to report

Name the statement, the lock or failure, the table, and what blocks or breaks for how long. Give the safe sequence, split across migrations or releases when needed.

- **critical**: data loss (dropping a column still read or not copied; a narrowing cast that truncates); a write-blocking lock or rewrite on a large hot table (index without `CONCURRENTLY`, type change, one-statement backfill of millions of rows); a rename or drop that fails every request from the old version during rollout.
- **major**: the same on a medium table, or with a smaller blast radius: `NOT NULL` / foreign key / `CHECK` validated in place, `ALTER` on a hot table with no `lock_timeout`, a Python-only default on a new `NOT NULL` column, an irreversible step with no plan.
- **minor**: a missing index on a new foreign key of a small or slowly growing table; a missing down for an easily reversible change; an enum value added without the transaction caveat handled.
- **nit**: migration naming or file layout with no runtime effect.

Lower the severity when the table is created in the same PR or is small by nature (lookup tables, settings), and say so.

Good finding:

> **critical** · `db/migrate/20261201093000_index_events_on_account.rb:3`: `add_index :events, [:account_id, :created_at]` runs a plain `CREATE INDEX`. On Postgres that holds a `SHARE` lock on `events` for the whole build, so every insert into `events` (one per tracked page view) waits until it finishes; on a table of tens of millions of rows that is minutes of blocked requests and a growing connection queue. Build it with `CONCURRENTLY`, which also means running this migration outside a transaction.

Good suggestion (replaces the anchored migration body):

```ruby
  disable_ddl_transaction!

  def change
    add_index :events, [:account_id, :created_at], algorithm: :concurrently, if_not_exists: true
  end
```

## Not a finding

- A plain `CREATE INDEX`, foreign key or `NOT NULL` on a table created in the same migration or PR: it is empty and nothing else uses it yet.
- Postgres 11+ `ADD COLUMN` nullable, or with a constant default: metadata only. At most ask for `lock_timeout` on a hot table.
- MySQL InnoDB `ADD INDEX`: online by default (`INPLACE`, `LOCK=NONE`). MySQL has no `CONCURRENTLY`. InnoDB also creates an index for a new foreign key by itself.
- Widening on Postgres: `varchar(50)` to `varchar(100)` or to `text` needs no rewrite.
- Rails `change` methods with reversible commands (`add_column`, `add_index`, `create_table`): Rails derives the down step.
- No down migrations in a repo that is forward-only by convention (no downs anywhere else, Flyway without undo, many Go and Prisma setups).
- Generated files: `schema.rb`, `structure.sql`, Prisma `migration_lock.toml`, Django migration dependency churn. Review the migration itself; only check the dump agrees with it.
- Seeds, fixtures, and migrations against SQLite or other single-user embedded databases, where server lock contention doesn't apply.
- Backfills of tables that are small by construction (a few hundred config rows).

## References

- [Lock levels](references/lock-levels.md): what each DDL statement locks and rewrites in Postgres and MySQL/InnoDB.
- [Safe recipes](references/safe-recipes.md): step-by-step recipes for each risky change, with Rails, Django, Alembic, Prisma and raw SQL forms.
