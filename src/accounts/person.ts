import type { Actor } from "../auth/rbac";
import { EDITION } from "../edition";
import { HttpError } from "../exec";

/** Someone who clicked something in corev themselves. */
export interface Person {
  id: string;
  name: string;
}

/** The person calling a worker method. An API token, a chat user or corev itself never acts as one. */
export function personOf(p: any, what: string): Person {
  const who = p?.who as Actor | undefined;
  if (EDITION === "personal" && (!who || who.kind === "personal")) return { id: "personal", name: who?.name ?? "user" };
  if (who?.kind !== "user") throw new HttpError(403, `sign in to corev yourself to ${what}`);
  return { id: who.id, name: who.name };
}
