import type { Context } from "hono";
import type { Actor } from "../auth/rbac";
import type { ControlStore } from "../store/control";

// Org-scoped API tokens (`Authorization: Bearer corev_…`, hashed in control.db `api_tokens`).
// A token actor's `teams` holds "tenant:<id>" for its org and `perms` its scopes.
// Filled in by the orgs work; until then no token is accepted.

export function tokenActor(_c: Context, _control: ControlStore): Actor | null {
  return null;
}
