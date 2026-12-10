# Per-component state matrix

A UI change is complete when every state a user can reach renders something deliberate. Use this as a checklist against the component in the diff. Not every row applies to every component; the ones marked **always** do.

## States, by component

| Component | States to check | Common miss in a diff |
| --- | --- | --- |
| List or table | **always**: first load, error, empty, data. Also: empty after a filter or search (different copy from "nothing yet"), refetch in background, next page loading, next page failed, one row very long, 10,000 rows | Error falls through to "No items yet"; the filtered-empty state tells users to create their first item when they have hundreds |
| Detail page | **always**: loading, not found (404), error, data. Also: no permission (403), deleted while open, fields missing or null | `data.owner.name` crashes when `owner` is null; a 404 renders the error screen with "Try again", which never helps |
| Form | **always**: idle, submitting, server error, success. Also: field errors, dirty with unsaved changes on navigation, disabled because of permissions, prefilled from the server while still loading | Submit stays enabled while submitting; server errors only go to the console; the form renders empty fields while the record loads, then the user types and the load overwrites them |
| Button or action | **always**: idle, pending, failed. Also: succeeded (feedback), disabled with a reason | No pending state, so users click again; a failure with no message |
| Search or autocomplete | **always**: no query, searching, no results, results, error. Also: out-of-order responses, slow responses while typing, minimum length | Results for an older query replace newer ones; "No results" while the request is still running |
| Infinite list or pagination | Last page reached, page request failed, items added or removed while paging, returning to the list keeps position | One failed page replaces the whole list with an error; duplicates when an item shifts between pages |
| Dashboard widget or chart | Loading, error, no data for the range, one series empty, extreme values, many series | An empty chart with axes and no message; one widget's error takes down the page |
| File upload | Picking, uploading with progress, failed, too large, wrong type, cancelled, done; several files with mixed results | Size and type checked only on the server, after a long upload; one failure in a batch reported as total success |
| Dialog with async content | Loading inside the dialog, error inside the dialog, submit pending, closed mid-request | Closing during a request then the response opens a toast for a thing the user cancelled, or sets state on an unmounted component |
| Toast or notification | Success, error, error with retry, several at once | Error toasts that vanish before they can be read; success toast shown before the request finishes |
| Real-time or polled view | Connecting, live, reconnecting, stale (last updated time), stopped | Socket drops silently and the view shows old data as current |
| Session-dependent view | Signed out mid-session (401), expired token during submit | A 401 on submit shows "Something went wrong" and loses the form input |

## Flags each data library gives you

| Library | First load | Background refetch | Error | Notes |
| --- | --- | --- | --- | --- |
| TanStack Query v5 | `isPending` (no data yet) or `isLoading` (pending and fetching) | `isFetching` | `isError`, `error` | `isPlaceholderData` while `placeholderData: keepPreviousData` shows the old page; `useSuspenseQuery` moves loading and error to the parent |
| SWR | `isLoading` | `isValidating` | `error` | `data` can be stale from cache while `error` is also set; render both |
| Apollo Client | `loading` | `networkStatus === 4` (refetch) with `notifyOnNetworkStatusChange` | `error` | Partial data with `errorPolicy: "all"`: render data and show the error |
| RTK Query | `isLoading` | `isFetching` | `isError` | `isUninitialized` when `skip` is true |
| Vue (`useFetch`, `useQuery`) | `pending` / `isPending` | `isFetching` | `error` | Nuxt `status` is one of `idle`, `pending`, `success`, `error` |
| SvelteKit | `load` runs before render | `navigating` store | `+error.svelte` | `{#await}` needs a `{:catch}` block |
| Next.js app router | `loading.tsx` | `useTransition` pending | `error.tsx`, `not-found.tsx` | Server actions: check the returned state for errors |
| React Router / Remix | `useNavigation().state === "loading"` | `useFetcher().state` | `errorElement` / `ErrorBoundary` | Loader 404s need `throw new Response(null, { status: 404 })` to reach the boundary |
| SwiftUI | an enum state (`.loading`, `.loaded`, `.failed`) set in `.task {}` | `.refreshable` | the `.failed` case | `ContentUnavailableView` for empty and error on iOS 17+ |
| Jetpack Compose | a sealed `UiState` from the ViewModel | a `isRefreshing` flag with pull-to-refresh | the `Error` branch of the `when` | A `when` without the error branch compiles if `else` swallows it |

## Double-submit recipe

1. Disable the trigger while the request is pending and show progress in it (keep its width stable).
2. Guard in the handler too: `if (pending) return;`. Enter in a text field submits the form even when the button is disabled in some custom setups, and keyboard repeat can fire twice.
3. For create, pay, send and invite, send an idempotency key generated when the form opens, so a retry after a timeout does not duplicate.
4. Re-enable on failure with the user's input intact.

## Optimistic-update recipe

1. Cancel in-flight reads for the affected keys (`cancelQueries`) so they don't overwrite the optimistic value.
2. Snapshot the current value, then write the optimistic one.
3. On error, restore the snapshot and tell the user what failed, with the input kept so they can retry.
4. On settle (success or error), refetch or invalidate so the cache matches the server.
5. Mark optimistic items visibly when the wait can be long (dimmed, "Sending…"), and never let users act on an item that does not exist on the server yet (edit or delete by a temporary id).

SWR: `mutate(key, updater, { optimisticData, rollbackOnError: true, revalidate: true })`. Apollo: `optimisticResponse` rolls back by itself; check the `update` function handles the server's real id. Further reading: [TanStack Query optimistic updates](https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates).

## Layout shift checklist

- Media: `width` and `height` attributes (the browser derives the aspect ratio), or CSS `aspect-ratio`, on every image, video and iframe. See [web.dev on CLS](https://web.dev/articles/optimize-cls).
- Late content: reserve its space (`min-height`), render it below the fold, or overlay it. Never insert above what the user is reading.
- Skeletons: same row count and row height as the typical result, same container width.
- Fonts: a fallback with matching metrics (`size-adjust`, `next/font`, `@fontsource` with `font-display: swap` plus a metric-matched fallback) when the swap is large.
- Buttons and badges whose text changes: a minimum width or a fixed icon slot.
