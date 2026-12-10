// Fake data for the memory screens. Nothing here talks to the API.
// Memory: scopes, tabs, entries, proposals, history and permissions for the
// memory screens, MemoryUsedChip and RunMemorySection. Today is 10 Dec 2026.
import { type Edition, type HostId, members, orgs, repos, type Role, roleMatrix, roles, teams, workspaces } from "../data";

export type ScopeLevel = "workspace" | "org" | "team" | "repo";

export interface MemScope {
  id: string;
  level: ScopeLevel;
  name: string;
  host?: HostId;
  editions: Edition[];
  /** Most tokens the scope may hold. */
  limit: number;
  /** Most tokens from this scope that one run includes. */
  runBudget: number;
  /** Repo scopes: the owning team and the repo's languages, for matching at run time. */
  team?: string;
  languages?: string[];
}

const LIMIT: Record<ScopeLevel, number> = { workspace: 16000, org: 16000, team: 6000, repo: 8000 };
const RUN_BUDGET: Record<ScopeLevel, number> = { workspace: 2000, org: 2000, team: 1500, repo: 3000 };

export const memScopes: MemScope[] = [
  { id: "ws-personal", level: "workspace", name: workspaces[0].name, editions: ["personal"], limit: LIMIT.workspace, runBudget: RUN_BUDGET.workspace },
  { id: "org-acme", level: "org", name: orgs[0].name, editions: ["enterprise"], limit: LIMIT.org, runBudget: RUN_BUDGET.org },
  ...teams.map<MemScope>((t) => ({ id: `team-${t.id}`, level: "team", name: t.name, editions: ["enterprise"], limit: LIMIT.team, runBudget: RUN_BUDGET.team })),
  ...repos.map<MemScope>((r) => ({
    id: `repo-${r.id}`,
    level: "repo",
    name: r.name,
    host: r.host,
    editions: r.host === "local" ? ["personal"] : ["personal", "enterprise"],
    limit: LIMIT.repo,
    runBudget: RUN_BUDGET.repo,
    team: r.team,
    languages: r.languages,
  })),
];

/** Icons people can give a tab. */
export type TabIconId = "architecture" | "conventions" | "exceptions" | "glossary" | "ownership" | "security" | "runbook" | "notes" | "preferences" | "ideas";

export interface MemTab {
  id: string;
  scope: string;
  name: string;
  icon: TabIconId;
}

export const memTabs: MemTab[] = [
  { id: "ws-prefs", scope: "ws-personal", name: "My preferences", icon: "preferences" },
  { id: "ws-langs", scope: "ws-personal", name: "Languages", icon: "conventions" },

  { id: "org-std", scope: "org-acme", name: "Engineering standards", icon: "conventions" },
  { id: "org-sec", scope: "org-acme", name: "Security", icon: "security" },
  { id: "org-gloss", scope: "org-acme", name: "Glossary", icon: "glossary" },

  { id: "tp-rules", scope: "team-payments", name: "Payments rules", icon: "security" },
  { id: "tpl-infra", scope: "team-platform", name: "Infra conventions", icon: "conventions" },
  { id: "tw-fe", scope: "team-web", name: "Frontend", icon: "conventions" },
  { id: "tm-mobile", scope: "team-mobile", name: "Mobile", icon: "conventions" },

  { id: "pay-arch", scope: "repo-r1", name: "Architecture", icon: "architecture" },
  { id: "pay-conv", scope: "repo-r1", name: "Conventions", icon: "conventions" },
  { id: "pay-exc", scope: "repo-r1", name: "Accepted exceptions", icon: "exceptions" },
  { id: "pay-gloss", scope: "repo-r1", name: "Glossary", icon: "glossary" },
  { id: "pay-own", scope: "repo-r1", name: "Ownership", icon: "ownership" },

  { id: "web-arch", scope: "repo-r2", name: "Architecture", icon: "architecture" },
  { id: "web-exc", scope: "repo-r2", name: "Accepted exceptions", icon: "exceptions" },

  { id: "inf-arch", scope: "repo-r3", name: "Architecture", icon: "architecture" },
  { id: "inf-conv", scope: "repo-r3", name: "Conventions", icon: "conventions" },
  { id: "inf-own", scope: "repo-r3", name: "Ownership", icon: "ownership" },

  { id: "cli-conv", scope: "repo-r5", name: "Conventions", icon: "conventions" },
  { id: "ord-arch", scope: "repo-r7", name: "Architecture", icon: "architecture" },
  { id: "cv-arch", scope: "repo-r8", name: "Architecture", icon: "architecture" },
  { id: "cv-conv", scope: "repo-r8", name: "Conventions", icon: "conventions" },
];

export type ProposalFrom = "rejected" | "accepted" | "profile" | "cori";

export type EntrySource =
  | { kind: "person" }
  /** A `.corev/memory/*.md` file, read from the base branch. Read-only in corev. */
  | { kind: "file"; path: string; ref: string; sha: string }
  /** Proposed by corev and approved by someone. */
  | { kind: "proposal"; from: ProposalFrom; note: Record<Edition, string>; approvedBy: string };

export interface MemEntry {
  id: string;
  scope: string;
  tab: string;
  title: string;
  /** Short markdown. */
  body: string;
  paths: string[];
  languages: string[];
  tags: string[];
  /** A person (Enterprise name; Personal shows "You"), or "corev" for proposals. */
  author: string;
  created: string;
  source: EntrySource;
  lastUsed: string;
  uses: number;
  tokens: number;
  reviewBy?: string;
  /** The review-by date has passed. */
  reviewDue?: boolean;
  stale?: { reason: "paths" | "unused"; detail: string };
}

