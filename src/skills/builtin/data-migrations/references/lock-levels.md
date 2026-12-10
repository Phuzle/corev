# Lock levels per DDL

How long a statement blocks matters more than which lock it takes. A strong lock held for milliseconds is fine on its own; the same lock held during a full scan or rewrite of a large table is an outage. And any lock request that has to wait (behind a long query or an open transaction) blocks every request queued after it.

## Postgres

Which table locks conflict with ordinary traffic:

| Lock | Blocks `SELECT` | Blocks `INSERT` / `UPDATE` / `DELETE` |
| --- | --- | --- |
| `ACCESS EXCLUSIVE` | yes | yes |
| `EXCLUSIVE` | no | yes |
| `SHARE ROW EXCLUSIVE` | no | yes |
| `SHARE` | no | yes |
| `SHARE UPDATE EXCLUSIVE` | no | no (conflicts with other DDL, `VACUUM`, `ANALYZE`) |

What each statement takes and how long it holds it:

| Statement | Lock | Holds it for |
| --- | --- | --- |
| `CREATE INDEX` | `SHARE` | the whole build (full scan and sort) |
| `CREATE INDEX CONCURRENTLY` | `SHARE UPDATE EXCLUSIVE` | the build, without blocking reads or writes; waits for older transactions; not allowed in a transaction block |
| `DROP INDEX` | `ACCESS EXCLUSIVE` | brief |
| `DROP INDEX CONCURRENTLY` | `SHARE UPDATE EXCLUSIVE` | brief; not in a transaction block |
| `REINDEX` | `SHARE` on the table, `ACCESS EXCLUSIVE` on the index | the rebuild (writes blocked, reads that use the index blocked) |
| `REINDEX ... CONCURRENTLY` (12+) | `SHARE UPDATE EXCLUSIVE` | the rebuild, without blocking reads or writes |
| `ADD COLUMN` nullable, no default | `ACCESS EXCLUSIVE` | brief (catalog only) |
| `ADD COLUMN ... DEFAULT <constant>` (11+) | `ACCESS EXCLUSIVE` | brief (default stored in the catalog) |
| `ADD COLUMN ... DEFAULT <volatile>`, or any default before 11 | `ACCESS EXCLUSIVE` | full table rewrite |
| `ADD COLUMN ... GENERATED ALWAYS AS (...) STORED` | `ACCESS EXCLUSIVE` | full table rewrite |
| `DROP COLUMN` | `ACCESS EXCLUSIVE` | brief (space is reclaimed later) |
| `ALTER COLUMN TYPE` | `ACCESS EXCLUSIVE` | full rewrite plus index rebuilds; brief only for binary-compatible changes such as `varchar(n)` to a larger `n`, or to `text` |
| `ALTER COLUMN SET DEFAULT` / `DROP DEFAULT` | `ACCESS EXCLUSIVE` | brief |
| `ALTER COLUMN DROP NOT NULL` | `ACCESS EXCLUSIVE` | brief |
| `ALTER COLUMN SET NOT NULL` | `ACCESS EXCLUSIVE` | full scan, skipped on 12+ when a validated `CHECK (col IS NOT NULL)` exists |
| `ADD CONSTRAINT ... CHECK` | `ACCESS EXCLUSIVE` | full scan |
| `ADD CONSTRAINT ... CHECK ... NOT VALID` | `ACCESS EXCLUSIVE` | brief |
| `ADD CONSTRAINT ... FOREIGN KEY` | `SHARE ROW EXCLUSIVE` on both tables | full scan of the referencing table |
| `ADD CONSTRAINT ... FOREIGN KEY ... NOT VALID` | `SHARE ROW EXCLUSIVE` on both tables | brief |
| `VALIDATE CONSTRAINT` | `SHARE UPDATE EXCLUSIVE` (plus `ROW SHARE` on the referenced table for a foreign key) | full scan, without blocking writes |
| `ADD PRIMARY KEY` / `ADD UNIQUE` | `ACCESS EXCLUSIVE` | the index build |
| `ADD ... UNIQUE USING INDEX idx` | `ACCESS EXCLUSIVE` | brief (reuses an index built concurrently) |
| `RENAME COLUMN` / `RENAME TO` | `ACCESS EXCLUSIVE` | brief, but breaks queries using the old name |
| `ALTER TYPE ... ADD VALUE` | lock on the type | brief; the new value is unusable until commit (12+); not in a transaction block before 12 |
| `CREATE TRIGGER` | `SHARE ROW EXCLUSIVE` | brief |
| `ATTACH PARTITION` (12+) | `SHARE UPDATE EXCLUSIVE` on the parent, `ACCESS EXCLUSIVE` on the partition | scan of the partition unless a matching `CHECK` constraint exists |
| `DETACH PARTITION CONCURRENTLY` (14+) | `SHARE UPDATE EXCLUSIVE` | brief |
| `TRUNCATE` | `ACCESS EXCLUSIVE` | brief, data is gone |
| `VACUUM FULL`, `CLUSTER` | `ACCESS EXCLUSIVE` | full rewrite |
| `UPDATE` (backfill) | `ROW EXCLUSIVE` plus row locks | until commit, on every row touched |

