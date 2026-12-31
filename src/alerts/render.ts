// Renders an alert once per channel type: email (subject, text, HTML), a signed
// webhook body, Slack Block Kit, a Teams Adaptive Card, a Discord embed, a
// Google Chat card and a Mattermost attachment. Every output links back to
// corev and is built only from the (scrubbed) event, never from channel config,
// so no secret can reach it.

import { EVENTS, type AlertEvent, type Severity } from "./events";
import type {
  ChannelType,
  RenderedDiscord,
  RenderedEmail,
  RenderedGoogleChat,
  RenderedMap,
  RenderedMattermost,
  RenderedSlack,
  RenderedTeams,
  RenderedWebhook,
} from "./types";

export interface RenderOptions {
  /** Where corev is reached, e.g. "https://corev.acme.dev". */
  baseUrl: string;
  /** The instance name shown in footers. Default "corev". */
  instance?: string;
  /** The tenant's display name (default: its id). */
  tenantName?: string;
  /** The path to link to for an event (default: defaultPath). */
  pathFor?: (event: AlertEvent) => string | undefined;
}

// ---- scrubbing ----------------------------------------------------------------

const REDACTED = "[redacted]";
const SECRET_KEY = /(^|[_-])(secret|password|passwd|pass|passphrase|token|api_?key|apikey|authorization|cookie|private_?key|credentials?|webhook_url|signing_key|dsn|smtp_pass)$/i;
const SECRET_VALUES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, REDACTED],
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, REDACTED],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g, REDACTED],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bxapp-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{35}/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, `$1 ${REDACTED}`],
  [/(\bhttps?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, `$1${REDACTED}@`],
  [/https:\/\/hooks\.slack(?:-gov)?\.com\/\S+/gi, REDACTED],
  [/https:\/\/(?:[\w-]+\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/gi, REDACTED],
  [/https:\/\/[\w.-]+\.webhook\.office\.com\/\S+/gi, REDACTED],
  [/([?&](?:token|key|sig|signature|secret|access_token|api_key|apikey|password|code)=)[^&\s#]+/gi, `$1${REDACTED}`],
];

/** Masks values that look like keys, tokens, private keys or webhook URLs. */
export function scrubText(s: string): string {
  let out = s;
  for (const [re, to] of SECRET_VALUES) out = out.replace(re, to);
  return out;
}

/** A deep copy with secret-looking keys dropped to "[redacted]" and values masked. */
export function scrub<T>(value: T, depth = 0): T {
  if (depth > 8) return undefined as T;
  if (typeof value === "string") return scrubText(value) as T;
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => scrub(v, depth + 1)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? REDACTED : scrub(v, depth + 1);
    return out as T;
  }
  return value;
}

// ---- describing events ----------------------------------------------------------

type Fields = [string, string][];
interface Described {
  title: string;
  summary: string;
  fields: Fields;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const by = (e: AlertEvent) => (e.actor?.name ? ` by ${e.actor.name}` : "");
const onRepo = (e: AlertEvent) => (e.repo ? ` on ${e.repo}` : "");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "?";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

/** "2026-12-10 09:30 UTC": always UTC, so output doesn't depend on the server's zone. */
export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function budgetAmount(metric: "tokens" | "cost", n: number) {
  return metric === "cost" ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : plural(n, "token");
}

const countFindings = (f: Record<string, number | undefined>) => {
  const parts = (["critical", "major", "minor", "nit"] as const).filter((k) => (f[k] ?? 0) > 0).map((k) => `${f[k]} ${k}`);
  return parts.length ? parts.join(", ") : "no findings";
};

function describe(e: AlertEvent, tenant: string): Described {
  const f: Fields = [];
  const add = (k: string, v: unknown) => {
    if (v === undefined || v === null || v === "") return;
    f.push([k, Array.isArray(v) ? v.join(", ") : String(v)]);
  };
  let title: string;
  let summary: string;
  switch (e.type) {
    case "auth.signin.new_device": {
      const d = e.data;
      title = `New sign-in for ${d.user}`;
      summary = `${d.user} signed in from a new device${d.device ? ` (${d.device})` : ""}${d.ip ? ` at ${d.ip}` : ""}.`;
      add("User", d.user), add("IP", d.ip), add("Device", d.device), add("Method", d.method);
      break;
    }
    case "auth.signin.failed": {
      const d = e.data;
      title = `Failed sign-in${d.user ? ` for ${d.user}` : ""}`;
      summary = `${d.count && d.count > 1 ? `${d.count} sign-in attempts failed` : "A sign-in attempt failed"}${d.user ? ` for ${d.user}` : ""}${d.ip ? ` from ${d.ip}` : ""}: ${d.reason}.`;
      add("User", d.user), add("IP", d.ip), add("Method", d.method), add("Reason", d.reason), add("Attempts", d.count);
      break;
    }
    case "auth.member.joined": {
      const d = e.data;
      title = `${d.member} joined`;
      const via = d.via === "invite" ? " from an invite" : d.via === "auto_join" ? " through auto-join" : d.via === "admin" ? `, added${by(e)}` : "";
      summary = `${d.member} joined as ${d.role}${via}.`;
      add("Member", d.member), add("Role", d.role);
      break;
    }
    case "auth.member.removed":
      title = `${e.data.member} was removed`;
      summary = `${e.data.member} was removed${by(e)}.`;
      add("Member", e.data.member);
      break;
    case "auth.role.changed": {
      const d = e.data;
      title = `Role changed for ${d.member}`;
      summary = `${d.member}'s role changed from ${d.from} to ${d.to}${by(e)}.`;
      add("Member", d.member), add("From", d.from), add("To", d.to);
      break;
    }
    case "auth.token.created": {
      const d = e.data;
      title = `API token created: ${d.name}`;
      summary = `${e.actor?.name ?? "Someone"} created the API token "${d.name}"${d.scopes?.length ? ` with scopes ${d.scopes.join(", ")}` : ""}${d.expires_at ? `, expiring ${formatTime(d.expires_at)}` : ", with no expiry"}.`;
      add("Token", d.name), add("Scopes", d.scopes), add("Expires", d.expires_at ? formatTime(d.expires_at) : "never");
      break;
    }
    case "auth.settings.changed":
      title = "Sign-in settings changed";
      summary = `${cap(e.data.setting)} was changed${by(e)}${e.data.summary ? `: ${e.data.summary}` : "."}`;
      add("Setting", e.data.setting);
      break;
    case "auth.vault.unlocked":
      title = "Vault unlocked";
      summary = `The vault was unlocked${e.data.ip ? ` from ${e.data.ip}` : ""}.`;
      add("IP", e.data.ip);
      break;
    case "agents.run.failed":
      title = `Agent ${e.data.agent} failed`;
      summary = `Agent ${e.data.agent} failed${onRepo(e)}: ${e.data.error}`;
      add("Agent", e.data.agent), add("Error", e.data.error);
      break;
    case "agents.run.timeout":
      title = `Agent ${e.data.agent} timed out`;
      summary = `Agent ${e.data.agent} timed out after ${formatDuration(e.data.after_ms)}${onRepo(e)}.`;
      add("Agent", e.data.agent), add("After", formatDuration(e.data.after_ms));
      break;
    case "agents.connector.error":
      title = `Connector ${e.data.connector} failed`;
      summary = `Model connector ${e.data.connector}${e.data.model ? ` (${e.data.model})` : ""} returned an error: ${e.data.error}`;
      add("Connector", e.data.connector), add("Model", e.data.model), add("Error", e.data.error);
      break;
    case "agents.config.changed": {
      const d = e.data;
      title = `${cap(d.kind)} ${d.name} ${d.change}`;
      summary = `${e.actor?.name ?? "Someone"} ${d.change} the ${d.kind} "${d.name}".`;
      add("Kind", d.kind), add("Name", d.name), add("Change", d.change);
      break;
    }
    case "agents.skill.publish_asked": {
      const d = e.data;
      const who = e.actor?.name ?? "Someone";
      title = `${who} asks to publish the skill ${d.skill}`;
      summary = `Publishing skills to public registries is off. Nothing is published unless an admin turns it on in Policies and ${who} publishes it.`;
      add("Skill", d.skill), add("Why", d.reason), add("By", e.actor?.name);
      break;
    }
    case "agents.skill.needs_approval": {
      const d = e.data;
      const who = e.actor?.name ?? "Someone";
      const skills = d.skills ?? [];
      const what = skills.length === 1 ? `the skill ${skills[0]}` : plural(skills.length, "skill");
      if (d.kind === "source") {
        title = `Skill source ${d.source} needs approval`;
        summary = `${who} ${d.change === "new" ? "added" : "changed"} the skill source ${d.source}${d.host ? ` (${d.host})` : ""}. Its skills stay hidden until an admin approves it.`;
      } else {
        title = `${cap(what.replace(/^the /, ""))} ${skills.length === 1 ? "needs" : "need"} approval`;
        summary = `${who} ${d.change === "new" ? "installed" : "updated"} ${what} from ${d.source}. ${skills.length === 1 ? "It stays" : "They stay"} off until an admin approves ${skills.length === 1 ? "it" : "them"}.`;
      }
      add("Skills", skills.length > 10 ? [...skills.slice(0, 10), `and ${skills.length - 10} more`] : skills);
      add("Source", d.source), add("Host", d.host), add("Version", d.pin && d.pin.replace(/^sha256:/, "").slice(0, 12)), add("By", e.actor?.name);
      break;
    }
    case "review.started": {
      const d = e.data;
      title = `Review started${onRepo(e)}`;
      const extra = [d.agents ? plural(d.agents, "agent") : "", d.changes ? plural(d.changes, "change") : ""].filter(Boolean).join(", ");
      summary = `Review of ${d.title ?? e.repo ?? d.review_id} started${extra ? ` (${extra})` : ""}.`;
      add("Change", d.title), add("Link", d.url);
      break;
    }
    case "review.finished": {
      const d = e.data;
      title = `Review finished${onRepo(e)}`;
      summary = `Review of ${d.title ?? e.repo ?? d.review_id} finished${d.duration_ms !== undefined ? ` in ${formatDuration(d.duration_ms)}` : ""}: ${countFindings(d.findings)}.`;
      add("Change", d.title), add("Findings", countFindings(d.findings)), add("Link", d.url);
      break;
    }
    case "review.failed": {
      const d = e.data;
      title = `Review failed${onRepo(e)}`;
      summary = `Review of ${d.title ?? e.repo ?? d.review_id} failed: ${d.error}.`;
      add("Change", d.title), add("Error", d.error), add("Link", d.url);
      break;
    }
    case "review.critical_finding": {
      const d = e.data;
      title = `Critical finding${e.repo ? ` in ${e.repo}` : ""}`;
      const where = d.path ? ` at ${d.path}${d.line ? `:${d.line}` : ""}` : "";
      summary = `${d.finding}${where}.`;
      add("Finding", d.finding), add("File", d.path ? `${d.path}${d.line ? `:${d.line}` : ""}` : undefined), add("Category", d.category), add("Change", d.title), add("Link", d.url);
      break;
    }
    case "review.posted": {
      const d = e.data;
      title = `Review posted${e.repo ? ` to ${e.repo}` : ""}`;
      summary = `${plural(d.comments, "comment")} posted to ${d.title ?? e.repo ?? d.review_id}${by(e)}.`;
      add("Change", d.title), add("Comments", d.comments), add("Link", d.url);
      break;
    }
    case "review.post_blocked": {
      const d = e.data;
      title = `Post blocked${onRepo(e)}`;
      summary = `Posting the review of ${d.title ?? e.repo ?? d.review_id} was blocked${d.policy ? ` by policy ${d.policy}` : ""}: ${d.reason}.`;
      add("Change", d.title), add("Policy", d.policy), add("Reason", d.reason), add("Link", d.url);
      break;
    }
    case "limits.budget.80":
    case "limits.budget.100": {
      const d = e.data;
      const who = d.scope === "tenant" ? tenant : `${cap(d.scope)} ${d.name ?? ""}`.trim();
      const pct = d.limit > 0 ? Math.round((d.used / d.limit) * 100) : 100;
      const period = d.period === "day" ? "daily" : "monthly";
      title = e.type === "limits.budget.100" ? `${who} reached its ${period} budget` : `${who} is at ${pct}% of its ${period} budget`;
      summary =
        `${who} has used ${budgetAmount(d.metric, d.used)} of its ${period} ${d.metric === "cost" ? "cost" : "token"} budget of ${budgetAmount(d.metric, d.limit)}` +
        (e.type === "limits.budget.100" ? "; new runs are stopped until it resets." : ".");
      add("Scope", d.scope === "tenant" ? tenant : `${d.scope} ${d.name ?? ""}`.trim()), add("Used", `${budgetAmount(d.metric, d.used)} (${pct}%)`), add("Limit", budgetAmount(d.metric, d.limit)), add("Period", period);
      break;
    }
    case "limits.guardrail.triggered": {
      const d = e.data;
      title = `Guardrail triggered: ${d.guardrail}`;
      summary = `${cap(d.guardrail)}: ${d.action}${d.count ? ` (${d.count})` : ""}${onRepo(e)}${d.detail ? `. ${d.detail}` : ""}.`.replace(/\.\.$/, ".");
      add("Guardrail", d.guardrail), add("Action", d.action), add("Count", d.count), add("Detail", d.detail);
      break;
    }
    case "limits.rate_limited": {
      const d = e.data;
      title = `Rate limit hit: ${d.limit}`;
      summary = `The ${d.limit} rate limit was hit${d.scope ? ` for ${d.scope}` : ""}${d.retry_after_s ? `; requests resume in ${formatDuration(d.retry_after_s * 1000)}` : ""}.`;
      add("Limit", d.limit), add("Scope", d.scope);
      break;
    }
    case "system.worker.crashed": {
      const d = e.data;
      title = "Worker crashed";
      const how = [d.code !== undefined && d.code !== null ? `code ${d.code}` : "", d.signal ? `signal ${d.signal}` : ""].filter(Boolean).join(", ");
      summary = `${d.worker ? `Worker ${d.worker}` : "A worker"} exited${how ? ` (${how})` : ""}; ${d.restarted ? "it was restarted" : "it was not restarted"}.`;
      add("Worker", d.worker), add("Exit", how || undefined), add("Restarted", d.restarted ? "yes" : "no");
      break;
    }
    case "system.migration.ran":
      title = "Database migrated";
      summary = `${e.data.db} was migrated from version ${e.data.from} to ${e.data.to}.`;
      add("Database", e.data.db), add("From", e.data.from), add("To", e.data.to);
      break;
    case "system.update.available":
      title = `corev ${e.data.latest} is available`;
      summary = `corev ${e.data.latest} is available; this instance runs ${e.data.current}.`;
      add("Current", e.data.current), add("Latest", e.data.latest), add("Release notes", e.data.url);
      break;
    default: {
      const x = e as AlertEvent;
      title = EVENTS[x.type]?.label ?? String(x.type);
      summary = title;
    }
  }
  if (e.repo && !f.some(([k]) => k === "Repo")) f.unshift(["Repo", e.repo]);
  if (e.actor?.name) f.push(["By", e.actor.name]);
  return { title: oneLine(title), summary: summary.trim(), fields: f.map(([k, v]) => [k, truncate(v, 500)]) };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
export const truncate = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.max(0, n - 1)).trimEnd()}…`);

// ---- links ----------------------------------------------------------------------

const ws = (tenant: string) => `/w/${encodeURIComponent(tenant)}`;

/** The corev page an event links to, inside its workspace. */
export function defaultPath(e: AlertEvent): string {
  const id = (e.data as { review_id?: string }).review_id;
  if (id && (e.type.startsWith("review.") || e.type.startsWith("agents.run.") || e.type === "limits.guardrail.triggered"))
    return `${ws(e.tenant)}/reviews/${encodeURIComponent(id)}`;
  if (e.type === "agents.connector.error") return `${ws(e.tenant)}/connectors`;
  if (e.type === "agents.skill.publish_asked") return `${ws(e.tenant)}/policies`;
  if (e.type === "agents.skill.needs_approval") return `${ws(e.tenant)}/skills?${e.data.kind === "source" ? "tab=market&view=sources" : "state=approval"}`;
  if (e.type.startsWith("agents.")) return `${ws(e.tenant)}/agents`;
  if (e.type.startsWith("limits.")) return `${ws(e.tenant)}/usage`;
  return `${ws(e.tenant)}/alerts`;
}

/** Where alerts are managed: the workspace's Alerts page, or the home page when the workspace isn't known. */
export const alertsPath = (tenant?: string) => (tenant ? `${ws(tenant)}/alerts` : "/");

/** baseUrl + path. Only http(s) base URLs; the path must be site-relative. */
export function linkTo(baseUrl: string, path: string): string {
  const base = new URL(baseUrl);
  if (base.protocol !== "https:" && base.protocol !== "http:") throw new Error("baseUrl must be http(s)");
  const p = path.startsWith("/") && !path.startsWith("//") ? path : `/${path.replace(/^\/+/, "")}`;
  return `${base.origin}${base.pathname.replace(/\/+$/, "")}${p}`;
}

// ---- the context each formatter gets --------------------------------------------

interface Ctx extends Described {
  url: string;
  manageUrl: string;
  severity: Severity;
  label: string;
  type: string;
  tenant: string;
  time: string;
  instance: string;
  /** The scrubbed event (absent for test messages). */
  event?: AlertEvent;
}

const COLORS: Record<Severity, string> = { info: "#2563EB", warning: "#D97706", critical: "#DC2626" };
const SEV_LABEL: Record<Severity, string> = { info: "Info", warning: "Warning", critical: "Critical" };
const SLACK_EMOJI: Record<Severity, string> = { info: ":information_source:", warning: ":warning:", critical: ":rotating_light:" };
const TEAMS_COLOR: Record<Severity, string> = { info: "Accent", warning: "Warning", critical: "Attention" };

function context(event: AlertEvent, opts: RenderOptions): Ctx {
  const e = scrub(event);
  const tenant = opts.tenantName ?? e.tenant;
  const d = describe(e, tenant);
  const path = opts.pathFor?.(e) ?? defaultPath(e);
  return {
    ...d,
    title: scrubText(d.title),
    summary: scrubText(d.summary),
    fields: d.fields.map(([k, v]) => [k, scrubText(v)]),
    url: linkTo(opts.baseUrl, path),
    manageUrl: linkTo(opts.baseUrl, alertsPath(e.tenant)),
    severity: e.severity,
    label: EVENTS[e.type].label,
    type: e.type,
    tenant,
    time: formatTime(e.at),
    instance: opts.instance ?? "corev",
    event: e,
  };
}

// ---- escaping -------------------------------------------------------------------

export const escHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Slack mrkdwn: &, < and > must be escaped (this also stops <!channel> pings). */
const escSlack = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A zero-width space after @, so @channel / @everyone / @here don't ping. */
const noMention = (s: string) => s.replace(/@/g, "@\u200b");
/** Discord / Mattermost markdown, with mentions broken. */
const escMd = (s: string) => noMention(s.replace(/([\\`*_~|>[\]#])/g, "\\$1"));
/** Adaptive Cards render a little markdown; break link syntax so data can't make links. */
const escCard = (s: string) => s.replace(/\]\(/g, "]\u200b(");
/** Google Chat plain text treats <...> as links or mentions. */
const escChat = (s: string) => s.replace(/</g, "‹").replace(/>/g, "›");

// ---- formatters -----------------------------------------------------------------

function email(c: Ctx): RenderedEmail {
  const subject = `[${c.instance}] ${c.title}`;
  const text = [
    c.title,
    "",
    c.summary,
    "",
    ...c.fields.map(([k, v]) => `${k}: ${v}`),
    ...(c.fields.length ? [""] : []),
    `Open in ${c.instance}: ${c.url}`,
    "",
    "-- ",
    `${SEV_LABEL[c.severity]} · ${c.label} · ${c.tenant} · ${c.time}`,
    `Manage alerts: ${c.manageUrl}`,
    "",
  ].join("\n");
  const rows = c.fields
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;white-space:nowrap;vertical-align:top">${escHtml(k)}</td><td style="padding:4px 0;color:#111827;word-break:break-word">${escHtml(v)}</td></tr>`,
    )
    .join("");
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escHtml(c.title)}</title></head>
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;border-top:4px solid ${COLORS[c.severity]}">
<tr><td style="padding:24px">
<div style="font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:${COLORS[c.severity]}">${SEV_LABEL[c.severity]} · ${escHtml(c.label)}</div>
<h1 style="margin:8px 0 12px;font-size:20px;line-height:1.3">${escHtml(c.title)}</h1>
<p style="margin:0 0 16px">${escHtml(c.summary)}</p>
${rows ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px;font-size:13px">${rows}</table>` : ""}
<a href="${escHtml(c.url)}" style="display:inline-block;padding:8px 16px;background:#111827;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">Open in ${escHtml(c.instance)}</a>
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280">${escHtml(c.tenant)} · ${escHtml(c.time)} · <a href="${escHtml(c.manageUrl)}" style="color:#6b7280">Manage alerts</a></td></tr>
</table>
</body></html>
`;
  return { subject, text, html, headers: { "X-Corev-Event": c.type, "X-Corev-Severity": c.severity } };
}

function webhook(c: Ctx): RenderedWebhook {
  const e = c.event;
  return {
    body: {
      version: 1,
      id: e?.id ?? "test",
      type: c.type,
      label: c.label,
      severity: c.severity,
      tenant: e?.tenant ?? c.tenant,
      at: e?.at ?? new Date().toISOString(),
      title: c.title,
      summary: c.summary,
      url: c.url,
      ...(e?.actor ? { actor: { ...e.actor } } : {}),
      ...(e?.repo ? { repo: e.repo } : {}),
      data: (e?.data as Record<string, unknown> | undefined) ?? {},
    },
  };
}

function slack(c: Ctx): RenderedSlack {
  const blocks: Record<string, unknown>[] = [
    { type: "header", text: { type: "plain_text", text: truncate(`${SLACK_EMOJI[c.severity]} ${c.title}`, 150), emoji: true } },
    { type: "section", text: { type: "mrkdwn", text: truncate(`${escSlack(c.summary)}\n<${c.url}|Open in ${escSlack(c.instance)}>`, 3000) } },
  ];
  if (c.fields.length)
    blocks.push({
      type: "section",
      fields: c.fields.slice(0, 10).map(([k, v]) => ({ type: "mrkdwn", text: truncate(`*${escSlack(k)}*\n${escSlack(v)}`, 2000) })),
    });
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: escSlack(`${SEV_LABEL[c.severity]} · ${c.tenant} · ${c.time}`) }] });
  return { text: truncate(escSlack(`${c.title}: ${c.summary}`), 3000), blocks };
}

function teams(c: Ctx): RenderedTeams {
  const body: Record<string, unknown>[] = [
    { type: "TextBlock", text: `${SEV_LABEL[c.severity].toUpperCase()} · ${escCard(c.label)}`, size: "Small", weight: "Bolder", color: TEAMS_COLOR[c.severity], wrap: true },
    { type: "TextBlock", text: escCard(c.title), size: "Large", weight: "Bolder", wrap: true },
    { type: "TextBlock", text: escCard(c.summary), wrap: true },
  ];
  if (c.fields.length) body.push({ type: "FactSet", facts: c.fields.map(([k, v]) => ({ title: escCard(k), value: escCard(v) })) });
  body.push({ type: "TextBlock", text: escCard(`${c.tenant} · ${c.time}`), size: "Small", isSubtle: true, wrap: true });
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          msteams: { width: "Full" },
          body,
          actions: [{ type: "Action.OpenUrl", title: `Open in ${c.instance}`, url: c.url }],
        },
      },
    ],
  };
}

function discord(c: Ctx): RenderedDiscord {
  return {
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: truncate(c.title, 256),
        url: c.url,
        description: truncate(escMd(c.summary), 4096),
        color: parseInt(COLORS[c.severity].slice(1), 16),
        fields: c.fields.slice(0, 25).map(([k, v]) => ({ name: truncate(k, 256), value: truncate(escMd(v), 1024), inline: v.length <= 40 })),
        footer: { text: truncate(`${c.instance} · ${SEV_LABEL[c.severity]} · ${c.tenant}`, 2048) },
        ...(c.event ? { timestamp: c.event.at } : {}),
      },
    ],
  };
}

function googlechat(c: Ctx): RenderedGoogleChat {
  const sections: Record<string, unknown>[] = [{ widgets: [{ textParagraph: { text: escHtml(c.summary) } }] }];
  if (c.fields.length)
    sections.push({ widgets: c.fields.map(([k, v]) => ({ decoratedText: { topLabel: escHtml(k), text: escHtml(v), wrapText: true } })) });
  sections.push({ widgets: [{ buttonList: { buttons: [{ text: `Open in ${c.instance}`, onClick: { openLink: { url: c.url } } }] } }] });
  return {
    text: escChat(truncate(c.title, 4000)),
    cardsV2: [
      {
        cardId: "corev-alert",
        card: { header: { title: truncate(c.title, 200), subtitle: `${SEV_LABEL[c.severity]} · ${c.tenant} · ${c.time}` }, sections },
      },
    ],
  };
}

function mattermost(c: Ctx): RenderedMattermost {
  return {
    text: "",
    attachments: [
      {
        fallback: noMention(`${c.title}: ${c.summary}`),
        color: COLORS[c.severity],
        title: noMention(c.title),
        title_link: c.url,
        text: escMd(c.summary),
        fields: c.fields.map(([k, v]) => ({ short: v.length <= 40, title: k, value: escMd(v) })),
        footer: `${c.instance} · ${SEV_LABEL[c.severity]} · ${c.tenant} · ${c.time}`,
      },
    ],
  };
}

const FORMATTERS: { [K in ChannelType]: (c: Ctx) => RenderedMap[K] } = { email, webhook, slack, teams, discord, googlechat, mattermost };

/** Renders an event for one channel type. */
export function render<T extends ChannelType>(event: AlertEvent, type: T, opts: RenderOptions): RenderedMap[T] {
  return FORMATTERS[type](context(event, opts));
}

/** Renders an event for several channel types, each once. */
export function renderAll(event: AlertEvent, types: Iterable<ChannelType>, opts: RenderOptions): Partial<RenderedMap> {
  const c = context(event, opts);
  const out: Partial<Record<ChannelType, unknown>> = {};
  for (const t of types) if (!(t in out)) out[t] = FORMATTERS[t](c);
  return out as Partial<RenderedMap>;
}

/** The message a channel's "Send test" button sends. */
export function renderTest<T extends ChannelType>(type: T, opts: { baseUrl?: string; instance?: string; tenantName?: string; tenant?: string } = {}): RenderedMap[T] {
  const instance = opts.instance ?? "corev";
  const baseUrl = opts.baseUrl ?? "http://localhost:4985";
  const c: Ctx = {
    title: `${instance} test alert`,
    summary: `This is a test from ${instance}. If you can read it, alerts to this channel work.`,
    fields: [],
    url: linkTo(baseUrl, alertsPath(opts.tenant)),
    manageUrl: linkTo(baseUrl, alertsPath(opts.tenant)),
    severity: "info",
    label: "Test alert",
    type: "corev.test",
    tenant: opts.tenantName ?? instance,
    time: formatTime(new Date().toISOString()),
    instance,
  };
  return FORMATTERS[type](c);
}

// ---- sign-in email ----------------------------------------------------------------

export interface SignInEmailInput {
  /** The one-time sign-in link (http(s)). */
  link?: string;
  /** The one-time code, for people who'd rather type it. */
  code?: string;
  expiresMin: number;
  /** The instance name, e.g. "Acme corev". */
  instance: string;
}

/** The Enterprise email sign-in message (a link, a code, or both). */
export function renderSignInEmail({ link, code, expiresMin, instance }: SignInEmailInput): RenderedEmail {
  if (!link && !code) throw new Error("a sign-in email needs a link or a code");
  if (link && !/^https?:\/\//i.test(link)) throw new Error("the sign-in link must be http(s)");
  if (code && !/^[A-Za-z0-9-]{4,16}$/.test(code)) throw new Error("the sign-in code must be 4-16 letters, digits or dashes");
  const name = oneLine(instance) || "corev";
  const mins = plural(Math.max(1, Math.round(expiresMin)), "minute");
  const what = link && code ? "The link and code expire" : link ? "The link expires" : "The code expires";
  const text = [
    `Sign in to ${name}`,
    "",
    ...(link ? ["Open this link to sign in:", link, ""] : []),
    ...(code ? [link ? `Or enter this code: ${code}` : `Enter this code to sign in: ${code}`, ""] : []),
    `${what} in ${mins} and work once.`,
    "If you didn't try to sign in, ignore this email; nobody can sign in without it.",
    "",
  ].join("\n");
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sign in to ${escHtml(name)}</title></head>
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:8px">
<tr><td style="padding:32px 24px;text-align:center">
<h1 style="margin:0 0 16px;font-size:20px">Sign in to ${escHtml(name)}</h1>
${link ? `<a href="${escHtml(link)}" style="display:inline-block;padding:10px 20px;background:#111827;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">Sign in</a>` : ""}
${code ? `<p style="margin:${link ? "24px" : "0"} 0 8px;color:#6b7280">${link ? "Or enter this code" : "Enter this code"}</p><div style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:24px;letter-spacing:.2em;font-weight:600">${escHtml(code)}</div>` : ""}
<p style="margin:24px 0 0;font-size:12px;color:#6b7280">${what} in ${mins} and work once. If you didn't try to sign in, ignore this email.</p>
${link ? `<p style="margin:12px 0 0;font-size:12px;color:#9ca3af;word-break:break-all">${escHtml(link)}</p>` : ""}
</td></tr>
</table>
</body></html>
`;
  return { subject: `Sign in to ${name}`, text, html };
}
