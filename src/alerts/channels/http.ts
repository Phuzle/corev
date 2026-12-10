// POSTing JSON to a webhook, with the error rules every HTTP channel shares:
// 2xx is sent; 408, 425, 429 and 5xx are retried (429 honours Retry-After);
// other 4xx and redirects fail at once. Webhook URLs carry tokens, so they never
// appear in an error message.

import { DeliveryError, type SendOptions, type SendResult } from "../types";

export const USER_AGENT = "corev-alerts/1";
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_BODY = 512;

/** Problems with a webhook URL (empty when fine). */
export function checkUrl(url: unknown, field = "url"): string[] {
  if (typeof url !== "string" || !url) return [`${field} is required`];
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return [`${field} is not a valid URL`];
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return [`${field} must be an http(s) URL`];
  if (u.username || u.password) return [`${field} must not contain a user name or password`];
  return [];
}

/** Takes a URL (and its path and query) out of a message. */
export function hideUrl(message: string, url: string): string {
  let out = message;
  try {
    const u = new URL(url);
    for (const s of [url, u.href, `${u.host}${u.pathname}${u.search}`, `${u.pathname}${u.search}`, u.search].filter((x) => x.length > 1))
      out = out.split(s).join("…");
  } catch {
    out = out.split(url).join("…");
  }
  return out;
}

function retryAfterMs(h: string | null, now: number): number | undefined {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(h);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

export interface PostOptions extends SendOptions {
  headers?: Record<string, string>;
  /** The service name for error messages, e.g. "Slack". */
  service: string;
  /** The body as already serialised (webhooks sign the exact bytes). */
  raw?: string;
}

export async function postJson(url: string, body: unknown, opts: PostOptions): Promise<SendResult> {
  const bad = checkUrl(url);
  if (bad.length) throw new DeliveryError(`${opts.service}: ${bad[0]}`, { retryable: false, kind: "config" });
  const doFetch = opts.fetch ?? fetch;
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const payload = opts.raw ?? JSON.stringify(body);
  let res: Response;
  try {
    res = await doFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8", "user-agent": USER_AGENT, ...opts.headers },
      body: payload,
      redirect: "manual",
      signal,
    });
  } catch (err) {
    const e = err as { name?: string; code?: string; message?: string };
    if (timeout.aborted) {
      const ms = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      throw new DeliveryError(`${opts.service}: no response within ${ms < 1000 ? `${ms}ms` : `${Math.round(ms / 1000)}s`}`, { retryable: true, kind: "timeout" });
    }
    if (opts.signal?.aborted) throw new DeliveryError(`${opts.service}: cancelled`, { retryable: true, kind: "cancelled" });
    const detail = hideUrl(e.code ?? e.message ?? String(err), url);
    throw new DeliveryError(`${opts.service}: couldn't connect (${detail})`, { retryable: true, kind: "network" });
  }
  const text = hideUrl((await res.text().catch(() => "")).slice(0, MAX_BODY).trim(), url);
  const status = res.status;
  if (status >= 200 && status < 300) return { status, response: text.slice(0, 200) || undefined };
  const what = `${opts.service} answered HTTP ${status}${text ? `: ${text.slice(0, 200)}` : ""}`;
  if (status >= 300 && status < 400)
    throw new DeliveryError(`${opts.service} redirected the request; use the final webhook URL`, { retryable: false, status, kind: "redirect" });
  if (status === 429 || status === 408 || status === 425 || status >= 500)
    throw new DeliveryError(what, { retryable: true, status, retryAfterMs: retryAfterMs(res.headers.get("retry-after"), (opts.now ?? Date.now)()), kind: "http" });
  const hint = status === 401 || status === 403 ? " (check the webhook URL or secret)" : status === 404 || status === 410 ? " (the webhook was deleted or the URL is wrong)" : "";
  throw new DeliveryError(`${what}${hint}`, { retryable: false, status, kind: "http" });
}