Settings that bound the damage:

```sql
SET lock_timeout = '5s';          -- give up instead of queueing everyone behind us; retry later
SET statement_timeout = '15min';  -- per migration, sized to the real build time
SET idle_in_transaction_session_timeout = '1min';  -- app-side: stops idle transactions from holding locks
```

Before running DDL on a busy table, look for long transactions: `SELECT pid, now() - xact_start, state, query FROM pg_stat_activity WHERE xact_start < now() - interval '1 minute';`.

## MySQL 8.0 / InnoDB online DDL

`ALGORITHM=INSTANT` changes only metadata. `INPLACE` works without copying through the server layer; it may still rebuild the table but usually allows concurrent writes (`LOCK=NONE`). `COPY` builds a new table and blocks writes for the whole copy. Every algorithm takes a brief exclusive metadata lock at the start and end, so a long-running transaction on the table stalls the DDL, and everything queued behind the DDL stalls too.

| Operation | Algorithm | Concurrent writes | Rebuild |
| --- | --- | --- | --- |
| `ADD INDEX` (secondary) | INPLACE | yes | no |
| `DROP INDEX`, `RENAME INDEX` | INPLACE (metadata) | yes | no |
| `ADD FULLTEXT INDEX` | INPLACE | no | sometimes |
| `ADD COLUMN` | INSTANT (8.0.12+; any position from 8.0.29, last position before) | yes | no |
| `DROP COLUMN` | INSTANT (8.0.29+), else INPLACE | yes | INPLACE rebuilds |
| `RENAME COLUMN` | INSTANT (8.0.28+) / INPLACE | yes | no |
| `SET DEFAULT` / `DROP DEFAULT` | INSTANT | yes | no |
| Change column type | COPY | no | yes |
| Widen `VARCHAR` within the same length-byte size (≤255 to ≤255 bytes, or 256+ to more) | INPLACE | yes | no |
| Widen `VARCHAR` across the 255-byte boundary | COPY | no | yes |
| Make a column `NULL` or `NOT NULL` | INPLACE | yes | yes (`NOT NULL` needs strict mode and fails on existing NULLs) |
| Add `ENUM` / `SET` members at the end (storage size unchanged) | INSTANT | yes | no |
| Insert or reorder `ENUM` members | COPY | no | yes |
| `ADD PRIMARY KEY` | INPLACE | yes | yes (expensive) |
| `DROP PRIMARY KEY` without adding one | COPY | no | yes |
| `ADD FOREIGN KEY` | INPLACE only with `foreign_key_checks = 0`, else COPY | INPLACE: yes | no |
| `DROP FOREIGN KEY` | INPLACE | yes | no |
| Convert character set | COPY | no | yes |
| `OPTIMIZE TABLE` | INPLACE | yes | yes |

Write the algorithm and lock you expect so MySQL refuses instead of silently copying:

```sql
SET SESSION lock_wait_timeout = 5;  -- default is 31536000 seconds (a year)
ALTER TABLE orders ADD COLUMN note varchar(200) NULL, ALGORITHM=INSTANT;
ALTER TABLE orders ADD INDEX idx_orders_customer (customer_id), ALGORITHM=INPLACE, LOCK=NONE;
```

For changes that must copy a large table, use gh-ost, pt-online-schema-change or the platform's online DDL (Vitess, PlanetScale), and check the replica lag settings they use.
