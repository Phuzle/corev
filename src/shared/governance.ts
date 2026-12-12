// Payloads of the governance and integrations API: policies, usage history,
// alerts, email. Import-free, so the web app can use it as @shared/governance.

// ---------------------------------------------------------------- policies

export type PolicyLayerName = "instance" | "tenant" | "team" | "repo" | "run";
export type SettingGroup = "review" | "memory" | "models" | "posting" | "limits" | "guardrails" | "data" | "capacity";

/** One setting as the registry describes it (GET policies/registry). */
export interface SettingMeta {
  key: string;
  label: string;
  help: string;
  type: "boolean" | "number" | "string" | "enum" | "string[]";
  default: unknown;
  merge: "override" | "union" | "append" | "min" | "max";
  layers: PolicyLayerName[];
  options?: string[];
  min?: number;
  max?: number;
  integer?: boolean;
  nullable?: boolean;
  enterprise?: boolean;
  group: SettingGroup;
}

export interface PolicyRegistry {
  groups: { id: SettingGroup; label: string }[];
  settings: SettingMeta[];
}

/** GET /policy: each setting after every layer. */
export interface ResolvedSetting {
  value: unknown;
  source: PolicyLayerName | "default";
  locked_by?: { layer: PolicyLayerName; scope?: string; by?: string };
}

/** GET /policy/:layer: what that layer itself sets. */
export interface PolicyEntry {
  value: unknown;
  locked?: boolean;
  by?: string;
}

/** PUT /policy. `value: null` removes the layer's entry (back to inherit). */
export interface PolicyWrite {
  /** "team" (Enterprise): scope is the team id. */
  layer: "tenant" | "team" | "repo";
  scope?: string;
  key: string;
  value: unknown;
  locked?: boolean;
}

/** GET policies/scopes: repos a repo-layer policy can name. */
export interface PolicyScopes {
  /** Repos that already have repo-layer entries. */
  with_entries: string[];
  /** Repos corev has reviewed. */
  seen: string[];
  /** The instance layer, read-only here. */
  instance: Record<string, PolicyEntry>;
}

// ---------------------------------------------------------------- usage

export interface UsageTotals {
  tokens: number;
  /** USD for priced models; unpriced models add 0 and are listed in `unpriced`. */
  cost_usd: number;
  runs: number;
  reviews: number;
}

/** GET usage/history?days=N */
export interface UsageHistory {
  days: number;
  since: string;
  /** One row per calendar day (local time of the server), oldest first, gaps filled with zeros. */
  daily: (UsageTotals & { date: string; by_connector: Record<string, { tokens: number; cost_usd: number }> })[];
  totals: UsageTotals;
  /** The same window just before this one, for "vs previous" deltas. */
  previous: UsageTotals;
  by_model: (UsageTotals & { model: string; priced: boolean })[];
  by_agent: (UsageTotals & { agent: string })[];
  by_repo: (UsageTotals & { repo: string })[];
  connectors: string[];
  unpriced: string[];
}

/** GET guardrails/events: guardrail entries from the audit log. */
export interface GuardrailEvent {
  id: number;
  at: number;
  action: string;
  target: string | null;
  detail: Record<string, unknown> | null;
}

/** POST guardrails/try */
export interface PatternTry {
  hits: number;
  lines: number;
  text: string;
}

// ---------------------------------------------------------------- alerts

export type AlertSeverity = "info" | "warning" | "critical";
export type AlertChannelType = "email" | "webhook" | "slack" | "teams" | "discord" | "googlechat" | "mattermost";

export interface AlertEventInfo {
  type: string;
  label: string;
  severity: AlertSeverity;
  group: string;
  /** False: corev doesn't raise this event in the Personal edition yet. */
  raised: boolean;
}

export interface AlertCatalog {
  groups: { id: string; label: string }[];
  events: AlertEventInfo[];
  channel_types: { type: AlertChannelType; label: string; secret_fields: string[] }[];
}

