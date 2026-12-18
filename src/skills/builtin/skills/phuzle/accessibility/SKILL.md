---
name: accessibility
description: Checks UI changes against WCAG 2.2 AA, covering semantic elements, accessible names and labels, ARIA misuse, keyboard access, focus management and visibility, live regions, motion, target size, dragging, forms and sign-in, alt text, contrast and colour-only meaning.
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
Review as four users: one on a keyboard, one on a screen reader, one zoomed to 400%, and one who has turned off animation. A finding names the element, who it fails and how (can't reach it, hears nothing, can't see where focus is), the WCAG 2.2 criterion, and the fix. Prefer native elements to ARIA: the best fix is usually a different element, not more attributes.

## What to look for

1. **Clickable things that aren't controls** (2.1.1, 4.1.2). `<div onClick>`, `<span @click>`, `<li on:click>`, `<img onClick>`, `<a>` with no `href` used as a button. They take no focus, ignore Enter and Space, and are announced as text. Use `<button type="button">` for actions and `<a href>` for navigation. `role="button" tabIndex={0}` also needs Enter and Space handlers, so prefer the button. SwiftUI `.onTapGesture` on a view is not a `Button`; Compose `pointerInput { detectTapGestures }` has no semantics, while `Modifier.clickable` does.
   ```tsx
   <div className="row" onClick={() => open(file)}>{file.name}</div>           // bad
   <button type="button" className="row" onClick={() => open(file)}>{file.name}</button>
   ```
2. **Missing or wrong accessible names** (1.1.1, 2.5.3, 3.3.2, 4.1.2).
   - Icon-only buttons and links: `<button><TrashIcon /></button>`, `<IconButton>` with no `aria-label`, Compose `Icon(..., contentDescription = null)` as the only child of an `IconButton`, SwiftUI `Button { } label: { Image(systemName: "trash") }` without `.accessibilityLabel`. Name the action and the object: "Delete invoice 1042", not "icon".
   ```kotlin
   IconButton(onClick = onDelete) { Icon(Icons.Outlined.Delete, contentDescription = "Delete invoice ${invoice.number}") }
   ```
   ```swift
   Button(action: delete) { Image(systemName: "trash") }
       .accessibilityLabel("Delete invoice \(invoice.number)")
   ```
   - Inputs with only a placeholder; a `<label>` whose `for` doesn't match the input `id` (or an id repeated in a list); a label component rendered without `htmlFor`; a custom select or combobox with no `aria-labelledby`.
   - An `aria-label` that differs from the visible text: `<button aria-label="Close dialog">Cancel</button>` breaks voice control ("click Cancel"). The name must contain the visible words (2.5.3).
   - Repeated "Read more" or "Edit" links with no context in the name or surrounding text (2.4.4).
3. **ARIA that lies or does nothing.**
   - `aria-hidden="true"` on a focusable element or on an ancestor of one: focus lands on something screen readers can't see. Also left on the app root after a modal closes.
   - `role="menu"`/`menuitem` on site navigation (it promises arrow-key app-menu behaviour); `role="tablist"`, `listbox` or `grid` without the keyboard model that comes with it.
   - `aria-expanded`, `aria-selected`, `aria-checked`, `aria-pressed` set once and never updated; `aria-controls`/`aria-describedby` pointing at an id that isn't rendered.
   - `aria-label` on a plain `div`/`span` with no role: most screen readers ignore it.
   - `role="presentation"` or `role="none"` on an element with focusable children; redundant roles on native elements (nit).
4. **Focus management in dialogs, menus, drawers and popovers** (2.4.3, 2.1.2). On open, focus moves inside (first field, or the dialog itself with `tabIndex={-1}`). While open, Tab stays inside (native `<dialog>.showModal()`, `inert` on the rest, or a library primitive). Escape closes. On close, focus returns to the trigger. Modal markup has `role="dialog"`, `aria-modal="true"` and `aria-labelledby` pointing at its title. Also: after deleting the focused row or changing route in a SPA, move focus to the next row or the new page heading.
   ```vue
   <div v-if="open" class="modal">  <!-- no role, focus stays behind it, Escape does nothing -->
   ```
