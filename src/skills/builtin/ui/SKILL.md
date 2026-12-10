---
name: ui
description: Checks user-facing UI changes for missing loading, empty and error states, layouts that break at some widths, design-token drift, layout shift, double submits, optimistic updates without rollback, stale data after mutations, focus order, contrast and unclear copy.
kind: review
languages: [css, html]
paths:
  - "**/*.{tsx,jsx,vue,svelte,astro}"
  - "**/*.{css,scss,sass,less,styl,pcss}"
  - "**/*.{html,htm,hbs,handlebars,mustache,ejs,njk,jinja,jinja2,twig,liquid,erb,haml,slim,pug,heex,cshtml,razor}"
  - "**/templates/**/*.{tmpl,gohtml,j2}"
  - "**/*.{xib,storyboard,xaml}"
  - "**/res/layout*/**"
  - "tailwind.config.*"
default: auto
version: 1
---
Read the change the way users meet it: on a slow or failing network, with an empty account and a huge one, on a 320 px phone and a 2560 px monitor, in dark mode, with a double-click, and with only a keyboard. A UI finding names the state or input, what the user sees, and the fix. Roles, names, ARIA and WCAG criteria belong to the accessibility skill; when both apply, report the problem once.

## What to look for

1. **Async views without loading, empty, error and partial states.** Any `useQuery`, `useSWR`, `fetch` in an effect, SvelteKit `load`, `{#await}`, SwiftUI `.task {}` or Compose `LaunchedEffect` whose render handles only the data.
   - `data?.map(...)` and nothing else: blank while loading, blank on a 500, blank when empty. The user can't tell which.
   - `if (isLoading) return <Spinner />` followed by the empty state: a failed request falls through and says "No invoices yet", which the user believes.
   - `catch (e) { console.error(e) }` or `.catch(() => {})` in a click handler: the action fails with no feedback.
   - Partial failure: page 3 of an infinite list fails and wipes the whole list; a bulk action where 2 of 10 fail reports "Done".
   - `isFetching` used where `isPending`/`isLoading` was meant: every background refetch swaps the content for a skeleton.
   ```tsx
   const { data } = useQuery({ queryKey: ["invoices"], queryFn: getInvoices });
   return <InvoiceTable rows={data ?? []} />; // loading, error and empty all look the same
   ```
   ```vue
   <TableSkeleton v-if="pending" />
   <LoadError v-else-if="error" :error="error" @retry="refresh" />
   <EmptyInvoices v-else-if="!rows.length" />
   <InvoiceTable v-else :rows="rows" />
   ```
   What each kind of component needs is in [references/state-matrix.md](references/state-matrix.md).
2. **Double submit.** A submit or mutate trigger that stays live while the request runs: `onClick={() => createOrder()}` with no `disabled={isPending}`; `@submit.prevent="save"` or `on:submit` on an async handler with no in-flight guard; a disabled button on a form that still submits on Enter (guard the handler, not only the button). On create, pay, send and invite this makes duplicates. Fix: disable and show progress, return early while pending, and send an idempotency key when money moves.
3. **Optimistic updates without rollback.** The UI changes before the server answers, and a failure leaves it changed.
   - `setQueryData`, SWR `mutate(key, next, false)`, `items.push(...)` or a store update before `await`, with an `onError`/`catch` that only toasts or logs.
   - No `cancelQueries` before the optimistic write, so an in-flight refetch overwrites it; a rollback to a snapshot that also discards edits made in the meantime.
   - The user's input cleared before success (`draft.value = ""` before `await`), so a failure loses their text.
   ```ts
   onMutate: async (todo) => {
     await qc.cancelQueries({ queryKey: ["todos"] });
     const prev = qc.getQueryData<Todo[]>(["todos"]);
     qc.setQueryData<Todo[]>(["todos"], (old = []) => [...old, todo]);
     return { prev };
   },
   onError: (_err, _todo, ctx) => qc.setQueryData(["todos"], ctx?.prev),
   onSettled: () => qc.invalidateQueries({ queryKey: ["todos"] }),
   ```