export const memEntries: MemEntry[] = [
  // ── Personal workspace ──
  {
    id: "ws-flag",
    scope: "ws-personal",
    tab: "ws-prefs",
    title: "What I want flagged",
    body: `- Skip import order and formatting; Biome handles it.
- Flag new branches in business logic that have no test.
- One comment with three examples beats three comments.`,
    paths: [],
    languages: [],
    tags: ["style"],
    author: "Maya Chen",
    created: "4 Jan 2026",
    source: { kind: "person" },
    lastUsed: "4 min ago",
    uses: 302,
    tokens: 120,
  },
  {
    id: "ws-tone",
    scope: "ws-personal",
    tab: "ws-prefs",
    title: "Tone",
    body: "Short and direct. No praise and no *consider maybe*. Say what breaks and how to fix it.",
    paths: [],
    languages: [],
    tags: ["style"],
    author: "Maya Chen",
    created: "4 Jan 2026",
    source: { kind: "person" },
    lastUsed: "4 min ago",
    uses: 298,
    tokens: 70,
  },
  {
    id: "ws-ts",
    scope: "ws-personal",
    tab: "ws-langs",
    title: "TypeScript strictness",
    body: "Projects use `strict` and `noUncheckedIndexedAccess`. Don't suggest `!` non-null assertions or `as` casts to quiet them; narrow the type instead.",
    paths: [],
    languages: ["TypeScript"],
    tags: ["types"],
    author: "Maya Chen",
    created: "11 Feb 2026",
    source: { kind: "person" },
    lastUsed: "4 min ago",
    uses: 164,
    tokens: 110,
  },
  {
    id: "ws-go",
    scope: "ws-personal",
    tab: "ws-langs",
    title: "Go errors",
    body: 'Wrap with `fmt.Errorf("…: %w", err)`. No `panic` outside `main`. Return early instead of nesting.',
    paths: [],
    languages: ["Go"],
    tags: ["errors"],
    author: "Maya Chen",
    created: "11 Feb 2026",
    source: { kind: "person" },
    lastUsed: "2 days ago",
    uses: 41,
    tokens: 100,
  },

  // ── Acme Inc. (org) ──
  {
    id: "org-logging",
    scope: "org-acme",
    tab: "org-std",
    title: "Logging and personal data",
    body: `Never log full emails, card numbers, tokens or request bodies. Use \`redact()\` from \`@acme/log\`; it masks all but the last 4 characters.

Levels: \`error\` pages someone, \`warn\` doesn't, \`info\` is for state changes, \`debug\` is off in production.`,
    paths: [],
    languages: [],
    tags: ["logging", "privacy"],
    author: "Maya Chen",
    created: "12 Jan 2026",
    source: { kind: "person" },
    lastUsed: "4 min ago",
    uses: 1204,
    tokens: 150,
    reviewBy: "12 Jan 2027",
  },
  {
    id: "org-runtimes",
    scope: "org-acme",
    tab: "org-std",
    title: "Supported runtimes",
    body: "Node 22 LTS, Go 1.24 and Python 3.12. Don't suggest APIs newer than these.",
    paths: [],
    languages: ["TypeScript", "Go", "Python"],
    tags: ["runtime"],
    author: "Kenji Tanaka",
    created: "3 Feb 2026",
    source: { kind: "person" },
    lastUsed: "1 h ago",
    uses: 655,
    tokens: 90,
  },
  {
    id: "org-deps",
    scope: "org-acme",
    tab: "org-std",
    title: "New dependencies",
    body: "A new dependency needs one line in the PR description saying why. Prefer what's already in the lockfile. Anything with fewer than 1k weekly downloads gets a security look.",
    paths: [],
    languages: [],
    tags: ["dependencies"],
    author: "Maya Chen",
    created: "3 Feb 2026",
    source: { kind: "person" },
    lastUsed: "38 min ago",
    uses: 233,
    tokens: 110,
  },
  {
    id: "org-secrets",
    scope: "org-acme",
    tab: "org-sec",
    title: "Secrets come from Vault",
    body: "Services read secrets from Vault at start-up through `@acme/config`. A secret in an env file, a test, a Dockerfile or CI YAML is a critical finding, even if it looks fake.",
    paths: [],
    languages: [],
    tags: ["secrets"],
    author: "Arjun Mehta",
    created: "20 Jan 2026",
    source: { kind: "person" },
    lastUsed: "4 min ago",
    uses: 410,
    tokens: 130,
  },
  {
    id: "org-gloss",
    scope: "org-acme",
    tab: "org-gloss",
    title: "Acme words",
    body: `- **Merchant**: a business that sells through Acme. One merchant has many **accounts**.
- **Tenant**: an isolated data partition. Usually one per merchant, not always.
- **Region**: \`eu\` or \`us\`. Data never crosses regions.`,
    paths: [],
    languages: [],
    tags: ["glossary"],
    author: "Maya Chen",
    created: "12 Jan 2026",
    source: { kind: "person" },
    lastUsed: "1 h ago",
    uses: 188,
    tokens: 160,
  },

  // ── Teams ──
  {
    id: "tp-pci",
    scope: "team-payments",
    tab: "tp-rules",
    title: "PCI scope",
    body: "`src/card/**` and `services/vault-proxy/**` are in PCI scope: no request bodies in logs, no new third-party calls, and a second reviewer from Payments.",
    paths: ["src/card/**", "services/vault-proxy/**"],
    languages: ["TypeScript"],
    tags: ["pci"],
    author: "Arjun Mehta",
    created: "8 Mar 2026",
    source: { kind: "person" },
    lastUsed: "4 min ago",
    uses: 140,
    tokens: 170,
  },
  {
    id: "tp-currency",
    scope: "team-payments",
    tab: "tp-rules",
    title: "Zero-decimal currencies",
    body: "JPY and KRW have no minor units. `Money.fromMajor()` handles them; a hand-written `* 100` is a bug.",
    paths: [],
    languages: ["TypeScript"],
    tags: ["money"],
    author: "Sofia Rossi",
    created: "22 Apr 2026",
    source: { kind: "person" },
    lastUsed: "yesterday",
    uses: 51,
    tokens: 120,
  },
  {
    id: "tpl-naming",
    scope: "team-platform",
    tab: "tpl-infra",
    title: "Resource naming",
    body: "`<team>-<service>-<env>-<region>`, lower case, hyphens. Tag every resource with `owner`, `cost-center` and `env`.",
    paths: [],
    languages: ["Terraform"],
    tags: ["naming"],
    author: "Kenji Tanaka",
    created: "1 Apr 2026",
    source: { kind: "person" },
    lastUsed: "1 h ago",
    uses: 88,
    tokens: 140,
  },
  {
    id: "tpl-alerts",
    scope: "team-platform",
    tab: "tpl-infra",
    title: "Alerts need a runbook",
    body: "Every Prometheus alert rule has a `runbook_url` annotation that resolves. Alerts without one don't page.",
    paths: [],
    languages: ["YAML"],
    tags: ["alerting"],
    author: "Kenji Tanaka",
    created: "1 Apr 2026",
    source: { kind: "person" },
    lastUsed: "2 days ago",
    uses: 23,
    tokens: 160,
  },
  {
    id: "tw-ds",
    scope: "team-web",
    tab: "tw-fe",
    title: "Design system first",
    body: "Use components from `@acme/design-system`. A local copy of a design-system component is a finding; extend it with `className` instead.",
    paths: [],
    languages: ["TypeScript", "CSS"],
    tags: ["ui"],
    author: "Liam O'Brien",
    created: "15 May 2026",
    source: { kind: "person" },
    lastUsed: "38 min ago",
    uses: 260,
    tokens: 130,
  },
  {
    id: "tw-a11y",
    scope: "team-web",
    tab: "tw-fe",
    title: "Accessibility basics",
    body: "Icon-only buttons need an `aria-label`. Don't remove focus outlines. Colour is never the only signal.",
    paths: [],
    languages: ["TypeScript", "CSS"],
    tags: ["a11y"],
    author: "Fatima Zahra",
    created: "15 May 2026",
    source: { kind: "person" },
    lastUsed: "38 min ago",
    uses: 175,
    tokens: 150,
  },
  {
    id: "tm-release",
    scope: "team-mobile",
    tab: "tm-mobile",
    title: "Release trains",
    body: "A release is cut every second Tuesday from `release/*`. Fixes to a cut branch land on `main` first, then get cherry-picked.",
    paths: [],
    languages: ["Swift", "Kotlin"],
    tags: ["release"],
    author: "Fatima Zahra",
    created: "2 Jun 2026",
    source: { kind: "person" },
    lastUsed: "yesterday",
    uses: 34,
    tokens: 120,
  },
  {
    id: "tm-flags",
    scope: "team-mobile",
    tab: "tm-mobile",
    title: "Remote config, not builds",
    body: "Kill switches and copy changes go through remote config so they ship without an app update.",
    paths: [],
    languages: ["Swift", "Kotlin"],
    tags: ["flags"],
    author: "Fatima Zahra",
    created: "2 Jun 2026",
    source: { kind: "person" },
    lastUsed: "yesterday",
    uses: 22,
    tokens: 110,
  },
  {
    id: "tm-type",
    scope: "team-mobile",
    tab: "tm-mobile",
    title: "Dynamic type",
    body: "Text scales with the system font size. A fixed height on a text container is a finding.",
    paths: [],
    languages: ["Swift", "Kotlin"],
    tags: ["a11y"],
    author: "Noah Williams",
    created: "9 Jul 2026",
    source: { kind: "person" },
    lastUsed: "3 days ago",
    uses: 19,
    tokens: 100,
  },

  // ── acme/payments ──
  {
    id: "pay-webhooks",
    scope: "repo-r1",
    tab: "pay-arch",
    title: "Webhook delivery pipeline",
    body: `Outbound webhooks go \`enqueue()\` → \`deliveries\` table → \`worker/deliver.ts\`.

- Retries live in \`src/webhooks/retry.ts\`, capped at \`config.webhooks.maxAttempts\`.
- Receivers dedupe on \`endpointId\` + \`eventId\`. Never derive the key from request headers.
- A delivery is final once \`status\` is \`delivered\` or \`dead\`; nothing moves it back.`,
    paths: ["src/webhooks/**", "worker/**"],
    languages: ["TypeScript"],
    tags: ["webhooks", "idempotency"],
    author: "Sofia Rossi",
    created: "14 Aug 2026",
    source: { kind: "person" },
    lastUsed: "4 min ago",
    uses: 214,
    tokens: 180,
  },
  {
    id: "pay-money",
    scope: "repo-r1",
    tab: "pay-arch",
    title: "Money is integer minor units",
    body: `Amounts are \`bigint\` minor units (cents) everywhere. \`Money\` in \`src/lib/money.ts\` is the only place that formats or converts.

A \`number\` amount, \`parseFloat\` on a price or \`toFixed(2)\` outside \`Money\` is a bug.`,
    paths: ["src/**"],
    languages: ["TypeScript", "SQL"],
    tags: ["money"],
    author: "Arjun Mehta",
    created: "2 Jul 2026",
    source: { kind: "person" },
    lastUsed: "4 min ago",
    uses: 388,
    tokens: 140,
  },
  {
    id: "pay-ledger",
    scope: "repo-r1",
    tab: "pay-arch",
    title: "Ledger is append-only",
    body: `Rows in \`ledger_entries\` are never updated or deleted. A correction is a new reversing entry that points at the original with \`reverses_id\`.

A migration that runs \`UPDATE\` or \`DELETE\` on \`ledger_entries\` needs sign-off from the Payments team.`,
    paths: ["db/migrations/**", "src/ledger/**"],
    languages: ["SQL", "TypeScript"],
    tags: ["ledger"],
    author: "Kenji Tanaka",
    created: "3 Mar 2026",
    source: { kind: "file", path: ".corev/memory/architecture.md", ref: "main", sha: "7d03b1e" },
    lastUsed: "yesterday",
    uses: 96,
    tokens: 220,
  },
  {
    id: "pay-errors",
    scope: "repo-r1",
    tab: "pay-conv",
    title: "Error handling",
    body: `Throw \`AppError\` subclasses from \`src/errors.ts\`, never a bare \`Error\`.

- Route handlers don't catch: \`withErrors()\` maps errors to responses.
- Log once, at the boundary. Don't log and rethrow.
- Retryable failures set \`retryable: true\`; the queue reads it.`,
    paths: ["src/**/*.ts"],
    languages: ["TypeScript"],
    tags: ["errors"],
    author: "Maya Chen",
    created: "21 Jun 2026",
    source: { kind: "person" },
    lastUsed: "2 h ago",
    uses: 142,
    tokens: 160,
    reviewBy: "15 Jan 2027",
  },
  {
    id: "pay-flags",
    scope: "repo-r1",
    tab: "pay-conv",
    title: "Feature flags",
    body: `Read flags with \`flags.isOn(name, ctx)\`. Never read \`process.env.FLAG_*\` directly.

Remove the flag and its dead branch within two releases of reaching 100%.`,
    paths: ["src/**"],
    languages: ["TypeScript"],
    tags: ["flags"],
    author: "corev",
    created: "19 Oct 2026",
    source: {
      kind: "proposal",
      from: "accepted",
      note: {
        personal: "You accepted 6 findings about reading `process.env.FLAG_*` directly.",
        enterprise: "Findings about reading `process.env.FLAG_*` directly were accepted 6 times.",
      },
      approvedBy: "Arjun Mehta",
    },
    lastUsed: "3 days ago",
    uses: 38,
    tokens: 120,
  },
  {
    id: "pay-checkout",
    scope: "repo-r1",
    tab: "pay-conv",
    title: "Checkout v1 callbacks",
    body: "Checkout v1 handlers in `src/checkout-v1/**` still use callbacks. Don't suggest converting them to `async`/`await`: they're being deleted.",
    paths: ["src/checkout-v1/**"],
    languages: ["TypeScript"],
    tags: ["legacy"],
    author: "Arjun Mehta",
    created: "9 Feb 2026",
    source: { kind: "person" },
    lastUsed: "29 days ago",
    uses: 61,
    tokens: 90,
    stale: { reason: "paths", detail: "`src/checkout-v1/**` no longer exists on main. It was removed in 4be91c2 on 12 Nov." },
  },
  {
    id: "pay-scripts",
    scope: "repo-r1",
    tab: "pay-exc",
    title: "`console.log` in ops scripts",
    body: "`scripts/**` holds one-off ops scripts that people run by hand. `console.log`, top-level `await` and `process.exit()` are fine there.",
    paths: ["scripts/**"],
    languages: ["TypeScript"],
    tags: ["scripts"],
    author: "corev",
    created: "2 Nov 2026",
    source: {
      kind: "proposal",
      from: "rejected",
      note: {
        personal: "You rejected 4 findings about `console.log` in `scripts/**` with the reason 'ops scripts, run by hand'.",
        enterprise: "Sofia Rossi rejected 4 findings about `console.log` in `scripts/**` with the reason 'ops scripts, run by hand'.",
      },
      approvedBy: "Arjun Mehta",
    },
    lastUsed: "yesterday",
    uses: 22,
    tokens: 80,
  },
  {
    id: "pay-reports",
    scope: "repo-r1",
    tab: "pay-exc",
    title: "Raw SQL in reports",
    body: `\`src/reports/*.sql.ts\` uses raw SQL on purpose, against the read replica. Don't suggest the query builder.

Injection checks still apply: every value must be a \`$1\`-style parameter.`,
    paths: ["src/reports/**"],
    languages: ["SQL", "TypeScript"],
    tags: ["reports", "sql"],
    author: "Priya Nair",
    created: "1 Sep 2026",
    source: { kind: "person" },
    lastUsed: "6 days ago",
    uses: 17,
    tokens: 130,
    reviewBy: "1 Dec 2026",
    reviewDue: true,
  },
  {
    id: "pay-fixtures",
    scope: "repo-r1",
    tab: "pay-exc",
    title: "Card numbers in test fixtures",
    body: "`test/fixtures/**` contains Stripe's published test card numbers (`4242 4242 4242 4242` and others). They're public test values, not secrets.",
    paths: ["test/fixtures/**"],
    languages: ["TypeScript"],
    tags: ["tests"],
    author: "Priya Nair",
    created: "11 Mar 2026",
    source: { kind: "person" },
    lastUsed: "28 Aug 2026",
    uses: 9,
    tokens: 70,
    stale: { reason: "unused", detail: "Not used in 104 days. No change since then has touched `test/fixtures/**`." },
  },
  {
    id: "pay-payout",
    scope: "repo-r1",
    tab: "pay-gloss",
    title: "Payout vs settlement",
    body: `- **Payout**: money we send to a merchant's bank account.
- **Settlement**: the card processor paying us.

They move in opposite directions. Don't rename one to the other.`,
    paths: [],
    languages: [],
    tags: ["payouts"],
    author: "Arjun Mehta",
    created: "2 Jul 2026",
    source: { kind: "person" },
    lastUsed: "today",
    uses: 31,
    tokens: 110,
  },
  {
    id: "pay-idem",
    scope: "repo-r1",
    tab: "pay-gloss",
    title: "Idempotency key",
    body: "The `(endpoint_id, event_id)` pair a receiver uses to drop repeats, sent as the `Idempotency-Key` header. Never generated per attempt: every retry of one event carries the same key.",
    paths: ["src/webhooks/**"],
    languages: [],
    tags: ["webhooks"],
    author: "Sofia Rossi",
    created: "3 Mar 2026",
    source: { kind: "file", path: ".corev/memory/glossary.md", ref: "main", sha: "7d03b1e" },
    lastUsed: "4 min ago",
    uses: 77,
    tokens: 150,
  },
  {
    id: "pay-owners",
    scope: "repo-r1",
    tab: "pay-own",
    title: "Who owns what",
    body: `| Path | Team | Ask |
| --- | --- | --- |
| \`src/ledger/**\` | Payments | @arjun-m |
| \`src/webhooks/**\` | Payments | @sofia-r |
| \`db/migrations/**\` | Platform | @kenji-t |
| \`src/card/**\` | Payments (PCI) | @priya-n |

When a change crosses two rows, say who else should look.`,
    paths: [],
    languages: [],
    tags: ["owners"],
    author: "Arjun Mehta",
    created: "30 May 2026",
    source: { kind: "person" },
    lastUsed: "4 min ago",
    uses: 112,
    tokens: 260,
    reviewBy: "1 Mar 2027",
  },

  // ── acme/web ──
  {
    id: "web-fetch",
    scope: "repo-r2",
    tab: "web-arch",
    title: "Data fetching",
    body: "Fetch in server components with `getJson()` from `src/lib/fetch.ts`; it adds auth and cache tags. `useEffect` plus `fetch` in a client component is almost always wrong here.",
    paths: ["src/app/**", "src/lib/**"],
    languages: ["TypeScript"],
    tags: ["data"],
    author: "Liam O'Brien",
    created: "4 Sep 2026",
    source: { kind: "person" },
    lastUsed: "38 min ago",
    uses: 73,
    tokens: 130,
  },
  {
    id: "web-arbitrary",
    scope: "repo-r2",
    tab: "web-exc",
    title: "Arbitrary values on marketing pages",
    body: "`src/app/(marketing)/**` may use Tailwind arbitrary values like `w-[372px]`: those pages match a design file pixel for pixel.",
    paths: ["src/app/(marketing)/**"],
    languages: ["CSS", "TypeScript"],
    tags: ["styles"],
    author: "Fatima Zahra",
    created: "12 Jun 2026",
    source: { kind: "person" },
    lastUsed: "5 Sep 2026",
    uses: 5,
    tokens: 90,
    stale: { reason: "unused", detail: "Not used in 96 days." },
  },

  // ── platform/infra (full) ──
  {
    id: "inf-modules",
    scope: "repo-r3",
    tab: "inf-arch",
    title: "Terraform module layout",
    body: `Every module in \`modules/<name>/\` has \`main.tf\`, \`variables.tf\`, \`outputs.tf\` and a generated \`README.md\`.

- Modules never configure providers; the env root does.
- Every variable has a \`description\` and a \`type\`. No \`any\`.
- Outputs that hold secrets are \`sensitive = true\`.
- Pin module sources to a tag (\`?ref=v1.4.2\`), never a branch.
- Each module lists what it owns in its README: buckets, roles, DNS records.
- Breaking changes bump the major version and get a migration note.`,
    paths: ["modules/**"],
    languages: ["Terraform"],
    tags: ["terraform", "modules"],
    author: "Kenji Tanaka",
    created: "18 Apr 2026",
    source: { kind: "person" },
    lastUsed: "1 h ago",
    uses: 61,
    tokens: 2400,
  },
  {
    id: "inf-envs",
    scope: "repo-r3",
    tab: "inf-arch",
    title: "Environments and state",
    body: `One state per env and region: \`envs/<env>/<region>/\`. State lives in the \`acme-tfstate\` bucket with locking.

- \`dev\` applies on merge; \`staging\` and \`prod\` need a manual apply job.
- Never \`terraform import\` into prod from a laptop.
- Cross-env references go through remote state outputs, not hard-coded ids.`,
    paths: ["envs/**"],
    languages: ["Terraform"],
    tags: ["terraform", "state"],
    author: "Kenji Tanaka",
    created: "18 Apr 2026",
    source: { kind: "person" },
    lastUsed: "1 h ago",
    uses: 44,
    tokens: 2100,
  },
  {
    id: "inf-ci",
    scope: "repo-r3",
    tab: "inf-conv",
    title: "CI pipelines",
    body: `Pipelines are defined in \`.gitlab-ci.yml\` with includes from \`ci/\`.

- Every job pins its image by digest.
- \`plan\` runs on every MR and posts the diff; \`apply\` only runs from \`main\`.
- Secrets come from CI variables marked masked and protected.`,
    paths: [".gitlab-ci.yml", "ci/**"],
    languages: ["YAML"],
    tags: ["ci"],
    author: "Kenji Tanaka",
    created: "2 May 2026",
    source: { kind: "person" },
    lastUsed: "2 days ago",
    uses: 29,
    tokens: 1800,
  },
  {
    id: "inf-k8s",
    scope: "repo-r3",
    tab: "inf-conv",
    title: "Kubernetes base manifests",
    body: "Workloads set requests and limits, a `PodDisruptionBudget` and `readOnlyRootFilesystem: true`. Overlays in `k8s/overlays/<env>` only patch; they never add new resources.",
    paths: ["k8s/**"],
    languages: ["YAML"],
    tags: ["kubernetes"],
    author: "Kenji Tanaka",
    created: "2 May 2026",
    source: { kind: "person" },
    lastUsed: "4 days ago",
    uses: 18,
    tokens: 1200,
  },
  {
    id: "inf-oncall",
    scope: "repo-r3",
    tab: "inf-own",
    title: "On-call and owners",
    body: "Platform owns everything here. Changes to `envs/prod/**` need an approval from this week's on-call, listed in #platform-oncall.",
    paths: [],
    languages: [],
    tags: ["owners"],
    author: "Kenji Tanaka",
    created: "2 May 2026",
    source: { kind: "person" },
    lastUsed: "1 h ago",
    uses: 12,
    tokens: 500,
  },

  // ── tools/cli ──
  {
    id: "cli-exit",
    scope: "repo-r5",
    tab: "cli-conv",
    title: "Exit codes",
    body: "`0` success, `1` the command failed, `2` bad flags. Errors go to stderr; stdout stays machine-readable when `--json` is set.",
    paths: ["cmd/**"],
    languages: ["Go"],
    tags: ["cli"],
    author: "Kenji Tanaka",
    created: "14 May 2026",
    source: { kind: "file", path: ".corev/memory/conventions.md", ref: "main", sha: "c3e8a12" },
    lastUsed: "2 days ago",
    uses: 14,
    tokens: 110,
  },

  // ── Acme/Platform/orders ──
  {
    id: "ord-ef",
    scope: "repo-r7",
    tab: "ord-arch",
    title: "EF Core migrations",
    body: "Migrations in `src/Orders.Data/Migrations/` are generated. Review the `Up()` method only; `*.Designer.cs` files are excluded.",
    paths: ["src/Orders.Data/Migrations/**"],
    languages: ["C#"],
    tags: ["migrations"],
    author: "Kenji Tanaka",
    created: "20 Jul 2026",
    source: { kind: "person" },
    lastUsed: "6 days ago",
    uses: 8,
    tokens: 120,
  },

  // ── ~/code/corev (Personal only) ──
  {
    id: "cv-editions",
    scope: "repo-r8",
    tab: "cv-arch",
    title: "Two editions, one codebase",
    body: 'Personal and Enterprise build from the same code. Enterprise-only paths sit behind `edition === "enterprise"`; a missing check is a finding.',
    paths: [],
    languages: ["TypeScript"],
    tags: ["editions"],
    author: "Maya Chen",
    created: "1 Oct 2026",
    source: { kind: "person" },
    lastUsed: "1 week ago",
    uses: 9,
    tokens: 120,
  },
  {
    id: "cv-mockups",
    scope: "repo-r8",
    tab: "cv-conv",
    title: "Mockups are fake",
    body: "Nothing in `web/src/mockups/**` calls an API. Don't report missing error handling or loading states there.",
    paths: ["web/src/mockups/**"],
    languages: ["TypeScript"],
    tags: ["mockups"],
    author: "Maya Chen",
    created: "1 Oct 2026",
    source: { kind: "person" },
    lastUsed: "1 week ago",
    uses: 4,
    tokens: 80,
  },
];

