---
name: accessibility
description: Use when writing or changing corev's web UI in web/ so it meets WCAG 2.2 AA. Covers native elements over div handlers, accessible names, labelled form fields, focus in dialogs and after route changes, visible focus, live regions, motion, target size and contrast with this repo's shadcn/Radix components and tokens.
---

# Accessible UI in corev's web app

The shadcn components in `web/src/components/ui/` sit on Radix, which already handles roles, keyboard support and focus for most widgets. Most accessibility work here is using those primitives as intended and filling in the parts only the caller knows: names, labels, and what to announce.

## Controls

- Actions are `<Button>` (it renders a real `<button>`); navigation is an `<a href>` (`<Button asChild><a href={href(...)}>` for button styling). Never put `onClick` on a `div`, `span`, `li` or `Card`. A clickable row gets a real button or link inside it for its main action.
- Icon-only buttons (`size="icon*"`) always get an `aria-label` that names the action and the object: `aria-label={`Remove ${r}`}` as in `bundle-bar.tsx`, not just "Remove" or "Open". Lucide icons are `aria-hidden` by default, so the icon adds nothing to the name.
- Repeated controls in a list need distinct names: "Add owner/repo#12 to bundle", not "Add to bundle" on every row.
- An `aria-label` must contain the visible text when there is any (voice control users say what they see). Don't add `aria-label` to a button that already has a text label.
- Keep icon-only targets at `icon-xs` (24 px) or larger, and keep the gap between adjacent small targets.

## Forms

- Use `Field`, `FieldLabel`, `FieldDescription` and `FieldError`. Give each control an id (`useId()`) and pass it to `FieldLabel htmlFor`; for `Select` put the id on `SelectTrigger`. A `FieldLabel` without `htmlFor` is just text to a screen reader: several fields in `settings-view.tsx` have this gap, so fix them when you touch them.
- `ToggleGroup` and radio sets can't use `htmlFor`: give the group `aria-labelledby` pointing at the label's id, or wrap them in `FieldSet` with `FieldLegend`.
- Invalid input: set `aria-invalid` on the control, `data-invalid` on the `Field`, and render the message in `FieldError` (it is already `role="alert"`); link it with `aria-describedby`. Say what to fix, not only that it's wrong.
- Never block paste or `autoComplete` on credential fields. API-key inputs (`SecretField`) use `type="password"` with `autoComplete="off"`; a real sign-in form would use `username` and `current-password`.
- Mark required fields with the `required` attribute and words, not only a coloured asterisk.

## Dialogs, menus and focus

- Use `Dialog`, `AlertDialog`, `Sheet`, `Drawer`, `DropdownMenu`, `Popover`, `Select`, `Command` and `Tooltip` instead of hand-built overlays: they trap focus, close on Escape and return focus to the trigger.
- Every dialog has a `DialogTitle`/`AlertDialogTitle`/`SheetTitle` (hide it with `className="sr-only"` if the design has no visible title) and a description or `aria-describedby={undefined}`. Radix logs an error when the title is missing.
- Don't call `preventDefault()` in `onOpenAutoFocus`/`onCloseAutoFocus` unless you move focus somewhere better yourself.
- Before removing the element that has focus (deleting a row, closing a panel), move focus to the next row, the list heading or the trigger.
- Hash route changes in `web/src/lib/state.tsx` don't move focus or announce anything. If you touch routing, focus the new view's `h1` (give it `tabIndex={-1}`) and update `document.title`.
- Tooltips are hints, not names. An icon button with a `Tooltip` still needs its own `aria-label`.

## Visible focus

- Keep the focus styles shadcn ships (`focus-visible:ring-3 focus-visible:ring-ring/50`, plus the base `outline-ring/50` in `index.css`). If you add `outline-none` to a custom element, add a `focus-visible:ring-*` style in the same class list.
- Hover-revealed controls (`opacity-0 group-hover:opacity-100`) must also appear on focus: add `group-focus-within:opacity-100`. The open-link button in `ChangeRow` (`list-view.tsx`) is missing this.
- The sticky header (`h-14`) and the floating `BundleBar` can cover focused rows when tabbing; keep the `pb-28` bottom padding and add `scroll-mt-16` to targets you scroll into view.

## Status and live regions

- `sonner` toasts already sit in a live region: use `toast.success` and `toast.error` for results of actions.
- Inline status that changes in place (review progress, "Saved", result counts) goes in an element with `role="status"` that is rendered before the text changes. `Spinner` already has `role="status"` and `aria-label="Loading"`.
- A `Loader2` inside a button is decorative; keep the button's text label next to it so the name doesn't disappear.

## Structure

- `SidebarInset` renders `<main>`. Each view has one `h1` (`text-2xl font-semibold tracking-tight`) and `h2` for sections; don't style a `div` to look like a heading.
- Lists of changes or reviews are lists to the user: prefer `<ul>`/`<li>` for new ones so the count is announced.
- Use `Table` for tabular data, with `TableHead` cells for the column headers.

## Colour, contrast and motion

- Use the semantic tokens from `index.css`; they are tuned for contrast in light and dark. `text-muted-foreground` on `bg-background` is about 4.7:1 in light mode, but on `bg-muted` it drops to about 4.3:1, so don't use it for small body text on muted surfaces.
- Don't lower contrast further with `opacity-*` on text that carries meaning.
- Never use colour alone for state: severity chips carry their word ("critical", "major"), and status icons need a text label or `aria-label`.
- Decorative or large motion needs `motion-safe:` (or a `motion-reduce:` override). Loading spinners and the shadcn enter/exit animations are fine.

## Before you finish

- Tab through the whole screen with the keyboard only: every action reachable, focus always visible, Escape closes overlays, focus lands somewhere sensible after each action.
- Run a screen reader pass on new controls (VoiceOver on macOS: Cmd+F5) and an axe or Lighthouse accessibility scan in light and dark mode.
- Zoom to 200% and check nothing is cut off or overlapping.
