---
name: lang-css
description: CSS, SCSS, Less and Tailwind traps that break layout, such as stacking contexts and z-index, fixed elements in transformed parents, mobile 100vh, overflow clipping, flex truncation, specificity escalation, janky animations, leaky global selectors, Sass deprecations and purged dynamic classes.
kind: language
languages: [css]
default: auto
version: 1
---
Read each rule in context: its selector's specificity, the ancestors it renders under, and the pipeline (CSS modules, Sass version, PostCSS, Tailwind config, `browserslist`) decide what it does. Report what a user sees break on a real screen. Design-token drift and layout at breakpoints belong to the `ui` skill; focus visibility, contrast and motion policy to `accessibility`. Tailwind class strings live in markup and component files: apply those items wherever they appear in the change.

## What to look for

1. **Stacking contexts and `z-index`.**
   - `z-index` only competes inside one stacking context. An ancestor with `transform`, `opacity` below 1, `filter`, `backdrop-filter`, `perspective`, `mix-blend-mode`, `isolation: isolate`, `contain: paint`, `will-change: transform` or `opacity`, or a `position` plus `z-index` creates one, so a dropdown or modal with `z-index: 9999` inside it still paints under a sibling of that ancestor. Remove the context from the ancestor, or render the overlay in a portal at the root.
   - `z-index` on a `position: static` element does nothing (flex and grid items excepted).
   - New magic numbers (`z-index: 99999`) racing existing ones, when the project has a z-index scale.
2. **Fixed and sticky that stop working.**
   - `position: fixed` inside an ancestor with `transform`, `filter`, `backdrop-filter`, `perspective`, `contain: paint` or `will-change: transform` is positioned and sized against that ancestor, not the viewport: a "fixed" header scrolls away, a backdrop with `inset: 0` covers only the card. Common source: `transform: translateZ(0)` added as a "GPU hint", or an animation library leaving `transform` on a wrapper.
   - `position: sticky` needs a `top` (or `bottom`), a parent taller than itself, and no ancestor between it and the scroller with `overflow: hidden`, `auto` or `scroll`. `overflow: clip` doesn't break it.
3. **Viewport units on mobile.** `height: 100vh` is the largest viewport on iOS Safari and Chrome Android (toolbars hidden), so a full-height layout hides its bottom bar or submit button under the browser UI. Use `100dvh` (or `100svh`) after a `100vh` fallback line. `width: 100vw` includes the vertical scrollbar on desktop and causes a horizontal scrollbar.
4. **Overflow and truncation.**
   - `overflow: hidden` on a container clips absolutely positioned dropdowns, tooltips and date pickers inside it, cuts off focus outlines and shadows, and breaks sticky descendants. Move the popup to a portal, or clip a different element.
   - Flex items default to `min-width: auto`, so a long word, URL or `white-space: nowrap` child makes the item wider than its share instead of shrinking. Add `min-width: 0` to the flex item (and `min-height: 0` in column layouts that scroll). In grid, `1fr` is `minmax(auto, 1fr)`: use `minmax(0, 1fr)`.
   - `text-overflow: ellipsis` only works with `overflow: hidden` and `white-space: nowrap` on the same block-level element, and with a width that can actually shrink (see above). Multi-line clamping needs `display: -webkit-box`, `-webkit-box-orient: vertical`, `-webkit-line-clamp` and `overflow: hidden`.
5. **Specificity and `!important`.**
   - A new `!important`, an ID selector, or a longer chain (`.page .card .title span`) added to win against another rule: the next change needs something stronger still. Fix source order, lower the other rule, or put third-party CSS in a lower `@layer`. Tailwind's important modifier (`!mt-0`, or `mt-0!` in v4) is the same escalation.
   - `!important` in a shared component's stylesheet blocks every consumer's override.
   - `:is()`, `:not()` and `:has()` take the specificity of their most specific argument (`:is(#nav, .menu) a` counts an ID); `:where()` is always zero, which suits resets and library defaults meant to be overridden.
6. **Animation cost and motion.**
   - Animating or transitioning `width`, `height`, `top`, `left`, `margin` or `padding` runs layout every frame and stutters on low-end phones: animate `transform` and `opacity`. `transition: all` animates layout properties nobody intended.
   - `will-change` on many elements or set permanently creates a compositor layer each (GPU memory), plus a stacking context and a containing block for fixed children. Set it just before an animation, or leave it out.
   - New animations, parallax, auto-advancing carousels or `scroll-behavior: smooth` with no `@media (prefers-reduced-motion: reduce)` override.
   - `outline: none` on `:focus` with no `:focus-visible` replacement removes the keyboard focus indicator (the accessibility skill owns the details).
7. **Scope leaks.**
   - Component or page stylesheets with bare element or generic selectors (`button {}`, `h2 {}`, `.title {}`, `* {}`, `body {}`) apply app-wide once the file is imported, and the result depends on import order.
   - In CSS modules, a top-level `:global(.foo)` or `:global { ... }` block escapes the module's scope. Nest it under a local class instead: `.root :global(.ql-editor) {}`.
