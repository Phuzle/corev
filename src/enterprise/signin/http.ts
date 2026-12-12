import { HttpError } from "../../exec";

// Requests to identity providers: https only (plain http only to this machine, for a local
// Keycloak or a test provider), a timeout, no redirects, and a cap on what is read.

const LOOPBACK = (h: string) => h === "localhost" || h.endsWith(".localhost") || h === "[::1]" || /^127\./.test(h);
const MAX_BYTES = 512 * 1024;

/** Checks an admin-entered provider URL; returns it without a trailing slash. */
export function providerUrl(raw: string, what: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new HttpError(400, `${what} must be a URL`);
  }
  if (u.username || u.password) throw new HttpError(400, `${what} can't carry a username or password`);
  if (u.search || u.hash) throw new HttpError(400, `${what} can't have a query or fragment`);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK(u.hostname))) throw new HttpError(400, `${what} must use https`);
  return u.toString().replace(/\/+$/, "");
}

/** A failure talking to a provider. The message names the provider step, never a secret. */
export class ProviderError extends Error {}

export async function idpFetch(url: string, init: RequestInit & { what: string }): Promise<{ status: number; json: any; text: string; headers: Headers }> {
  providerUrl(url.split("?")[0]!, init.what);
  let res: Response;
  try {
    res = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new ProviderError(`${init.what}: ${(e as Error).name === "TimeoutError" ? "timed out" : "couldn't connect"}`);
  }
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new ProviderError(`${init.what}: the answer is too large`);
      }
      chunks.push(value);
    }
  }
  const text = Buffer.concat(chunks).toString("utf8");
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Some token endpoints answer form-encoded (GitHub without Accept: json).
    if (/^[\w%.-]+=/.test(text)) json = Object.fromEntries(new URLSearchParams(text));
  }
  return { status: res.status, json, text, headers: res.headers };
}
