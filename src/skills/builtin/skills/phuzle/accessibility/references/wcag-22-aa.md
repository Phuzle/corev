# WCAG 2.2 AA in code

The success criteria that a code diff can break, grouped by what you look at. Each entry says what to check in a diff and the usual fix. The wording here is a reviewer's summary, not the standard: follow the link for the normative text and its exceptions. The full list is in the [WCAG 2.2 quick reference](https://www.w3.org/WAI/WCAG22/quickref/).

Level is A or AA unless marked. AAA items are listed only where they help explain a common review comment; report them as minor at most.

## Names, roles and states

| SC | Check in the diff | Usual fix |
| --- | --- | --- |
| [4.1.2 Name, Role, Value](https://www.w3.org/WAI/WCAG22/Understanding/name-role-value) (A) | Click handlers on non-interactive elements; custom widgets with no role; toggles whose `aria-pressed`/`aria-expanded`/`aria-checked` never change; icon-only controls with no name | Use the native element; add the missing role and keep state attributes in sync with the UI state |
| [1.1.1 Non-text Content](https://www.w3.org/WAI/WCAG22/Understanding/non-text-content) (A) | `<img>` with no `alt`; meaningful images with `alt=""`; icon buttons with no text; charts with no text equivalent; CAPTCHAs with no alternative form | `alt` that says what the image tells the user in context; `alt=""` plus `aria-hidden` on decoration; a text summary or table for charts |
| [2.5.3 Label in Name](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name) (A) | `aria-label` or `aria-labelledby` that replaces the visible text with different words | Drop the `aria-label`, or start it with the visible text ("Edit, invoice 1042") |
| [1.3.1 Info and Relationships](https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships) (A) | Headings made of styled `div`s; labels not tied to inputs; tables without header cells; groups of radios with no group name; lists made of `div`s | `h1`–`h6`, `<label for>`, `<th scope>`, `fieldset`/`legend`, `ul`/`ol` |
| [2.4.6 Headings and Labels](https://www.w3.org/WAI/WCAG22/Understanding/headings-and-labels) (AA) | Labels like "Field 1", headings that don't describe the section, two inputs both labelled "Name" | Specific, unique labels |
| [2.4.4 Link Purpose (In Context)](https://www.w3.org/WAI/WCAG22/Understanding/link-purpose-in-context) (A) | Several "Read more" or "Details" links whose target isn't clear from the link or its sentence, list item or table row | Put the object in the link text, or in visually hidden text inside the link |
| [3.1.1 Language of Page](https://www.w3.org/WAI/WCAG22/Understanding/language-of-page) (A) | A new HTML document or layout without `<html lang>` | `lang="en"` (or the page language); `lang` on passages in another language (3.1.2) |
| [2.4.2 Page Titled](https://www.w3.org/WAI/WCAG22/Understanding/page-titled) (A) | SPA route changes that leave `document.title` unchanged; new templates without `<title>` | Set the title per route ("Invoices · Acme") |

## Keyboard and focus

| SC | Check in the diff | Usual fix |
| --- | --- | --- |
| [2.1.1 Keyboard](https://www.w3.org/WAI/WCAG22/Understanding/keyboard) (A) | Actions on mouse events only; custom widgets without key handlers; drag-only features with no keyboard path; `tabIndex={-1}` on something users must reach | Native controls; the key model from the [ARIA patterns](https://www.w3.org/WAI/ARIA/apg/patterns/); keyboard alternatives for drag |
| [2.1.2 No Keyboard Trap](https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap) (A) | Focus traps with no Escape or close; embedded editors or iframes that swallow Tab with no documented exit | Escape closes the trapping container; document the exit key for editors |
| [2.1.4 Character Key Shortcuts](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts) (A) | New single-key shortcuts (`j`, `k`, `/`) active everywhere | Require a modifier, let users turn them off or remap them, or limit them to when the widget has focus |
| [2.4.3 Focus Order](https://www.w3.org/WAI/WCAG22/Understanding/focus-order) (A) | Positive `tabIndex`; CSS reordering that makes Tab jump around; dialogs that don't take focus; focus lost to `<body>` after removing the focused node | DOM order that matches visual order; move focus into dialogs and back to the trigger; move focus to a neighbour after delete |
| [2.4.7 Focus Visible](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible) (AA) | `outline: none` / `outline: 0` / `focus:outline-none` with no replacement on the same selector; resets that remove focus styles globally | A `:focus-visible` outline or ring that contrasts with the background |
| [2.4.11 Focus Not Obscured (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum) (AA, new in 2.2) | Sticky headers, footers, chat launchers or cookie bars that can sit on top of the focused element | `scroll-padding-top`/`scroll-padding-bottom` equal to the bar height on the scroller, or `scroll-margin` on focusable items; non-modal banners that don't cover content |
| [2.4.1 Bypass Blocks](https://www.w3.org/WAI/WCAG22/Understanding/bypass-blocks) (A) | A new layout with long navigation before content and no landmarks or skip link | `<main>`, `<nav>`, and a "Skip to content" link |
| [3.2.1 On Focus](https://www.w3.org/WAI/WCAG22/Understanding/on-focus) / [3.2.2 On Input](https://www.w3.org/WAI/WCAG22/Understanding/on-input) (A) | Navigation or form submission triggered by focusing a field or changing a select | Act on an explicit button, or warn before the change |
| [1.4.13 Content on Hover or Focus](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus) (AA) | Tooltips or popovers that vanish when the pointer moves onto them, can't be closed with Escape, or appear only on hover | Show on focus too, keep open while hovered, close on Escape |

## Pointer input

| SC | Check in the diff | Usual fix |
| --- | --- | --- |
| [2.5.8 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) (AA, new in 2.2) | Icon buttons, close buttons, checkboxes or chips smaller than 24 by 24 CSS px with other targets inside that circle | Pad the hit area to 24 px (padding or a pseudo-element), or space targets apart. Inline links in text and controls with a same-function larger equivalent are exempt |
| [2.5.7 Dragging Movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements) (AA, new in 2.2) | Sortable lists, kanban boards, sliders, splitters, map pins that only work by dragging | Up/down or "Move to" controls, click-to-set on sliders, arrow keys |
| [2.5.1 Pointer Gestures](https://www.w3.org/WAI/WCAG22/Understanding/pointer-gestures) (A) | Pinch, two-finger or swipe-path gestures with no single-tap alternative | Buttons for zoom and next/previous |
| [2.5.2 Pointer Cancellation](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation) (A) | Destructive actions on `mousedown`/`pointerdown`/`touchstart` | Act on `click`/`pointerup` so users can slide off to cancel |

## Forms and sign-in

| SC | Check in the diff | Usual fix |
| --- | --- | --- |
| [3.3.2 Labels or Instructions](https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions) (A) | Placeholder-only inputs; format requirements only in an error after submit | A persistent visible label; the format shown before input |
| [3.3.1 Error Identification](https://www.w3.org/WAI/WCAG22/Understanding/error-identification) (A) | Errors shown only by colour or an icon; errors not in text; errors not linked to the field | Text error next to the field, `aria-invalid="true"`, `aria-describedby` to the message, focus or a summary on submit |
| [3.3.3 Error Suggestion](https://www.w3.org/WAI/WCAG22/Understanding/error-suggestion) (AA) | "Invalid input" when the code knows what is wrong | Say how to fix it: "Enter a date like 31/12/2026" |
| [3.3.4 Error Prevention (Legal, Financial, Data)](https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data) (AA) | Payments, legal agreements or data deletion submitted in one step with no review, confirm or undo | A review step, a confirmation, or undo |
| [1.3.5 Identify Input Purpose](https://www.w3.org/WAI/WCAG22/Understanding/identify-input-purpose) (AA) | Personal-data fields without `autocomplete` | `autocomplete="email"`, `given-name`, `family-name`, `tel`, `street-address`, `postal-code`, `bday`, `cc-number`, and so on |
| [3.3.7 Redundant Entry](https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry) (A, new in 2.2) | Multi-step flows that ask again for something already entered (address, email, order number) | Pre-fill it, offer "same as above", or let users pick the earlier value |
| [3.3.8 Accessible Authentication (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum) (AA, new in 2.2) | Paste blocked on password or code fields; `autocomplete="off"` on login passwords; split one-time-code boxes that reject paste; puzzle, image or transcription tests with no alternative | Allow paste and password managers (`autocomplete="current-password"`, `one-time-code`); passkeys, email links, or object-recognition alternatives |
| [2.2.1 Timing Adjustable](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable) (A) | Session timeouts or timed forms that drop input with no warning | Warn before expiry and let users extend; keep the input |
| [3.2.6 Consistent Help](https://www.w3.org/WAI/WCAG22/Understanding/consistent-help) (A, new in 2.2) | A help link or chat button that moves position or disappears between pages of one flow | Keep help in the same relative place |

## Visual presentation

| SC | Check in the diff | Usual fix |
| --- | --- | --- |
| [1.4.3 Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum) (AA) | New text colours: under 4.5:1 for normal text, under 3:1 for large (24 px, or 18.66 px bold); text over images | Darker or lighter token; a scrim behind text on images. Disabled controls and logos are exempt |
| [1.4.11 Non-text Contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast) (AA) | Input borders, focus indicators, toggle states, chart lines and meaningful icons under 3:1 against their background | Stronger border and ring tokens |
| [1.4.1 Use of Color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color) (A) | Status dots, required markers, errors, chart series, or in-text links that differ only by colour | Add text, an icon shape, a pattern, or an underline |
| [1.4.4 Resize Text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text) (AA) | `maximum-scale=1` or `user-scalable=no` in the viewport meta; text in fixed-height boxes | Remove the zoom lock; let containers grow |
| [1.4.10 Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow) (AA) | Fixed widths that force sideways scrolling at 320 CSS px (400% zoom) for ordinary content | Fluid widths and breakpoints. Data tables, maps and code may scroll |
| [1.4.12 Text Spacing](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing) (AA) | Fixed `height` and `overflow: hidden` on text containers, so larger line or letter spacing clips text | `min-height` instead of `height`; no clipping |
| [1.3.4 Orientation](https://www.w3.org/WAI/WCAG22/Understanding/orientation) (AA) | Code that locks portrait or landscape without need | Support both |

## Time, motion and status

| SC | Check in the diff | Usual fix |
| --- | --- | --- |
| [4.1.3 Status Messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages) (AA) | Toasts, "Saved", result counts, upload progress, inline submit errors rendered without a live region | `role="status"` or `aria-live="polite"` on a container present before the text changes; `role="alert"` for errors that need attention |
| [2.2.2 Pause, Stop, Hide](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide) (A) | Carousels, tickers, background video or animation that start on their own and last over 5 seconds | A visible pause control; stop after 5 s; respect reduced motion |
| [2.3.1 Three Flashes or Below Threshold](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold) (A) | Blinking or strobing effects faster than three times a second | Remove the flash or slow it down |
| [2.3.3 Animation from Interactions](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions) (AAA) | Parallax, zooming page transitions and scroll-linked motion with no reduced-motion path | `@media (prefers-reduced-motion: reduce)`, Tailwind `motion-safe:`/`motion-reduce:`, Framer Motion `useReducedMotion`, SwiftUI `accessibilityReduceMotion`, Android "remove animations" setting |
| [1.2.2 Captions (Prerecorded)](https://www.w3.org/WAI/WCAG22/Understanding/captions-prerecorded) (A) | New `<video>` with speech and no `<track kind="captions">` | Add captions |

## Native platforms

The same criteria apply to native apps in spirit. Quick mapping for diffs:

- SwiftUI: `.accessibilityLabel`, `.accessibilityHint`, `.accessibilityAddTraits(.isButton)` (prefer a real `Button`), `.accessibilityHidden(true)` for decoration, `Image(decorative:)`, Dynamic Type via text styles instead of fixed sizes, `.accessibilityElement(children: .combine)` for rows.
- Jetpack Compose: `contentDescription` on `Icon` and `Image` (null only for decoration), `Modifier.semantics { role = Role.Button }`, `Modifier.clickable(onClickLabel = ...)`, `Modifier.minimumInteractiveComponentSize()` for 48 dp touch targets, `sp` for text so system scaling works.
- Android views: `android:contentDescription`, `android:labelFor`, `importantForAccessibility="no"` for decoration.
