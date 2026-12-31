import { desc } from "drizzle-orm";
import { customType, index, integer, primaryKey, sqliteTable as table, text, unique } from "drizzle-orm/sqlite-core";

// control.db (SQLite). Keep in step with ../pg/control.ts: test/store/schema.test.ts
// fails when they differ.

/** TEXT compared and sorted without case, as SQLite's COLLATE NOCASE. */
const nocase = customType<{ data: string }>({ dataType: () => "text COLLATE NOCASE" });

export const settings = table("settings", {
  key: text().primaryKey(),
  value: text().notNull(),
  updated_at: integer().notNull(),
});

export const tenants = table("tenants", {
  id: text().primaryKey(),
  name: text().notNull(),
  created_at: integer().notNull(),
  wrapped_key: text().notNull(),
  host_credentials: integer().notNull().default(0),
  position: integer().notNull().default(0),
});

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
    tenant: text(),
    actor: text().notNull(),
    action: text().notNull(),
    target: text(),
    detail: text(),
    ip: text(),
  },
  (t) => [index("audit_at").on(desc(t.at))],
);

// 2: Enterprise (M6).
export const users = table(
  "users",
  {
    id: text().primaryKey(),
    email: nocase().notNull(),
    name: text().notNull().default(""),
    avatar: text(),
    instance_admin: integer().notNull().default(0),
    disabled: integer().notNull().default(0),
    created_at: integer().notNull(),
    last_seen: integer(),
    data: text().notNull().default("{}"),
  },
  (t) => [unique("users_email").on(t.email)],
);

export const identities = table(
  "identities",
  {
    provider: text().notNull(),
    subject: text().notNull(),
    user_id: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text(),
    login: text(),
    created_at: integer().notNull(),
    last_used: integer(),
    data: text().notNull().default("{}"),
  },
  (t) => [primaryKey({ columns: [t.provider, t.subject] }), index("identities_user").on(t.user_id)],
);

export const sessions = table(
  "sessions",
  {
    hash: text().primaryKey(),
    user_id: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    created_at: integer().notNull(),
    last_seen: integer().notNull(),
    expires_at: integer().notNull(),
    ip: text(),
    user_agent: text(),
    method: text(),
    data: text().notNull().default("{}"),
  },
  (t) => [index("sessions_user").on(t.user_id)],
);

export const memberships = table(
  "memberships",
  {
    tenant: text()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    user_id: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text().notNull(),
    created_at: integer().notNull(),
    invited_by: text(),
    data: text().notNull().default("{}"),
  },
  (t) => [primaryKey({ columns: [t.tenant, t.user_id] }), index("memberships_user").on(t.user_id)],
);

export const teams = table(
  "teams",
  {
    id: text().primaryKey(),
    tenant: text()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text().notNull(),
    created_at: integer().notNull(),
    data: text().notNull().default("{}"),
  },
  (t) => [unique("teams_tenant_name").on(t.tenant, t.name)],
);

export const team_members = table(
  "team_members",
  {
    team_id: text()
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    user_id: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text().notNull().default("member"),
  },
  (t) => [primaryKey({ columns: [t.team_id, t.user_id] })],
);

export const invites = table("invites", {
  hash: text().primaryKey(),
  tenant: text()
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  email: text(),
  role: text().notNull(),
  teams: text().notNull().default("[]"),
  created_by: text(),
  created_at: integer().notNull(),
  expires_at: integer().notNull(),
  max_uses: integer().notNull().default(1),
  uses: integer().notNull().default(0),
  revoked_at: integer(),
});

export const api_tokens = table(
  "api_tokens",
  {
    id: text().primaryKey(),
    hash: text().notNull(),
    tenant: text()
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    user_id: text().references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    scopes: text().notNull().default("[]"),
    created_at: integer().notNull(),
    last_used: integer(),
    expires_at: integer(),
    revoked_at: integer(),
  },
  (t) => [unique("api_tokens_hash").on(t.hash)],
);

export const signin_codes = table("signin_codes", {
  hash: text().primaryKey(),
  email: nocase().notNull(),
  purpose: text().notNull(),
  created_at: integer().notNull(),
  expires_at: integer().notNull(),
  used_at: integer(),
  attempts: integer().notNull().default(0),
  data: text().notNull().default("{}"),
});

// T-18: skill sources an instance admin offers to every org (Enterprise). Main fetches them and
// keeps what it found in `snapshot` (JSON); the sign-in is an instance secret, skill-source:<id>.
export const instance_skill_sources = table("instance_skill_sources", {
  id: text().primaryKey(),
  name: text().notNull().unique(),
  type: text().notNull(),
  url: text().notNull(),
  ref: text(),
  subfolder: text(),
  auth: text().notNull(),
  auth_user: text(),
  ca: text(),
  host_key: text(),
  pin: text(),
  ref_kind: text(),
  snapshot: text(),
  checked_at: integer(),
  check_error: text(),
  created_at: integer().notNull(),
  created_by: text(),
  updated_at: integer().notNull(),
});

export const instance_secrets = table("instance_secrets", {
  name: text().primaryKey(),
  sealed: text().notNull(),
  updated_at: integer().notNull(),
});

export const org_settings = table("org_settings", {
  tenant: text()
    .primaryKey()
    .references(() => tenants.id, { onDelete: "cascade" }),
  data: text().notNull(),
  updated_at: integer().notNull(),
});

// 3: M7. Chat account links and OAuth for corev's MCP server.
export const chat_links = table("chat_links", {
  hash: text().primaryKey(),
  tenant: text()
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  provider: text().notNull(),
  subject: text().notNull(),
  display: text(),
  created_at: integer().notNull(),
  expires_at: integer().notNull(),
  used_at: integer(),
  user_id: text(),
});

export const oauth_clients = table("oauth_clients", {
  id: text().primaryKey(),
  data: text().notNull(),
  created_at: integer().notNull(),
});

export const oauth_grants = table(
  "oauth_grants",
  {
    hash: text().primaryKey(),
    kind: text().notNull(),
    client_id: text().notNull(),
    tenant: text().notNull(),
    user_id: text().notNull(),
    scopes: text().notNull(),
    created_at: integer().notNull(),
    expires_at: integer().notNull(),
    used_at: integer(),
    data: text().notNull().default("{}"),
  },
  (t) => [index("oauth_grants_user").on(t.user_id)],
);

// Replicas (src/cluster/): `corev serve --role=web|worker` on PostgreSQL. Empty otherwise.
export const nodes = table("nodes", {
  id: text().primaryKey(),
  role: text().notNull(),
  /** Where the other replicas reach it. */
  url: text().notNull(),
  version: text().notNull(),
  started_at: integer().notNull(),
  /** By the database's clock. */
  seen_at: integer().notNull(),
  draining: integer().notNull().default(0),
  data: text().notNull().default("{}"),
});

/** Who does what: "tenant:<id>" runs that workspace's worker, "job:<name>" a daily job. */
export const leases = table("leases", {
  name: text().primaryKey(),
  node: text().notNull(),
  /** By the database's clock. */
  until: integer().notNull(),
});

/** Sign-ins on their way through a provider or an MCP client: any web replica may get the browser back. */
export const flows = table(
  "flows",
  {
    id: text().primaryKey(),
    kind: text().notNull(),
    data: text().notNull(),
    expires_at: integer().notNull(),
  },
  (t) => [index("flows_expires").on(t.expires_at)],
);
