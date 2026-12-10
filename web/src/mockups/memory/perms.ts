// Who may do what with memory. Personal has no roles: the one user can do everything.
// Enterprise: memory.view, memory.manage and memory.approve, by role.
// memory-viewonly defaults to a Viewer; ?role=editor is a Maintainer (manage, no approve).
import type { Member } from "../data";
import { useNav } from "../lib/nav";
import { type MemoryPerm, memoryPermsByRole, memoryPersonas, peopleWith } from "./data";

export type MemRole = "admin" | "editor" | "viewer";

export interface MemPerms {
  manage: boolean;
  approve: boolean;
  /** Enterprise only. */
  role?: MemRole;
  persona?: Member;
}

export function useMemoryPerms(): MemPerms {
  const { screen, params, edition } = useNav();
  if (edition === "personal") return { manage: true, approve: true };
  const role: MemRole = params.role === "editor" || params.role === "viewer" ? params.role : screen === "memory-viewonly" ? "viewer" : "admin";
  const persona = memoryPersonas[role];
  const perms = memoryPermsByRole[persona.role];
  return { manage: perms.includes("memory.manage"), approve: perms.includes("memory.approve"), role, persona };
}

/** "Maya Chen, Arjun Mehta or Sofia Rossi". */
export function orList(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

export const namesWith = (perm: MemoryPerm) => peopleWith(perm).map((m) => m.name);

/** Params that keep the permission preview when moving between memory screens. */
export function roleParams(perms: MemPerms): Record<string, string> {
  return perms.role && perms.role !== "admin" ? { role: perms.role } : {};
}
