import type { Role } from "../auth/rbac";
import type { ControlStore } from "../store/control";

// Teams grant repo scopes inside an org. Filled in by the orgs work; until then a
// member's role applies to every repo of the org.

/** A member's repo patterns (absent = every repo) and team ids in one org. */
export function teamScope(_control: ControlStore, _tenant: string, _userId: string, _role: Role): { repos?: string[]; teams: string[] } {
  return { teams: [] };
}