/** A channel as the API shows it: config without secret fields, plus which secrets are set. */
export interface AlertChannelItem {
  id: string;
  type: AlertChannelType;
  name: string;
  enabled: boolean;
  /** Non-secret config (e.g. email `to`, Discord `username`). */
  config: Record<string, unknown>;
  /** Secret field → whether it's stored, e.g. { url: true }. Values are never returned. */
  secrets: Record<string, boolean>;
  /** e.g. the webhook's host, so rows can tell channels apart without the URL. */
  target: string;
  subscriptions: number;
  last?: { status: "sent" | "failed" | "retrying"; at: string; error: string | null };
  created_at: number;
  updated_at: number;
}

/** POST/PUT alerts/channels. Secret fields: a string replaces, null clears, absent keeps. */
export interface AlertChannelWrite {
  type?: AlertChannelType;
  name?: string;
  enabled?: boolean;
  config?: Record<string, unknown>;
}

export interface AlertSubscriptionItem {
  id: string;
  channel_id: string;
  events: string[];
  filters: { repos?: string[]; min_severity?: AlertSeverity };
  enabled: boolean;
  created_at: number;
  updated_at: number;
}

export interface AlertSubscriptionWrite {
  channel_id?: string;
  events?: string[];
  filters?: { repos?: string[]; min_severity?: AlertSeverity };
  enabled?: boolean;
}

export interface AlertDelivery {
  id: string;
  delivery_id: string;
  event_type: string;
  channel_id: string;
  status: "sent" | "failed" | "retrying";
  attempts: number;
  last_error: string | null;
  at: string;
  /** Server reply for test sends (SMTP queue id, HTTP status). */
  response?: string | null;
}

/** GET alerts/deliveries/:id. `job` is null for test sends, which aren't queued. */
export interface AlertDeliveryDetail {
  id: string;
  job: {
    event_type: string;
    severity: AlertSeverity;
    channel_id: string;
    channel_type: AlertChannelType;
    status: "pending" | "sent" | "failed";
    attempts: number;
    next_at: number | null;
    last_error: string | null;
    created_at: number;
    /** The message as built for the channel (webhook body, Slack blocks, email subject and text). */
    rendered: unknown;
  } | null;
  /** Log rows, newest first. */
  attempts: AlertDelivery[];
}

export interface AlertTestResult {
  ok: boolean;
  status?: number;
  response?: string;
  error?: string;
}

// ---------------------------------------------------------------- email

export type SmtpSecurity = "tls" | "starttls" | "none";

/** GET /email: the workspace's SMTP sender. The password is never returned. */
export interface EmailSettings {
  configured: boolean;
  preset: string;
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string;
  from: string;
  has_pass: boolean;
  updated_at: number | null;
}

/** PUT /email. `pass`: a string replaces, null clears, absent keeps. */
export interface EmailWrite {
  preset: string;
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string;
  from: string;
  pass?: string | null;
}

export interface DnsCheck {
  found: boolean;
  /** The name looked up, e.g. "_dmarc.example.com". */
  name: string;
  records: string[];
  /** What's wrong or missing, in a sentence; empty when fine. */
  problem: string;
}

/** POST email/sender-check */
export interface SenderCheck {
  domain: string;
  spf: DnsCheck & { includes?: string[] };
  dkim: DnsCheck & { selector: string | null };
  dmarc: DnsCheck & { policy?: string };
  checked_at: number;
}

// ---------------------------------------------------------------- email presets
//
// Each provider's SMTP settings as its own documentation gives them (read
// 2026-12-11; the URL is on each entry). `user: null` means the username is the
// account's own (a mailbox, an SMTP login) and the person types it.
// `spf`: where the provider's SPF include goes and what it is, when the docs name
// one. `dkim`: the selector, when the docs give a fixed one.

export interface EmailPresetHost {
  id: string;
  label: string;
  host: string;
}

export interface EmailPreset {
  id: string;
  name: string;
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string | null;
  userLabel?: string;
  userPlaceholder?: string;
  secretLabel: string;
  secretHint: string;
  hosts?: EmailPresetHost[];
  note?: string;
  spf?: { at: "" | "send"; include: string };
  dkim?: string;
  source: string;
}

