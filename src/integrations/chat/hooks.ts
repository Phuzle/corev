import { IS_DEV } from "../../edition";
import { tenant } from "../../worker/context";

// Inbound requests from chat apps that push to corev: Teams activities, Google Chat
// events and Mattermost button callbacks. Main receives POST /hooks/chat/<ws>/<integration>
// (chat/main.ts: size caps, rate limit) and calls the worker's "chat.hook"; the running
// bot for that integration registered a handler here, which checks the signature first
// and answers within the app's time limit, doing the work afterwards.
// Plus small helpers the adapters share.

export interface ChatHookRequest {
  /** Lower-case header names. */
  headers: Record<string, string>;
  body: string;
}

export interface ChatHookResponse {
  status: number;
  body?: unknown;
}

export type ChatHookHandler = (req: ChatHookRequest) => Promise<ChatHookResponse>;

const live = new Map<string, ChatHookHandler>();

/** A running bot takes its integration's inbound requests; returns the function that stops it. */
export function registerChatHook(integration: string, fn: ChatHookHandler): () => void {
  live.set(integration, fn);
  return () => {
    if (live.get(integration) === fn) live.delete(integration);
  };
}

/** The worker's "chat.hook": a request main received for `integration`. */
export async function handleChatHook(p: { integration?: unknown; headers?: unknown; body?: unknown }): Promise<ChatHookResponse> {
  const id = typeof p.integration === "string" ? p.integration : "";
  const fn = live.get(id);
  // Nothing running: unknown, turned off or not set up. Say little.
  if (!fn) return { status: 404, body: { error: "no such chat integration, or it's turned off" } };
  const headers: Record<string, string> = {};
  if (p.headers && typeof p.headers === "object") for (const [k, v] of Object.entries(p.headers as Record<string, unknown>)) if (typeof v === "string") headers[k.toLowerCase()] = v;
  const body = typeof p.body === "string" ? p.body : "";
  try {
    return await fn({ headers, body });
  } catch (e) {
    console.error(`[chat] hook ${id}:`, (e as Error).message);
    return { status: 500, body: { error: "corev couldn't handle that" } };
  }
}

/** Where a chat app reaches this integration: <public URL>/hooks/chat/<ws>/<id>. */
export function hookUrl(base: string, ws: string, id: string): string {
  return `${base.replace(/\/+$/, "")}/hooks/chat/${encodeURIComponent(ws)}/${encodeURIComponent(id)}`;
}

/** The public address saved on the integration, else the one the UI was last opened on. */
export async function publicBase(config: Record<string, unknown>): Promise<string | null> {
  if (typeof config.public_url === "string" && /^https?:\/\/[^\s/]+$/.test(config.public_url)) return config.public_url;
  try {
    return (await tenant().store.get<string>("alerts.base_url")) ?? null;
  } catch {
    return null;
  }
}

/** Checks a `public_url` setting: a scheme and host only. */
export function publicUrlProblems(v: unknown, opts: { https?: boolean } = {}): string[] {
  if (v === undefined || v === "") return [];
  if (typeof v !== "string") return ["public_url must be a URL"];
  try {
    const u = new URL(v);
    if (!/^https?:$/.test(u.protocol) || (u.pathname !== "/" && u.pathname !== "") || u.search || u.username || v.endsWith("/")) return ["public_url is a scheme and host only, like https://corev.acme.dev"];
    if (opts.https && u.protocol !== "https:" && !IS_DEV) return ["the public URL must be https:// (the app only calls HTTPS endpoints)"];
  } catch {
    return ["public_url must be a URL like https://corev.acme.dev"];
  }
  return [];
}

/** A dev-only API base for a fake app (the `api_base` config); release builds ignore it. */
export function devBase(config: Record<string, unknown>): string | null {
  if (!IS_DEV) return null;
  return typeof config.api_base === "string" && config.api_base.trim() ? config.api_base.trim().replace(/\/+$/, "") : null;
}

export function apiBaseProblems(v: unknown): string[] {
  if (v === undefined) return [];
  if (!IS_DEV) return ["api_base is for development only"];
  return typeof v === "string" && /^https?:\/\/[^\s]+$/.test(v) ? [] : ["api_base must be an http(s) URL"];
}

/** Remembers ids for a while: a delivery seen twice (retries, replays) is handled once. */
export class Seen {
  private m = new Map<string, number>();
  constructor(
    private ttlMs = 15 * 60_000,
    private max = 5000,
  ) {}
  /** True the first time `id` is seen (within the TTL). */
  first(id: string): boolean {
    const now = Date.now();
    const at = this.m.get(id);
    if (at !== undefined && at > now - this.ttlMs) return false;
    this.m.set(id, now);
    if (this.m.size > this.max) {
      for (const [k, t] of this.m) {
        if (t > now - this.ttlMs && this.m.size <= this.max) break;
        this.m.delete(k);
      }
    }
    return true;
  }
}

export const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export const safeUrl = (u: string | undefined) => (u && /^https?:\/\//i.test(u) ? u : "");
export const shortTokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

/** Runs `fn` after the current request has been answered (the apps' time limits are short). */
export function later(fn: () => Promise<unknown>, what: string) {
  setTimeout(() => {
    fn().catch((e) => console.error(`[chat] ${what}:`, (e as Error).message));
  }, 0);
}

export const json = (body: string): any => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};