5. **Focus not visible or hidden** (2.4.7, 2.4.11, 1.4.11). `outline: none`, `outline: 0` or `focus:outline-none` with no `:focus-visible` replacement; a global reset like `*:focus { outline: none }`; a focus style that is only a faint background change; a sticky header, footer or cookie bar that covers the focused element when tabbing (fix with `scroll-padding-top`/`scroll-margin`).
   ```css
   button:focus { outline: none; }                                      /* bad */
   button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
   ```
6. **Keyboard gaps** (2.1.1, 1.4.13, 2.1.4). Custom sliders, comboboxes, tabs, date pickers, trees and carousels without their keys; `onKeyDown` that handles Enter but not Space on `role="button"`; actions only on `onMouseEnter`/`onMouseDown`/`@mouseover`; tooltips or hover cards that keyboard users can't open, that can't be dismissed with Escape, or that vanish when the pointer moves onto them; single-character shortcuts with no way to turn them off; positive `tabIndex`.
7. **Async status nobody hears** (4.1.3). "Saved", "3 results", "Upload failed", a finished export, a new chat message: if it isn't in a live region, screen reader users get nothing. Use `role="status"` (polite) or `role="alert"` (errors), on a container that is already in the DOM before the text changes; a region mounted together with its text is often not announced.
   ```svelte
   <p role="status" aria-live="polite">{saving ? "Saving…" : saved ? "Saved" : ""}</p>
   ```
8. **Forms** (3.3.1, 3.3.2, 1.3.5, 3.3.7, 3.3.8).
   - Errors shown only as a red border or icon, not tied to the field with `aria-describedby` and `aria-invalid="true"`, and focus not moved to the first invalid field or an error summary on submit.
   - Required fields marked only by colour or an unexplained `*`; radio and checkbox groups without `fieldset`/`legend` or `role="group"` with a name.
   - Missing `autocomplete` on personal data: `name`, `email`, `tel`, `street-address`, `postal-code`, `cc-number`, `one-time-code`, `current-password`, `new-password`.
   - Asking again for data given earlier in the same flow with no auto-fill or "same as shipping" (3.3.7).
   - Sign-in that blocks paste (`onPaste={e => e.preventDefault()}`), sets `autocomplete="off"` on a login password so password managers can't fill it, splits a one-time code into boxes that reject paste, or adds a puzzle or transcription test with no alternative (3.3.8).
   ```html
   <label for="email">Email</label>
   <input id="email" type="email" autocomplete="email" aria-invalid="true" aria-describedby="email-error">
   <p id="email-error">Enter an email address like name@example.com.</p>
   ```
9. **Images and icons** (1.1.1). `<img>` with no `alt` (the file name gets read); meaningful images with `alt=""`; alt that repeats the adjacent caption or starts with "image of"; inline SVGs with no `aria-hidden="true"` when decorative or no `role="img"` plus a name when meaningful; Compose `Image(contentDescription = null)` or SwiftUI `Image("chart")` that carries information.
10. **Structure** (1.3.1, 2.4.2, 2.4.6, 3.1.1). Styled `div`s as headings, or a page template that jumps from `h1` to `h4`; no `main`/`nav` landmarks in a new layout; data tables without `<th>` and `scope`, or `div` grids with no table or grid roles; lists of links built from `div`s; a `<button>` inside an `<a>`; SPA routes that never update `document.title`; a new HTML document without `<html lang>`.
11. **Motion** (2.2.2, 2.3.1, 2.3.3). Auto-playing carousels, marquees or video that run longer than 5 s with no pause control; flashing more than three times a second; large parallax, zoom or scroll-linked animation with no `prefers-reduced-motion` (`motion-reduce:`, `@media (prefers-reduced-motion: reduce)`, `useReducedMotion`) path. The last is AAA, so report it as minor.
12. **Target size and dragging** (2.5.8, 2.5.7). Pointer targets under 24 by 24 CSS px with neighbours closer than that: `size-4` icon buttons, a close "×" with `padding: 0`, tightly packed chips. Drag-only interactions (sortable lists, kanban moves, slider thumbs, map pins, resizable panes) with no single-pointer alternative such as move buttons, a "Move to" menu or arrow keys.
13. **Colour and zoom** (1.4.1, 1.4.3, 1.4.11, 1.4.10, 1.4.4). Text under 4.5:1 (3:1 at 24 px, or 18.66 px bold); input borders, focus rings and meaningful icons under 3:1; status shown only by colour (a red or green dot with no text or icon shape); links in body text distinguished only by colour; `maximum-scale=1` or `user-scalable=no` in the viewport meta; fixed-height text boxes that clip when text is enlarged or spaced out; layouts that need sideways scrolling at 320 CSS px.