4. **Stale data after a mutation.** The save succeeds but the list, detail page, badge count or sidebar still shows the old value.
   - No `invalidateQueries`, SWR `mutate()`, `router.refresh()`, `revalidatePath`, SvelteKit `invalidate()` or cache write after create, rename or delete. Apollo: a create mutation with no `update` or `refetchQueries` leaves the new item out of cached lists.
   - The wrong key: the list is cached as `["projects", orgId]` but the mutation invalidates `["project-list"]`; the detail query `["project", id]` is never touched.
   - Server data copied into local state once (`useState(props.user)`, `ref(props.user.name)`, SwiftUI `@State var name = user.name`) and never re-synced when the prop changes.
   - Out-of-order responses: a search box sets results from every keystroke's request with no `AbortController` or latest-request check, so results for "ap" land after "apple".
5. **Layout at every width.**
   - Fixed widths with no breakpoint: `width: 480px`, `w-[600px]`, `min-width` on flex children, three `flex-shrink: 0` cards in a row. At 375 px the page scrolls sideways.
   - Flex rows without `flex-wrap`, or a flex child that wraps truncating text without `min-w-0`/`min-width: 0`, so the inner `truncate` never kicks in and a long title pushes the buttons off-screen.
   ```tsx
   <li className="flex items-center gap-3">
     <div className="flex-1">{/* needs min-w-0, or the title never truncates */}
       <p className="truncate">{pr.title}</p>
     </div>
     <Button size="sm">Review</Button>
   </li>
   ```
   - Long unbroken strings (emails, URLs, branch names, hashes, paths) with no `overflow-wrap: anywhere`, `break-all` or truncation.
   - Wide tables with no `overflow-x: auto` wrapper; `100vh` on mobile (use `100dvh`); sticky or fixed bars that cover the last field or row with no matching padding.
   - Only `md:`/`lg:` styles with no base (mobile) style, or the reverse; text with no max width that runs 200 characters on a wide screen.
   - Hover-only controls (`opacity-0 group-hover:opacity-100`, `:hover` menus): invisible on touch, and to keyboard users unless also shown on `focus-visible`/`focus-within`.
6. **Design-token drift.** Hard-coded values where the codebase has tokens. Check the theme and the rest of the file first, and name the token to use.
   - Colours: `#6b7280`, `rgb()`, `hsl()`, `oklch()` literals in components; Tailwind arbitrary values `text-[#1a73e8]`; raw palette classes (`bg-red-600`, `text-gray-500`) where semantic ones exist (`bg-destructive`, `text-muted-foreground`). These usually break dark mode as well.
   - Spacing, radius, type, depth: `padding: 13px`, `p-[13px]`, `rounded-[7px]`, `text-[13px]`, `style={{ marginTop: 12 }}`, `z-index: 9999`.
   - Native: SwiftUI `Color(red: 0.1, green: 0.45, blue: 0.9)` or `.font(.system(size: 13))` instead of asset colours and text styles; Compose `Color(0xFF1A73E8)` or `fontSize = 13.sp` instead of `MaterialTheme.colorScheme` and `MaterialTheme.typography`.
   - Where tokens live per stack and how to map a literal to one: [references/token-drift.md](references/token-drift.md).