8. **Values and units.**
   - `calc()` needs whitespace around `+` and `-`: `calc(100%-2rem)` is invalid and the whole declaration is dropped. `*` and `/` don't need it.
   - `var(--x)` with no fallback where `--x` may be undefined (a theme or wrapper that doesn't set it): the declaration becomes invalid at computed-value time and the property falls back to its inherited or initial value, not to an earlier declaration in the same rule. Give a fallback: `var(--brand, #0a66c2)`.
   - A custom property holding a bare number glued to a unit: `var(--gap)px` is two tokens and invalid. Use `calc(var(--gap) * 1px)`, or store the unit in the property.
   - `font-size` in `px` ignores the user's browser font-size setting: use `rem` for text. `px` is fine for borders, shadows and hairlines.
   - Physical properties (`margin-left`, `padding-right`, `left`, `border-left`, `text-align: left`) in a project that supports right-to-left locales: use logical ones (`margin-inline-start`, `padding-inline-end`, `inset-inline-start`, `text-align: start`).
9. **Loading.** `@import` in plain CSS served to the browser loads serially (the imported file is only requested after the importing one arrives), and an `@import` placed after other rules (anything but `@charset` and `@layer` statements) is ignored. Fine when a bundler or `postcss-import` inlines it.
10. **Sass and Less.**
    - Sass `@import` is deprecated in Dart Sass 1.80 and goes away in 3.0: use `@use` and `@forward`. `@import` also loads the file again at each import and makes every variable global.
    - `/` as division (`$gutter / 2`) is deprecated since Dart Sass 1.33: use `math.div($gutter, 2)` with `@use "sass:math"`, or `calc()`. Global functions such as `map-get` and `darken` are deprecated in 1.80 in favour of `map.get` and `color.adjust`.
    - Nesting deeper than three levels compiles to long, high-specificity selectors. `&`-concatenated names (`&-icon`, `&__title`) produce class names that don't appear in the source, so a search for `.card-icon` finds nothing: flag new ones in a codebase that doesn't already use the pattern.
11. **Tailwind.**
    - Class names built at runtime (`` `bg-${color}-500` ``, `"text-" + size`) are never generated: Tailwind only finds complete class strings in source files, so the element is unstyled. Map to full names (`{ red: "bg-red-500", green: "bg-green-500" }[color]`) or safelist them.
    - Conflicting utilities on one element (`p-2 p-4`, `hidden flex`, a `className` prop appended to defaults): the winner depends on the order of the generated CSS, not the class attribute. Merge with `tailwind-merge` (`twMerge`, often wrapped as `cn`).
    - Arbitrary values that duplicate theme tokens (`mt-[13px]`) belong to the `ui` skill.

## How to report

- **critical**: users can't complete a core task: a checkout or submit button hidden under the mobile toolbar by `100vh`, a modal painted under the page or a backdrop that doesn't cover it, a component stylesheet restyling every `button` in the app, purged Tailwind classes leaving a production screen unstyled.
- **major**: visible breakage in realistic conditions: a dropdown clipped by `overflow: hidden`, text overflowing a card because a flex item lacks `min-width: 0`, a dropped `calc()` declaration, a "fixed" header scrolling with a transformed parent, conflicting utilities, `outline: none` with no replacement, `var()` with no fallback in a theme that lacks the property.
- **minor**: fragile or costly: a new `!important`, `px` font sizes, physical properties in an RTL-capable app, layout-property transitions on small elements, Sass `@import` or `/` division (warnings now, errors in a future Dart Sass).
- **nit**: property order, colour notation, selector naming. Usually skip.

Good finding:

> **major** · `src/layouts/AppShell.module.css:4`: the new `transform: translateZ(0)` on `.shell` makes it the containing block for every `position: fixed` descendant. The toast stack and the confirm dialog's backdrop (`inset: 0`) are now sized to `.shell` and scroll with it, so the backdrop no longer covers the header and the page behind stays clickable. Remove the transform; it isn't needed for any animation here.

Good suggestion (truncate a title inside a flex row):

```css
.row__main {
  flex: 1;
  min-width: 0; /* allow the item to shrink below its content width */
}

.row__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
```

## Not a finding

- `!important` in utilities meant to win (`.sr-only`, `.hidden`, `[hidden]`), in overrides of third-party widgets that can't be reached otherwise, or under `@media print`.
- `height: 100vh` followed by `height: 100dvh` (the fallback pattern), or on desktop-only surfaces.
- `px` for borders, outlines, shadows, radii, icon sizes and media queries.
- `overflow: hidden` on an image crop, avatar or other box with no popups or focusable children.
- `outline: none` paired with a visible `:focus-visible` style, or on `:focus:not(:focus-visible)`.
- `z-index` values taken from the project's scale or tokens.
- Missing vendor prefixes when Autoprefixer is configured; features unsupported only by browsers outside the project's `browserslist`.
- `&__element` and `&--modifier` in a Sass codebase that already uses BEM with `&` throughout.
- `:global` nested under a local class in a CSS module to style a third-party widget.
- Tailwind classes chosen by a condition as complete literals (`active ? "bg-blue-600" : "bg-gray-200"`), including through `clsx` or `cn`.
- Generated, minified or vendored CSS (`dist/`, `vendor/`, `*.min.css`).

## References

- [references/examples.md](references/examples.md): before/after CSS for stacking contexts, fixed-in-transform, flex truncation, viewport units, Sass modules and Tailwind class maps.
