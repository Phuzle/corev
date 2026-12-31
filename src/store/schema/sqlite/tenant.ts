import { desc, sql } from "drizzle-orm";
import { check, index, integer, primaryKey, real, sqliteTable as table, text, unique } from "drizzle-orm/sqlite-core";

// tenant.db (SQLite). Keep in step with ../pg/tenant.ts: test/store/schema.test.ts
// fails when they differ.

const keyed = (name: string) =>
  table(name, {
    id: text().primaryKey(),
    data: text().notNull(),
    updated_at: integer().notNull(),
  });

export const kv = table("kv", {
  key: text().primaryKey(),
  value: text().notNull(),
  updated_at: integer().notNull(),
});

export const secrets = table("secrets", {
  name: text().primaryKey(),
  sealed: text().notNull(),
  updated_at: integer().notNull(),
});

export const reviews = table(
  "reviews",
  {
    id: text().primaryKey(),
    created_at: integer().notNull(),
    state: text().notNull(),
    title: text().notNull(),
    data: text().notNull(),
    thread: text(),
  },
  (t) => [index("reviews_created").on(desc(t.created_at)), index("reviews_thread").on(t.thread, desc(t.created_at))],
);

export const policies = table(
  "policies",
  {
    layer: text().notNull(),
    scope: text().notNull(),
    key: text().notNull(),
    value: text().notNull(),
    locked: integer().notNull().default(0),
    updated_at: integer().notNull(),
    updated_by: text(),
  },
  (t) => [primaryKey({ columns: [t.layer, t.scope, t.key] })],
);

export const audit = table(
  "audit",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    at: integer().notNull(),
    actor: text().notNull(),
    action: text().notNull(),
    target: text(),
    detail: text(),
    ip: text(),
  },
  (t) => [index("audit_at").on(desc(t.at))],
);

// 2: the review engine (M3).
export const agents = keyed("agents");
export const agent_groups = keyed("agent_groups");
export const connectors = keyed("connectors");

export const agent_runs = table(
  "agent_runs",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    review_id: text().notNull(),
    at: integer().notNull(),
    node: text().notNull(),
    agent: text().notNull(),
    agent_version: integer().notNull(),
    task: text().notNull(),
    state: text().notNull(),
    model: text().notNull(),
    effort: text().notNull(),
    repo: text().notNull(),
    languages: text().notNull(),
    files: integer().notNull(),
    changed_lines: integer().notNull(),
    input_tokens: integer().notNull(),
    output_tokens: integer().notNull(),
    cache_read_tokens: integer().notNull(),
    cache_write_tokens: integer().notNull(),
    ms: integer().notNull(),
    tool_calls: integer().notNull(),
    findings: integer().notNull(),
    kept: integer().notNull(),
    /** USD at the prices of the day it finished, so a new price list changes no past cost; null when no price was known. */
    cost_usd: real(),
  },
  (t) => [index("agent_runs_agent").on(t.agent, desc(t.at)), index("agent_runs_review").on(t.review_id)],
);

