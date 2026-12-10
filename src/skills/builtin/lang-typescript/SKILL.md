---
name: lang-typescript
description: TypeScript type-system holes and React pitfalls, such as `any` leaks, unchecked casts and `!`, unvalidated JSON typed as `T`, missing exhaustiveness checks, enum quirks, hook rules, stale closures and effect cleanup, state mutation, hydration mismatches and Server Component boundaries.
kind: language
languages: [typescript, javascript]
default: auto
version: 1
---
Assume `tsc --noEmit` and ESLint (with `react-hooks`) pass: look for places where the types promise something the runtime doesn't deliver. Runtime semantics shared with plain JavaScript belong to `lang-javascript`. In `.js`/`.jsx` files only the React items apply. Read `tsconfig.json` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `isolatedModules`, `verbatimModuleSyntax`) and the React / Next.js versions before flag- or version-dependent claims.

## What to look for

1. **Types that lie about runtime data.**
   - `JSON.parse(text) as Order`, `(await res.json()) as User`, `const body: CreateReq = req.body`, `localStorage` or `postMessage` data typed by assertion: nothing checks the shape, so a missing field turns into `undefined` deep inside code the compiler thinks is safe. `res.json()` returns `Promise<any>`. Validate at the boundary with zod (`Schema.parse`), valibot, or a real type guard.
   - `as` and `as unknown as T` casts: each is an unchecked claim. Check the ones that narrow a union, cast `event.target`, or build a value (`{} as Config` compiles with every required field missing; annotate or use `satisfies` instead).
   - Non-null `!` on values that really can be missing: `map.get(req.params.id)!`, `users.find(...)!`, `ref.current!` read during render, a nullable relation after an `await`.
   - `any` leaking through returns and parameters (`JSON.parse`, untyped packages, `Function`, `catch (e: any)`) switches off checking downstream. Prefer `unknown` and narrow. `catch (e)` is `unknown` under `strict` (TS 4.4+), so `e.message` needs an `instanceof Error` check.
   - Type guards that don't check what they claim: `(x: unknown): x is User => typeof x === "object"`.
   - `readonly` is compile-time only: `(props.items as Item[]).push(x)` or `.sort()` mutates the caller's array.
2. **Indexing and keys.**
   - Without `noUncheckedIndexedAccess`, `rows[0]`, `arr[i]` and `record[key]` are typed as present: `rows[0].id` crashes on an empty result, `PLANS[plan].price` on an unknown plan name. Check for `undefined`, or use `.at()` (typed `T | undefined`).
   - `Object.keys(obj)` returns `string[]` because objects can carry extra keys at runtime; `(Object.keys(obj) as (keyof T)[])` then indexing another object with them lets unexpected keys through.
3. **Exhaustiveness.** A `switch` or `if` chain over a discriminated union with a silent `default` (or no `default` in a function returning `void`) keeps compiling when a member is added, and the new case falls through. End with `default: { const unhandled: never = event; throw new Error(...) }` or `event satisfies never` (TS 4.9+). `Record<Status, T>` maps are exhaustive by construction; `Partial<Record<...>>` is not.
4. **Enums and module flags.**
   - Numeric enums accept any `number` from an API or database without a check, and `Object.values(NumericEnum)` returns names and numbers mixed (`["Draft", "Sent", 0, 1]`). Inserting a member above others shifts the values already stored. Prefer string enums, string-literal unions or `as const` objects.
   - `const enum` with `isolatedModules` (Vite, esbuild, SWC, Babel): referencing an ambient `const enum` is an error, and a library that exports one breaks consumers who compile per file.
   - Type-only imports: under `verbatimModuleSyntax`, `import { type User } from "./db"` still loads `./db` at runtime (only `import type { User }` is erased), which can pull a server module into a client bundle or create an import cycle. Re-exporting a type needs `export type` under `isolatedModules`.
5. **Suppressions.** `// @ts-ignore` hides every error on the next line forever; `// @ts-expect-error` fails once the error is gone. A new `@ts-ignore` or `@ts-nocheck` over a real type error is a finding; so is `eslint-disable-next-line react-hooks/exhaustive-deps` with no comment saying why.
6. **Optional properties.** Without `exactOptionalPropertyTypes`, `name?: string` also accepts `{ name: undefined }`, so `{ ...defaults, ...patch }` overwrites a default with `undefined`, and `"name" in obj` doesn't prove `obj.name` is a string. Check how merged and patched objects are consumed.

React (`.tsx` and `.jsx`):

7. **Rules of hooks.** Hooks called after an early `return`, inside `if`, loops or callbacks, or from a function that isn't a component or `use*` hook. React matches state by call order, so the next render throws "Rendered more hooks than during the previous render" or reads another hook's state. Watch for `if (!data) return <Spinner />` added above an existing `useEffect`.
8. **Effects and dependencies.**
   - Stale closures: an effect, `useCallback` or `useMemo` that reads props or state missing from its dependencies keeps the first render's values (an interval that always sees `count === 0`, a handler bound to the old `userId`).
   - Dependencies recreated every render (`{ page, size }`, `[a, b]`, an inline function) re-run the effect each render; if the effect sets state, it loops ("Maximum update depth exceeded", or a fetch storm). Depend on primitives or memoize.
   - Missing cleanup: `addEventListener`, `setInterval`, subscriptions, WebSockets and observers with no returned cleanup leak and keep firing after unmount.
   - Fetch races: an effect that fetches by `id` without an `AbortController` or an `ignore` flag lets a slow response for the old `id` overwrite the new one.
   - Strict Mode (development) mounts, unmounts and mounts again, so effects run twice. A double POST, a duplicate analytics event or a second subscription there means the effect isn't idempotent or lacks cleanup: fix the effect, or move the action into an event handler.
