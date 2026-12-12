import { HttpError } from "../../exec";
import { hostFetch } from "../../hosts";
import type { Fetch } from "../../providers/host";

// HTTP for the trackers. Every request goes through the outbound URL policy git hosts use
// (`hostFetch`: SSRF checks on every request and redirect; Enterprise refuses private
// addresses and plain http unless the instance admin allows them). Rate limits are
// retried when the tracker says how long to wait and it's short; errors never carry the
// token or the full URL.

export interface IssuesTesting {
  /** Replaces the guarded fetch (tests point trackers at fake servers on loopback). */
  fetch?: Fetch | null;
  /** API bases instead of the real ones: linear (GraphQL URL), github and gitlab (REST base). */
  linear?: string | null;
  github?: string | null;
  gitlab?: string | null;
  /** Longest Retry-After corev waits before giving up (ms). Default 30s. */
  maxWaitMs?: number;
}

export const testing: IssuesTesting = {};

/** Tests: fake servers and short waits. Pass null to undo a field. */
export function setIssuesTesting(o: IssuesTesting) {
  Object.assign(testing, o);
}

const MAX_BODY = 5 * 1024 * 1024;
const RETRIES = 2;

export interface Req {
  method?: string;
  headers?: Record<string, string>;
  /** JSON body. */
  json?: unknown;
  /** Label for errors: "Jira", "Linear". */
  who: string;
}

/** Seconds from Retry-After (seconds or an HTTP date), or null. */
export function retryAfter(h: string | null, now = Date.now()): number | null {
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.max(0, n);
  const t = Date.parse(h);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - now) / 1000));
}

export class TrackerError extends HttpError {
  constructor(
    status: number,
    message: string,
    public body?: unknown,
  ) {
    super(status, message);
  }
}

async function readCapped(res: Response): Promise<string> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) throw new TrackerError(502, "response too large");
  const text = await res.text();
  if (text.length > MAX_BODY) throw new TrackerError(502, "response too large");
  return text;
}

const where = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname.replace(/\/[0-9a-f-]{20,}/gi, "/…")}`;
  } catch {
    return "the tracker";
  }
};

/**
 * One JSON request. 429 (and 503 with Retry-After) is retried up to twice when the wait
 * is short; anything else not 2xx throws a TrackerError with the tracker's message.
 */
export async function request<T = any>(url: string, req: Req): Promise<{ status: number; data: T; headers: Headers }> {
  const f = testing.fetch ?? (await hostFetch());
  const maxWait = testing.maxWaitMs ?? 30_000;
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "corev", ...req.headers };
  if (req.json !== undefined) headers["Content-Type"] = "application/json";
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await f(url, { method: req.method ?? (req.json === undefined ? "GET" : "POST"), headers, body: req.json === undefined ? undefined : JSON.stringify(req.json), signal: AbortSignal.timeout(30_000), redirect: "manual" });
    } catch (e) {
      if (e instanceof HttpError) throw e; // the outbound policy refused it
      throw new TrackerError(502, `${req.who}: can't reach ${where(url)}: ${(e as Error).message}`);
    }
    if (res.status === 429 || (res.status === 503 && res.headers.has("retry-after"))) {
      const wait = retryAfter(res.headers.get("retry-after"));
      await res.body?.cancel();
      if (attempt < RETRIES && wait !== null && wait * 1000 <= maxWait) {
        await Bun.sleep(wait * 1000);
        continue;
      }
      throw new TrackerError(429, `${req.who} is rate limiting corev${wait !== null ? `; try again in ${wait}s` : ""}`);
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      throw new TrackerError(502, `${req.who}: ${where(url)} redirected (HTTP ${res.status}); check the URL`);
    }
    const text = await readCapped(res);
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) throw new TrackerError(statusOf(res.status), `${req.who}: ${messageOf(res.status, data)}`, data);
    return { status: res.status, data, headers: res.headers };
  }
}

const statusOf = (s: number) => (s === 401 ? 401 : [400, 403, 404, 409, 410, 422].includes(s) ? s : 502);

/** The tracker's own words for an error (Jira errorMessages/errors, GitHub/GitLab message, GraphQL errors). */
export function messageOf(status: number, data: any): string {
  const parts: string[] = [];
  if (data && typeof data === "object") {
    if (Array.isArray(data.errorMessages)) parts.push(...data.errorMessages.map(String));
    if (data.errors && typeof data.errors === "object" && !Array.isArray(data.errors)) parts.push(...Object.entries(data.errors).map(([k, v]) => `${k}: ${String(v)}`));
    if (Array.isArray(data.errors)) parts.push(...data.errors.map((e: any) => (typeof e === "string" ? e : (e?.message ?? e?.code ?? JSON.stringify(e)))));
    if (typeof data.message === "string") parts.push(data.message);
    if (data.message && typeof data.message === "object") parts.push(...Object.entries(data.message).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(", ") : String(v)}`));
    if (typeof data.error === "string") parts.push(data.error_description ? `${data.error}: ${data.error_description}` : data.error);
  } else if (typeof data === "string" && data.trim() && data.length < 300 && !/<html/i.test(data)) parts.push(data.trim());
  const auth = status === 401 ? "the token was refused (check it and its scopes)" : status === 403 ? "not allowed (check the token's permissions)" : "";
  const msg = [...new Set(parts.filter(Boolean))].join("; ").slice(0, 500);
  return [auth, msg].filter(Boolean).join(": ") || `HTTP ${status}`;
}