// 3: memory (plan §5d).
export const memory_tabs = table(
  "memory_tabs",
  {
    id: text().primaryKey(),
    scope: text().notNull(),
    name: text().notNull(),
    position: integer().notNull(),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [unique("memory_tabs_scope_name").on(t.scope, t.name)],
);

export const memory_entries = table(
  "memory_entries",
  {
    id: text().primaryKey(),
    tab: text()
      .notNull()
      .references(() => memory_tabs.id),
    scope: text().notNull(),
    body: text().notNull(),
    bytes: integer().notNull(),
    paths: text().notNull(),
    languages: text().notNull(),
    tags: text().notNull(),
    author: text(),
    source: text().notNull(),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
    last_used: integer(),
    use_count: integer().notNull().default(0),
    review_by: integer(),
  },
  (t) => [index("memory_entries_scope").on(t.scope), index("memory_entries_tab").on(t.tab)],
);

export const memory_proposals = table(
  "memory_proposals",
  {
    id: text().primaryKey(),
    scope: text().notNull(),
    tab_name: text().notNull(),
    body: text().notNull(),
    paths: text().notNull(),
    languages: text().notNull(),
    tags: text().notNull(),
    source: text().notNull(),
    evidence: text().notNull(),
    proposer: text().notNull(),
    proposal_key: text(),
    state: text().notNull(),
    created_at: integer().notNull(),
    decided_at: integer(),
    decided_by: text(),
    entry: text(),
  },
  (t) => [index("memory_proposals_scope").on(t.scope, t.state), index("memory_proposals_key").on(t.scope, t.proposal_key)],
);

// 4: the tenant skill library (M4).
export const skills = table("skills", {
  name: text().primaryKey(),
  text: text().notNull(),
  origin: text().notNull(),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
  updated_by: text(),
});

// 4b: this workspace's state for each skill, by library name (T-09): Phuzle's skills and the
// workspace's own by bare name, others as publisher/name. The marketplace's state (status,
// default_on…) comes from index.json and is never stored here. Booleans are 0/1; enabled is
// null until the workspace chooses.
export const skill_state = table("skill_state", {
  ref: text().primaryKey(),
  source: text().notNull(),
  installed: integer().notNull().default(1),
  enabled: integer(),
  pinned_version: integer(),
  forked: integer().notNull().default(0),
  allow_revoked: integer().notNull().default(0),
  updated_at: integer().notNull(),
  updated_by: text(),
});

// 4c: third-party skills (T-18). A skill's other files (references/…), by skill name or
// publisher/name, next to its SKILL.md in `skills`. Text only: binaries are skipped on import.
export const skill_files = table(
  "skill_files",
  {
    skill: text().notNull(),
    path: text().notNull(),
    text: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.skill, t.path] })],
);

// Where third-party skills come from: a git repo or a private server (https index.json + zips).
// `name` is the publisher part of every skill installed from it (name/skill). Sign-in secrets are
// sealed in `secrets` as skill-source:<id>; `host_key` holds the ssh host keys someone trusted.
export const skill_sources = table("skill_sources", {
  id: text().primaryKey(),
  name: text().notNull().unique(),
  type: text().notNull(),
  url: text().notNull(),
  ref: text(),
  subfolder: text(),
  auth: text().notNull().default("none"),
  auth_user: text(),
  ca: text(),
  host_key: text(),
  approved: integer().notNull().default(0),
  pin: text(),
  ref_kind: text(),
  checked_at: integer(),
  check_error: text(),
  /** What it offered at its last fetch, without file text (JSON), for Browse. */
  offers: text(),
  /** What that fetch left out, and why (a JSON list of lines). */
  problems: text(),
  created_at: integer().notNull(),
  created_by: text(),
  updated_at: integer().notNull(),
});

// One row per installed third-party skill: where it came from and what it is pinned to (a commit
// SHA or a zip's sha256). source_id is null for a one-time import or once its source is removed.
// approved_pin: the pin an admin approved (skills.require_approval); review: the static checks, JSON.
export const skill_installs = table("skill_installs", {
  ref: text().primaryKey(),
  source_id: text(),
  kind: text().notNull(),
  path: text(),
  pin: text().notNull(),
  checksum: text().notNull(),
  version: integer().notNull().default(1),
  licence: text(),
  author: text(),
  approved_pin: text(),
  review: text(),
  installed_at: integer().notNull(),
  installed_by: text(),
});

// A newer version found by a check, saved whole so its review and diff never fetch. Never
// installed by itself: someone applies it. moved: JSON { tag, was, now } when a tag moved.
export const skill_updates = table("skill_updates", {
  ref: text().primaryKey(),
  pin: text().notNull(),
  checksum: text().notNull(),
  version: integer().notNull(),
  text: text().notNull(),
  files: text().notNull(),
  moved: text(),
  review: text(),
  found_at: integer().notNull(),
});

