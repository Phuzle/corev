import type { Context } from "hono";
import type { Actor } from "../../auth/rbac";
import type { ControlStore } from "../../store/control";

// Sign-in sessions (server-side, hashed in control.db `sessions`, HttpOnly cookie).
// Filled in by the sign-in work; until then nobody is signed in.

/** The signed-in user of a request, as an actor with no org role yet; null when none. */
export function sessionActor(_c: Context, _control: ControlStore): Actor | null {
  return null;
}
