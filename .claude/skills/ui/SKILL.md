---
name: ui
description: Use when writing or changing corev's web UI in web/ (React 19, shadcn/ui on Radix, Tailwind v4 tokens, TanStack Query). Covers which components to reach for, tokens instead of literal colours and sizes, loading/empty/error states, mutations, layout at phone width, and copy.
---

# Writing UI in corev's web app

Stack (`web/package.json`): React 19 and Vite, Tailwind v4 through `@tailwindcss/vite`, shadcn/ui (style `radix-nova`, base colour neutral, lucide icons) in `web/src/components/ui/`, TanStack Query v5, sonner toasts, next-themes with class-based dark mode, and hash routes in `web/src/lib/state.tsx`. Views live in `web/src/components/*-view.tsx`.

## Components

- Build from `@/components/ui/*` before writing raw markup: `Button`, `Card`, `Alert`, `Empty`, `Skeleton`, `Spinner`, `Badge`, `Field`/`FieldGroup`/`FieldLabel`/`FieldDescription`/`FieldError`, `Input`, `Textarea`, `Select`, `Checkbox`, `Switch`, `ToggleGroup`, `Tabs`, `Dialog`, `AlertDialog`, `Sheet`, `Drawer`, `DropdownMenu`, `Popover`, `Tooltip`, `Command`, `Table`, `Item`, `Kbd`.
- Don't edit `components/ui/*` for one screen; pass `className` or a variant. Add a missing primitive with the shadcn CLI from `web/` so it matches `components.json`.
- `Button` variants: `default`, `outline`, `secondary`, `ghost`, `destructive`, `link`; sizes `xs`, `sm`, `default`, `lg`, `icon-xs`, `icon-sm`, `icon`, `icon-lg`. Lucide icons inside a button size themselves.
- Merge classes with `cn` from `@/lib/utils`.
- Icons: use them generously, lucide for corev's own things and `BrandIcon` for every third-party product. Follow the `icons` skill.
- Links to app routes are anchors: `<a href={href({ name: "settings", tab: "model" })}>`, or `<Button asChild><a href=...>` for button styling. Don't navigate from an `onClick` on a `div`.

## Tokens, not literals

- Colours come only from the semantic classes defined in `web/src/index.css`: `bg-background`, `text-foreground`, `bg-card`, `bg-muted`, `text-muted-foreground`, `bg-primary text-primary-foreground`, `bg-secondary`, `bg-accent`, `text-destructive`, `bg-destructive/10`, `border` (it defaults to `border-border`), `ring-ring`, `bg-popover`, `bg-sidebar-*`, `chart-1` to `chart-5`. They switch with `.dark` and with the user's accent (`data-accent`: Plum by default, Ember, Indigo, Lagoon, Moss, Mono) on their own, so never name an accent colour in a component.
- No hex, `rgb()` or `oklch()` literals and no `[#...]` arbitrary values in components. A new colour role goes into `:root`, `.dark` and `@theme inline` in `web/src/index.css` together, then gets used as `bg-<name>`.
- A few raw palette classes already exist (the `SEV` severity chips in `review-view.tsx`, `text-emerald-600` in `home-view.tsx`). Don't spread them; if one is unavoidable, pair it with a `dark:` value and check contrast in both themes.
- Radii are `rounded-sm` to `rounded-4xl` (all derived from `--radius`). Spacing and type come from the Tailwind scale (`gap-3`, `px-4 py-3`, `text-sm`, `text-xs`); no `p-[13px]` or `text-[13px]`.
- Fonts: Geist through `font-sans` (the default). `font-mono` for repo refs, model ids, commands and code.

## Every data view: loading, error, empty, data

Follow `ListView` in `list-view.tsx`:

```tsx
{q.error && (
  <Alert variant="destructive">
    <AlertTitle>Couldn't load this list</AlertTitle>
    <AlertDescription>{q.error.message}</AlertDescription>
  </Alert>
)}
{q.isLoading && <RowsSkeleton />}            {/* same padding and line count as a real row */}
{q.data?.length === 0 && <Empty>...</Empty>}  {/* say what to do next, with an EmptyContent action */}
{q.data && q.data.length > 0 && <Card className="gap-0 divide-y overflow-hidden p-0">...</Card>}
```

- Inside a small card, a one-line `<p className="p-4 text-sm text-destructive">` or muted "No reviews yet" line is enough (see `home-view.tsx`).
- Background refetch: spin the refresh icon with `isFetching`; never swap loaded content back to a skeleton.
- Query keys include `wsId`, plus the actor or provider when the response depends on them, so switching workspace never shows another workspace's data.

## Mutations

- `useMutation` with `api()`. Disable the trigger with `disabled={m.isPending}` and show `<Loader2 className="animate-spin" />` next to the label, not instead of it.
- `onError: (e) => toast.error("Couldn't <verb>", { description: e.message })`. In `onSuccess`, `qc.setQueryData` with the object the server returns and `invalidateQueries` for every list that shows it: `["jobs", wsId]`, `["list", wsId, ...]`, `["identity", wsId]`, `["meta"]`. `useSave` in `settings-view.tsx` is the model.
- Forms submit through `<form onSubmit>` and `<Button type="submit" disabled={save.isPending}>`. Clear secret inputs in the per-call `onSuccess`, never before the request.
- Outward-facing or destructive actions go through `AlertDialog`: the description names the target and the consequence, and the action says the verb ("Post review"). Call `e.preventDefault()` in `AlertDialogAction` so the dialog stays open while the request runs, as the post dialog in `review-view.tsx` does.
- Optimistic updates only with the full recipe: `cancelQueries`, snapshot, `setQueryData`, restore the snapshot in `onError`, `invalidateQueries` in `onSettled`.

## Layout

- Views: `mx-auto max-w-5xl space-y-4` (settings uses `max-w-3xl`). Title block: an optional `text-sm text-muted-foreground` eyebrow, then `<h1 className="text-2xl font-semibold tracking-tight">`. Section headings: `<h2 className="text-sm font-medium">`.
- Rows: `flex items-center gap-3 px-4 py-3`, with the text column `min-w-0 flex-1` and `truncate` on titles so long PR titles and repo names never push the buttons out.
- Toolbars and headers that can grow: `flex flex-wrap gap-3`. Card grids: `grid gap-3 sm:grid-cols-3`.
- The mobile breakpoint is 768 px (`useIsMobile`, `md:`); below it the sidebar becomes a sheet. Check each screen at 375 px: no sideways scrolling.
- `BundleBar` floats over the bottom of the page, which is why the content area has `pb-28`. Keep that padding on new full-height views.
- Hover-revealed buttons (`opacity-0 group-hover:opacity-100`) also need `group-focus-within:opacity-100` so keyboard and touch users can find them.

## Copy

- Sentence case. Errors start with "Couldn't" and name what failed; the server message goes in the description.
- Say what happens and when, as the inbox does: nothing runs until you click Review, and nothing is posted until you click Post.
- Pluralise counts (the `plural(n, "finding")` helper in `review-view.tsx`); never "1 findings".
- One noun per concept: review, finding, change, bundle, workspace.

## Before you finish

- Run `bun run typecheck` and `bun run lint` in `web/`.
- Look at the screen in light and dark, at 375 px and at desktop width, with the API down and with an empty workspace.
- For accessibility specifics (names, labels, focus, live regions), follow the `accessibility` skill.
