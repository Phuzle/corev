# Schema compatibility: protobuf, OpenAPI / JSON Schema, GraphQL

What breaks existing clients and what doesn't, per schema language. "Backward compatible" here means: clients built against the old schema keep working against the new server, and (for protobuf) old and new binaries can read each other's messages.

The direction matters. For anything the client sends (request bodies, arguments, inputs), making the server stricter breaks clients. For anything the client receives (responses, outputs), making the server looser breaks clients.

Official references:
- Protocol Buffers, updating a message type: https://protobuf.dev/programming-guides/proto3/#updating
- Protocol Buffers best practices: https://protobuf.dev/best-practices/dos-donts/
- Buf breaking-change rules: https://buf.build/docs/breaking/rules/
- OpenAPI Specification: https://spec.openapis.org/oas/latest.html
- GraphQL specification: https://spec.graphql.org/
- GraphQL schema design guidance: https://graphql.org/learn/best-practices/

## Protocol Buffers and gRPC

The wire format identifies fields by number and wire type only. Names matter for generated code and for the JSON mapping (`protojson`, grpc-gateway, Connect with JSON).

| Change | Binary wire | JSON mapping | Generated code | Verdict |
| --- | --- | --- | --- | --- |
| Add a field with a new number | safe | safe | safe | fine |
| Remove a field and `reserved` its number and name | safe (readers see the default) | safe | breaks code that used it | fine with a deprecation step |
| Remove a field without `reserved` | safe today, corrupts later when someone reuses the number | | | finding: add `reserved` |
| Reuse a removed field's number for a new field | silent corruption: old writers' data parsed as the new field | | | critical |
| Change a field's number | old and new can't read each other | | | critical |
| Rename a field, same number and type | safe | breaks (`json_name` changes) | breaks source | fine for binary-only APIs; breaking with JSON clients |
| `int32` / `uint32` / `int64` / `uint64` / `bool` swapped | same wire type, but values truncate or change sign | | breaks | finding unless values are known to fit |
| `sint32` / `sint64` to or from `int32` / `int64` | different encoding (zigzag) | | | breaks |
| `string` to or from `bytes` | safe only if all bytes are valid UTF-8 | breaks (bytes are base64 in JSON) | breaks | finding |
| Embedded message to or from `bytes` | safe if the bytes are that message's encoding | breaks | breaks | rarely intended |
| `enum` to or from `int32` | safe | breaks (enums are names in JSON) | breaks | finding for JSON clients |
| Singular to or from `repeated` | for strings, bytes and messages a singular reader keeps the last element; packed numeric fields don't mix with singular | breaks | breaks | finding |
| Move an existing field into a new `oneof` with no other members | safe | safe | breaks source | usually fine |
| Move a field into an existing `oneof`, or split a `oneof` | setting one member clears others: data loss | | | finding |
| Add `optional` to a proto3 scalar | safe | safe | adds presence methods | fine |
| Change a proto2 default value | readers disagree on unset fields | | | finding |
| Add an enum value | safe on the wire | old clients see an unknown name | exhaustive switches in some languages break | fine if clients handle unknowns |
| Remove an enum value | old data with that number becomes unknown | breaks JSON parsing of old data | | `reserved` it, keep it deprecated instead |
| Enum without a zero value named `*_UNSPECIFIED` | unset reads as the first declared value | | | finding for new enums |
| Rename the package, service or RPC method | the gRPC path `/<package>.<Service>/<Method>` changes: every call fails `UNIMPLEMENTED` | | | critical for deployed clients |
| Change an RPC's request or response message type | breaks unless the new type is wire-compatible | | breaks | finding |
| Make a unary RPC streaming or the reverse | breaks | | breaks | critical |

Review cues:
- Look at the field numbers in the diff, not just the names: `- string legacy_id = 3;` and `+ int64 owner_id = 3;` in the same hunk is a reuse.
- `reserved 3, 7 to 9;` and `reserved "legacy_id";` are separate statements; both matter (the name for JSON and text format).
- Go's generated code makes every proto3 scalar field a plain value, so "is it set?" is unanswerable without `optional` or wrapper types (`google.protobuf.Int64Value`).
- A `buf.yaml` with a `breaking` section, or a `buf breaking` CI step, means the repo already checks some of this; still review numbers and semantics by eye.