// 5: alerts (M4).
export const alert_channels = table(
  "alert_channels",
  {
    id: text().primaryKey(),
    type: text().notNull(),
    name: text().notNull(),
    enabled: integer().notNull().default(1),
    config: text().notNull(),
    scope_team: text(),
    scope_member: text(),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [check("alert_channels_type", sql`${t.type} IN ('email','webhook','slack','teams','discord','googlechat','mattermost')`)],
);

export const alert_subscriptions = table(
  "alert_subscriptions",
  {
    id: text().primaryKey(),
    channel_id: text()
      .notNull()
      .references(() => alert_channels.id, { onDelete: "cascade" }),
    events: text().notNull(),
    filters: text().notNull().default("{}"),
    enabled: integer().notNull().default(1),
    locked: integer().notNull().default(0),
    scope_team: text(),
    scope_member: text(),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index("alert_subscriptions_channel").on(t.channel_id)],
);

export const alert_deliveries = table(
  "alert_deliveries",
  {
    id: text().primaryKey(),
    event_id: text().notNull(),
    event_type: text().notNull(),
    severity: text().notNull(),
    channel_id: text().notNull(),
    channel_type: text().notNull(),
    rendered: text().notNull(),
    status: text().notNull(),
    attempts: integer().notNull().default(0),
    next_at: integer().notNull(),
    last_error: text(),
    created_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [
    check("alert_deliveries_status", sql`${t.status} IN ('pending','sent','failed')`),
    index("alert_deliveries_due").on(t.status, t.next_at),
    index("alert_deliveries_event").on(t.event_id),
  ],
);

export const alert_delivery_log = table(
  "alert_delivery_log",
  {
    id: text().primaryKey(),
    delivery_id: text().notNull(),
    event_type: text().notNull(),
    channel_id: text().notNull(),
    status: text().notNull(),
    attempts: integer().notNull(),
    last_error: text(),
    response: text(),
    at: text().notNull(),
  },
  (t) => [
    check("alert_delivery_log_status", sql`${t.status} IN ('sent','failed','retrying')`),
    index("alert_delivery_log_at").on(t.at),
    index("alert_delivery_log_channel").on(t.channel_id, t.at),
    index("alert_delivery_log_delivery").on(t.delivery_id),
  ],
);

// 6: M5. Git host accounts, triggers, polling, webhook dedupe, trigger history, CI history.
export const host_accounts = keyed("host_accounts");

export const triggers = table("triggers", {
  repo: text().primaryKey(),
  data: text().notNull(),
  updated_at: integer().notNull(),
});

export const poll_state = table("poll_state", {
  repo: text().primaryKey(),
  etag: text(),
  data: text().notNull(),
  polled_at: integer().notNull(),
});

export const webhook_seen = table("webhook_seen", {
  id: text().primaryKey(),
  at: integer().notNull(),
});

export const trigger_events = table(
  "trigger_events",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    at: integer().notNull(),
    repo: text().notNull(),
    source: text().notNull(),
    kind: text().notNull(),
    ref: text(),
    actor: text(),
    outcome: text().notNull(),
    review_id: text(),
    detail: text(),
  },
  (t) => [index("trigger_events_at").on(desc(t.at))],
);

export const ci_history = table(
  "ci_history",
  {
    repo: text().notNull(),
    check_name: text().notNull(),
    sha: text().notNull(),
    branch: text(),
    ref: text(),
    state: text().notNull(),
    at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.repo, t.check_name, t.sha] }), index("ci_history_name").on(t.repo, t.check_name, desc(t.at))],
);

// 7: M7. Integrations, chat threads, issue links, MCP call log.
export const integrations = table("integrations", {
  id: text().primaryKey(),
  kind: text().notNull(),
  data: text().notNull(),
  updated_at: integer().notNull(),
});

export const chat_threads = table(
  "chat_threads",
  {
    integration: text().notNull(),
    conversation: text().notNull(),
    thread: text().notNull(),
    review_id: text(),
    message: text(),
    user: text(),
    created_at: integer().notNull(),
    data: text().notNull().default("{}"),
  },
  (t) => [primaryKey({ columns: [t.integration, t.conversation, t.thread] }), index("chat_threads_review").on(t.review_id)],
);

