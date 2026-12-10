# CSS traps: before and after

## A modal under the page: stacking context

```css
/* Before: .sidebar creates a stacking context (opacity), so the dropdown inside it,
   z-index 1000 or not, paints under .main, a later sibling with its own z-index. */
.sidebar { position: relative; opacity: 0.98; }
.main    { position: relative; z-index: 1; }
.sidebar .menu { position: absolute; z-index: 1000; }

/* After: drop the property that creates the context, or render .menu in a portal. */
.sidebar { position: relative; }
```

Properties that create a stacking context: `position` with `z-index` other than `auto`, `position: fixed` or `sticky`,
flex or grid items with `z-index`, `opacity` below 1, `transform`, `scale`, `rotate`, `translate`, `filter`,
`backdrop-filter`, `perspective`, `clip-path`, `mask`, `mix-blend-mode`, `isolation: isolate`, `contain: paint` or
`layout`, and `will-change` naming any of these.

## `position: fixed` inside a transformed ancestor

```css
/* Before: .page now contains every fixed descendant; the backdrop covers .page only. */
.page     { transform: translateZ(0); }
.backdrop { position: fixed; inset: 0; }

/* After: remove the transform from .page. If an animation needs its own layer, put it on the animated element. */
.backdrop { position: fixed; inset: 0; }
```

Ancestors that capture `position: fixed`: `transform` (or `translate`, `scale`, `rotate`), `perspective`, `filter`,
`backdrop-filter`, `contain: paint` or `layout`, `container-type: size` or `inline-size`, and `will-change: transform`.

## Truncation inside a flex row

```css
/* Before: the title never truncates; a long name pushes the buttons off-screen. */
.row        { display: flex; gap: 0.5rem; }
.row__main  { flex: 1; }
.row__title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* After */
.row__main  { flex: 1; min-width: 0; }
```

The same in grid: `grid-template-columns: 1fr auto` becomes `minmax(0, 1fr) auto`.

## Full-height layouts on mobile

```css
/* Before: the sticky footer with the submit button sits under Safari's toolbar. */
.sheet { height: 100vh; }

/* After: browsers without dynamic viewport units keep the first line. */
.sheet {
  height: 100vh;
  height: 100dvh;
}
```

## Sass modules

```scss
// Before (Dart Sass: deprecation warnings; @import is removed in Dart Sass 3.0)
@import "../styles/variables";

.sidebar {
  width: $sidebar-width / 2;
  color: map-get($palette, muted);
}

// After
@use "sass:map";
@use "sass:math";
@use "../styles/variables" as vars;

.sidebar {
  width: math.div(vars.$sidebar-width, 2);
  color: map.get(vars.$palette, muted);
}
```

`sass-migrator module --migrate-deps <entry>.scss` rewrites `@import` to `@use` across a tree, and
`sass-migrator division` rewrites `/` division.

## Tailwind: dynamic and conflicting classes

```tsx
// Before: none of these classes exist in the build output.
<span className={`bg-${tone}-100 text-${tone}-800`}>{label}</span>

// After: every class appears in full in the source.
const TONES = {
  green: "bg-green-100 text-green-800",
  red: "bg-red-100 text-red-800",
  gray: "bg-gray-100 text-gray-800",
} as const;
<span className={TONES[tone]}>{label}</span>
```

```tsx
// Before: `p-2` from the default and `p-4` from the caller both apply; CSS order decides.
<button className={`p-2 rounded ${className}`} />

// After
import { twMerge } from "tailwind-merge";
<button className={twMerge("p-2 rounded", className)} />
```

## Custom property fallbacks

```css
/* Before: inside a widget rendered outside .theme-dark/.theme-light, --surface is undefined,
   so background becomes its initial value (transparent), not the white declared above it. */
.card {
  background: white;
  background: var(--surface);
}

/* After */
.card { background: var(--surface, white); }
```
