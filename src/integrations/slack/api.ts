import { IS_DEV } from "../../edition";

// Slack's Web API over fetch: every method is a POST to https://slack.com/api/<method>
// with the token as a Bearer header, and answers { ok, error?, … } (HTTP 200 even when
// it fails). 429 answers carry Retry-After: one retry after waiting (at most 20 s).
//
// A fake Slack for tests and local development: the integration's `api_base` config (or
// COREV_SLACK_API_URL in the main process) points every call at it, and the Socket Mode
// and response URLs aren't held to slack.com. Release builds ignore both (IS_DEV).

export const SLACK_API = "https://slack.com/api";

/** The API base: slack.com, or a fake one in source checkouts (`api_base` config, or COREV_SLACK_API_URL). */
export function slackApiBase(configured?: unknown): string {
  if (!IS_DEV) return SLACK_API;
  const o = (typeof configured === "string" && configured.trim()) || process.env.COREV_SLACK_API_URL?.trim();
  return o ? o.replace(/\/+$/, "") : SLACK_API;
}

/** True when talking to a fake Slack (dev only): socket and response URLs aren't checked against slack.com. */
export const fakeSlack = (base: string) => base !== SLACK_API;

/** Error codes that retrying won't fix: the token or app settings must change. */
export const FATAL_CODES = new Set(["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive", "not_allowed_token_type", "missing_scope", "no_permission", "team_access_not_granted", "ekm_access_denied", "app_uninstalled"]);

const HINTS: Record<string, string> = {
  invalid_auth: "Slack refused the token",
  not_authed: "no token was sent",
  token_revoked: "the token was revoked",
  token_expired: "the token expired",
  account_inactive: "the app's account is inactive (uninstalled?)",
  not_allowed_token_type: "that's the wrong kind of token here",
  missing_scope: "the app is missing a scope",
  not_in_channel: "the bot isn't in that channel: invite @corev first",
  channel_not_found: "the bot can't see that channel: invite @corev first",
  ratelimited: "Slack is rate-limiting corev",
};

export class SlackError extends Error {
  constructor(
    readonly code: string,
    readonly method: string,
    detail?: string,
  ) {
    super(`${method}: ${HINTS[code] ? `${HINTS[code]} (${code})` : code}${detail ? `: ${detail}` : ""}`);
  }
  get fatal() {
    return FATAL_CODES.has(this.code);
  }
}

export interface SlackResult<T> {
  body: T & { ok: true };
  /** Granted scopes, when Slack says (x-oauth-scopes). */
  scopes: string[] | null;
}

/**
 * Calls a Web API method. Write methods take JSON; `form` sends form fields instead
 * (users.info and other read methods want those).
 */
export async function slackRequest<T = Record<string, unknown>>(method: string, token: string, params: Record<string, unknown> = {}, opts: { form?: boolean; base?: string } = {}): Promise<SlackResult<T>> {
  const url = `${opts.base ?? slackApiBase()}/${method}`;
  const send = () =>
    fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": opts.form ? "application/x-www-form-urlencoded" : "application/json; charset=utf-8",
      },
      body: opts.form ? new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]): [string, string] => [k, typeof v === "string" ? v : JSON.stringify(v)])) : JSON.stringify(params),
      signal: AbortSignal.timeout(15_000),
    });
  let res = await send();
  if (res.status === 429) {
    const wait = Math.min(20, Math.max(1, Number(res.headers.get("retry-after")) || 1));
    await Bun.sleep(wait * 1000);
    res = await send();
    if (res.status === 429) throw new SlackError("ratelimited", method);
  }
  if (!res.ok) throw new SlackError(`http_${res.status}`, method);
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; needed?: string } | null;
  if (!body || typeof body !== "object") throw new SlackError("bad_response", method);
  if (!body.ok) throw new SlackError(String(body.error ?? "unknown_error"), method, body.error === "missing_scope" && body.needed ? `needs ${body.needed}` : undefined);
  const s = res.headers.get("x-oauth-scopes");
  return { body: body as T & { ok: true }, scopes: s === null ? null : s.split(",").map((x) => x.trim()).filter(Boolean) };
}

export const slackCall = async <T = Record<string, unknown>>(method: string, token: string, params: Record<string, unknown> = {}, opts: { form?: boolean; base?: string } = {}) =>
  (await slackRequest<T>(method, token, params, opts)).body;

/** A Socket Mode URL must be Slack's own wss:// endpoint (any URL against a fake Slack in dev). */
export function checkSocketUrl(raw: unknown, base: string): string {
  if (typeof raw !== "string") throw new SlackError("no_url", "apps.connections.open");
  const u = new URL(raw);
  if (fakeSlack(base)) {
    if (u.protocol !== "ws:" && u.protocol !== "wss:") throw new SlackError("bad_url", "apps.connections.open");
    return raw;
  }
  if (u.protocol !== "wss:" || !(u.hostname === "slack.com" || u.hostname.endsWith(".slack.com"))) throw new SlackError("bad_url", "apps.connections.open", u.hostname);
  return raw;
}

/** A slash command's response_url must be Slack's (hooks.slack.com); anything against a fake Slack in dev. */
export function checkResponseUrl(raw: unknown, base: string): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw);
    if (fakeSlack(base)) return u.protocol === "http:" || u.protocol === "https:" ? raw : null;
    return u.protocol === "https:" && u.hostname === "hooks.slack.com" ? raw : null;
  } catch {
    return null;
  }
}