/** `.corev/memory/*.md` files on a repo's base branch that aren't imported yet. Each file becomes a tab, each `##` heading an entry. */
export const repoMemoryFiles: Record<string, { path: string; tab: string; icon: TabIconId; sha: string; entries: { title: string; body: string; tokens: number; languages: string[]; paths: string[] }[] }[]> = {
  "repo-r4": [
    {
      path: ".corev/memory/architecture.md",
      tab: "Architecture",
      icon: "architecture",
      sha: "e19a4f0",
      entries: [
        {
          title: "Shared core",
          body: "Business logic lives in `shared/` (Kotlin Multiplatform). The iOS and Android apps only hold UI and platform glue.",
          tokens: 140,
          languages: ["Kotlin", "Swift"],
          paths: ["shared/**"],
        },
        {
          title: "Navigation",
          body: "Screens are registered in `AppRoutes`. Deep links map to routes there and nowhere else.",
          tokens: 110,
          languages: ["Swift", "Kotlin"],
          paths: ["ios/App/**", "android/app/**"],
        },
      ],
    },
    {
      path: ".corev/memory/conventions.md",
      tab: "Conventions",
      icon: "conventions",
      sha: "e19a4f0",
      entries: [
        {
          title: "Strings",
          body: "Every user-facing string goes through `L10n`. A hard-coded string in a view is a finding.",
          tokens: 90,
          languages: ["Swift", "Kotlin"],
          paths: [],
        },
        {
          title: "Analytics events",
          body: "Event names are `snake_case` and live in `shared/analytics/Events.kt`. No ad-hoc event names in screens.",
          tokens: 100,
          languages: ["Kotlin"],
          paths: ["shared/analytics/**"],
        },
        {
          title: "Main thread",
          body: "Network and disk work never runs on the main thread. On iOS that means no `Data(contentsOf:)` in a view.",
          tokens: 120,
          languages: ["Swift", "Kotlin"],
          paths: [],
        },
      ],
    },
  ],
};

