import type { Perm } from "./rbac";

/** What calling a worker method takes (see src/auth/methods.ts). */
export type MethodRule = Perm | "member" | "webhook";
