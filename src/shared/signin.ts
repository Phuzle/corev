// Enterprise sign-in: what the API and the web app share. No secrets travel in these shapes;
// a provider's client secret is write-only (`client_secret` on write, `has_secret` on read).

export type ProviderKind = "github" | "gitlab" | "slack" | "oidc" | "email";

/** Presets for generic OIDC; they fill in the issuer pattern, scopes and notes. */
export type OidcPreset = "google" | "okta" | "entra" | "keycloak" | "authentik" | "custom";

export interface ProviderBase {
  /** "github", "gitlab", "slack", "email", or an OIDC provider's own id ("okta", "keycloak-2"). */
  id: string;
  kind: ProviderKind;
  /** What the sign-in button says after "Continue with". */
  name: string;
  enabled: boolean;
}

export interface GithubProvider extends ProviderBase {
  kind: "github";
  client_id: string;
  /** GitHub Enterprise Server, e.g. "https://github.acme.dev". Empty = github.com. */
  base_url: string;
  /** Only members of these GitHub orgs may sign in (asks for read:org). Empty = anyone. */
  allowed_orgs: string[];
}

export interface GitlabProvider extends ProviderBase {
  kind: "gitlab";
  client_id: string;
  /** "https://gitlab.com" or a self-managed GitLab. */
  base_url: string;
}

export interface SlackProvider extends ProviderBase {
  kind: "slack";
  client_id: string;
  /** Only this Slack workspace (team id, "T0123ABCD"). Empty = any. */
  team_id: string;
  /** "https://slack.com"; changed only for tests. */
  issuer: string;
}

export interface OidcProvider extends ProviderBase {
  kind: "oidc";
  preset: OidcPreset;
  issuer: string;
  client_id: string;
  scopes: string;
  /**
   * Accept the `email` claim without `email_verified` (Microsoft Entra ID sends none). Only
   * for issuers whose directory controls every address.
   */
  trust_email: boolean;
  /** Claim with the person's groups, for team sync (when the orgs work maps them). */
  groups_claim: string;
}

export interface EmailProvider extends ProviderBase {
  kind: "email";
  /** What the email carries: a link, a 6-digit code, or both. */
  mode: "link" | "code" | "both";
  expires_min: number;
}

export type ProviderConfig = GithubProvider | GitlabProvider | SlackProvider | OidcProvider | EmailProvider;

/** GET /api/instance/signin: a provider as admins see it. */
export type ProviderView = ProviderConfig & {
  has_secret: boolean;
  callback_url: string | null;
  /** People who signed in with it at least once. */
  users: number;
};

export type Signup = "open" | "restricted";

export interface SignInSettingsView {
  public_url: string;
  /** What corev uses when public_url is empty: this request's origin. */
  origin: string;
  session_days: number;
  idle_hours: number;
  signup: Signup;
  providers: ProviderView[];
  email_ready: boolean;
}

export interface SignInSettingsWrite {
  public_url?: string;
  session_days?: number;
  idle_hours?: number;
  signup?: Signup;
}

/** PUT /api/instance/signin/providers/:id. `client_secret`: a string replaces, null clears, absent keeps. */
export type ProviderWrite = Partial<Omit<ProviderConfig, "id">> & { kind: ProviderKind; client_secret?: string | null };

/** GET /api/auth/providers: the sign-in screen. Open to everyone. */
export interface SignInOptions {
  instance: string;
  buttons: { id: string; kind: Exclude<ProviderKind, "email">; name: string; brand: string }[];
  email: { mode: "link" | "code" | "both"; expires_min: number } | null;
  /** No instance admin yet: the server's log says which file has the setup link. */
  setup_needed: boolean;
  /** Source checkouts only: seeded people to sign in as without a provider. */
  dev_users?: { id: string; name: string; email: string; summary: string }[];
}

export interface SessionView {
  id: string;
  current: boolean;
  created_at: number;
  last_seen: number;
  expires_at: number;
  ip: string | null;
  device: string;
  method: string;
}

/** An org this person belongs to but can't open from this session. */
export interface BlockedOrg {
  id: string;
  name: string;
  reason: "provider" | "ip";
  /** For "provider": the provider the org requires. */
  provider?: { id: string; name: string; kind: ProviderKind };
}

/** GET/PUT /api/instance/email: the instance's SMTP sender. The password is never returned. */
export interface InstanceEmailView {
  configured: boolean;
  preset: string;
  host: string;
  port: number;
  security: "tls" | "starttls" | "none";
  user: string;
  from: string;
  has_pass: boolean;
  updated_at: number | null;
}

export const OIDC_PRESETS: { id: OidcPreset; name: string; brand: string; issuer: string; scopes: string; trust_email?: boolean; note: string }[] = [
  { id: "google", name: "Google Workspace", brand: "google", issuer: "https://accounts.google.com", scopes: "openid email profile", note: "Create an OAuth client (Web application) in Google Cloud → APIs & Services → Credentials." },
  { id: "okta", name: "Okta", brand: "okta", issuer: "https://YOUR-ORG.okta.com", scopes: "openid email profile groups", note: "Create an OIDC Web App integration; use the org or a custom authorization server URL as the issuer." },
  {
    id: "entra",
    name: "Microsoft Entra ID",
    brand: "microsoft",
    issuer: "https://login.microsoftonline.com/TENANT-ID/v2.0",
    scopes: "openid email profile",
    trust_email: true,
    note: "Register an app (Web platform). Entra sends no email_verified claim, so corev trusts the email claim of your own tenant.",
  },
  { id: "keycloak", name: "Keycloak", brand: "keycloak", issuer: "https://keycloak.example.com/realms/REALM", scopes: "openid email profile", note: "Create a confidential OpenID Connect client with the standard flow on." },
  { id: "authentik", name: "Authentik", brand: "authentik", issuer: "https://authentik.example.com/application/o/SLUG/", scopes: "openid email profile", note: "Create an OAuth2/OpenID provider (confidential) and an application for it." },
  { id: "custom", name: "Any OIDC issuer", brand: "", issuer: "", scopes: "openid email profile", note: "Any provider with OpenID Connect discovery, the authorization code flow and PKCE." },
];

export const SESSION_DEFAULTS = { session_days: 7, idle_hours: 12 };
