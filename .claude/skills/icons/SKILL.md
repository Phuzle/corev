---
name: icons
description: Use when adding or changing anything visible in corev's web UI (web/, the mockups, the site) — buttons, nav, lists, statuses, empty states, and any mention of a third-party product such as Anthropic, Claude, OpenAI, Google, GitHub, GitLab, Slack, Jira or a programming language. Covers when an icon is required, lucide for UI icons, official brand marks for products, where brand SVGs come from, and the corev logo and accent colours.
---

# Icons and brand marks in corev

corev uses icons generously: a reader should recognise a row, a button or a product by its icon before reading its label. Two kinds of icon, never mixed up:

- **UI icons**: lucide (`lucide-react`), for actions, objects and states that belong to corev.
- **Brand marks**: the official logo of a third-party product, for anything that names that product.

## Where an icon is required

- Every sidebar and nav item, tab, menu item and command palette entry.
- Every button with a verb (Run, Post, Rerun, Import, Publish, Export, Test connection, Copy). Icon-only buttons need an `aria-label` and a `Tooltip`.
- Every status (queued, running, done, failed, posted, blocked, locked, fixed, outdated) and every severity, as icon plus colour plus text, never colour alone.
- Every list row whose type matters: finding category, file type, event type, connector, git host, channel, skill source.
- Every empty state (`Empty` with an icon) and every alert or toast.
- Every place a third-party product is named: model providers and models, git hosts, chat apps, issue trackers, sign-in providers, languages, infra tools, editors and agent tools whose rules corev imports. The mark goes before the name, the same size as a lucide icon (`size-4` in rows and buttons, `size-5` to `size-6` in cards and pickers).

Skip an icon only where it repeats the one right next to it (a row's own icon again in its first column), or in running prose.

## UI icons (lucide)

- Import named icons from `lucide-react`. One concept keeps one icon everywhere: pick it once and reuse it (e.g. `Bot` for agents, `Workflow` for groups, `BookOpen` for skills, `Plug` for connectors, `GitPullRequest` for reviews, `ShieldCheck` for guardrails, `Lock` for locked policies, `Sparkles` for Cori).
- Inside `Button` lucide icons size themselves; elsewhere use `size-4` and `text-muted-foreground` unless the icon carries a status colour.
- Never draw a UI icon as a custom SVG when lucide has one. The corev logo is the only custom glyph.

## Brand marks

- Render them with the `BrandIcon` component (`web/src/components/brand-icon.tsx`): `<BrandIcon brand="anthropic" />`. Never inline a brand SVG in a screen, and never approximate one with a lucide icon or a letter avatar.
- Sources, in order:
  1. **Simple Icons** (`simple-icons` package, CC0): import single icons by name (`import { siGithub } from "simple-icons"`) so unused marks are tree-shaken. It has anthropic, claude, googlegemini, google, mistralai, deepseek, ollama, lmstudio, openrouter, huggingface, googlecloud, github, gitlab, gitea, forgejo, codeberg, bitbucket, discord, googlechat, mattermost, jira, linear, okta, keycloak, authentik, docker, kubernetes, terraform, githubactions, cursor, windsurf, cline, githubcopilot, and the language and runtime marks.
  2. **The company's own brand or press page**, for marks Simple Icons doesn't carry (it removed some at the owners' request): OpenAI, Groq, AWS and Bedrock, Microsoft, Azure, Azure DevOps, Microsoft Teams and Entra, Slack, Together, Fireworks, Cerebras, xAI, Vertex AI. Save the official SVG to `web/src/assets/brands/<brand>.svg`, unmodified except for removing scripts, metadata and fixed width/height, and register it in `BrandIcon`.
- Record every mark that isn't from Simple Icons in `web/src/assets/brands/SOURCES.md`: brand, file, source URL, date fetched, and the brand's usage rules in one line.
- Use marks only to identify the product (e.g. "Anthropic connector", "Post to GitHub"). Don't recolour, stretch, rotate, combine or animate them, and don't put them where they could suggest the company endorses corev.
- Colour: full brand colour in pickers, connection cards and the marketplace; `currentColor` (monochrome) in dense rows, nav and badges. Check that a mark stays visible in dark mode; brands with a dark mark (GitHub, Anthropic, Ollama, xAI) render in `currentColor` there.
- An unknown or user-defined product (a custom OpenAI-compatible URL, a private registry) gets a lucide icon (`Server`, `Globe`, `Package`), never a made-up logo.

## The corev logo and colours

- The corev mark is **logo D in Ember**, from `web/src/mockups/brand/logos.tsx` (moving to `web/src/components/logo.tsx` with the real UI). The brand mark is always Ember, whatever accent the user picks.
- The UI **accent** is a user setting: **Plum** (default), Ember, Indigo, Lagoon, Moss, Mono; with light, dark or system theme. Accents are CSS variables on a `data-accent` attribute in `web/src/index.css`; components use `bg-primary`, `text-primary`, `ring-ring` and never name an accent colour directly.
- Brand marks of other products keep their own colours and never take the accent.

## Checklist before you finish

- Every new button, nav item, status, row type and empty state has an icon.
- Every product name has its `BrandIcon`; no inline brand SVGs, no letter avatars standing in for a brand.
- New non-Simple-Icons marks are in `web/src/assets/brands/` and listed in `SOURCES.md`.
- Icon-only controls have `aria-label` and a tooltip; status is never shown by colour alone.
- Checked in light and dark, and with at least two accents (Plum and Mono).
