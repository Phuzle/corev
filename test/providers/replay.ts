// A fake Fetch that replays recorded host responses and checks every request:
// method, URL (path and query), Authorization header, timeout signal, and the
// exact JSON body where a route names one. Host-provider tests never touch the network.

import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Fetch, HostAccount } from "../../src/providers/host";
import type { PostComment, PostInput } from "../../src/providers/types";

const FIXTURES = join(import.meta.dir, "..", "fixtures", "hosts");

export const fixture = (kind: string, name: string) => readFileSync(join(FIXTURES, kind, name), "utf8");
export const fixtureJson = (kind: string, name: string) => JSON.parse(fixture(kind, name));

export interface Route {
  method?: string;
  /** The full URL, query included, exactly as the provider must send it. */
  url: string;
  status?: number;
  json?: unknown;
  text?: string | Uint8Array;
  headers?: Record<string, string>;
  /** The exact JSON body the request must carry. */
  body?: unknown;
  /** Serve this route for every matching request (default: once). */
  repeat?: boolean;
}

export interface Seen {
  method: string;
  url: string;
  body: unknown;
  headers: Headers;
}

export function replay(routes: Route[], auth: string) {
  const used = new Set<number>();
  const problems: string[] = [];
  const mismatched: { got: unknown; want: unknown; at: string }[] = [];
  const calls: Seen[] = [];

  const fetch: Fetch = async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers as ConstructorParameters<typeof Headers>[0]);
    let body: unknown;
    if (typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ method, url, body, headers });
    const at = `${method} ${url}`;
    if (headers.get("authorization") !== auth) problems.push(`${at}: Authorization was ${JSON.stringify(headers.get("authorization"))}`);
    if (!(init.signal instanceof AbortSignal)) problems.push(`${at}: no timeout signal`);
    const i = routes.findIndex((r, k) => (r.method ?? "GET") === method && r.url === url && (r.repeat || !used.has(k)));
    if (i < 0) {
      problems.push(`unexpected request: ${at}`);
      return new Response(`corev test: no recorded response for ${at}`, { status: 599 });
    }
    used.add(i);
    const r = routes[i];
    if (r.body !== undefined && !Bun.deepEquals(body, r.body, true)) mismatched.push({ got: body, want: r.body, at });
    const isJson = r.json !== undefined;
    const payload = isJson ? JSON.stringify(r.json) : (r.text ?? "");
    return new Response(payload, {
      status: r.status ?? 200,
      headers: { "content-type": isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8", ...r.headers },
    });
  };

  return {
    fetch,
    calls,
    /** Fails on any unexpected request, wrong header or body, and (by default) on routes never used. */
    done(opts: { allUsed?: boolean } = {}) {
      for (const m of mismatched) expect({ at: m.at, body: m.got }).toEqual({ at: m.at, body: m.want });
      expect(problems).toEqual([]);
      if (opts.allUsed !== false) expect(routes.flatMap((r, i) => (used.has(i) || r.repeat ? [] : [`${r.method ?? "GET"} ${r.url}`]))).toEqual([]);
    },
  };
}

/** Runs `p` and returns the error it throws (fails if it doesn't). */
export async function rejection(p: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { status: number; message: string };
  }
  throw new Error("expected the call to fail");
}

export const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

export const AI_LINE =
  "🤖 **AI agent review**: written by an AI model (claude-opus-5-5) with [corev](https://github.com/phuzle/corev) and posted by corev-bot. It only leaves comments; it never approves or requests changes.";

/** One comment on an added line (RIGHT 13) and one on a removed line (LEFT 14), as review.ts builds them. */
export function postInput(ref: string, head: string, base: string): PostInput {
  const added: PostComment = {
    path: "src/cart.ts",
    old_path: "src/cart.ts",
    side: "RIGHT",
    line: 13,
    start_line: 0,
    line_pair: { old: null, new: 13 },
    body: "🤖 **Minor · bug: NaN slips through**\n\n`Number.isInteger(NaN)` is false, so this is fine; but `Infinity` should be rejected too.",
  };
  const removed: PostComment = {
    path: "src/cart.ts",
    old_path: "src/cart.ts",
    side: "LEFT",
    line: 14,
    start_line: 0,
    line_pair: { old: 14, new: null },
    body: "🤖 **Nit · style: dropped else branch**\n\nThe new braces change how this reads; keep both branches braced.",
  };
  return { ref, head_sha: head, base_sha: base, body: `${AI_LINE}\n\nTwo small notes on the quantity check.`, comments: [added, removed] };
}

export const account = (a: Partial<HostAccount> & Pick<HostAccount, "kind" | "host" | "auth">): HostAccount => ({ id: `${a.kind}-test`, ...a });