export interface HistoryItem {
  at: string;
  actor: string;
  action: string;
}

/** Audit trail per entry (Enterprise). Entries without one fall back to "created". */
export const memHistory: Record<string, HistoryItem[]> = {
  "pay-errors": [
    { at: "8 Dec 2026, 16:40", actor: "Maya Chen", action: "set review-by to 15 Jan 2027" },
    { at: "2 Dec 2026, 11:05", actor: "Sofia Rossi", action: "edited the note: added the `retryable` line" },
    { at: "14 Oct 2026, 09:12", actor: "Arjun Mehta", action: "moved it from Architecture to Conventions" },
    { at: "21 Jun 2026, 10:30", actor: "Maya Chen", action: "created it" },
  ],
  "pay-webhooks": [
    { at: "4 Dec 2026, 13:18", actor: "Sofia Rossi", action: "added the path `worker/**`" },
    { at: "14 Aug 2026, 17:02", actor: "Sofia Rossi", action: "created it" },
  ],
  "pay-scripts": [
    { at: "2 Nov 2026, 15:22", actor: "Arjun Mehta", action: "approved the proposal" },
    { at: "2 Nov 2026, 15:20", actor: "corev", action: "proposed it from 4 rejected findings" },
  ],
  "pay-flags": [
    { at: "19 Oct 2026, 10:01", actor: "Arjun Mehta", action: "edited the proposal, then approved it" },
    { at: "18 Oct 2026, 22:14", actor: "corev", action: "proposed it from 6 accepted findings" },
  ],
  "pay-checkout": [
    { at: "12 Nov 2026, 08:00", actor: "corev", action: "flagged it stale: `src/checkout-v1/**` was removed in 4be91c2" },
    { at: "9 Feb 2026, 14:44", actor: "Arjun Mehta", action: "created it" },
  ],
  "pay-reports": [
    { at: "1 Dec 2026, 08:00", actor: "corev", action: "flagged it for review: review-by date passed" },
    { at: "1 Sep 2026, 12:30", actor: "Priya Nair", action: "created it with review-by 1 Dec 2026" },
  ],
  "pay-ledger": [
    { at: "3 Dec 2026, 09:40", actor: "corev", action: "reread `.corev/memory/architecture.md` at 7d03b1e: 1 entry changed" },
    { at: "3 Mar 2026, 11:00", actor: "corev", action: "first read it from `.corev/memory/architecture.md`" },
  ],
  "org-logging": [
    { at: "12 Nov 2026, 10:15", actor: "Maya Chen", action: "set review-by to 12 Jan 2027" },
    { at: "30 Jun 2026, 16:20", actor: "Arjun Mehta", action: "edited the note: added log levels" },
    { at: "12 Jan 2026, 09:00", actor: "Maya Chen", action: "created it" },
  ],
};

