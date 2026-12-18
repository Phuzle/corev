# HTTP API contracts: statuses, errors, pagination, idempotency, versioning

Practical defaults for reviewing HTTP endpoints. When the API already follows a different but consistent convention, the convention wins; report only departures from it and changes that break clients. Primary sources: HTTP Semantics (RFC 9110, https://www.rfc-editor.org/rfc/rfc9110), Problem Details (RFC 9457, https://www.rfc-editor.org/rfc/rfc9457).

## Status codes by outcome

| Outcome | Status | Notes |
| --- | --- | --- |
| Read succeeded | `200` | |
| Created a resource | `201` | `Location` header pointing at it; body is usually the resource |
| Accepted work that finishes later | `202` | `Location` of a status resource the client can poll |
| Succeeded, nothing to return | `204` | No body at all; clients that parse JSON on `204` fail |
| Malformed request (bad JSON, wrong type) | `400` | |
| Well-formed but invalid input | `400` or `422` | Pick one per API and keep it |
| No or bad credentials | `401` | Send `WWW-Authenticate` for standard schemes |
| Authenticated but not allowed | `403` | Or `404` when existence itself is secret |
| Resource not found | `404` | |
| Method not supported on the path | `405` | `Allow` header |
| Conflict with current state (duplicate, version clash, idempotency key reused with a different body) | `409` | |
| Resource deliberately removed | `410` | Useful for retired API versions |
| Precondition failed (`If-Match` mismatch) | `412` | |
| Precondition required (update without `If-Match` where the API demands it) | `428` | |
| Body too large | `413` | |
| Unsupported `Content-Type` | `415` | |
| Rate limited | `429` | `Retry-After` header |
| Bug or unexpected failure | `500` | Never for input the client could fix |
| Upstream dependency failed | `502` / `504` | |
| Temporarily unavailable (maintenance, overload) | `503` | `Retry-After` when known |

Review cues:
- A handler that catches every exception and returns `500` hides client errors; one that returns `200` on failure breaks retries, monitoring and caches.
- Changing the status for an existing outcome (`200` to `201`, `404` to `403`, `200` to `204`) is a contract change: clients branch on it.
- Framework slips: Express `res.status(201)` without `.json()` / `.end()` never responds; Hono `c.json(body)` defaults to `200`; FastAPI needs `status_code=201` on the decorator; Spring `@ResponseStatus` on a method is overridden by the status of a returned `ResponseEntity`; Rails `render json:` defaults to `200` even inside an error branch; Go writes `200` implicitly on the first `Write`, so `WriteHeader` after `Write` is ignored.

## Error bodies

A good error body has:
- a stable, documented, machine-readable code (`"invalid_email"`, `"card_declined"`) that clients branch on, separate from the human message;
- a human-readable message that can change freely;
- field-level details for validation (`[{ "field": "email", "code": "invalid_format" }]`);
- a request or trace id for support.

RFC 9457 `application/problem+json` (`type`, `title`, `status`, `detail`, `instance`, plus extension members) is a good default for new APIs. Whatever the shape, the API uses one shape everywhere, including errors from middleware (auth, rate limiting, body parsing), which often return a framework default instead.

Breaking changes in errors: renaming or removing a code clients branch on, changing the shape, moving errors from the body into headers. Adding a new code is usually safe if clients treat unknown codes generically.

## Pagination

Offset (`?offset=40&limit=20`):
- Simple and allows jumping to page N.
- Skips or repeats rows when data changes between requests; deep offsets get slow because the database still walks the skipped rows.
- Fine for small, stable, admin-style lists.

Cursor or keyset (`?after=<cursor>&limit=20`):
- The cursor encodes the last row's sort values (and the id as a tie-breaker). The next page is `WHERE (sort_col, id) > (:v, :id) ORDER BY sort_col, id LIMIT :n`; flip the comparison and order for descending.
- Needs an index matching the sort columns.
- Make cursors opaque (base64 of a small JSON or a signed token) so clients don't parse them, and include the filter and sort in them, or reject a cursor reused with different parameters.

Rules for any list endpoint:
- A default limit and a maximum enforced on the server. Clamp or reject values above it; document which.
- A deterministic order with a unique final key.
- A clear "next" signal: `next_cursor` (null at the end), `has_more`, or a `Link: <...>; rel="next"` header (RFC 8288).
- Totals are optional and expensive; if offered, consider making them opt-in or approximate.
- Changing a list from unpaginated to paginated, changing the default page size, or changing the default order are all breaking.

GraphQL connections (Relay style) follow the same rules: `first` / `after` with a maximum on `first`, `pageInfo { hasNextPage endCursor }`.

## Idempotency keys

When a create or action endpoint has side effects that must not happen twice (payments, transfers, orders, sending email or SMS, provisioning), clients send a unique key per logical operation, usually in an `Idempotency-Key` header (IETF draft: https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/).

A correct server:
1. Scopes the key to the caller (account or API key) and the endpoint.
2. Records the key, a hash of the request body, and a "processing" state in the same transaction as, or before, the side effect, using a unique constraint so two concurrent requests can't both proceed.
3. On a repeat with the same body: returns the stored status and body of the first response. While the first is still processing: `409` (or wait).
4. On a repeat with a different body: rejects it (`409` or `422`).
5. Keeps keys for longer than clients retry (24 hours is common).
6. Doesn't store a response for failures that should be retried (for example a `503` before any side effect happened).

Review cues: the key checked with a read-then-insert race; the record written after calling the payment provider; the key passed through to the provider (most payment APIs accept one) missing; keys global across tenants.

Other idempotency checks:
- `PUT` replaces state and must be safe to repeat; `PATCH` with increments (`{"op": "add", "value": 1}`) is not.
- `DELETE` is idempotent in effect even if the second call returns `404`.
- `GET` and `HEAD` never change state (crawlers, prefetchers and link previewers will call them).
- Webhook senders retry; receivers de-duplicate by the event id they're given.

## Concurrency control

Updates that read-modify-write a resource lose changes when two clients edit at once. Offer `ETag` on reads and accept `If-Match` on writes, returning `412` on mismatch (or a `version` field compared in the `UPDATE ... WHERE version = :v`). Flag new update endpoints on collaboratively edited resources that ignore this when the rest of the API supports it.

## Long-running operations

Return `202 Accepted` with a `Location` to an operation resource (`/operations/{id}`) that reports `pending`, `succeeded` with a link to the result, or `failed` with an error body. Turning a synchronous endpoint into this pattern is a breaking change for existing callers.

## Versioning and deprecation

- Version where the API already does: path (`/v2/`), a header, a media type, or a dated version header. Mixing schemes in one API is a finding.
- In-place changes are fine when additive. Anything in the breaking list (removed or renamed fields, type changes, stricter requests, looser responses, changed defaults or statuses) needs a new version or an opt-in.
- Deprecate before removing: mark it in the spec, send `Deprecation` (RFC 9745) and `Sunset` (RFC 8594) headers on the old endpoint, log or meter remaining callers, and remove after the announced date.
- A retired endpoint returns `410 Gone` with an error body pointing at the replacement, not a generic `404`.

## Rate limits

`429` with `Retry-After`. If the API publishes quota headers, use the same names everywhere (`RateLimit-*` per the IETF draft, or the `X-RateLimit-*` names already in use). New expensive endpoints (exports, search, bulk) usually need their own lower limit.

## Representation details

- Timestamps: ISO 8601 / RFC 3339 in UTC with an explicit `Z` or offset, unless the API already uses something else consistently.
- Money: integer minor units plus a currency code, or a decimal string. Never a binary float.
- 64-bit integers: strings in JSON, because JavaScript numbers are exact only up to 2^53.
- Enums: lower-case strings, documented as open or closed.
- Booleans: positive names (`enabled`, not `disabled`); consider a status enum if a third state is likely.
- Empty collections: `[]`, not `null` or a missing key, unless the API distinguishes "not loaded".
