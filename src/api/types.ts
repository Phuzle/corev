import type { Context, Hono } from "hono";
import type { Handler } from "../worker/rpc";

/** Calls the tenant worker of the workspace in the URL (`:ws`), as the signed-in actor. */
export type Call = <T = unknown>(c: Context, method: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<T>;

/**
 * One area of the API: HTTP routes in the main process and the worker methods
 * they call. Each area lives in its own file under src/api/ and is listed in
 * src/api/index.ts, so areas can grow without touching server.ts or handlers.ts.
 * Routes must call `call(c, "<area>.<method>")`; the worker checks the tenant.
 */
export interface ApiArea {
  routes(app: Hono, call: Call): void;
  handlers(): Record<string, Handler>;
}

export const str = (v: unknown) => String(v ?? "");
export const actorOf = (p: any) => (typeof p?.actor === "string" && p.actor) || "user";