export const EMAIL_PRESETS: EmailPreset[] = [
  {
    id: "resend",
    name: "Resend",
    host: "smtp.resend.com",
    port: 465,
    security: "tls",
    user: "resend",
    secretLabel: "API key",
    secretHint: "An API key with sending access. The From domain must be verified in Resend.",
    spf: { at: "send", include: "amazonses.com" },
    dkim: "resend",
    source: "https://resend.com/docs/send-with-smtp",
  },
  {
    id: "postmark",
    name: "Postmark",
    host: "smtp.postmarkapp.com",
    port: 587,
    security: "starttls",
    user: null,
    userLabel: "Server API token or SMTP access key",
    userPlaceholder: "Server API token",
    secretLabel: "Server API token or SMTP secret key",
    secretHint: "With a Server API token, paste it as both username and password. SMTP must be on in the server's settings.",
    note: "Postmark needs no SPF record of yours: it aligns SPF through a custom Return-Path. Use the server token, not the account token.",
    source: "https://postmarkapp.com/developer/user-guide/send-email-with-smtp",
  },
  {
    id: "sendgrid",
    name: "SendGrid",
    host: "smtp.sendgrid.net",
    port: 587,
    security: "starttls",
    user: "apikey",
    secretLabel: "API key",
    secretHint: "Needs Mail Send access. The username is the word apikey for every account.",
    dkim: "s1",
    source: "https://www.twilio.com/docs/sendgrid/for-developers/sending-email/integrating-with-the-smtp-api",
  },
  {
    id: "ses",
    name: "Amazon SES",
    host: "email-smtp.us-east-1.amazonaws.com",
    port: 587,
    security: "starttls",
    user: null,
    userLabel: "SMTP username",
    userPlaceholder: "20 characters, from SES SMTP settings",
    secretLabel: "SMTP password",
    secretHint: "Shown once when you create SMTP credentials. IAM access keys don't work here, and credentials are per region.",
    hosts: [
      { id: "us-east-1", label: "US East (N. Virginia)", host: "email-smtp.us-east-1.amazonaws.com" },
      { id: "us-east-2", label: "US East (Ohio)", host: "email-smtp.us-east-2.amazonaws.com" },
      { id: "us-west-2", label: "US West (Oregon)", host: "email-smtp.us-west-2.amazonaws.com" },
      { id: "ca-central-1", label: "Canada (Central)", host: "email-smtp.ca-central-1.amazonaws.com" },
      { id: "eu-west-1", label: "Europe (Ireland)", host: "email-smtp.eu-west-1.amazonaws.com" },
      { id: "eu-west-2", label: "Europe (London)", host: "email-smtp.eu-west-2.amazonaws.com" },
      { id: "eu-central-1", label: "Europe (Frankfurt)", host: "email-smtp.eu-central-1.amazonaws.com" },
      { id: "eu-north-1", label: "Europe (Stockholm)", host: "email-smtp.eu-north-1.amazonaws.com" },
      { id: "ap-south-1", label: "Asia Pacific (Mumbai)", host: "email-smtp.ap-south-1.amazonaws.com" },
      { id: "ap-southeast-1", label: "Asia Pacific (Singapore)", host: "email-smtp.ap-southeast-1.amazonaws.com" },
      { id: "ap-southeast-2", label: "Asia Pacific (Sydney)", host: "email-smtp.ap-southeast-2.amazonaws.com" },
      { id: "ap-northeast-1", label: "Asia Pacific (Tokyo)", host: "email-smtp.ap-northeast-1.amazonaws.com" },
      { id: "sa-east-1", label: "South America (São Paulo)", host: "email-smtp.sa-east-1.amazonaws.com" },
    ],
    note: "A new SES account starts in the sandbox and can only send to verified addresses. Region list: https://docs.aws.amazon.com/general/latest/gr/ses.html",
    source: "https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html",
  },
  {
    id: "mailgun",
    name: "Mailgun",
    host: "smtp.mailgun.org",
    port: 587,
    security: "starttls",
    user: null,
    userLabel: "SMTP username",
    userPlaceholder: "postmaster@mg.example.com",
    secretLabel: "SMTP password",
    secretHint: "The sending domain's SMTP credential password, not your account password or API key.",
    hosts: [
      { id: "us", label: "US region", host: "smtp.mailgun.org" },
      { id: "eu", label: "EU region", host: "smtp.eu.mailgun.org" },
    ],
    note: "A domain's region is fixed when it's created: pick the one your domain is in.",
    spf: { at: "", include: "mailgun.org" },
    source: "https://documentation.mailgun.com/docs/mailgun/user-manual/sending-messages/send-smtp",
  },
  {
    id: "brevo",
    name: "Brevo",
    host: "smtp-relay.brevo.com",
    port: 587,
    security: "starttls",
    user: null,
    userLabel: "SMTP login",
    userPlaceholder: "Shown under SMTP & API",
    secretLabel: "SMTP key",
    secretHint: "Under SMTP & API → SMTP keys. An API key doesn't work here.",
    source: "https://developers.brevo.com/docs/smtp-integration",
  },
  {
    id: "mailjet",
    name: "Mailjet",
    host: "in-v3.mailjet.com",
    port: 587,
    security: "starttls",
    user: null,
    userLabel: "API key",
    userPlaceholder: "Your Mailjet API key",
    secretLabel: "Secret key",
    secretHint: "The secret key that pairs with the API key above.",
    spf: { at: "", include: "spf.mailjet.com" },
    dkim: "mailjet",
    source: "https://dev.mailjet.com/docs/smtp-relay/configuration",
  },
  {
    id: "sparkpost",
    name: "SparkPost",
    host: "smtp.sparkpostmail.com",
    port: 587,
    security: "starttls",
    user: "SMTP_Injection",
    secretLabel: "API key",
    secretHint: "Needs the Send via SMTP permission.",
    hosts: [
      { id: "us", label: "US", host: "smtp.sparkpostmail.com" },
      { id: "eu", label: "EU", host: "smtp.eu.sparkpostmail.com" },
    ],
    note: "SparkPost drops connections idle for a minute; corev opens one per email.",
    source: "https://developers.sparkpost.com/api/smtp/",
  },
  {
    id: "gmail",
    name: "Google Workspace / Gmail",
    host: "smtp.gmail.com",
    port: 465,
    security: "tls",
    user: null,
    userLabel: "Google account",
    userPlaceholder: "you@example.com",
    secretLabel: "App password",
    secretHint: "16 characters, from the account's security page. Needs 2-Step Verification.",
    note: "Workspace accounts stopped accepting password sign-ins from apps on 1 May 2025; check that app passwords still work for yours. Sending is limited to 2,000 messages a day.",
    spf: { at: "", include: "_spf.google.com" },
    source: "https://knowledge.workspace.google.com/admin/gmail/send-email-from-a-printer-scanner-or-app",
  },
  {
    id: "microsoft365",
    name: "Microsoft 365",
    host: "smtp.office365.com",
    port: 587,
    security: "starttls",
    user: null,
    userLabel: "Mailbox",
    userPlaceholder: "alerts@example.com",
    secretLabel: "Password",
    secretHint: "The mailbox's password, or an app password if it uses MFA.",
    note: "SMTP AUTH must be on for this mailbox; it's off by default. Microsoft turns Basic auth for SMTP off by default at the end of December 2026 (admins can turn it back on), with final removal to be announced in 2027.",
    spf: { at: "", include: "spf.protection.outlook.com" },
    source: "https://learn.microsoft.com/en-us/exchange/mail-flow-best-practices/how-to-set-up-a-multifunction-device-or-application-to-send-email-using-microsoft-365-or-office-365",
  },
  {
    id: "custom",
    name: "Custom SMTP",
    host: "",
    port: 587,
    security: "starttls",
    user: null,
    userLabel: "Username",
    userPlaceholder: "Leave empty if the server doesn't ask",
    secretLabel: "Password",
    secretHint: "Leave empty if the server doesn't ask for one.",
    note: "Port 465 uses TLS from the first byte; 587 upgrades with STARTTLS.",
    source: "",
  },
];
