# JavaScript runtime traps: before and after

## Async callbacks in `forEach`

```js
// Before: returns immediately; rejections are unhandled and nothing waits for the writes.
async function syncAll(contacts) {
  contacts.forEach(async (c) => {
    await crm.upsert(c);
  });
}

// After, one at a time (ordering or rate limits matter):
async function syncAll(contacts) {
  for (const c of contacts) {
    await crm.upsert(c);
  }
}

// After, in parallel (the list is bounded and the API allows it):
async function syncAll(contacts) {
  await Promise.all(contacts.map((c) => crm.upsert(c)));
}
```

`filter` has the same trap: `users.filter(async (u) => await isActive(u))` keeps every user. Resolve first, then filter:

```js
const flags = await Promise.all(users.map((u) => isActive(u)));
const active = users.filter((_, i) => flags[i]);
```

## `return` vs `return await` inside `try`

```js
// Before: a 404 rejection is not caught here; the caller gets the raw error, not null.
async function findUser(id) {
  try {
    return api.get(`/users/${id}`);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

// After
async function findUser(id) {
  try {
    return await api.get(`/users/${id}`);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}
```

Outside `try`/`catch`/`finally`, `return promise` and `return await promise` behave the same apart from the stack trace.

## Lost `this`

```js
class Loader {
  constructor(http) { this.http = http; }
  async load(id) { return this.http.get(`/items/${id}`); }
}

// Before: `load` runs with `this === undefined` and throws "Cannot read properties of undefined".
const items = await Promise.all(ids.map(loader.load));

// After
const items = await Promise.all(ids.map((id) => loader.load(id)));
```

## Stateful `g` regex

```js
// Before: the second call with the same valid code returns false.
const CODE = /^[A-Z0-9]{8}$/g;
export const isCode = (s) => CODE.test(s);

// After: `test` needs no `g`.
const CODE = /^[A-Z0-9]{8}$/;
```

## Shallow copy of defaults

```js
const DEFAULTS = { retries: 3, headers: { "user-agent": "app/1.0" } };

// Before: every client writes into the same `headers` object.
function makeOptions(token) {
  const opts = { ...DEFAULTS };
  opts.headers.authorization = `Bearer ${token}`;
  return opts;
}

// After
function makeOptions(token) {
  return { ...DEFAULTS, headers: { ...DEFAULTS.headers, authorization: `Bearer ${token}` } };
}
```

## Merging untrusted JSON

```js
// Before: `{"__proto__": {"isAdmin": true}}` writes into Object.prototype.
function merge(target, src) {
  for (const key of Object.keys(src)) {
    if (src[key] && typeof src[key] === "object") target[key] = merge(target[key] ?? {}, src[key]);
    else target[key] = src[key];
  }
  return target;
}

// After: skip the keys that reach the prototype, and only copy known fields where possible.
const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);
function merge(target, src) {
  for (const key of Object.keys(src)) {
    if (BLOCKED.has(key)) continue;
    if (src[key] && typeof src[key] === "object") target[key] = merge(Object.hasOwn(target, key) ? target[key] : {}, src[key]);
    else target[key] = src[key];
  }
  return target;
}
```

## Environment flags

```js
// Before: DRY_RUN=false still skips the writes.
if (process.env.DRY_RUN) return;

// After
const dryRun = process.env.DRY_RUN === "true";
if (dryRun) return;
```
