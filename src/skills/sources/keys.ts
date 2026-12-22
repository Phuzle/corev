import { randomBytes } from "node:crypto";
import { type GitDeps, newDeployKey } from "./git";

// Deploy keys made before a source exists: the dialog shows the public half so it can be added
// to the repo, then Test and Add use it by id. The private half stays in this process's memory
// for an hour and never goes to the browser; Add seals it with the source and forgets it here.

const TTL_MS = 60 * 60 * 1000;
const MAX = 20;
const pending = new Map<string, { privateKey: string; publicKey: string; at: number }>();

function sweep(now = Date.now()) {
  for (const [id, k] of pending) if (now - k.at > TTL_MS) pending.delete(id);
  while (pending.size >= MAX) pending.delete(pending.keys().next().value!);
}

export async function newPendingKey(deps: Pick<GitDeps, "run"> = {}): Promise<{ key_id: string; public_key: string }> {
  sweep();
  const k = await newDeployKey(deps);
  const id = randomBytes(12).toString("hex");
  pending.set(id, { ...k, at: Date.now() });
  return { key_id: id, public_key: k.publicKey };
}

/** The private half of a pending key; `take` forgets it. Null once it expired. */
export function pendingKey(id: string, take = false): string | null {
  sweep();
  const k = pending.get(id);
  if (!k) return null;
  if (take) pending.delete(id);
  return k.privateKey;
}
