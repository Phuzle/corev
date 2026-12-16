import type { Context } from "hono";
import { isIP } from "node:net";

// The client's IP, and allowlists of addresses and CIDR ranges ("10.0.0.0/8", "2001:db8::/32").
// Everything that records or rate-limits by client address uses clientIp: X-Forwarded-For is the
// client's to choose unless a proxy in front adds it.

/**
 * The address the request came from: the socket's, or with COREV_TRUST_PROXY=1 (corev behind
 * a reverse proxy) the rightmost X-Forwarded-For entry, which is the one that proxy added.
 */
export function clientIp(c: Context): string | null {
  if (process.env.COREV_TRUST_PROXY === "1") {
    const xff = c.req.header("x-forwarded-for");
    const last = xff?.split(",").map((s) => s.trim()).filter(Boolean).pop();
    if (last && isIP(stripV4Mapped(last))) return stripV4Mapped(last);
  }
  try {
    const server = (c.env as { requestIP?: (r: Request) => { address: string } | null } | undefined) ?? undefined;
    const a = server?.requestIP?.(c.req.raw)?.address;
    return a ? stripV4Mapped(a) : null;
  } catch {
    return null;
  }
}

const stripV4Mapped = (ip: string) => (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip) ? ip.slice(7) : ip);

/** An IP as a big integer with its bit width, or null when it isn't one. */
function toBits(ip: string): { n: bigint; bits: 32 | 128 } | null {
  const s = stripV4Mapped(ip.trim());
  const v = isIP(s);
  if (v === 4) {
    const n = s.split(".").reduce((acc, p) => (acc << 8n) | BigInt(Number(p)), 0n);
    return { n, bits: 32 };
  }
  if (v === 6) {
    const [head, tail] = s.split("::") as [string, string | undefined];
    const part = (x: string | undefined) => (x ? x.split(":") : []);
    let h = part(head);
    let t = part(tail);
    // An embedded IPv4 tail ("::ffff:1.2.3.4" not mapped above, or "64:ff9b::1.2.3.4").
    const v4 = (arr: string[]) => {
      const last = arr[arr.length - 1];
      if (last && last.includes(".")) {
        const q = last.split(".").map(Number);
        arr.splice(arr.length - 1, 1, ((q[0]! << 8) | q[1]!).toString(16), ((q[2]! << 8) | q[3]!).toString(16));
      }
      return arr;
    };
    h = v4(h);
    t = v4(t);
    const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
    if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{0,4}$/i.test(g))) return null;
    const n = groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g || "0", 16)), 0n);
    return { n, bits: 128 };
  }
  return null;
}

/** A normalised allowlist entry ("1.2.3.4", "10.0.0.0/8"), or null when it isn't valid. */
export function parseCidr(entry: string): { n: bigint; bits: 32 | 128; prefix: number } | null {
  const parts = entry.trim().split("/");
  if (parts.length > 2) return null;
  const [addr, len] = parts;
  const a = addr ? toBits(addr) : null;
  if (!a) return null;
  const prefix = len === undefined ? a.bits : Number(len);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > a.bits || (len !== undefined && !/^\d{1,3}$/.test(len))) return null;
  return { ...a, prefix };
}

export const validCidr = (entry: string) => parseCidr(entry) !== null;

/** Is `ip` inside any entry of `list`? An unknown IP never is. */
export function ipAllowed(ip: string | null | undefined, list: string[]): boolean {
  if (!ip) return false;
  const a = toBits(ip);
  if (!a) return false;
  for (const e of list) {
    const r = parseCidr(e);
    if (!r || r.bits !== a.bits) continue;
    const shift = BigInt(r.bits - r.prefix);
    if (a.n >> shift === r.n >> shift) return true;
  }
  return false;
}
