---
name: api-design
description: Checks changes to HTTP, gRPC and GraphQL interfaces for breaking changes, versioning, pagination, idempotency keys, error shapes, status codes, nullability, consistent naming, and drift between code and OpenAPI or proto files.
kind: review
paths: ["**/api/**", "**/routes/**", "**/routers/**", "**/controllers/**", "**/handlers/**", "**/resolvers/**", "*[cC]ontroller.*", "*[hH]andler.*", "*_handler.*", "*[rR]esolver.*", "{route,routes,router,urls,views,viewsets,serializers,schemas}.*", "*.{proto,thrift,graphql,graphqls,gql}", "{openapi,swagger}*.{yaml,yml,json}"]
agents: [api, correctness]
default: auto
version: 1
---
An API is a promise to code you can't see: mobile apps that update months late, partner integrations, generated SDKs, services deployed on their own schedule. First find who consumes the changed interface. A public or versioned surface (`/v1/`, a published proto package, a schema with outside clients) gets the full bar; an internal endpoint whose every caller is updated in the same PR does not.

## What to look for

1. **Breaking changes to an existing contract.**
   - Removing or renaming a response field, endpoint, query parameter, header, enum value, RPC method, GraphQL field or argument.
   - Changing a type or shape: number to string, object to array, scalar to object, one value to a list, seconds to milliseconds, cents to decimal, a different timestamp format.
   - Requests getting stricter: a new required field, an optional one made required, tighter validation (length, pattern, a narrower enum) on values clients already send.
   - Responses getting looser: a field that was always present now omitted or `null`, a non-null GraphQL output made nullable.
   - Same shape, new behaviour: a different default sort, page size or filter (archived items now included), a different status for the same outcome, an operation that now returns `202` where clients expected the result.
   - A new enum value in a response that clients switch on exhaustively (generated Swift, Kotlin and TypeScript clients often fail to decode unknown values), unless the API documents the set as open.

```diff
 type Order {
-  total: Money!
+  total: Money        # every client that assumed non-null now has to handle null
 }
```

2. **Versioning and deprecation.**
   - A breaking change made in place on a versioned API instead of in a new version (`/v2`, proto package `orders.v2`, a new GraphQL field) or behind an opt-in.
   - Removal with no deprecation step: mark first (`deprecated: true` in OpenAPI, `[deprecated = true]` in proto, `@deprecated(reason: ...)` in GraphQL, `Deprecation` and `Sunset` headers), remove later.
   - Shared code changed for v2 that also changes v1 responses.

3. **Status codes and error shapes.**
   - Errors sent with `200` and an `{ "error": ... }` body; validation failures as `500`; an escaped exception turning "not found" into `500`.
   - Codes that don't fit the outcome: `201` plus `Location` for creates, `202` for accepted async work, `204` with no body, `400` or `422` for bad input (whichever the API already uses), `401` for missing credentials vs `403` for not allowed, `409` for conflicts, `412` for a failed `If-Match`, `429` with `Retry-After`.
   - An error body unlike the rest of the API: `{ message }` here, `{ error: { code, message } }` or `application/problem+json` everywhere else. Clients need a stable machine-readable `code`.
   - gRPC: client mistakes reported as `UNKNOWN` or `INTERNAL` instead of `INVALID_ARGUMENT`, `NOT_FOUND`, `ALREADY_EXISTS`, `FAILED_PRECONDITION`, `PERMISSION_DENIED`. GraphQL: errors without `extensions.code`, or thrown where the schema uses result unions.

```go
// before: a 200, so clients and retry logic treat the failure as success
json.NewEncoder(w).Encode(map[string]string{"error": "invalid email"})
// after: the status and error shape the rest of the API uses
writeError(w, http.StatusUnprocessableEntity, "invalid_email", "email is not valid")
```

4. **Pagination.**
   - A new list endpoint or field that returns every row, or takes `limit` from the client with no maximum.
   - Offset pagination over large or fast-changing data, where rows skip or repeat as others are inserted. Prefer cursors; keep offsets for small, stable sets.
   - A sort key that isn't unique (`ORDER BY created_at` alone): ties reorder between pages. Add a unique tie-breaker (`created_at, id`) and build the cursor from both.
   - Cursors that expose internals clients will start parsing, or that aren't tied to the filter and sort they came from.
   - No way to get the next page (`next_cursor`, `has_more`, a `Link` header), or a total that runs `COUNT(*)` over the whole table on every call.
   - Paginating a list that wasn't paginated before is a breaking change: old clients silently see only page one.

```sql
SELECT * FROM events WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC LIMIT $3
```

5. **Idempotency and retries.**
   - `POST` endpoints that charge money, send messages, create orders or call third parties with no idempotency key, when clients, proxies or queue consumers retry on timeout.
   - Keys handled wrong: saved after the side effect instead of atomically with it; not scoped to the caller and endpoint; not compared with the body (same key, different payload should be rejected); expiring before clients stop retrying.
   - `PUT` or `DELETE` that aren't idempotent (`PUT` that increments, `DELETE` of "the latest"); `GET` with side effects.
   - Webhook and event consumers that don't de-duplicate by event id.