## How to report

Put the criterion number in the title or body so the author can look it up. Say which user is blocked and how.

- **critical**: a core task is impossible for keyboard or screen reader users. The only submit, checkout or sign-in control is a `div`; a keyboard trap with no way out; paste blocked on the password field plus a puzzle CAPTCHA; `aria-hidden` left on the app root.
- **major**: an AA failure on a common path. An unnamed icon button; a dialog with no focus management; `outline: none` with no replacement; an input with no label; form errors not announced or not linked to fields; status by colour alone; drag-only reordering; body text under 4.5:1.
- **minor**: an AA failure on a secondary path or with a workaround, or an AAA gap with real impact. Missing `autocomplete`; a decorative image with no `alt`; missing reduced-motion handling; a target just under 24 px.
- **nit**: redundant ARIA (`role="button"` on `<button>`), heading-level order inside a reusable component, AAA-only polish.

Good finding:

> **major** · `src/files/FileRow.tsx:18`: Rows can only be opened with a mouse (2.1.1, 4.1.2). The row is a `<div onClick>`, so it takes no focus, ignores Enter and Space, and a screen reader reads it as plain text with no hint it does anything. A keyboard user can't open any file from this list. Render the row as `<button type="button">` (or `<a href>` if it navigates) and keep the row class on it.

Good suggestion (drop-in for the row's opening and closing lines):

```tsx
      <button type="button" className="file-row" onClick={() => onOpen(file)}>
        <FileIcon aria-hidden="true" />
        <span className="file-row__name">{file.name}</span>
      </button>
```

## Not a finding

- `aria-label` missing on a button or link that has visible text: the text is the name. An `aria-label` that repeats the visible text is redundant, not a failure.
- `onClick` on a component that renders a real control: `<Button>`, MUI `IconButton` and `ListItemButton`, Radix `DropdownMenu.Item`, Headless UI `Menu.Item`, React Aria `Pressable`, shadcn `Button asChild` around an `<a href>`. Check what it renders before reporting.
- `onClick` on a modal backdrop for click-outside-to-close when Escape and a close button also work; on a `<label>` wrapping a native input; on a container that delegates events from real buttons inside.
- Focus trap, Escape and focus return in dialogs built on Radix, Headless UI, React Aria, MUI `Modal`, Angular CDK, Vuetify `v-dialog`, Bits UI, native `<dialog>.showModal()`, SwiftUI `.sheet` or Compose `Dialog`. Report only when the code overrides it (`onOpenAutoFocus={(e) => e.preventDefault()}` with nothing focused instead, `modal={false}` on a blocking dialog).
- `outline: none` paired with a `:focus-visible` style, a ring utility (`focus-visible:ring-2`) or a design-system focus style on the same element.
- `alt=""` on decorative images: icons beside text, flourishes, an avatar next to the person's name.
- Toasts from sonner, react-hot-toast, Material Snackbar, Vuetify `v-snackbar`: they bring their own live region.
- `tabIndex={-1}` on a container that receives focus from code (dialog content, route heading, error summary).
- Inline links in a sentence, targets with enough spacing around them, or a small control with a larger equivalent nearby: all exempt from 2.5.8.
- Native `<select>`, `<input type="date">`, `<details>`/`<summary>`: semantics and keys are built in.
- Contrast claims made without the real colour values; disabled controls, logos and pure decoration are exempt from contrast requirements.

## References

- [WCAG 2.2 AA in code](references/wcag-22-aa.md): the criteria that show up in code review, grouped, with what to check in a diff and the usual fix.
- [Widget keyboard and focus patterns](references/widget-patterns.md): expected keys, roles and focus behaviour for dialogs, menus, tabs, comboboxes, disclosures, listboxes and toasts, and which libraries already handle them.
