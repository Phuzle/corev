// Email setup (plan §7 Email): provider presets, sender check, delivery log, template samples.
import type { BrandId } from "@/components/brand-icon";
import type { Edition } from "../data";

export type TlsMode = "tls" | "starttls" | "none";

export const tlsLabel: Record<TlsMode, string> = { tls: "TLS (implicit)", starttls: "STARTTLS", none: "None" };

/** A second host for the same provider: an AWS region, Mailgun's EU region, Gmail's Workspace relay. */
export interface PresetHost {
  id: string;
  label: string;
  host: string;
  port: number;
  tls: TlsMode;
}

export interface EmailPreset {
  id: string;
  name: string;
  /** Unset for custom SMTP: it gets a lucide icon. */
  brand?: BrandId;
  host: string;
  port: number;
  tls: TlsMode;
  /** null: the username is the secret itself (Postmark's Server API token). */
  user: string | null;
  /** The username is the account's own (a mailbox, a login) and stays editable. */
  userEditable?: boolean;
  userLabel?: string;
  secretLabel: string;
  secretHint: string;
  hosts?: PresetHost[];
  note?: string;
}

export const presets: EmailPreset[] = [
  {
    id: "resend",
    name: "Resend",
    brand: "resend",
    host: "smtp.resend.com",
    port: 465,
    tls: "tls",
    user: "resend",
    secretLabel: "API key",
    secretHint: "An API key with sending access. The From domain must be verified in Resend.",
  },
  {
    id: "postmark",
    name: "Postmark",
    brand: "postmark",
    host: "smtp.postmarkapp.com",
    port: 587,
    tls: "starttls",
    user: null,
    secretLabel: "Server API token",
    secretHint: "From the server's API Tokens tab.",
    note: "Postmark uses the Server API token as both username and password. Pick a server with a transactional stream.",
  },
  {
    id: "sendgrid",
    name: "SendGrid",
    brand: "sendgrid",
    host: "smtp.sendgrid.net",
    port: 587,
    tls: "starttls",
    user: "apikey",
    secretLabel: "API key",
    secretHint: "Needs Mail Send access.",
    note: "The username is the word apikey, for every account.",
  },
  {
    id: "ses",
    name: "Amazon SES",
    brand: "aws",
    host: "email-smtp.eu-central-1.amazonaws.com",
    port: 587,
    tls: "starttls",
    user: "AKIA5EXAMPLESMTPUSER",
    userEditable: true,
    userLabel: "SMTP username",
    secretLabel: "SMTP password",
    secretHint: "Shown once when you create SMTP credentials.",
    hosts: [
      { id: "eu-central-1", label: "EU (Frankfurt) eu-central-1", host: "email-smtp.eu-central-1.amazonaws.com", port: 587, tls: "starttls" },
      { id: "eu-west-1", label: "EU (Ireland) eu-west-1", host: "email-smtp.eu-west-1.amazonaws.com", port: 587, tls: "starttls" },
      { id: "us-east-1", label: "US East (N. Virginia) us-east-1", host: "email-smtp.us-east-1.amazonaws.com", port: 587, tls: "starttls" },
      { id: "us-west-2", label: "US West (Oregon) us-west-2", host: "email-smtp.us-west-2.amazonaws.com", port: 587, tls: "starttls" },
      { id: "ap-south-1", label: "Asia Pacific (Mumbai) ap-south-1", host: "email-smtp.ap-south-1.amazonaws.com", port: 587, tls: "starttls" },
    ],
    note: "Create SMTP credentials in the SES console under SMTP settings. IAM access keys don't work here. A new account starts in the sandbox and can only send to verified addresses.",
  },
  {
    id: "mailgun",
    name: "Mailgun",
    brand: "mailgun",
    host: "smtp.mailgun.org",
    port: 587,
    tls: "starttls",
    user: "postmaster@mg.acme.dev",
    userEditable: true,
    secretLabel: "SMTP password",
    secretHint: "The sending domain's SMTP password, not your account API key.",
    hosts: [
      { id: "us", label: "US region", host: "smtp.mailgun.org", port: 587, tls: "starttls" },
      { id: "eu", label: "EU region", host: "smtp.eu.mailgun.org", port: 587, tls: "starttls" },
    ],
  },
  {
    id: "brevo",
    name: "Brevo",
    brand: "brevo",
    host: "smtp-relay.brevo.com",
    port: 587,
    tls: "starttls",
    user: "8a1f2c001@smtp-brevo.com",
    userEditable: true,
    userLabel: "SMTP login",
    secretLabel: "SMTP key",
    secretHint: "Under SMTP & API → SMTP keys. An API key doesn't work here.",
  },
  {
    id: "mailjet",
    name: "Mailjet",
    brand: "mailjet",
    host: "in-v3.mailjet.com",
    port: 587,
    tls: "starttls",
    user: "3f9c0e7a51b84d26a0c1e5f4b7d2a981",
    userEditable: true,
    userLabel: "API key",
    secretLabel: "Secret key",
    secretHint: "The secret key that pairs with the API key above.",
  },
  {
    id: "sparkpost",
    name: "SparkPost",
    brand: "sparkpost",
    host: "smtp.sparkpostmail.com",
    port: 587,
    tls: "starttls",
    user: "SMTP_Injection",
    secretLabel: "API key",
    secretHint: "Needs the Send via SMTP permission.",
    hosts: [
      { id: "us", label: "US", host: "smtp.sparkpostmail.com", port: 587, tls: "starttls" },
      { id: "eu", label: "EU", host: "smtp.eu.sparkpostmail.com", port: 587, tls: "starttls" },
    ],
  },
  {
    id: "gmail",
    name: "Google Workspace / Gmail",
    brand: "gmail",
    host: "smtp.gmail.com",
    port: 465,
    tls: "tls",
    user: "corev@acme.dev",
    userEditable: true,
    userLabel: "Google account",
    secretLabel: "App password",
    secretHint: "16 characters, from your Google account's security page. Needs 2-Step Verification.",
    hosts: [
      { id: "gmail", label: "Gmail SMTP (app password)", host: "smtp.gmail.com", port: 465, tls: "tls" },
      { id: "relay", label: "Workspace SMTP relay", host: "smtp-relay.gmail.com", port: 587, tls: "starttls" },
    ],
    note: "Workspace admins can use the SMTP relay instead. It allows any address in your domain as the sender.",
  },
  {
    id: "microsoft365",
    name: "Microsoft 365",
    brand: "microsoft",
    host: "smtp.office365.com",
    port: 587,
    tls: "starttls",
    user: "corev@acme.dev",
    userEditable: true,
    userLabel: "Mailbox",
    secretLabel: "Password",
    secretHint: "The mailbox's password, or an app password if the account uses MFA.",
    note: "SMTP AUTH must be on for this mailbox (Microsoft 365 admin center → the user → Mail → Manage email apps). It's off by default.",
  },
  {
    id: "custom",
    name: "Custom SMTP",
    host: "smtp.acme.dev",
    port: 587,
    tls: "starttls",
    user: "corev@acme.dev",
    userEditable: true,
    secretLabel: "Password",
    secretHint: "Leave empty if the server doesn't ask for one.",
    note: "Port 465 uses TLS from the first byte; 587 upgrades with STARTTLS.",
  },
];

