# Widget keyboard and focus patterns

What a reviewer should expect from each common widget, and which libraries already provide it. If a diff builds one of these by hand, check every row. If it uses a library primitive, check only that the code doesn't switch the behaviour off. The authoritative descriptions are the [ARIA Authoring Practices patterns](https://www.w3.org/WAI/ARIA/apg/patterns/); the summaries below are a review checklist.

## Modal dialog

[Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)

- Markup: `role="dialog"` (or `alertdialog` for confirmations that need a response), `aria-modal="true"`, `aria-labelledby` pointing at the visible title, optional `aria-describedby`.
- Open: focus moves inside. To the first field for forms, to the least destructive button for confirmations, to the dialog container (`tabIndex={-1}`) for long text.
- While open: Tab and Shift+Tab cycle inside; content behind is inert (`inert` attribute, `aria-hidden` on siblings, or native `showModal()`), and page scroll is locked.
- Escape closes. A visible close or cancel button exists.
- Close: focus returns to the element that opened it. If that element is gone, to a sensible place (the list, the heading).
- Libraries that do all of this: native `<dialog>` with `showModal()`, Radix and shadcn `Dialog`/`AlertDialog`/`Sheet`, Headless UI `Dialog`, React Aria `Modal`, MUI `Modal`/`Dialog`, Angular CDK `Dialog`, Vuetify `v-dialog`, Bits UI and Melt UI `Dialog` (Svelte), Reach `Dialog`, vaul `Drawer`.
- Overrides to look for: `onOpenAutoFocus` / `onCloseAutoFocus` calling `preventDefault()` with no replacement, `modal={false}` on something that blocks the page, `disableEnforceFocus`, `disableAutoFocus`, `disableRestoreFocus` (MUI), `trapFocus={false}`, a missing `DialogTitle` (Radix warns about it).

## Menu button and menu

[Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/)

- Use only for app-style action menus. Site navigation is a `<nav>` with a list of links, and a disclosure for sub-lists.
- Trigger: a `<button>` with `aria-haspopup="menu"` and `aria-expanded`.
- Open with Enter, Space or Down Arrow; focus goes to the first item. Up/Down move, Home/End jump, typing a letter moves to the matching item, Escape closes and returns focus to the trigger, Tab closes the menu.
- Items: `role="menuitem"` (or `menuitemcheckbox`, `menuitemradio` with `aria-checked`).
- Libraries: Radix and shadcn `DropdownMenu`, Headless UI `Menu`, React Aria `Menu`, MUI `Menu`, Angular CDK `Menu`.

## Disclosure (show/hide)

[Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/)

- A `<button>` with `aria-expanded` and `aria-controls` toggling a region; or native `<details>`/`<summary>`.
- No arrow keys, no focus movement on open. Common mistake: a `div` header with `onClick` and no button.
- Accordions are disclosures in a group; arrow keys between headers are optional.

## Tabs

[Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)

- `role="tablist"` containing `role="tab"` elements with `aria-selected` and `aria-controls`; panels with `role="tabpanel"` and `aria-labelledby`.
- Only the selected tab is in the Tab order (`tabIndex={0}`, others `-1`). Left/Right Arrow move between tabs; Home/End jump. Tab moves into the panel.
- If the code uses `role="tab"` without arrow-key handling and roving `tabIndex`, report it: the roles promise behaviour that isn't there. Plain links or buttons styled as tabs are fine when they navigate between pages.
- Libraries: Radix and shadcn `Tabs`, Headless UI `Tab`, React Aria `Tabs`, MUI `Tabs`.

## Combobox and autocomplete

[Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/)

- Input with `role="combobox"`, `aria-expanded`, `aria-controls` pointing at a `role="listbox"`, and `aria-activedescendant` pointing at the highlighted option while focus stays in the input.
- Down Arrow opens and moves; Enter selects; Escape closes (and clears on a second press, optionally).
- The result count or "No results" is announced through a live region.
- The input has a visible label. Placeholders like "Search…" are not labels.
- Libraries: Radix-based shadcn `Command` (cmdk) and `Combobox`, Headless UI `Combobox`, React Aria `ComboBox`, Downshift, MUI `Autocomplete`.

## Listbox and select

[Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/listbox/)

- Prefer a native `<select>` unless options need rich content.
- Custom: `role="listbox"` with `role="option"` children and `aria-selected`; Up/Down move, Home/End, type-ahead; the trigger shows the selected value and is labelled.
- Libraries: Radix and shadcn `Select`, Headless UI `Listbox`, React Aria `Select`.

## Switch, checkbox and toggle button

- Switch: a `<button role="switch" aria-checked>` or `<input type="checkbox" role="switch">`. Space toggles. The label says what is switched, not "on/off".
- Checkbox: native `<input type="checkbox">` first. Custom ones need `role="checkbox"`, `aria-checked` (including `"mixed"`), Space to toggle, and a label.
- Toggle button: a `<button aria-pressed>`. The name stays the same in both states; only the pressed state changes.

## Tooltip and hover card

[Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/)

- Shows on hover and on keyboard focus; hides on Escape; stays while the pointer is over it.
- The trigger references it with `aria-describedby`. Tooltips hold short text only; anything interactive belongs in a popover or dialog.
- An icon-only button needs an accessible name of its own. A tooltip alone often isn't read as the name.

## Toast and inline status

- A live region (`role="status"` for confirmations, `role="alert"` for errors) mounted once, near the app root, before any message is added.
- Messages stay long enough to read (a few seconds per sentence) and pause on hover and focus. Toasts with an action button must keep that action reachable some other way, because keyboard users may not reach the toast in time.
- Libraries with built-in regions: sonner, react-hot-toast, notistack, Radix `Toast`, Material `Snackbar`, Vuetify `v-snackbar`.

## Carousel

[Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/carousel/)

- A pause button when it rotates on its own; rotation also stops on hover and focus.
- Previous and next buttons with names; slide pickers with names ("Slide 3 of 5").
- Hidden slides are not focusable (`inert` or `hidden`).

## Sortable list, kanban, slider (dragging alternatives)

- Each item offers a single-pointer and keyboard way to move: "Move up"/"Move down" buttons, a "Move to…" menu, or arrow keys while the handle has focus, with the new position announced.
- Sliders: native `<input type="range">` or `role="slider"` with `aria-valuemin`, `aria-valuemax`, `aria-valuenow`, `aria-valuetext`; arrows, Page Up/Down, Home/End; clicking the track sets the value.
- Libraries with keyboard support: dnd-kit (with its keyboard sensor and announcements enabled) and React Aria drag and drop. `react-beautiful-dnd` handles keyboard but is no longer maintained. Native HTML drag and drop has no keyboard support at all, so it always needs an alternative.

## SPA route changes

- After navigation, move focus to the new page's `h1` (with `tabIndex={-1}`) or a skip target, and update `document.title`. Next.js and Gatsby announce route changes on their own and Nuxt has an opt-in `<NuxtRouteAnnouncer>`; React Router, Vue Router and hash routers do nothing by default.
