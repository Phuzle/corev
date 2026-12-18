---
name: lang-javascript
description: JavaScript runtime traps shared by JS and TS, such as unawaited async callbacks and floating promises, coercion and NaN, number precision, lost `this`, shallow copies, in-place sort, stateful regexes, env strings, stream and emitter errors, ESM/CJS interop and prototype pollution.
kind: language
languages: [javascript, typescript]
default: auto
version: 1
---
Assume ESLint and `tsc` already ran: look for runtime behaviour they accept. The type system and React belong to `lang-typescript`. Before version- or module-dependent claims, check `engines.node` and `"type"` in `package.json` (and `module` in `tsconfig.json`).

## What to look for

1. **Promises nobody waits for.**
   - `items.forEach(async (x) => { await save(x) })`: `forEach` drops the returned promises, so the caller continues before any save finishes and a rejection is unhandled. Use `for...of` with `await`, or `await Promise.all(items.map(...))`.
   - `items.map(async ...)` with no `Promise.all` gives an array of promises; `items.filter(async ...)` keeps every item because a promise is truthy; `if (isAllowed(user))` on an async function is always true.
   - Floating promises: an async call with no `await`, `return` or `.catch`. Since Node 15 an unhandled rejection exits the process. Express 4 doesn't catch a rejected async handler (Express 5 passes it to `next`).
   - `try { return fetchUser(id) } catch (e) { ... }` in an async function: without `return await`, a rejection skips the `catch`, and `finally` runs before the promise settles.
   - `new Promise(async (resolve, reject) => { ... })`: a throw inside the async executor never rejects the outer promise, which hangs.
   - `Promise.all` rejects on the first failure while the other tasks keep running and their results are lost. Use `Promise.allSettled` when every task must finish (cleanup, per-item reporting) or partial success is valid.
2. **Coercion and equality.**
   - `==` and `!=` coerce: `"" == 0`, `"0" == false` and `[] == false` are all true. `x == null` (null or undefined) is the one common intentional use.
   - `x === NaN` is always false: use `Number.isNaN`. Global `isNaN("abc")` is true because it coerces. `Number("")` and `Number(null)` are `0`; `parseFloat("12px")` is `12`.
   - `typeof x === "object"` admits `null` and arrays.
   - `parseInt(s)` without a radix parses `"0x1f"` as hex: pass `10`. `parseInt` on a number goes through its string form: `parseInt(0.0000005)` is `5`. `["1", "2", "3"].map(parseInt)` is `[1, NaN, NaN]` (the index becomes the radix).
   - `opts.limit || 50` replaces a valid `0`, `name || "Guest"` replaces `""`, `flags.enabled || true` is always true. Use `??` when `0`, `""` or `false` are valid.
3. **Numbers.**
   - `0.1 + 0.2 !== 0.3`; `(1.005).toFixed(2)` is `"1.00"`. Money belongs in integer minor units or a decimal library (the i18n skill owns money).
   - Integers above `Number.MAX_SAFE_INTEGER` (2^53 - 1) lose digits: `JSON.parse('{"id": 9007199254740993}').id` is `9007199254740992`. 64-bit ids (snowflake ids, database `BIGINT` columns a driver parses as numbers) must stay strings or `BigInt`.
   - `BigInt` doesn't mix: `1n + 1` throws `TypeError`, and `JSON.stringify` throws "Do not know how to serialize a BigInt".
   - Bitwise operators truncate to 32-bit signed: `x | 0`, `~~x`, `x >> 0` corrupt values above 2^31 - 1 (millisecond timestamps, file sizes).
4. **`this` and scope.**
   - A method passed as a callback loses `this`: `ids.map(this.load)`, `setTimeout(poller.tick, 1000)`, `emitter.on("data", this.onData)`, `.then(service.save)`. Use an arrow wrapper, `.bind(this)`, or an arrow class field.
   - `var` is function-scoped and hoisted: callbacks created in `for (var i ...)` all see the last `i`, and a `var` read before its assignment is `undefined` instead of a `ReferenceError`.
5. **Arrays, copies and serialization.**
   - `arr.sort()` with no comparator compares strings: `[10, 9, 1].sort()` is `[1, 10, 9]`. It also sorts in place, so sorting a prop, a cached array or state mutates the caller's data. Use `(a, b) => a - b` and `toSorted()` (Node 20+) or `[...arr].sort(...)`. `reverse()` and `splice()` mutate too.
   - `Array(n).fill({})` or `fill([])` puts one shared object in every slot: use `Array.from({ length: n }, () => ({}))`.
   - `{ ...obj }`, `Object.assign({}, obj)` and `[...arr]` copy one level: nested objects are still shared, so `copy.settings.theme = "dark"` changes the original (defaults objects, cached config). Use `structuredClone` (Node 17+) for plain data.
   - `JSON.stringify` drops `undefined` properties and functions, turns `undefined` in arrays and `NaN`/`Infinity` into `null`: a PATCH body `{ nickname: undefined }` meant to clear a field sends `{}`. After a JSON round trip (`JSON.parse(JSON.stringify(x))`, a cache, `localStorage`, an API) a `Date` is a string, and `row.createdAt.getTime()` throws.
   - `for...in` on an array iterates string keys, including inherited enumerable ones: use `for...of`.
   - `new Date(2024, 1, 1)` is 1 February: months are 0-indexed (time zones and formatting belong to the i18n skill).
