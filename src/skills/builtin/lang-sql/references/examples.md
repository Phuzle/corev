# SQL edge cases: before and after

Examples are PostgreSQL unless marked.

## Join fan-out

```sql
-- Before: a customer with 3 orders and 4 tickets yields 12 rows,
-- so revenue is counted 4 times and tickets 3 times.
SELECT c.id, SUM(o.total_cents) AS revenue, COUNT(t.id) AS tickets
FROM customers c
JOIN orders o ON o.customer_id = c.id
LEFT JOIN support_tickets t ON t.customer_id = c.id
GROUP BY c.id;

-- After: aggregate each child on its own, then join one row per customer.
WITH revenue AS (
  SELECT customer_id, SUM(total_cents) AS revenue FROM orders GROUP BY customer_id
), tickets AS (
  SELECT customer_id, COUNT(*) AS tickets FROM support_tickets GROUP BY customer_id
)
SELECT c.id, r.revenue, COALESCE(t.tickets, 0) AS tickets
FROM customers c
JOIN revenue r ON r.customer_id = c.id
LEFT JOIN tickets t ON t.customer_id = c.id;
```

## Keyset pagination with a tiebreaker

```sql
-- Before: rows sharing the boundary created_at are skipped on the next page.
SELECT id, created_at, title FROM posts
WHERE created_at < $1
ORDER BY created_at DESC
LIMIT 50;

-- After: (created_at, id) is unique; an index on (created_at DESC, id DESC) serves it.
SELECT id, created_at, title FROM posts
WHERE (created_at, id) < ($1, $2)
ORDER BY created_at DESC, id DESC
LIMIT 50;
```

## Window frame with ties

```sql
-- Before: two payments at the same paid_at share one running total, which jumps by both amounts.
SELECT id, paid_at, SUM(amount) OVER (ORDER BY paid_at) AS running_total FROM payments;

-- After
SELECT id, paid_at,
       SUM(amount) OVER (ORDER BY paid_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running_total
FROM payments;
```

## Upsert that must return the id

```sql
-- Before: on conflict no row comes back, and the caller's scan fails with "no rows".
INSERT INTO tags (name) VALUES ($1)
ON CONFLICT (name) DO NOTHING
RETURNING id;

-- After: a no-op update makes RETURNING produce the existing row
-- (it writes a new row version and fires UPDATE triggers).
INSERT INTO tags (name) VALUES ($1)
ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
RETURNING id;
```

## Ratio with integer division

```sql
-- Before: both counts are bigint, so the ratio is 0 for anything under 100%.
SELECT COUNT(*) FILTER (WHERE paid) / COUNT(*) AS paid_ratio FROM invoices;

-- After
SELECT COUNT(*) FILTER (WHERE paid)::numeric / NULLIF(COUNT(*), 0) AS paid_ratio FROM invoices;
```

## Dynamic SQL and `SECURITY DEFINER`

```sql
-- Before: table and value are spliced in as text, and the function runs as its owner
-- with whatever search_path the caller has.
CREATE FUNCTION purge_rows(tbl text, tenant text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  EXECUTE format('DELETE FROM %s WHERE tenant_id = ''%s''', tbl, tenant);
END $$;

-- After
CREATE FUNCTION purge_rows(tbl text, tenant text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  EXECUTE format('DELETE FROM app.%I WHERE tenant_id = $1', tbl) USING tenant;
END $$;
REVOKE EXECUTE ON FUNCTION purge_rows(text, text) FROM PUBLIC;
```

## Timestamp ranges (any engine)

```sql
-- Before: misses everything after 00:00 on 31 January.
WHERE created_at BETWEEN '2024-01-01' AND '2024-01-31'

-- After
WHERE created_at >= '2024-01-01' AND created_at < '2024-02-01'
```
