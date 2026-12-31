// Enterprise organizations: payload types for the org, member, team, invite, token and
// audit routes (src/enterprise/*), shared by the server and the web app.
//
// Self-contained like api.ts: no imports, no runtime code.

export type OrgRole = "owner" | "admin" | "maintainer" | "reviewer" | "viewer";

export interface PersonRef {
  id: string;
  email: string;
  name: string;
}

/** An organization as the instance admin's Organizations page shows it. */
export interface OrgSummary {
  id: string;
  name: string;
  created_at: number;
  members: number;
  teams: number;
  owners: PersonRef[];
}

export interface OrgIdentity {
  /** "github", "gitlab", "slack", "oidc:<id>", "email"… */
  provider: string;
  login: string | null;
  email: string | null;
}

export interface OrgMember extends PersonRef {
  avatar: string | null;
  role: OrgRole;
  teams: { id: string; name: string; lead: boolean }[];
  /** Only for callers with members.manage; empty otherwise. */
  identities: OrgIdentity[];
  last_seen: number | null;
  joined_at: number;
  suspended: boolean;
  invited_by: string | null;
}

/** Per-team budgets; each maps to the `limits.<key>` policy of the same name. null = no limit. */
export interface TeamBudget {
  daily_tokens?: number | null;
  monthly_cost_usd?: number | null;
  reviews_per_day?: number | null;
}

/** What a team grants, stored as JSON in control.db `teams.data`. */
export interface TeamGrants {
  description?: string;
  /** Repo patterns like "github:acme/*" (see repoMatches). Empty = this team doesn't scope repos. */
  repos: string[];
  /** Agent group ids its members may run; null = every group. */
  groups: string[] | null;
  /** Model connector ids its members may use; null = every connector. */
  connectors: string[] | null;
  budget: TeamBudget;
}

export interface OrgTeam extends TeamGrants {
  id: string;
  name: string;
  created_at: number;
  members: (PersonRef & { role: OrgRole; lead: boolean })[];
}

/** Org-wide access settings, stored as JSON in control.db `org_settings.data`. */
export interface OrgSettings {
  /** Lower-case domains ("acme.dev"); empty = any domain. Applies to invites, links and auto-join. */
  allowed_domains: string[];
  /** People with an allowed domain join on first sign-in with this role (never owner); null = no auto-join. */
  auto_join_role: Exclude<OrgRole, "owner"> | null;
  /** A sign-in provider id members must use ("github", "email", an OIDC provider's id…); null = any enabled one. */
  required_provider: string | null;
  /** CIDRs ("10.0.0.0/8", "2001:db8::/32", "203.0.113.7"); empty = any address. */
  ip_allowlist: string[];
  /** When on, members in no team (or teams without repo patterns) see no repos. */
  team_scoped_repos: boolean;
}

export type InviteStatus = "pending" | "accepted" | "expired" | "revoked" | "used_up";

export interface OrgInvite {
  id: string;
  kind: "email" | "link";
  email: string | null;
  label: string | null;
  role: OrgRole;
  teams: { id: string; name: string }[];
  created_by: string | null;
  created_at: number;
  /** null = never. */
  expires_at: number | null;
  /** 0 = no limit. */
  max_uses: number;
  uses: number;
  revoked_at: number | null;
  status: InviteStatus;
}

/** One email invite just made. `url` is shown once: corev keeps only its hash. */
export interface InviteSent {
  id: string;
  email: string;
  url: string;
  mailed: boolean;
  /** Why it wasn't emailed (mail not set up…); share `url` instead. */
  error?: string;
}

export interface InviteLinkCreated {
  id: string;
  url: string;
}

/** What /invite/<token> shows before joining. */
export interface InvitePreview {
  org: { id: string; name: string };
  role: OrgRole;
  teams: string[];
  invited_by: string | null;
  email: string | null;
  expires_at: number | null;
  /** null when it can be used; otherwise why not. */
  problem: string | null;
}

export interface ApiTokenRow {
  id: string;
  /** What the list shows of the secret: "corev_<id>". */
  prefix: string;
  name: string;
  scopes: string[];
  created_by: PersonRef | null;
  created_at: number;
  last_used: number | null;
  expires_at: number | null;
  revoked_at: number | null;
  status: "active" | "expired" | "revoked";
}

export interface ApiTokenCreated extends ApiTokenRow {
  /** The secret, shown once. */
  token: string;
}

export interface OrgAuditRow {
  /** "org:<n>" (control.db) or "engine:<n>" (the org's own tenant.db). */
  id: string;
  at: number;
  actor: string;
  action: string;
  target: string | null;
  detail: unknown;
  ip: string | null;
  source: "org" | "engine";
}

/** The caller's own access in an org. */
export interface MyAccess {
  id: string;
  kind: string;
  name: string;
  role: OrgRole | null;
  perms: string[];
  /** Repo patterns; null = every repo. */
  repos: string[] | null;
  teams: string[];
  instance_admin: boolean;
}

export interface RolesInfo {
  roles: OrgRole[];
  perms: string[];
  matrix: Record<OrgRole, string[]>;
  counts: Record<OrgRole, number>;
}

// ---- instance users (GET /api/instance/users, PUT /api/instance/users/:id)

/** A way one person signs in. Chat accounts they only linked aren't listed. */
export interface InstanceUserIdentity {
  provider: string;
  /** The provider's name in the instance's sign-in settings. */
  name: string;
  /** Which logo to show ("github", "okta"); "" for none. */
  brand: string;
  login: string | null;
}

/** Someone with an account on this instance, as the instance admin's Users page shows them. */
export interface InstanceUser extends PersonRef {
  avatar: string | null;
  instance_admin: boolean;
  /** The account is turned off: they can't sign in, and nothing acts as them. */
  disabled: boolean;
  created_at: number;
  /** Their last sign-in, not their last request; null when they never signed in. */
  signed_in_at: number | null;
  identities: InstanceUserIdentity[];
  orgs: { id: string; name: string }[];
  /** Working API tokens, in every organization. */
  tokens: number;
  /** Apps connected to corev's MCP server as them, in every organization. */
  apps: number;
}

export interface InstanceUserWrite {
  instance_admin?: boolean;
  disabled?: boolean;
}
