import type { Context } from "hono";
import type { Actor } from "./rbac";

// The actor of a request, set once by the /api guard in server.ts. Kept beside the
// request rather than in Hono's typed variables, so routes in any file can read it.

const actors = new WeakMap<Request, Actor>();
const scoped = new WeakMap<Request, Actor>();

export const setActor = (c: Context, a: Actor) => void actors.set(c.req.raw, a);
/** Who sent this request (no tenant role yet); undefined before the guard ran or when nobody signed in. */
export const requestActor = (c: Context): Actor | undefined => actors.get(c.req.raw);

export const setTenantActor = (c: Context, a: Actor) => void scoped.set(c.req.raw, a);
/** The actor with their role, permissions and repo scope in the request's tenant (`/api/w/:ws/...`). */
export const tenantActor = (c: Context): Actor | undefined => scoped.get(c.req.raw);
