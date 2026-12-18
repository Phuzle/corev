# Retries, timeouts and partial failure

## Retries

A retry is correct only when all four hold:

1. **The error is transient.** Retry timeouts, connection resets, 429, 502, 503, 504, deadlocks and serialization failures. Don't retry 400, 401, 403, 404, 409 or 422, validation errors, or bugs (`TypeError`, `NullPointerException`).
2. **The operation is idempotent**, or carries an idempotency key the server honours (Stripe `Idempotency-Key`, a client-generated request id stored with a unique constraint). A retried POST that timed out may already have succeeded.
3. **There is a cap and a backoff**: a maximum number of attempts or total time, exponential delay, and jitter so many clients don't retry in step. Honour `Retry-After` when the server sends it.
4. **The final failure is surfaced.** After the last attempt, raise or return the last error. Returning `None`, `nil`, `[]` or `false` hides it.

```python
# Wrong: retries 404s and bugs, never backs off, and hides the final error.
for _ in range(5):
    try:
        return client.get(url).json()
    except Exception:
        time.sleep(1)
return None

# Right
for attempt in range(5):
    try:
        resp = client.get(url, timeout=10)
        if resp.status_code in (429, 502, 503, 504):
            raise TransientError(resp.status_code)
        resp.raise_for_status()
        return resp.json()
    except (TransientError, requests.ConnectionError, requests.Timeout):
        if attempt == 4:
            raise
        time.sleep(min(30, 2 ** attempt) + random.random())
```

Watch for retries stacked at several layers: an SDK that retries 3 times, called by a helper that retries 3 times, inside a queue consumer that redelivers 3 times, is 27 attempts against a struggling service.

## Timeouts

- Every network call on a request or job path needs a timeout, either on the call or on the shared client.
- Defaults that wait forever or a very long time: Python `requests` (none), Go `http.Client{}` and `http.DefaultClient` (none), Java `HttpClient` (no request timeout), browser `fetch` (none), Node `fetch` (five minutes for headers), most database drivers (no statement timeout).
- A timeout should cancel the work, not just stop waiting for it: pass `AbortSignal` in JavaScript, `ctx` in Go, `CancellationToken` in C#; set a statement timeout on the database side.
- The timeout on an inner call should be shorter than the caller's own deadline, or the caller gives up first and the inner work keeps running.

## Partial failure

Multi-step operations fail halfway. Look for the gap between steps and ask what state a failure there leaves.

| Shape | Failure | Fix |
| --- | --- | --- |
| Two database writes | first commits, second fails | one transaction |
| External call, then database write | customer charged, order not saved; a retry charges again | idempotency key on the call, write the intent first, reconcile |
| Database write, then publish an event | row saved, event lost; or event sent, transaction rolled back | transactional outbox: write the event to a table in the same transaction, publish from there |
| Upload file, then write the index | orphaned file, or index pointing at nothing | write the index last, and clean up orphans with a sweep |
| Loop over items with side effects | half the items processed, error raised, no record of which | record per-item status, or make each item idempotent so the whole batch can be retried |

Batch APIs that report per-item failures in a successful response:

- AWS S3 `DeleteObjects`: `Errors` array, HTTP 200.
- DynamoDB `BatchWriteItem`: `UnprocessedItems`.
- Elasticsearch and OpenSearch `_bulk`: top-level `errors: true` and per-item `status`.
- Kafka producers: failures arrive in the send callback or future, not as an exception at `send`.
- `Promise.allSettled` and `asyncio.gather(..., return_exceptions=True)`: the rejected results must be inspected.

## Cleanup order

- Acquire, then immediately arrange the release: `defer`, `finally`, `with`, `using`, try-with-resources, `trap ... EXIT`.
- Release in reverse order of acquisition.
- Cleanup must not throw over the original error. In Java, try-with-resources adds the close failure as a suppressed exception; a manual `finally { close(); }` replaces the original.
- Rollback on failure, commit on success, and make the rollback a no-op after commit (Go `defer tx.Rollback()` is fine: it returns `ErrTxDone` after a commit).
