import { timingSafeEqual } from "node:crypto";
import { randomToken } from "../../crypto";
import type { ControlStore } from "../../store/control";
import { sha256 } from "./session";
import { anyInstanceAdmin } from "./users";

// First run: while no instance admin exists, corev prints a one-time setup URL at start-up.
// The link lets its holder set up sign-in providers and instance email, then sign in;
// whoever signs in through it becomes the instance admin and the link stops working.

const KEY = "instance.setup";
const TTL_MS = 7 * 24 * 3_600_000;

interface Stored {
  hash: string;
  created_at: number;
}

export const setupNeeded = (control: ControlStore) => !anyInstanceAdmin(control);

/** A fresh setup token (the previous one stops working); null once an admin exists. */
export function issueSetupToken(control: ControlStore): string | null {
  if (!setupNeeded(control)) {
    control.setSetting(KEY, undefined);
    return null;
  }
  const token = randomToken(24);
  control.setSetting(KEY, { hash: sha256(token), created_at: Date.now() } satisfies Stored);
  return token;
}

export function checkSetupToken(control: ControlStore, token: unknown): boolean {
  if (typeof token !== "string" || !token || token.length > 100 || !setupNeeded(control)) return false;
  const s = control.getSetting<Stored>(KEY);
  if (!s || Date.now() - s.created_at > TTL_MS) return false;
  const a = Buffer.from(sha256(token));
  const b = Buffer.from(s.hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Makes `userId` the instance admin if `token` is still the setup token; true when it was. */
export function consumeSetupToken(control: ControlStore, token: unknown, userId: string): boolean {
  return control.db.transaction(() => {
    if (!checkSetupToken(control, token)) return false;
    control.db.query("UPDATE users SET instance_admin = 1 WHERE id = ?").run(userId);
    control.setSetting(KEY, undefined);
    return true;
  })();
}
