import { lookup } from "node:dns/promises";
import { EDITION } from "../edition";
import { HttpError } from "../exec";

// Outbound requests to URLs a tenant chose (model connectors, git hosts,
// webhooks). Without these checks a tenant could point corev at the instance's
// own network or the cloud metadata endpoint, and corev would call it with the
// tenant's key and show them the answer (SSRF).
//
// Metadata, multicast, unspecified and reserved addresses are always refused.
// Loopback, private, link-local, CGNAT and ULA addresses are refused unless
// `allowPrivate` is true or lists a range that contains them.

export interface OutboundPolicy {
  /** true: any loopback/private/link-local/CGNAT/ULA address; a list: only these CIDRs. */
  allowPrivate: boolean | readonly string[];
  allowHttp: boolean;
}

/** Personal runs local models on localhost over http; Enterprise refuses both until the instance admin allows them. */
export const OUTBOUND_DEFAULTS: OutboundPolicy = {
  allowPrivate: EDITION === "personal",
  allowHttp: EDITION === "personal",
};

export class OutboundError extends HttpError {
  constructor(
    public host: string,
    message: string,
  ) {
    super(400, message);
  }
}

export type AddressKind = "public" | "loopback" | "private" | "link-local" | "cgnat" | "ula" | "metadata" | "unspecified" | "multicast" | "reserved";

const ALLOWABLE = new Set<AddressKind>(["loopback", "private", "link-local", "cgnat", "ula"]);

const LABEL: Record<AddressKind, string> = {
  public: "public",
  loopback: "loopback",
  private: "private",
  "link-local": "link-local",
  cgnat: "carrier-grade NAT (100.64.0.0/10)",
  ula: "unique local (fc00::/7)",
  metadata: "cloud metadata",
  unspecified: "unspecified",
  multicast: "multicast",
  reserved: "reserved",
};

// ---------------------------------------------------------------- addresses

