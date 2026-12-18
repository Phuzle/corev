# Design-token drift

A token is a named design value: a colour role, a spacing step, a radius, a type size, a shadow, a z-index layer, a breakpoint. Drift is a literal value in a component where a token exists. It costs three things: dark mode and theming stop working for that element, the next palette change misses it, and near-duplicates pile up (`#6b7280`, `#6b7281`, `#6c727f`).

Before reporting drift, find the tokens. If the project has none, a literal is not drift.

## Where tokens live

| Stack | Token source | What drift looks like |
| --- | --- | --- |
| Plain CSS | `--color-*`, `--space-*` custom properties in `:root` / `[data-theme]` | `color: #374151` next to `color: var(--text-muted)` |
| SCSS / Less | `$brand-primary`, `@spacing-md`, maps like `map-get($space, 3)` | `padding: 18px` in a partial that imports `_tokens.scss` |
| Tailwind v4 | `@theme` / `@theme inline` in the main CSS file | `text-[#1a73e8]`, `p-[18px]`, `rounded-[7px]`, `text-[13px]`, `shadow-[0_2px_8px_rgba(0,0,0,.2)]` |
| Tailwind v3 | `theme.extend` in `tailwind.config.*` | Same arbitrary values; raw palette (`bg-blue-500`) where `bg-primary` is configured |
| shadcn/ui | CSS variables (`--background`, `--primary`, `--muted-foreground`, `--destructive`, `--radius`) mapped in `@theme inline` | `bg-white`, `text-black`, `text-gray-500`, `border-gray-200`, `bg-red-600` instead of `bg-background`, `text-foreground`, `text-muted-foreground`, `border`, `bg-destructive` |
| CSS-in-JS (styled-components, Emotion) | `theme.colors.*`, `theme.space[n]` via `ThemeProvider` | `color: #333` in a styled block; `${({ theme }) => ...}` used elsewhere in the file |
| MUI | `theme.palette`, `theme.spacing()`, `sx={{ color: "text.secondary", p: 2 }}` | `sx={{ color: "#757575", padding: "12px" }}` |
| Chakra, Mantine | theme keys as style props (`color="gray.600"`, `p={4}`) | `style={{ color: "#4a5568" }}` |
| Vue / Svelte scoped styles | the same CSS variables, often from a global stylesheet | literals inside `<style scoped>` while siblings use `var(--...)` |
| SwiftUI | Asset catalog colours (`Color("Accent")`, `Color.accentColor`), semantic colours (`.primary`, `.secondary`, `Color(.systemBackground)`), text styles (`.font(.body)`) | `Color(red:green:blue:)`, `Color(hex:)`, `.font(.system(size: 13))`, `.padding(13)` when the app has a spacing enum |
| Jetpack Compose | `MaterialTheme.colorScheme.*`, `MaterialTheme.typography.*`, `MaterialTheme.shapes.*`, a `Dimens` object | `Color(0xFF1A73E8)`, `fontSize = 13.sp`, `RoundedCornerShape(7.dp)` |
| Android views | `@color/`, `@dimen/`, `?attr/colorPrimary`, text appearances | `android:textColor="#757575"`, `android:padding="13dp"` |

## Literals to look for in a diff

- Colour literals: `#[0-9a-fA-F]{3,8}\b`, `rgba?\(`, `hsla?\(`, `oklch\(`, `Color\(0x`, `Color\(red:`, `UIColor\(red:`.
- Tailwind arbitrary values: `-\[` inside a class string (`w-[`, `text-[`, `bg-[`, `p-[`, `rounded-[`, `z-[`).
- Raw palette classes in a semantic-token project: `(bg|text|border|ring|fill|stroke)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}`.
- Inline styles with numbers: `style={{ ... }}`, `:style="{ ... }"`, `style="margin-top: 12px"`.
- Ad-hoc layers: `z-index` values like `999`, `9999`, `2147483647`.
- Font sizes in px where the scale is rem or named steps; line heights as px.
- Breakpoints as literals in media queries (`@media (max-width: 767px)`) when the project defines them (`$bp-md`, `screen('md')`, `md:`).

## Mapping a literal to a token

1. Find the role, not the nearest value. Grey text under a title is `muted-foreground` even if a different grey is numerically closer.
2. Check both themes. A literal that matches the light token is still wrong in dark mode.
3. If no token fits the role, say so and suggest adding one in the token file (both themes) rather than reusing a token for a different role.
4. Spacing off the scale by 1 to 2 px (`13px` where the scale has 12 and 16) is usually a designer intent mismatch: suggest the nearest step and mention it.

## When a literal is fine

- Inside the token files themselves.
- Brand marks, logos, illustrations, and third-party brand colours (a "Sign in with GitHub" button that must use GitHub's colours).
- HTML email templates: many clients ignore CSS variables and classes.
- Chart series colours defined once in a palette constant and reused.
- Values with no token equivalent and no theming impact: `0`, `1px` hairlines, `100%`, `50%` for circles, `calc()` from tokens, icon and avatar sizes.
- A deliberate one-off with a comment explaining it.
- Projects with no token system at all. Then the finding, if any, is inconsistency inside the change itself, and it is a nit.

## Dark mode and contrast side effects

Hard-coded light colours usually fail in dark mode: `bg-white` cards on a dark page, `text-gray-900` on `bg-background` in dark mode (near-invisible), borders that disappear. When reporting drift in a themed app, check the `.dark` / `prefers-color-scheme: dark` / `@Environment(\.colorScheme)` / `isSystemInDarkTheme()` path and raise the severity if the element becomes unreadable there.
