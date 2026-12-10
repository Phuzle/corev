---
name: lang-sql
description: SQL that runs but returns or writes the wrong rows, such as NULL comparison traps, join fan-out and LEFT JOINs turned inner, unstable pagination, timestamp ranges and zones, integer division, unsafe UPDATE and upsert forms, and PostgreSQL dynamic SQL and SECURITY DEFINER.
kind: language
languages: [sql]
default: auto
version: 1
---
Identify the engine before applying a rule: `$1` placeholders, `::` casts, `RETURNING` and `ILIKE` mean PostgreSQL; backticks and `?` usually mean MySQL; the migration tool or driver confirms it. Migration rollout (locks, backfills, deploy order) belongs to the `data-migrations` skill; here, judge what the SQL means.

## What to look for

1. **NULL semantics.**
   - `col = NULL` and `col <> NULL` are never true: use `IS NULL`, `IS DISTINCT FROM` (PostgreSQL), or `<=>` (MySQL).
   - `x NOT IN (SELECT col ...)` returns no rows at all once the subquery yields a single NULL. Use `NOT EXISTS`.
   - `WHERE status <> 'archived'` also drops rows where `status` is NULL. Add `OR status IS NULL`, or use `IS DISTINCT FROM`.
   - `COUNT(col)` skips NULLs while `COUNT(*)` counts rows; `AVG` ignores NULLs; `SUM` and `MAX` over zero rows return NULL, not 0: `COALESCE(SUM(amount), 0)`.
   - UNIQUE constraints accept many NULLs (PostgreSQL, MySQL, SQLite), so `UNIQUE (email, deleted_at)` doesn't stop duplicate live rows. Use a partial unique index `WHERE deleted_at IS NULL`, or `UNIQUE NULLS NOT DISTINCT` (PostgreSQL 15+). SQL Server's unique index allows only one NULL.
   - Concatenation: PostgreSQL `'a' || NULL` is NULL (`concat()` and `concat_ws()` skip NULLs). MySQL `CONCAT()` returns NULL if any argument is NULL, and `||` means logical OR unless `PIPES_AS_CONCAT` is set.
   - NULL sort order differs: PostgreSQL puts NULLs last in `ASC` and first in `DESC`; MySQL and SQLite put them first in `ASC`. Say `NULLS LAST` (PostgreSQL, SQLite 3.30+) when it matters.
2. **Joins and aggregates.**
   - Fan-out: joining two one-to-many children (orders and tickets per customer), or summing a parent column after joining its children, multiplies rows, so `SUM` and `COUNT` double count. Aggregate each child in a subquery or CTE, then join.
   - `LEFT JOIN r ... WHERE r.col = 'x'` removes the unmatched rows, which makes it an inner join. Put the condition in the `ON` clause.
   - `DISTINCT` (or grouping by every column) added to hide duplicates from a join that is missing a condition.
   - MySQL with `ONLY_FULL_GROUP_BY` off (it is on by default since 5.7.5, but often removed from `sql_mode`): `SELECT customer_id, status, MAX(created_at) ... GROUP BY customer_id` returns some row's `status`, not the latest order's.
   - `UNION` removes duplicate rows (and sorts or hashes to do so): use `UNION ALL` unless deduplication is the point.
   - `UPDATE ... FROM` (PostgreSQL) or a multi-table `UPDATE` (MySQL) whose join matches several rows per target row: one arbitrary match wins.