export interface MemProposal {
  id: string;
  scope: string;
  tab: string;
  title: string;
  body: string;
  paths: string[];
  languages: string[];
  tags: string[];
  tokens: number;
  from: ProposalFrom;
  when: string;
  /** Where it came from. Personal has one user, so it says "You". Backticks render as code. */
  origin: Record<Edition, string>;
  evidence: { label: string; screen: string; params?: Record<string, string> }[];
}

export const memProposals: MemProposal[] = [
  {
    id: "p-generated",
    scope: "repo-r2",
    tab: "web-exc",
    title: "`any` in generated API clients",
    body: "`src/generated/**` is written by `openapi-typescript` from `api/openapi.yaml`. Don't report `any`, unused exports or naming there. If a type is wrong, the fix is in the spec or the generator config.",
    paths: ["src/generated/**"],
    languages: ["TypeScript"],
    tags: ["generated"],
    tokens: 95,
    from: "rejected",
    when: "2 h ago",
    origin: {
      personal: "You rejected 3 findings about `any` in `src/generated/**` with the reason 'generated code, don't review'.",
      enterprise: "Liam O'Brien rejected 3 findings about `any` in `src/generated/**` with the reason 'generated code, don't review'.",
    },
    evidence: [
      { label: "acme/web#311", screen: "review" },
      { label: "acme/web#318", screen: "review" },
      { label: "acme/web#322", screen: "review" },
    ],
  },
  {
    id: "p-ledger-await",
    scope: "repo-r1",
    tab: "pay-conv",
    title: "Await every `ledger.post()`",
    body: "`ledger.post()` returns a promise that rejects on a balance mismatch. Always `await` it inside the transaction: a floating call lets the transaction commit before the check runs.",
    paths: ["src/**"],
    languages: ["TypeScript"],
    tags: ["ledger"],
    tokens: 85,
    from: "accepted",
    when: "today",
    origin: {
      personal: "You accepted 5 findings about a missing `await` on `ledger.post()` in the last 2 weeks.",
      enterprise: "Findings about a missing `await` on `ledger.post()` were accepted 5 times in the last 2 weeks, by Sofia Rossi and Priya Nair.",
    },
    evidence: [
      { label: "acme/payments#471", screen: "review" },
      { label: "acme/payments#476", screen: "review" },
      { label: "acme/payments#479", screen: "review" },
    ],
  },
  {
    id: "p-web-layout",
    scope: "repo-r2",
    tab: "web-arch",
    title: "App layout",
    body: `Next.js app router in \`src/app/\`. Server actions live next to their route in \`actions.ts\`.

- Shared UI comes from \`@acme/design-system\`.
- API types are generated into \`src/generated/\`.
- Styles are Tailwind; there are no CSS modules.`,
    paths: ["src/**"],
    languages: ["TypeScript", "CSS"],
    tags: ["layout"],
    tokens: 140,
    from: "profile",
    when: "yesterday",
    origin: {
      personal: "From the repo profile of acme/web, detected on 9 Dec from `package.json`, `next.config.ts` and the folder layout.",
      enterprise: "From the repo profile of acme/web, detected on 9 Dec from `package.json`, `next.config.ts` and the folder layout.",
    },
    evidence: [{ label: "Repo profile", screen: "repo-setup" }],
  },
  {
    id: "p-dispute",
    scope: "repo-r1",
    tab: "pay-gloss",
    title: "Dispute vs chargeback",
    body: "A **dispute** is opened by the cardholder's bank. It becomes a **chargeback** only once funds are pulled. `disputes.status = 'lost'` means a chargeback happened.",
    paths: [],
    languages: [],
    tags: ["disputes"],
    tokens: 90,
    from: "cori",
    when: "3 h ago",
    origin: {
      personal: "From your Cori chat on 9 Dec: 'what's the difference between a dispute and a chargeback here?'",
      enterprise: "From a Cori chat with Sofia Rossi on 9 Dec: 'what's the difference between a dispute and a chargeback here?'",
    },
    evidence: [{ label: "Open the chat", screen: "cori" }],
  },
  {
    id: "p-status-bucket",
    scope: "repo-r3",
    tab: "inf-conv",
    title: "Public bucket for the status page",
    body: "`modules/status-page/` creates a public-read bucket on purpose: it serves status.acme.dev. Don't flag its ACL. Every other bucket stays private.",
    paths: ["modules/status-page/**"],
    languages: ["Terraform"],
    tags: ["exceptions"],
    tokens: 310,
    from: "rejected",
    when: "yesterday",
    origin: {
      personal: "You rejected 2 findings about the public bucket in `modules/status-page/` with the reason 'intentionally public'.",
      enterprise: "Kenji Tanaka rejected 2 findings about the public bucket in `modules/status-page/` with the reason 'intentionally public'.",
    },
    evidence: [
      { label: "platform/infra!88", screen: "review" },
      { label: "platform/infra!91", screen: "review" },
    ],
  },
  {
    id: "p-signatures",
    scope: "org-acme",
    tab: "org-sec",
    title: "Webhook signatures",
    body: "Outbound webhooks are signed with HMAC-SHA256 over the raw body bytes. Signing a re-serialised JSON body breaks every receiver.",
    paths: [],
    languages: [],
    tags: ["webhooks"],
    tokens: 75,
    from: "cori",
    when: "2 days ago",
    origin: {
      personal: "From your Cori chat on 8 Dec.",
      enterprise: "From a Cori chat with Maya Chen on 8 Dec: 'remember how we sign webhooks'.",
    },
    evidence: [{ label: "Open the chat", screen: "cori" }],
  },
  {
    id: "p-test-names",
    scope: "ws-personal",
    tab: "ws-prefs",
    title: "Test names",
    body: "Test names say the behaviour: `retries until maxAttempts`, not `test retry 2`.",
    paths: [],
    languages: [],
    tags: ["tests"],
    tokens: 45,
    from: "cori",
    when: "3 days ago",
    origin: {
      personal: "From your Cori chat on 7 Dec: 'remember that I want test names to describe behaviour'.",
      enterprise: "From a Cori chat on 7 Dec.",
    },
    evidence: [{ label: "Open the chat", screen: "cori" }],
  },
];

// ── Enterprise permissions ──

export type MemoryPerm = "memory.view" | "memory.manage" | "memory.approve";

/** The memory permissions each role has, from the org's role matrix (data.ts). */
export const memoryPermsByRole = Object.fromEntries(
  roles.map((r) => [r, roleMatrix[r].filter((p): p is MemoryPerm => p.startsWith("memory."))]),
) as Record<Role, MemoryPerm[]>;

/** Who's looking, for the permission states: ?role=viewer (default on memory-viewonly) or ?role=editor. */
export const memoryPersonas = {
  admin: members.find((m) => m.name === "Maya Chen")!,
  editor: members.find((m) => m.name === "Sofia Rossi")!,
  viewer: members.find((m) => m.name === "Noah Williams")!,
};

export const peopleWith = (perm: MemoryPerm) => members.filter((m) => m.status === "active" && memoryPermsByRole[m.role].includes(perm));