6. **Nullability and optionality.**
   - `null`, absent and empty meaning the same thing in one place and different things in another, or a field switching between them.
   - Go `omitempty` on values where zero is meaningful: `"count": 0`, `"enabled": false`, `"price": 0` vanish from the JSON. Use a pointer or drop `omitempty`.
   - proto3 scalars can't tell unset from zero; use `optional` or a wrapper when `0`, `""` or `false` is a real value.
   - TypeScript types, Pydantic models or OpenAPI `required` lists that disagree with what the code can actually return.
   - int64 ids and amounts sent as JSON numbers: JavaScript loses precision above 2^53. Send them as strings, as proto3 JSON does.

7. **Naming and consistency.** Compare with the rest of this API, not with your taste.
   - Casing unlike sibling fields (`createdAt` beside `updated_at`), plural vs singular collections, verbs in REST paths (`/getUser`), the same id spelled differently across resources (`userId`, `user_id`, `uid`).
   - Times in another format or zone than the rest (ISO 8601 UTC vs epoch seconds); durations and sizes with no unit in the name (`timeout` vs `timeout_ms`); money as floats.

8. **Drift between code and the published contract.**
   - A handler changed without its OpenAPI, proto, GraphQL schema, generated client, SDK types or API docs, or the spec changed without the handler.
   - A spec that names another status, type or required set than the code returns; examples that no longer validate.
   - Hand edits to generated code (`*.pb.go`, `*_pb2.py`, `*.gen.ts`), which the next generation overwrites.

9. **Protocol Buffers and gRPC.** Field numbers are the wire contract.
   - Reusing or renumbering a field number, or changing a field to an incompatible type: old and new binaries misread each other's data without an error.
   - Removing a field without `reserved` for both its number and its name.
   - A new enum without a zero `*_UNSPECIFIED` value: unset fields decode as the first real value.
   - Moving fields into or out of a `oneof`, toggling `repeated`, renaming the package, service or method. See [schema compatibility](references/schema-compat.md).

## How to report

Use category `bug` for contract breaks, wrong status codes and nullability, `reliability` for idempotency and pagination, `docs` for spec drift, `maintainability` for naming and consistency. Say who breaks and how: the client, the request it sends or the field it reads, and what happens after deploy.

- **critical**: breaks clients in production with no version path, or corrupts data. Removing or renaming a field or endpoint on a public, partner or mobile API; reusing a proto field number; a payment or order `POST` that clients already retry, with no idempotency, so one timeout charges twice.
- **major**: a break with few consumers, or a new contract that will be hard to change once shipped. An unbounded list endpoint; paging on a non-unique sort; `200` for errors or `500` for bad input; an optional request field made required; spec and code disagreeing on a field clients use; `omitempty` dropping a meaningful zero.
- **minor**: inconsistency that costs clients effort. An error shape unlike the rest, a missing `Location` header, int64 ids as JSON numbers in a new endpoint, a removal without a deprecation notice on an internal API.
- **nit**: naming that departs from a written convention without breaking anything. Skip it when the repo has no convention.

Good finding:

> **critical** · `accounts/serializers.py:12` · Renaming `user_name` breaks v1 clients
> `AccountSerializer` backs `GET /api/v1/accounts/{id}`, and this renames `user_name` to `username` in place. Clients built against v1, including anything generated from `openapi.yaml` (which still lists `user_name` as required), read the old key: after deploy they get `undefined`, and strict decoders fail on the whole response. Keep `user_name` in v1 as a read-only alias of `username`, mark it `deprecated: true` in `openapi.yaml`, and drop it in v2.

Good suggestion (anchored on the `Meta` block, which it replaces with the alias plus the field list; the model field is now `username`):

```python
    user_name = serializers.CharField(source="username", read_only=True)  # deprecated v1 alias, remove in v2

    class Meta:
        model = Account
        fields = ["id", "username", "user_name", "email", "created_at"]
```

## Not a finding

- Additive changes: a new optional request field, a new response field, a new endpoint or RPC. Clients ignore unknown fields unless the repo shows strict decoding (`additionalProperties: false` on response schemas used by generated clients, `DisallowUnknownFields` in a client).
- Breaking an internal API whose every caller lives in this repo and is updated in the same PR (search for callers first), an endpoint added earlier in the same PR, or one marked experimental or unreleased.
- Renaming a proto field while keeping its number and type. The binary format is unchanged; only JSON transcoding clients (grpc-gateway, `protojson`) see names.
- `404` instead of `403` for resources the caller may not see. It deliberately hides that they exist.
- `DELETE` returning `404` on a repeat call. The server state is still idempotent.
- A `POST` without an idempotency key for operations that are naturally idempotent (upsert by a natural key, set a state) or harmless to repeat.
- Offset pagination on small, bounded lists (a user's API keys, admin settings).
- Status-code and naming choices the API applies consistently (`422` vs `400`, `200` vs `204` for `DELETE`, camelCase vs snake_case).
- Generated files (`*.pb.go`, `*_pb2.py`, `*.gen.ts`): review the source schema instead.

## References

- [HTTP contracts](references/http-contracts.md): status codes, error bodies, pagination, idempotency keys, versioning and deprecation headers.
- [Schema compatibility](references/schema-compat.md): which changes break clients in protobuf, OpenAPI and JSON Schema, and GraphQL.
