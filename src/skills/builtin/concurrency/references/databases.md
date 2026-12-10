# Databases, queues and distributed locks

Most production races are between processes, not threads: two app instances, two queue workers, a cron job on each replica. In-process locks don't help there; the database, the queue or a lease does.

## Lost updates and how to prevent them

```sql
-- Race: the app reads balance = 100, computes 70, writes it back.
SELECT balance FROM accounts WHERE id = 7;
UPDATE accounts SET balance = 70 WHERE id = 7;

-- 1. Do the arithmetic in the statement, with the guard in the WHERE.
UPDATE accounts SET balance = balance - 30 WHERE id = 7 AND balance >= 30;
-- 0 rows updated = insufficient funds.

-- 2. Lock the row for the rest of the transaction.
BEGIN;
SELECT balance FROM accounts WHERE id = 7 FOR UPDATE;
UPDATE accounts SET balance = $new WHERE id = 7;
COMMIT;

-- 3. Optimistic: a version column checked on write.
UPDATE accounts SET balance = $new, version = version + 1 WHERE id = 7 AND version = $read_version;
-- 0 rows updated = someone else won; reload and retry.
```

ORM equivalents of option 1: Django `F("balance") - 30`, Rails `update_counters`, SQLAlchemy `Account.balance - 30` in an `update()`, Prisma `{ decrement: 30 }`, Ecto `inc:`. Option 2: Django `select_for_update()`, Rails `lock!` or `with_lock`, SQLAlchemy `with_for_update()`, JPA `@Lock(PESSIMISTIC_WRITE)`. Option 3: JPA `@Version`, Rails `lock_version`, Django needs a manual filter on the version.

`FOR UPDATE` only holds inside a transaction. Under autocommit the lock is released when the `SELECT` finishes.

## Check-then-insert

```sql
-- Race: two requests both see no row, both insert.
SELECT 1 FROM users WHERE email = $1;
INSERT INTO users (email) VALUES ($1);
```

A unique index is the only reliable guard. Then either `INSERT ... ON CONFLICT (email) DO NOTHING` (Postgres, SQLite), `INSERT ... ON DUPLICATE KEY UPDATE` (MySQL), `MERGE` (SQL Server, Postgres 15), or catch the unique violation and treat it as "already exists". Django `get_or_create` and Rails `find_or_create_by` race without the unique index. With it, Django falls back to a read on `IntegrityError`; Rails raises `RecordNotUnique` on the losing side (use `create_or_find_by`).

## Isolation levels

| Level | Prevents | Still allows |
| --- | --- | --- |
| READ COMMITTED (Postgres, SQL Server, Oracle default) | dirty reads | lost updates with read-modify-write in app code, write skew, phantoms |
| REPEATABLE READ (MySQL InnoDB default; snapshot in Postgres) | non-repeatable reads; Postgres aborts on concurrent update of the same row | write skew (two rows checked, different rows written) |
| SERIALIZABLE | all of the above | nothing, but transactions fail with serialization errors and must be retried |

At SERIALIZABLE, and at REPEATABLE READ in Postgres, code must catch serialization failures (SQLSTATE `40001`) and retry the whole transaction. A change that raises the isolation level without a retry loop turns races into errors.

Write skew example: two doctors both check "at least one other doctor is on call", both go off call. Each transaction wrote a different row, so row locks on the written rows don't help. Lock the rows read (`FOR UPDATE` on the set) or use SERIALIZABLE.

## Deadlocks

- Two transactions updating the same rows in different orders. Sort ids before a multi-row update or a loop of updates.
- Long transactions that include network calls hold locks for the duration of the call.
- Databases detect deadlocks and abort one side; the code must retry on that error (Postgres `40P01`, MySQL 1213).

## Side effects and transactions

- An email, HTTP call or queue publish inside a transaction runs even if the transaction rolls back, and runs again on retry.
- A publish after commit is lost if the process dies between the two.
- Transactional outbox: insert the event into an `outbox` table in the same transaction; a relay publishes and marks it sent. Consumers must still be idempotent, because the relay can publish twice.
- Django `transaction.on_commit`, Rails `after_commit`: run after commit, but are still lost on a crash.

## Queues and at-least-once delivery

Every mainstream queue delivers at least once: SQS (standard queues; FIFO dedupes only within 5 minutes), Kafka (consumer restarts re-read from the last committed offset), RabbitMQ (unacked messages are redelivered), Google Pub/Sub, Sidekiq, Celery with `acks_late=True` or `autoretry_for`.

Idempotent consumer patterns:
- Record the message or event id in a table with a unique constraint in the same transaction as the effect; a duplicate fails the insert and is skipped.
- Make the effect a state transition guarded in the `WHERE`: `UPDATE orders SET status = 'paid' WHERE id = $1 AND status = 'pending'`; 0 rows means already done.
- Pass an idempotency key to external APIs (Stripe, Adyen and most payment APIs accept one) derived from the message id, not generated per attempt.

Ack timing: acking before processing loses the message on a crash; acking after processing duplicates it on a crash. Pick ack-after and idempotency.

Retries rerun the whole handler. A task that grants credits, then calls a partner API that fails and triggers a retry, grants the credits again unless the grant is guarded.

Ordering: Kafka orders within a partition only; SQS standard doesn't order; parallel consumers on one queue process related messages out of order. Code that assumes "created" arrives before "updated" needs a version check.

## Distributed locks and scheduled jobs

- A cron or scheduler running in every replica fires once per replica. Use a single scheduler, a leader election, or a lock.
- Postgres advisory locks (`pg_try_advisory_lock`, or `pg_try_advisory_xact_lock` inside a transaction) are a simple choice when Postgres is already there. Session-level advisory locks are tied to the connection; with a pooler like PgBouncer in transaction mode they leak or release early.
- Redis `SET key value NX PX ttl`: release only if the value is still yours (compare and delete in a Lua script). If the job can outlive the TTL, another worker starts while the first is still running; extend the lease or use a fencing token checked by the resource.
- Job uniqueness flags in the job library (Sidekiq unique jobs, Celery once) usually expire; check what happens when they do.