6. **Regexes.** A regex with `g` or `y` keeps `lastIndex` between calls: a shared `const RE = /^\d+$/g` makes `RE.test(s)` alternate true and false on repeated calls. Drop the flag for `test`, or reset `lastIndex`. `s.replace("a", "b")` replaces only the first match; use `replaceAll` or a `g` regex.
7. **Node runtime.**
   - An `EventEmitter` that emits `'error'` with no listener throws and crashes the process: sockets, streams, child processes, `pg.Pool` (idle client errors), Redis clients.
   - `src.pipe(dest)` doesn't forward errors or destroy the other streams: a failed read leaves the write stream open and the request hanging. Use `pipeline` from `node:stream/promises`.
   - `process.env` values are strings or `undefined`: `if (process.env.DRY_RUN)` is true for `"false"` and `"0"`, and `process.env.PORT + 1` concatenates. Compare explicitly (`=== "true"`) and parse numbers.
   - `setTimeout` and `setInterval` delays above 2^31 - 1 ms (about 24.8 days) are set to 1 ms: Node prints `TimeoutOverflowWarning` and the callback fires at once.
8. **Modules.**
   - In ESM (`"type": "module"`, `.mjs`) there is no `__dirname`, `__filename` or `require`: use `import.meta.dirname` (Node 20.11+), `fileURLToPath(import.meta.url)`, `createRequire`.
   - Named imports from a CommonJS package work only when Node can detect them statically ("Named export 'x' not found"): import the default and destructure. `require()` of an ESM-only package throws `ERR_REQUIRE_ESM` before Node 20.19 / 22.12.
   - Node ESM (without a bundler) needs file extensions in relative imports: `import "./util"` fails, `"./util.js"` works.
9. **Prototype pollution and own keys.**
   - A recursive merge, `set(obj, path, value)` or `obj[a][b] = v` over parsed JSON without skipping `__proto__`, `constructor` and `prototype`: `{"__proto__": {"isAdmin": true}}` sets `isAdmin` on every object. (The security skill covers the attack; flag the helper.)
   - `key in obj` and `obj[key]` see inherited properties: `"constructor" in counts` is true for `{}`. For dictionaries keyed by user input use `Map`, `Object.create(null)` or `Object.hasOwn` (Node 16.9+).

## How to report

- **critical**: crashes or corrupts on a common path: a floating promise or async `forEach` whose rejection exits a Node 15+ server, `'error'` emitted with no listener on a socket or stream, prototype pollution from request JSON, 64-bit ids rounded and then used for writes.
- **major**: wrong results with realistic input: work not awaited before the response or job completion, `|| default` erasing a valid `0`, numeric `sort()` without a comparator, a shared nested object mutated through a shallow copy, `"false"` env flag treated as true, a `g` regex reused with `test`, `pipe` without error handling, `return` without `await` inside `try`.
- **minor**: correct today but fragile: `parseInt` without radix on digits-only input, `==` between values of the same known type, `for...in` on an array nobody extends, `Promise.all` where `allSettled` would report better.
- **nit**: `==` vs `===` purely for consistency, `var` in old code that doesn't depend on it. Usually skip.

Good finding:

> **major** · `src/jobs/syncContacts.js:31`: `contacts.forEach(async (c) => { await crm.upsert(c) })` doesn't wait for the upserts. `syncAll` resolves at once, the job is marked done while requests are still in flight, and a rejected `upsert` is an unhandled rejection that stops the worker on Node 15+. Use `for (const c of contacts) await crm.upsert(c)`, or `await Promise.all(contacts.map((c) => crm.upsert(c)))` if the CRM's rate limit allows parallel calls.

Good suggestion (errors from any stage reject, and every stream is destroyed):

```js
import { pipeline } from "node:stream/promises";

await pipeline(fs.createReadStream(src), zlib.createGzip(), fs.createWriteStream(dest));
```

## Not a finding

- `x == null` to test for both `null` and `undefined`.
- `||` defaults where `0`, `""` and `false` aren't valid values (a required name, an object, an array).
- Fire-and-forget calls written as `void task().catch(log)`, or with a comment saying so; `main().catch(...)` at the top level.
- `sort()` with no comparator on strings where code-unit order is fine (ids, keys), or on an array just built by `map`, `filter` or a spread.
- Shallow copies of flat objects, or of state whose nested objects are replaced rather than mutated.
- `__dirname` in CommonJS, including TypeScript compiled with `"module": "commonjs"`; extensionless imports under a bundler or `moduleResolution: "bundler"`.
- Sequential `await` in `for...of` when order matters or a rate limit applies; `Promise.all` where one failure should fail the whole operation.
- Floating-point maths for display-only or approximate values (chart percentages, animation progress).
- `for...in` over plain objects built in the same file; `var` in legacy files that already use it everywhere and don't capture it in closures.

## References

- [references/examples.md](references/examples.md): before/after code for async loops, `return await`, lost `this`, stateful regexes, shallow copies and safe merges.
