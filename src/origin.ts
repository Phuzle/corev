import type { Context } from "hono";
import { IS_DEV } from "./edition";
import type { ControlStore } from "./store/control";

/**
 * Where people open corev, going by how it was started: behind a proxy on the usual ports, its first allowed
 * name; else this machine.
 */
export function startUrl(publicPort: number, names: string[] = []): string {
  const scheme = publicPort === 443 ? "https" : publicPort === 80 ? "http" : null;
  return scheme && names[0] ? `${scheme}://${names[0]}` : `http://corev.localhost:${publicPort}`;
}

/**
 * Where people open corev: `set` (an address an admin gave), else the request's origin. The Host
 * header has already passed the allowed-hosts check. In source checkouts the page runs on
 * Vite's port and proxies /api, so the browser's Origin (same host name) wins there.
 */
export function requestOrigin(c: Context, set = ""): string {
  if (set) return set;
  const host = c.req.header("host") ?? "corev.localhost";
  const https = new URL(c.req.url).protocol === "https:" || (process.env.COREV_TRUST_PROXY === "1" && c.req.header("x-forwarded-proto") === "https");
  const own = `${https ? "https" : "http"}://${host}`;
  if (IS_DEV) {
    const origin = c.req.header("origin") ?? (c.req.header("referer") ? new URL(c.req.header("referer")!).origin : "");
    try {
      if (origin && new URL(origin).hostname === new URL(own).hostname) return origin;
    } catch {}
  }
  return own;
}

/** The same with the instance's public address, which only Enterprise admins can set. */
export async function pageOrigin(control: ControlStore, c: Context): Promise<string> {
  const s = await control.getSetting<{ public_url?: unknown }>("instance.signin");
  return requestOrigin(c, typeof s?.public_url === "string" ? s.public_url : "");
}