function parseV4(s: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function parseV6(input: string): bigint | null {
  let s = input.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (!s.includes(":")) return null;
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (tail) {
    const n = parseV4(tail[1]);
    if (n === null) return null;
    s = `${s.slice(0, tail.index)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0) return null;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...rest];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n);
}

type Ip = { v: 4; n: number } | { v: 6; n: bigint };

function parseIp(s: string): Ip | null {
  const v4 = parseV4(s);
  if (v4 !== null) return { v: 4, n: v4 };
  const v6 = parseV6(s);
  return v6 === null ? null : { v: 6, n: v6 };
}

interface Cidr {
  v: 4 | 6;
  base: bigint;
  bits: number;
}

function parseCidr(s: string): Cidr {
  const [addr, len] = s.trim().split("/");
  const ip = parseIp(addr);
  const max = ip?.v === 4 ? 32 : 128;
  const bits = len === undefined ? max : Number(len);
  if (!ip || !Number.isInteger(bits) || bits < 0 || bits > max) throw new Error(`${JSON.stringify(s)} isn't an IP range (CIDR)`);
  return { v: ip.v, base: BigInt(ip.n), bits };
}

function inCidr(ip: Ip, c: Cidr) {
  if (ip.v !== c.v) return false;
  const width = BigInt(ip.v === 4 ? 32 : 128);
  const shift = width - BigInt(c.bits);
  return BigInt(ip.n) >> shift === c.base >> shift;
}

const cidrs = (list: string[]) => list.map(parseCidr);

const V4_KINDS: [Cidr[], AddressKind][] = [
  // Checked first: metadata sits inside link-local and CGNAT ranges.
  // AWS, GCP, Azure, Oracle, DigitalOcean (169.254.169.254 and neighbours), ECS/EKS task
  // credentials (169.254.170.x), Alibaba (100.100.100.200), Azure wireserver (168.63.129.16).
  [cidrs(["169.254.169.0/24", "169.254.170.0/24", "100.100.100.200/32", "168.63.129.16/32"]), "metadata"],
  [cidrs(["0.0.0.0/8"]), "unspecified"],
  [cidrs(["127.0.0.0/8"]), "loopback"],
  // 198.18.0.0/15 is for benchmarks, but proxies (fake-IP DNS) hand it out locally.
  [cidrs(["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "198.18.0.0/15"]), "private"],
  [cidrs(["100.64.0.0/10"]), "cgnat"],
  [cidrs(["169.254.0.0/16"]), "link-local"],
  [cidrs(["224.0.0.0/4"]), "multicast"],
  [cidrs(["192.0.0.0/24", "192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4"]), "reserved"],
];

const V6_KINDS: [Cidr[], AddressKind][] = [
  [cidrs(["fd00:ec2::254/128"]), "metadata"],
  [cidrs(["::/128"]), "unspecified"],
  [cidrs(["::1/128"]), "loopback"],
  [cidrs(["fc00::/7"]), "ula"],
  [cidrs(["fe80::/10"]), "link-local"],
  [cidrs(["fec0::/10", "64:ff9b:1::/48"]), "private"],
  [cidrs(["ff00::/8"]), "multicast"],
  // Discard, Teredo, documentation.
  [cidrs(["100::/64", "2001::/32", "2001:db8::/32"]), "reserved"],
];

/** The IPv4 address inside an IPv6 one, for forms that reach it: mapped, compatible, NAT64, 6to4. */
function embeddedV4(n: bigint): number | null {
  const low32 = Number(n & 0xffffffffn);
  const top96 = n >> 32n;
  if (top96 === 0xffffn || top96 === 0xffff0000n) return low32; // ::ffff:a.b.c.d, ::ffff:0:a.b.c.d
  if (top96 === 0n && n > 1n) return low32; // ::a.b.c.d (deprecated)
  if (top96 === 0x64ff9b0000000000000000n) return low32; // 64:ff9b::a.b.c.d
  if (n >> 112n === 0x2002n) return Number((n >> 80n) & 0xffffffffn); // 2002:aabb:ccdd::
  return null;
}

function classifyIp(ip: Ip): { kind: AddressKind; ip: Ip } {
  if (ip.v === 6) {
    const v4 = embeddedV4(ip.n);
    if (v4 !== null) return classifyIp({ v: 4, n: v4 });
  }
  const table = ip.v === 4 ? V4_KINDS : V6_KINDS;
  for (const [ranges, kind] of table) if (ranges.some((c) => inCidr(ip, c))) return { kind, ip };
  return { kind: "public", ip };
}

/** What kind of address `addr` is. IPv4 inside IPv6 (::ffff:127.0.0.1, 64:ff9b::…) counts as the IPv4 address. */
export function classifyAddress(addr: string): AddressKind {
  const ip = parseIp(addr);
  if (!ip) throw new Error(`${JSON.stringify(addr)} isn't an IP address`);
  return classifyIp(ip).kind;
}

function allowed(kind: AddressKind, ip: Ip, opts: OutboundPolicy) {
  if (kind === "public") return true;
  if (!ALLOWABLE.has(kind)) return false;
  if (opts.allowPrivate === true) return true;
  if (opts.allowPrivate === false) return false;
  return opts.allowPrivate.some((c) => inCidr(ip, parseCidr(c)));
}

function refuse(host: string, addr: string | null, kind: AddressKind): never {
  const what = addr ? `${host} resolves to ${addr}, a ${LABEL[kind]} address` : `${host} is a ${LABEL[kind]} address`;
  const why = ALLOWABLE.has(kind) ? "; corev doesn't connect to it unless the instance admin allows that range" : "; corev never connects to it";
  throw new OutboundError(host, what + why);
}

function checkAddress(host: string, addr: string, opts: OutboundPolicy, literal: boolean) {
  const ip = parseIp(addr);
  if (!ip) throw new OutboundError(host, `${host} resolves to ${JSON.stringify(addr)}, which isn't an IP address`);
  const c = classifyIp(ip);
  if (!allowed(c.kind, c.ip, opts)) refuse(host, literal ? null : addr, c.kind);
}

// ---------------------------------------------------------------- URLs

const METADATA_NAMES = /^(metadata|metadata\.google\.internal|metadata\.goog|instance-data|instance-data\.ec2\.internal)$/i;

/**
 * Checks a URL before any DNS: http(s) only, http only when allowed, and no
 * literal address or well-known name (localhost, metadata.google.internal) that
 * the policy refuses. Returns the parsed URL. Errors name the host, never the
 * full URL, which may hold credentials.
 */
export function checkOutboundUrl(url: string | URL, opts: OutboundPolicy): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new OutboundError("", "not a valid URL");
  }
  const host = u.hostname.replace(/\.$/, "");
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new OutboundError(host, `${host}: only http and https URLs are allowed`);
  if (u.protocol === "http:" && !opts.allowHttp) throw new OutboundError(host, `${host}: plain http isn't allowed here; use https`);
  if (!host) throw new OutboundError(host, "the URL has no host");
  const bare = host.replace(/^\[|\]$/g, "");
  if (parseIp(bare)) checkAddress(host, bare, opts, true);
  else if (host.toLowerCase() === "localhost" || host.toLowerCase().endsWith(".localhost")) {
    if (!allowed("loopback", { v: 4, n: 0x7f000001 }, opts)) refuse(host, null, "loopback");
  } else if (METADATA_NAMES.test(host)) refuse(host, null, "metadata");
  return u;
}

export type Resolver = (host: string) => Promise<string[]>;

const systemResolve: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
let defaultResolve: Resolver = systemResolve;

/** Tests: answer the check's DNS lookups without the network (null: the system resolver again). The request itself still resolves on its own. */
export function setOutboundResolver(r: Resolver | null) {
  defaultResolve = r ?? systemResolve;
}

/** checkOutboundUrl, then every address the host resolves to. */
export async function checkOutboundResolved(url: string | URL, opts: OutboundPolicy & { resolve?: Resolver }): Promise<URL> {
  const u = checkOutboundUrl(url, opts);
  const host = u.hostname.replace(/\.$/, "");
  const bare = host.replace(/^\[|\]$/g, "");
  if (parseIp(bare)) return u;
  const addrs = await (opts.resolve ?? defaultResolve)(bare);
  if (!addrs.length) throw new OutboundError(host, `${host} doesn't resolve to any address`);
  for (const a of addrs) checkAddress(host, a, opts, false);
  return u;
}

// ---------------------------------------------------------------- fetch

export type BaseFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface GuardOptions extends OutboundPolicy {
  resolve?: Resolver;
  /** Default 5. */
  maxRedirects?: number;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * A fetch that runs checkOutboundResolved before the request and before every
 * redirect it follows. It follows redirects itself, only to the same host and
 * never from https to http; `redirect: "manual"` hands the 3xx back instead
 * (the caller's next call is checked again) and `redirect: "error"` throws.
 *
 * The check resolves the name and fetch then resolves it again to connect, so a
 * name with a zero TTL that answers differently each time can still slip
 * through. Bun's fetch has no hook to connect to the address that was checked.
 */
export function guardedFetch(base: BaseFetch, opts: GuardOptions): typeof fetch {
  const max = opts.maxRedirects ?? 5;
  const guarded = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    let url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let req: RequestInit = input instanceof Request ? { method: input.method, headers: input.headers, body: input.body, signal: input.signal, redirect: input.redirect, ...init } : { ...init };
    const mode = req.redirect ?? "follow";
    for (let hop = 0; ; hop++) {
      const u = await checkOutboundResolved(url, opts);
      const res = await base(u.href, { ...req, redirect: "manual" });
      const location = res.headers.get("location");
      if (!REDIRECTS.has(res.status) || !location || mode === "manual") return res;
      await res.body?.cancel();
      if (mode === "error") throw new OutboundError(u.hostname, `${u.hostname} redirected, and this request doesn't follow redirects`);
      const next = new URL(location, u);
      if (hop >= max) throw new OutboundError(u.hostname, `${u.hostname}: more than ${max} redirects`);
      if (next.hostname !== u.hostname) throw new OutboundError(u.hostname, `${u.hostname} redirected to another host (${next.hostname}); corev doesn't follow that`);
      if (u.protocol === "https:" && next.protocol !== "https:") throw new OutboundError(u.hostname, `${u.hostname} redirected from https to plain http`);
      const method = (req.method ?? "GET").toUpperCase();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
        req = { ...req, method: method === "HEAD" ? "HEAD" : "GET", body: undefined };
      } else if (req.body instanceof ReadableStream) {
        throw new OutboundError(u.hostname, `${u.hostname} redirected a request whose body can't be sent twice`);
      }
      url = next.href;
    }
  };
  // `typeof fetch` in Bun carries preconnect; a hint that opens no request, so a no-op is safe.
  return Object.assign(guarded, { preconnect: () => {} });
}