export const issue_links = table(
  "issue_links",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    review_id: text().notNull(),
    finding_id: text().notNull(),
    integration: text().notNull(),
    key: text().notNull(),
    url: text().notNull(),
    created_at: integer().notNull(),
    created_by: text(),
    data: text().notNull().default("{}"),
  },
  (t) => [unique("issue_links_finding").on(t.review_id, t.finding_id, t.integration), index("issue_links_review").on(t.review_id)],
);

export const mcp_calls = table(
  "mcp_calls",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    at: integer().notNull(),
    actor: text().notNull(),
    client: text(),
    tool: text().notNull(),
    ok: integer().notNull(),
    ms: integer().notNull(),
    detail: text(),
  },
  (t) => [index("mcp_calls_at").on(desc(t.at))],
);

// T-02: PR groups, dismissed group suggestions, repositories added to the PR pages.
export const pr_groups = table("pr_groups", {
  id: text().primaryKey(),
  name: text().notNull(),
  description: text().notNull().default(""),
  archived: integer().notNull().default(0),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
  created_by: text(),
  data: text().notNull().default("{}"),
});

export const pr_group_members = table(
  "pr_group_members",
  {
    group_id: text()
      .notNull()
      .references(() => pr_groups.id, { onDelete: "cascade" }),
    ref: text().notNull(),
    ref_key: text().notNull(),
    repo_key: text().notNull(),
    added_at: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.group_id, t.ref_key] }), index("pr_group_members_ref").on(t.ref_key)],
);

export const pr_dismissed = table("pr_dismissed", {
  key: text().primaryKey(),
  at: integer().notNull(),
  dismissed_by: text(),
});

export const pr_repos = table("pr_repos", {
  key: text().primaryKey(),
  added_at: integer().notNull(),
  added_by: text(),
});

/**
 * What the usage page still needs from reviews that data.retention_days deleted: one row per
 * review, day, model, agent and repo. `review` is a random key, so counts stay exact but nothing
 * leads back to the review. `member` (for monthly budgets) is cleared once its month is over.
 */
export const usage_kept = table(
  "usage_kept",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    review: text().notNull(),
    member: text(),
    /** When the review was created, for its member's month; null when it was already gone. */
    created: integer(),
    at: integer().notNull(),
    last: integer().notNull(),
    model: text().notNull(),
    agent: text().notNull(),
    repo: text().notNull(),
    runs: integer().notNull(),
    failed: integer().notNull(),
    input_tokens: integer().notNull(),
    output_tokens: integer().notNull(),
    cache_read_tokens: integer().notNull(),
    cache_write_tokens: integer().notNull(),
    ms: integer().notNull(),
    findings: integer().notNull(),
    kept: integer().notNull(),
    /** The runs' agent_runs.cost_usd added up; null for a row of runs that had none. */
    cost_usd: real(),
  },
  (t) => [index("usage_kept_at").on(t.at)],
);

/** Reviews not finished yet, so another worker replica can take them over (src/review.ts). */
export const review_queue = table("review_queue", {
  review_id: text().primaryKey(),
  /** What was asked for: a fetched change's own ref can be written differently. */
  refs: text().notNull(),
  /** The member it runs as. */
  who: text(),
  /** Times it began to run. */
  attempts: integer().notNull().default(0),
  created_at: integer().notNull(),
});

/** T-22: corev's part of each PR's description: the draft, what is on the PR, and what it cost (src/describe/). */
export const pr_descriptions = table(
  "pr_descriptions",
  {
    ref: text().primaryKey(),
    /** `${provider}:${repo}` */
    repo: text().notNull(),
    /** src/describe/machine.ts */
    state: text().notNull(),
    spent_usd: real().notNull().default(0),
    data: text().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [index("pr_descriptions_repo").on(t.repo), index("pr_descriptions_at").on(t.updated_at)],
);