/** What is saved now, per edition. */
export const saved: Record<Edition, { preset: string; from: string; domain: string; secret: string; savedAt: string }> = {
  personal: { preset: "resend", from: "corev <corev@mail.example.dev>", domain: "mail.example.dev", secret: "re_••••••••••••Qx4m", savedAt: "3 days ago" },
  enterprise: { preset: "resend", from: "corev <corev@acme.dev>", domain: "acme.dev", secret: "re_••••••••••••7Hq2", savedAt: "12 Nov by Maya Chen" },
};

// ───────────────────────── sender check ─────────────────────────

export interface DnsRecord {
  type: "TXT" | "CNAME" | "MX";
  name: string;
  value: string;
}

/** The SPF and DKIM records a provider asks for on `domain`. Keys are shortened. */
export function dnsRecords(preset: string, domain: string): { spf: DnsRecord[]; dkim: DnsRecord[] } {
  const slug = domain.replace(/\./g, "-");
  switch (preset) {
    case "resend":
      return {
        spf: [
          { type: "MX", name: `send.${domain}`, value: "10 feedback-smtp.eu-west-1.amazonses.com" },
          { type: "TXT", name: `send.${domain}`, value: "v=spf1 include:amazonses.com ~all" },
        ],
        dkim: [{ type: "TXT", name: `resend._domainkey.${domain}`, value: "p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDj2vXq…IDAQAB" }],
      };
    case "postmark":
      return {
        spf: [{ type: "CNAME", name: `pm-bounces.${domain}`, value: "pm.mtasv.net" }],
        dkim: [{ type: "TXT", name: `20261211pm._domainkey.${domain}`, value: "k=rsa;p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC8sTr…IDAQAB" }],
      };
    case "sendgrid":
      return {
        spf: [{ type: "CNAME", name: `em4821.${domain}`, value: "u3302791.wl042.sendgrid.net" }],
        dkim: [
          { type: "CNAME", name: `s1._domainkey.${domain}`, value: "s1.domainkey.u3302791.wl042.sendgrid.net" },
          { type: "CNAME", name: `s2._domainkey.${domain}`, value: "s2.domainkey.u3302791.wl042.sendgrid.net" },
        ],
      };
    case "ses":
      return {
        spf: [
          { type: "MX", name: `mail.${domain}`, value: "10 feedback-smtp.eu-central-1.amazonses.com" },
          { type: "TXT", name: `mail.${domain}`, value: "v=spf1 include:amazonses.com ~all" },
        ],
        dkim: ["kq3vtm5dx2wbuyh7c4ofz6aelr2jgnsp", "w7c2pz4f6ytqhm3xa5ldv8ksgn2rj1eo", "b5n8xq2kc7vjt4zw6hdl3mf9ysg1pare"].map((t) => ({
          type: "CNAME" as const,
          name: `${t}._domainkey.${domain}`,
          value: `${t}.dkim.amazonses.com`,
        })),
      };
    case "mailgun":
      return {
        spf: [{ type: "TXT", name: `mg.${domain}`, value: "v=spf1 include:mailgun.org ~all" }],
        dkim: [{ type: "TXT", name: `mx._domainkey.mg.${domain}`, value: "k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDK4f…IDAQAB" }],
      };
    case "brevo":
      return {
        spf: [{ type: "TXT", name: domain, value: "v=spf1 include:spf.brevo.com ~all" }],
        dkim: [
          { type: "CNAME", name: `brevo1._domainkey.${domain}`, value: `b1.${slug}.dkim.brevo.com` },
          { type: "CNAME", name: `brevo2._domainkey.${domain}`, value: `b2.${slug}.dkim.brevo.com` },
        ],
      };
    case "mailjet":
      return {
        spf: [{ type: "TXT", name: domain, value: "v=spf1 include:spf.mailjet.com ~all" }],
        dkim: [{ type: "TXT", name: `mailjet._domainkey.${domain}`, value: "k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCsW2…IDAQAB" }],
      };
    case "sparkpost":
      return {
        spf: [{ type: "CNAME", name: `bounces.${domain}`, value: "sparkpostmail.com" }],
        dkim: [{ type: "TXT", name: `scph1226._domainkey.${domain}`, value: "v=DKIM1; k=rsa; h=sha256; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDF9…IDAQAB" }],
      };
    case "gmail":
      return {
        spf: [{ type: "TXT", name: domain, value: "v=spf1 include:_spf.google.com ~all" }],
        dkim: [{ type: "TXT", name: `google._domainkey.${domain}`, value: "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAq8…IDAQAB" }],
      };
    case "microsoft365":
      return {
        spf: [{ type: "TXT", name: domain, value: "v=spf1 include:spf.protection.outlook.com -all" }],
        dkim: ["selector1", "selector2"].map((s) => ({
          type: "CNAME" as const,
          name: `${s}._domainkey.${domain}`,
          value: `${s}-${slug}._domainkey.acmedev.onmicrosoft.com`,
        })),
      };
    default:
      return {
        spf: [{ type: "TXT", name: domain, value: "v=spf1 ip4:203.0.113.25 ~all" }],
        dkim: [{ type: "TXT", name: `mail._domainkey.${domain}`, value: "v=DKIM1; k=rsa; p=<the public key from your mail server>" }],
      };
  }
}

