import { randomBytes } from "node:crypto";
import { open, seal } from "../crypto";

// Messages between replicas. Each is sealed (AES-256-GCM) with a key made from the master key, which every
// replica has: that proves who sent it and keeps saved keys and tokens unreadable on the network between them,
// so replicas need no TLS or password of their own. A message opens only on the replica it was meant for, in
// its direction, once.

/** How far two replicas' clocks may be apart. */
const SKEW_MS = 5 * 60_000;

export interface Request {
  op: "call" | "visit" | "stop" | "restart" | "events";
  tenant?: string;
  method?: string;
  params?: unknown;
  timeoutMs?: number;
  tenants?: string[];
}

export type Reply =
  | { ok: true; result: unknown }
  | { ok: false; status: number; message: string }
  /** Not this replica's workspace (any more): ask again who runs it. Nothing was done. */
  | { moved: true };

/** `head` says who the body is for and how long it is, so a stranger's body is refused before it is read. */
export function sealRequest(key: Buffer, to: string, r: Request): { id: string; head: string; body: string } {
  const id = randomBytes(16).toString("hex");
  const body = seal(key, JSON.stringify(r), `request:${to}:${id}`);
  return { id, body, head: seal(key, JSON.stringify({ id, at: Date.now(), size: Buffer.byteLength(body) }), `head:${to}`) };
}

/** Opens requests for replica `me`; throws on one that isn't from a replica, is old, or came before. */
export class Requests {
  private seen = new Map<string, number>();
  constructor(private key: Buffer, private me: string) {}

  /** The head: call it before reading the body, which must be `size` bytes long. */
  head(head: string): { id: string; size: number } {
    const m = JSON.parse(open(this.key, head, `head:${this.me}`).toString("utf8")) as { id: string; at: number; size: number };
    const now = Date.now();
    for (const [id, at] of this.seen) {
      if (at > now - 2 * SKEW_MS) break;
      this.seen.delete(id);
    }
    if (Math.abs(now - m.at) > SKEW_MS) throw new Error("its clock is more than 5 minutes away from this one's");
    if (this.seen.has(m.id)) throw new Error("it was sent before");
    this.seen.set(m.id, now);
    return m;
  }

  body(id: string, body: string): Request {
    return JSON.parse(open(this.key, body, `request:${this.me}:${id}`).toString("utf8")) as Request;
  }
}

/** A reply (n = 0), or the n-th line of an event stream. Bound to its request, so neither can be swapped or replayed. */
export const sealReply = (key: Buffer, id: string, m: unknown, n = 0) => seal(key, JSON.stringify(m), `reply:${id}:${n}`);
export const openReply = <T = Reply>(key: Buffer, id: string, body: string, n = 0): T => JSON.parse(open(key, body, `reply:${id}:${n}`).toString("utf8")) as T;