3. **Ordering and pagination.**
   - `LIMIT`, `OFFSET` or `FETCH FIRST` without `ORDER BY`: the rows returned can change between runs, so pages overlap and skip.
   - Keyset pagination on a non-unique column: `WHERE created_at < $1 ORDER BY created_at DESC LIMIT 50` skips or repeats rows that share a timestamp. Add a unique tiebreaker: `WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC`.
   - Window frames: with `ORDER BY` inside `OVER`, the default frame is `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, so tied rows share one running total, and `last_value()` returns the last row of the current peer group, not of the partition. Write `ROWS BETWEEN ...` or `... AND UNBOUNDED FOLLOWING`.
4. **Dates and time.**
   - `ts BETWEEN '2024-01-01' AND '2024-01-31'` on a timestamp stops at midnight on the 31st. Use a half-open range: `ts >= '2024-01-01' AND ts < '2024-02-01'`.
   - PostgreSQL `timestamp` (without time zone) stores wall-clock time with no zone, so values written by sessions in different zones don't compare; `timestamptz` stores an instant. MySQL `TIMESTAMP` converts through the session time zone and ends in 2038; `DATETIME` does not convert.
   - PostgreSQL `now()` and `CURRENT_TIMESTAMP` are fixed at transaction start: every row in a long transaction or loop gets the same value. Use `clock_timestamp()` for elapsed time.
5. **Types and arithmetic.**
   - Integer division: PostgreSQL, SQL Server and SQLite truncate `int / int`, so `paid_count / total_count` is 0. Cast one side (`paid_count::numeric / NULLIF(total_count, 0)`). MySQL's `/` returns a decimal.
   - `float`, `real` or `double precision` for money: sums drift. Use `numeric(p, s)` or integer cents.
   - Implicit casts that change matches or skip indexes: MySQL comparing a `VARCHAR` column with a number (`WHERE phone = 5551234`) converts every row, so `'5551234abc'` matches and the index is unused. Functions on an indexed column (`lower(email) = ...`, `DATE(created_at) = ...`) need an expression index.
   - Collation: MySQL's default `utf8mb4_0900_ai_ci` ignores case and accents, so `'a' = 'A'` and a unique index rejects `Foo@x.com` next to `foo@x.com`. PostgreSQL compares case-sensitively: `WHERE email = $1` misses differently-cased input unless you use `lower()` with an expression index or `citext`.
   - `LIKE '%' || $1 || '%'` on user input: `%` and `_` in the input are wildcards (a search for `50%` or `a_b` matches too much). Escape `\`, `%` and `_` before building the pattern.
6. **Writes.**
   - `UPDATE` or `DELETE` with no `WHERE`, or with a `WHERE` that no longer narrows to the intended rows (a wrong alias, a condition moved into a subquery).
   - `INSERT ... ON CONFLICT DO NOTHING RETURNING id` (PostgreSQL) returns no row when the conflict fires, so the caller gets no id. Use `DO UPDATE SET col = EXCLUDED.col` (it writes a new row version and fires update triggers), or select the existing row afterwards.
   - `INSERT INTO t SELECT ...` or `INSERT INTO t VALUES (...)` without a column list breaks, or silently shifts values, when columns are added or reordered.
   - `SELECT *` in a view: PostgreSQL and MySQL expand the column list when the view is created, so columns added later never appear, and PostgreSQL refuses to drop a column the view uses.
   - Read-modify-write (`SELECT balance`, then `UPDATE ... SET balance = $new`) loses updates under READ COMMITTED: use `SELECT ... FOR UPDATE` or an atomic `SET balance = balance - $1 WHERE id = $2 AND balance >= $1`. The `concurrency` skill covers the rest.
7. **PostgreSQL identifiers, functions and privileges.**
   - Quoted identifiers are case-sensitive: a table created as `"UserEvents"` must always be quoted; `SELECT * FROM UserEvents` looks for `userevents` and fails.
   - Dynamic SQL in PL/pgSQL: `EXECUTE 'SELECT ... ' || tbl` or `format('... %s ...', name)` is injectable. Use `format('%I', ident)` for identifiers and `%L` for literals, and pass values with `EXECUTE ... USING`. `quote_literal(NULL)` returns NULL and nulls the whole statement; `%L` and `quote_nullable` write `NULL`.
   - `SECURITY DEFINER` without `SET search_path` (for example `SET search_path = pg_catalog, pg_temp`): anyone who can create objects in a schema on the caller's path can make the function run their code with the owner's privileges. Also `REVOKE EXECUTE ... FROM PUBLIC` when only some roles should call it.

## How to report

- **critical**: wrong data written or privileges escalated: `UPDATE`/`DELETE` without a working `WHERE`, an update-with-join picking arbitrary rows on balances, injectable `EXECUTE`, `SECURITY DEFINER` without `search_path` on a function app roles can call.
- **major**: wrong results on a common path: `NOT IN` over a nullable column returning nothing, a `LEFT JOIN` turned inner dropping customers from a report, fan-out double counting revenue, `BETWEEN` losing the last day, keyset pagination skipping rows, `ON CONFLICT DO NOTHING RETURNING` with no id, a ratio truncated to 0.
- **minor**: wrong only at the edges or fragile: `LIMIT` without `ORDER BY` in an internal query, `UNION` where duplicates can't occur (cost only), `INSERT` without a column list in a one-off script.
- **nit**: keyword case, aliasing and formatting. Skip.

Good finding:

> **major** · `reports/outstanding_invoices.sql:12`: `LEFT JOIN payments p ON p.invoice_id = i.id` followed by `WHERE p.status = 'settled'` removes every invoice with no payment, because `p.status` is NULL for them. The "outstanding" report silently loses exactly the unpaid invoices. Move the filter into the join: `LEFT JOIN payments p ON p.invoice_id = i.id AND p.status = 'settled'`.

Good suggestion (anti-join that survives NULLs):

```sql
SELECT u.id, u.email
FROM users u
WHERE NOT EXISTS (
  SELECT 1 FROM orders o
  WHERE o.user_id = u.id AND o.created_at >= now() - interval '90 days'
);
```

## Not a finding

- `NOT IN` over a column declared `NOT NULL`, or over a literal list.
- `LEFT JOIN ... WHERE r.id IS NULL`: the standard anti-join, not an accidental inner join.
- `<>` on a `NOT NULL` column; `COUNT(col)` where skipping NULLs is the intent (counting filled-in answers).
- `LIMIT 1` with `ORDER BY` on a unique key, or inside `EXISTS`; `LIMIT` in ad hoc or exploratory scripts.
- `UNION` where deduplication is the stated intent.
- `float` for measurements that are not money (sensor readings, scores).
- `timestamp without time zone` for values that really are wall-clock (a store's opening hours, a birthday).
- `SELECT *` in ad hoc queries, `EXISTS (SELECT * ...)`, and CTEs selected from by name.
- Dialect features used in a project that targets one engine (PostgreSQL `RETURNING`, `ILIKE`, `DISTINCT ON`).
- Lock levels, `CONCURRENTLY`, batching and deploy order in migrations: the `data-migrations` skill reviews those.

## References

- [references/examples.md](references/examples.md): before/after SQL for fan-out, keyset pagination, window frames, upsert `RETURNING` and safe dynamic SQL.