9. **State.**
   - Mutating state: `items.push(x); setItems(items)`, `user.name = v; setUser(user)`, `state.list.sort()`: same reference, so React skips the render and memoized children never update. Create new arrays and objects.
   - `setCount(count + 1)` after an `await`, in a timer, or twice in one handler uses a stale value: use the updater `setCount((c) => c + 1)`.
   - Props copied into state: `useState(props.user.name)` ignores later prop changes. Derive during render, or reset with `key={user.id}`.
   - `key={index}` on lists that reorder, filter or insert: input values, focus and component state stick to the wrong row. `key={Math.random()}` remounts every render. Use a stable id.
10. **JSX output.**
    - `{items.length && <List />}` renders `0` when empty (in React Native it throws, since text must be inside `<Text>`). Use `items.length > 0 &&` or a ternary.
    - Controlled to uncontrolled: `value={user.nickname}` where `nickname` starts `undefined` triggers "A component is changing an uncontrolled input to be controlled" and stops reflecting resets. Use `value={x ?? ""}` (`checked={!!x}`).
    - `dangerouslySetInnerHTML={{ __html: html }}` with user or CMS HTML that isn't sanitized (DOMPurify): XSS. The security skill owns the rest.
11. **SSR, hydration and Server Components.**
    - Render output that differs between server and client: `Date.now()`, `new Date().toLocaleString()`, `Intl` formatting without a fixed locale and time zone, `Math.random()`, `crypto.randomUUID()` for ids (use `useId`), `typeof window` branches, `localStorage` reads. React reports a hydration mismatch and re-renders that tree on the client. Move the value into an effect or pass it from the server.
    - `"use client"` makes the file and everything it imports part of the browser bundle. A DB client, `fs`, or a module that reads secrets imported into it either breaks the build or ships the code; guard server modules with `import "server-only"`.
    - Only `NEXT_PUBLIC_` variables reach the browser, inlined at build time. A non-prefixed variable reads `undefined` in client code; prefixing a secret to "fix" that publishes it.
    - Server-to-client props must be serializable: functions (other than Server Actions) and class instances fail. Server Actions (`"use server"`) are public POST endpoints: validate arguments and check auth inside each one.

## How to report

- **critical**: crash, leak or exposure on a common path: unvalidated `res.json()` typed as `T` feeding a database write, a secret or server-only module imported into a client component, `dangerouslySetInnerHTML` with user HTML, an effect loop hammering an API, a hook after an early return in a shared component.
- **major**: wrong behaviour under realistic conditions: a stale closure in an interval or handler, a fetch race with no abort, `key={index}` on a sortable list with inputs, `{count && ...}` rendering `0`, mutated state that never re-renders, `!` on a lookup by user input, a union member silently unhandled.
- **minor**: correct today but fragile: an `as` where a type guard is cheap, `@ts-ignore` instead of `@ts-expect-error`, a type-only import without `import type`, a numeric enum where a union fits.
- **nit**: annotation vs `satisfies`, `type` vs `interface`, explicit return types. Usually skip.

Good finding:

> **major** · `src/components/OrderHistory.tsx:18`: the effect fetches orders for `customerId` with no `AbortController` or ignore flag. Switching customers quickly lets the first, slower response arrive last, and `setOrders` then shows the previous customer's orders under the new name. Create a controller in the effect, pass `signal` to the fetch, and return `() => controller.abort()`.

Good suggestion (validate instead of asserting):

```ts
const Order = z.object({ id: z.string(), total: z.number(), status: z.enum(["open", "paid"]) });
type Order = z.infer<typeof Order>;

const order = Order.parse(await res.json()); // throws with the path of the bad field
```

## Not a finding

- `as const`; `satisfies`; `as` on a value just checked by a schema or type guard; `map.get(k)!` right after `map.has(k)`; `document.getElementById("root")!` in an entry file.
- `any` in tests, mocks, `.d.ts` shims for untyped packages, or a `catch` that narrows immediately.
- Dependency arrays that omit `setState` functions, `dispatch`, refs from `useRef`, or module-level constants: they're stable.
- `key={index}` on static lists that never reorder, filter or hold state.
- Effects that run twice under Strict Mode in development and are idempotent with cleanup: that's React's check working.
- An empty dependency array for mount-only work that reads no props or state.
- `{flag && <X />}` when `flag` is a boolean.
- Numeric enums whose values are already persisted: changing them is a migration, not a review nit.
- Client components that import server modules with `import type` only.
- Missing `useMemo`/`useCallback` with no memoized consumer or measured cost.

## References

- [references/react.md](references/react.md): before/after code for fetch races, stale intervals, derived state, `0` rendering, hydration-safe values and exhaustive switches.