### Thrift and Avro, briefly

- Thrift is like protobuf: field ids are the contract; never reuse or change them; `required` fields can never be removed safely, so new fields should be `optional`.
- Avro resolves by field name with the writer's and reader's schemas: new fields need a `default` for old data to be readable, removed fields need a default in the old reader, and renames need `aliases`. Check the registry's compatibility mode (`BACKWARD`, `FORWARD`, `FULL`) the topic uses.

## OpenAPI and JSON Schema

| Change | Request (client sends) | Response (client reads) |
| --- | --- | --- |
| Add an optional property | safe | safe, unless clients reject unknown properties |
| Add a required property | breaks | safe |
| Remove a property | breaks if `additionalProperties: false`; otherwise the server ignores it, which may still change behaviour | breaks |
| Optional to required | breaks | safe |
| Required to optional | safe | breaks |
| Add `nullable: true` / `type: [x, "null"]` | safe | breaks |
| Remove nullability | breaks | safe |
| Change `type` or `format` | breaks | breaks |
| Add an enum value | safe | risky: clients with closed enums fail |
| Remove an enum value | breaks | safe |
| Tighten `maxLength`, `maximum`, `pattern`, `minItems` | breaks | safe |
| Loosen those limits | safe | can break clients that relied on them (buffer sizes, UI) |
| Change `default` | changes behaviour for clients omitting the field | |
| Change a `oneOf` / `discriminator` mapping | breaks | breaks |

Paths, parameters and operations:
- Renaming or removing a path or method, changing a path parameter's name in a way that changes the URL template, or moving a parameter between query, header and path: breaking.
- Adding a required query parameter or header: breaking. Adding an optional one: safe.
- Adding or tightening a security requirement on an operation: breaking for callers without the new scope.
- Removing a documented success status or changing it: breaking. Adding a new error status: usually safe.
- Changing `operationId`: breaks generated SDK method names.

Drift checks between code and spec:
- Every field the handler returns is in the response schema and vice versa; `required` matches what is always present.
- Status codes in the spec match the ones the handler sends, including `201` vs `200` and `204` with no body.
- Request validation in code matches the spec's constraints (a spec `maxLength: 100` with no server check, or a server limit the spec doesn't mention).
- Generated artifacts (`openapi.gen.ts`, clients under `sdk/`) are regenerated in the same PR when the spec changes, if the repo commits them.

Tools that automate this: `oasdiff` (https://github.com/oasdiff/oasdiff), `openapi-diff`. Their presence in CI doesn't replace reading the semantics (a changed default or unit is invisible to them).

## GraphQL

Output types (what clients select):

| Change | Verdict |
| --- | --- |
| Add a field to a type | safe |
| Remove or rename a field | breaking: deprecate with `@deprecated(reason: "...")`, track usage, remove later |
| Non-null (`String!`) to nullable (`String`) | breaking: clients assumed a value |
| Nullable to non-null | safe for clients, but any resolver error now nulls the parent |
| Change a field's type | breaking |
| Add a value to an enum used in output | risky: clients with exhaustive handling fail |
| Add a member to a union, or a new implementation of an interface | risky: clients that switch on `__typename` without a default |
| Add a required argument to a field | breaking |
| Add an optional argument | safe |

Input types and arguments (what clients send):

| Change | Verdict |
| --- | --- |
| Add an optional input field or argument (nullable or with a default) | safe |
| Add a required input field or argument (non-null, no default) | breaking |
| Nullable to non-null | breaking |
| Non-null to nullable | safe |
| Remove an input field, argument or enum value | breaking |
| Change a default value | behaviour change for clients omitting it |

Other GraphQL review cues:
- List fields without pagination arguments on types that can grow (`user.orders: [Order!]!`). Use a connection with a capped `first`.
- Errors: a stable `extensions.code` on errors, or result unions (`CreateOrderResult = Order | ValidationError`) when the schema already uses them. Mixing both for the same kind of failure confuses clients.
- Mutations named and shaped consistently with the rest of the schema (`createX(input: CreateXInput!): CreateXPayload!`).
- Federation: changing `@key` fields or removing a field another subgraph `@requires` breaks the supergraph composition.
- Tools: `graphql-inspector diff`, Apollo `rover graph check` / `subgraph check`.