export const dmarcRecord = (domain: string): DnsRecord => ({ type: "TXT", name: `_dmarc.${domain}`, value: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${domain}` });

// ───────────────────────── delivery ─────────────────────────

export type MailKind = "sign-in" | "invite" | "alert" | "digest";
export type DeliveryStatus = "accepted" | "deferred" | "failed";

export interface Delivery {
  id: string;
  time: string;
  to: string;
  kind: MailKind;
  subject: string;
  status: DeliveryStatus;
  reply: string;
  /** Deferred mail: where it is in the retry schedule. */
  retry?: string;
}

export const deliveries: Record<Edition, Delivery[]> = {
  enterprise: [
    { id: "d1", time: "10:42", to: "sofia@acme.dev", kind: "sign-in", subject: "Your corev sign-in link", status: "accepted", reply: "250 OK 0f8a2c41-7b1e-4d6a-9c3f-2e5b8a1d7c90" },
    { id: "d2", time: "10:39", to: "lena.park@acme.dev", kind: "invite", subject: "Maya Chen invited you to Acme Inc. on corev", status: "accepted", reply: "250 OK 7c1d9e02-3a4f-4b8e-a6d1-5f0c2b9e4a13" },
    { id: "d3", time: "10:31", to: "maya@acme.dev", kind: "alert", subject: "Critical finding in acme/payments#482", status: "accepted", reply: "250 OK 2b6e4f18-9d0a-4c7b-8e3f-1a5d7c9b0e26" },
    { id: "d4", time: "10:12", to: "jon@globex.dev", kind: "alert", subject: "Budget at 80% for Globex Labs", status: "deferred", reply: "451 4.7.1 Greylisted, please try again in 300 seconds", retry: "Try 2 of 5 at 10:17" },
    { id: "d5", time: "09:58", to: "old.contractor@acme.dev", kind: "invite", subject: "Arjun Mehta invited you to Acme Inc. on corev", status: "failed", reply: "550 5.1.1 The email account that you tried to reach does not exist" },
    { id: "d6", time: "09:00", to: "payments-team@acme.dev", kind: "digest", subject: "Weekly digest: 14 reviews, 31 findings", status: "accepted", reply: "250 OK 9a3c7e5d-1f2b-4e8a-b0c6-4d2f8e1a3b57" },
    { id: "d7", time: "08:44", to: "sofia@acme.dev", kind: "sign-in", subject: "Your corev sign-in link", status: "deferred", reply: "421 4.7.0 Too many messages from this sender, try again later", retry: "Sent on try 2 at 08:45" },
  ],
  personal: [
    { id: "p1", time: "10:31", to: "you@example.dev", kind: "alert", subject: "Critical finding in acme/payments#482", status: "accepted", reply: "250 OK 2b6e4f18-9d0a-4c7b-8e3f-1a5d7c9b0e26" },
    { id: "p2", time: "Mon 09:00", to: "you@example.dev", kind: "digest", subject: "Weekly digest: 9 reviews, 17 findings", status: "accepted", reply: "250 OK 6e2d8b1a-4c7f-4a9e-b3d5-0f1c7e2a9b84" },
    { id: "p3", time: "Sun 22:10", to: "you@example.dev", kind: "alert", subject: "Budget at 80% for this workspace", status: "deferred", reply: "451 4.3.0 Mail server temporarily rejected message", retry: "Sent on try 3 at 22:31" },
    { id: "p4", time: "Sat 14:02", to: "old@example.dev", kind: "alert", subject: "Review failed for acme/web#77", status: "failed", reply: "550 5.1.1 Recipient address rejected: user unknown" },
  ],
};

/** Retry schedule after a 4xx reply. A 5xx reply fails at once. */
export const retrySchedule = ["1 min", "5 min", "15 min", "60 min"];

// ───────────────────────── orgs (enterprise) ─────────────────────────

export const orgEmail: { org: string; initials: string; setup: "instance" | "own"; detail: string }[] = [
  { org: "Acme Inc.", initials: "A", setup: "instance", detail: "Uses the instance setup." },
  { org: "Globex Labs", initials: "G", setup: "own", detail: "Postmark, from reviews@globex.dev. Covers its invites, alerts and digests." },
];
