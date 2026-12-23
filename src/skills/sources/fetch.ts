import { HttpError } from "../../exec";
import { instanceFetch } from "../../policy/outbound-fetch";

// Every https request for a skill source: a server's index.json and zips, a git host's API
// and archive downloads. It goes through instanceFetch, so the instance's outbound policy is
// checked on each hop (private addresses are refused in Enterprise unless allowed).
//
// Redirects are followed here, one hop at a time, so the sign-in can be handled per hop: its
// headers go only to the source's own host and are dropped as soon as a redirect leaves it
// (GitHub's archive download, for one, redirects to codeload.github.com with a short-lived URL).
// Plain http is never used, not even when the instance allows it for connectors.

export type Fetch = typeof fetch;

export class SourceError extends HttpError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "SourceError";
  }
}

export interface SourceRequest {
  /** The source's own host: sign-in headers go to it and nowhere else. */
  host: string;
  /** Sign-in headers (Authorization, PRIVATE-TOKEN, a custom header). Never logged. */
  auth?: Record<string, string>;
  /** Other headers, sent on every hop. */
  headers?: Record<string, string>;
  /** PEM of an extra CA to trust for this source. TLS is always checked. */
  ca?: string | null;
  /** Largest body read; the request fails past it. */
  maxBytes: number;
  /** For tests; instanceFetch otherwise. */
  fetch?: Fetch;
  /** How many redirects to follow. */
  maxRedirects?: number;
  timeoutMs?: number;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Refuses anything but https, and URLs that carry a password: sign-in goes in its own field. */
export function checkSourceUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new SourceError(400, `not a URL: ${raw.slice(0, 200)}`);
  }
  if (u.password) throw new SourceError(400, "take the password out of the URL and use the sign-in fields instead");
  if (u.protocol !== "https:") throw new SourceError(400, `skill sources use https only, not ${u.protocol.replace(/:$/, "")}`);
  return u;
}

/** Fetches one URL for a source and returns the body, following redirects as described above. */
export async function sourceFetch(url: string, req: SourceRequest): Promise<{ bytes: Uint8Array; url: string; contentType: string | null }> {
  const fetchImpl = req.fetch ?? instanceFetch;
  const max = req.maxRedirects ?? 5;
  let u = checkSourceUrl(url);
  const home = req.host.toLowerCase();
  const secs = Math.round((req.timeoutMs ?? 60_000) / 1000);
  const timedOut = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
  for (let hop = 0; ; hop++) {
    const onHome = u.host.toLowerCase() === home;
    const headers: Record<string, string> = { "user-agent": "corev", ...req.headers, ...(onHome ? req.auth : {}) };
    let res: Response;
    try {
      res = await fetchImpl(u.href, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(req.timeoutMs ?? 60_000),
        ...(req.ca ? { tls: { ca: req.ca } } : {}),
      } as RequestInit);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (timedOut(e)) throw new SourceError(504, `${u.host} didn't answer within ${secs} s`);
      throw new SourceError(502, `${u.host}: ${reason(e)}`);
    }
    const location = res.headers.get("location");
    if (REDIRECTS.has(res.status) && location) {
      await res.body?.cancel();
      if (hop >= max) throw new SourceError(502, `${u.host}: more than ${max} redirects`);
      // A relative Location stays on the same host; checkSourceUrl refuses a step down to http.
      u = checkSourceUrl(new URL(location, u).href);
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      const hint = res.status === 401 || res.status === 403 ? " (check the sign-in)" : res.status === 404 ? " (not found, or private without sign-in)" : "";
      throw new SourceError(res.status === 404 ? 404 : 502, `${u.host} answered ${res.status}${hint}`);
    }
    try {
      return { bytes: await readCapped(res, req.maxBytes, u.host), url: u.href, contentType: res.headers.get("content-type") };
    } catch (e) {
      if (timedOut(e)) throw new SourceError(504, `${u.host} didn't finish sending within ${secs} s: the download is slow or too large`);
      throw e;
    }
  }
}

/** Why a request failed, without the debugging advice Bun adds for developers. */
const reason = (e: unknown) => (e as Error).message.replace(/ For more information, pass .*$/s, "").replace(/\.$/, "");

/** Reads a response body, failing as soon as it passes `max` bytes. */
async function readCapped(res: Response, max: number, host: string): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length") ?? "NaN");
  if (declared > max) {
    await res.body?.cancel();
    throw new SourceError(413, `${host}: the download is larger than ${Math.round(max / 1024)} KB`);
  }
  if (!res.body) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new SourceError(413, `${host}: the download is larger than ${Math.round(max / 1024)} KB`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

/** Header names a custom sign-in header may not use: they'd change the request itself. */
const FORBIDDEN_HEADERS = new Set(["host", "content-length", "content-type", "transfer-encoding", "connection", "cookie", "user-agent", "accept", "accept-encoding", "te", "upgrade", "proxy-authorization"]);

export function checkHeaderName(name: string): string {
  const n = name.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(n) || FORBIDDEN_HEADERS.has(n.toLowerCase())) throw new SourceError(400, `"${n.slice(0, 64)}" can't be used as the sign-in header`);
  return n;
}