7. **Layout shift.** `<img>` or `<video>` without `width`/`height` or `aspect-ratio` (Next `<Image fill>` in an unsized parent); banners, "new items" bars or notices inserted above content after load instead of in reserved space or as an overlay; a skeleton with a different height or row count than the content; a button whose width jumps when "Save" becomes "Saving…".
8. **Keyboard and focus order.** CSS that reorders visually (`order`, `row-reverse`, grid placement, absolute positioning) so Tab no longer follows the eye; positive `tabIndex`; focus left on a node that was just removed (after delete, close or route change it falls back to `<body>`). Move focus to the next item, the trigger or the new heading.
9. **Contrast.** New pairs below 4.5:1 for normal text or 3:1 for large text, icons and control borders: `text-gray-400` on white (about 2.5:1), white on a light brand colour, placeholder grey used for real content, text over photos with no scrim, a pair checked only in light mode. Compute from the real values.
10. **Copy.** Errors that don't say what happened or what to do next ("Something went wrong", "Error 500", a raw server `e.message`); "OK" on a destructive confirm instead of "Delete project"; two names for one thing in one flow (Remove/Delete, Workspace/Project); "1 items"; truncated text with no way to read the full value; new string literals in an app that otherwise uses `t("...")`.

## How to report

Say which state, width or sequence breaks it, what the user sees, and the fix. Name the token or component the codebase already has.

- **critical**: users lose data or money, or a core flow is blocked for everyone. Double submit on pay, order or send without idempotency; a failed save shown as success, so the user leaves; the primary action unreachable at phone width.
- **major**: the common path misleads or breaks. An error rendered as the empty state on a main view; an optimistic update with no rollback; a list not refreshed after create or delete; sideways scrolling at 375 px on a main page; duplicates from a double click; body text under 4.5:1.
- **minor**: secondary paths and visible polish. A bare empty state with no next step; layout shift from list images; a skeleton that doesn't match; token drift that breaks dark mode on a secondary element; vague error copy.
- **nit**: drift with no visible effect (`16px` where the token is `1rem`), copy consistency, capitalisation.

Good finding:

> **major** · `src/billing/InvoiceList.tsx:14`: A failed load shows "No invoices yet". The component reads only `data` from `useQuery`, so while the request is in flight and after a 500 it falls through to the empty state. A customer whose invoices failed to load is told they have none and gets no retry. Render the skeleton for `isPending`, an error with a Retry button calling `refetch` for `isError`, and the empty state only when `data.length === 0`.

Good suggestion (replaces the single early return; uses components the file already imports):

```tsx
  if (q.isPending) return <TableSkeleton rows={5} />;
  if (q.isError) return <ErrorState message="Couldn't load invoices." onRetry={() => q.refetch()} />;
  if (q.data.length === 0) return <EmptyInvoices />;
```

## Not a finding

- States handled by a parent: `useSuspenseQuery` under `<Suspense>` and an error boundary, a route `errorElement`, Next.js `loading.tsx`/`error.tsx` in the segment, SvelteKit `+error.svelte`, a shared `<QueryState>` wrapper. Look up the tree before reporting a missing state.
- Literal colours and sizes inside the token definitions themselves (`:root`, `@theme`, `tailwind.config`, a theme object, an asset catalog), in brand logos and illustrations, in HTML email templates (no CSS variables there), and chart palettes kept in one constant.
- Tailwind scale classes such as `p-4`, `text-sm`, `rounded-lg`, `gap-3`: in a Tailwind project those are the tokens. Only arbitrary `[...]` values and raw palette colours next to semantic tokens count.
- `0`, `1px` hairlines, `100%`, `auto`, and widths on icons, avatars and thumbnails.
- No loading state for instant local work: sorting or filtering an in-memory list, toggling a panel.
- An optimistic update whose `onError` restores the snapshot and whose `onSettled` refetches: that is the rollback.
- Idempotent triggers left enabled during a request: refresh, copy, open, retry of a GET.
- Fixed widths inside a container that already scrolls (`overflow-x-auto` code blocks, data grids).
- Hover-revealed actions that also appear on `focus-within` and have a visible alternative on touch.
- Copy preferences with no clarity cost ("I'd say Remove"), unless the flow already uses the other word.

## References

- [Per-component state matrix](references/state-matrix.md): the states each kind of component needs, the flags each data library exposes, and the double-submit and optimistic-update recipes.
- [Token drift patterns](references/token-drift.md): where tokens live in each stack, literals to look for in a diff, and when a literal is fine.
