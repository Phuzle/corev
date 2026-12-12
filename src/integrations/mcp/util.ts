import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { join } from "node:path";
import type { Context } from "hono";
import { paths } from "../../paths";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const sha256url = (s: string) => createHash("sha256").update(s).digest("base64url");
export const secret = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const shortId = () => randomBytes(6).toString("hex");

export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** corev's own origin as this request reached it (behind a TLS proxy with COREV_TRUST_PROXY=1, https). */
export function originOf(c: Context): string {
  const u = new URL(c.req.url);
  const host = c.req.header("host") ?? u.host;
  const proto = process.env.COREV_TRUST_PROXY === "1" && c.req.header("x-forwarded-proto") === "https" ? "https:" : u.protocol;
  return `${proto}//${host}`;
}

const stripV4Mapped = (ip: string) => (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip) ? ip.slice(7) : ip);

/** The client's address (the socket's, or with COREV_TRUST_PROXY=1 the address the proxy saw); null in-process. */
export function clientAddress(c: Context): string | null {
  if (process.env.COREV_TRUST_PROXY === "1") {
    const last = c.req.header("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean).pop();
    if (last && isIP(stripV4Mapped(last))) return stripV4Mapped(last);
  }
  try {
    const env = c.env as { requestIP?: (r: Request) => { address: string } | null } | undefined;
    const a = env?.requestIP?.(c.req.raw)?.address;
    return a ? stripV4Mapped(a) : null;
  } catch {
    return null;
  }
}

export const isLoopback = (ip: string) => ip === "::1" || /^127\.\d+\.\d+\.\d+$/.test(ip);

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** Where `corev mcp` finds the local token (Personal): corev's data folder, readable by this user only. */
export const localTokenFile = () => join(paths.dir, "mcp-local.token");
