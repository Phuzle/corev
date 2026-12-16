import { timingSafeEqual } from "node:crypto";
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { randomToken } from "../../crypto";
import { paths, privateDir } from "../../paths";
import type { ControlStore } from "../../store/control";
import { sha256 } from "./session";
import { anyInstanceAdmin } from "./users";

// First run: while no instance admin exists, corev makes a one-time setup URL at start-up.
// The link lets its holder set up sign-in providers and instance email, then sign in;
// whoever signs in through it becomes the instance admin and the link stops working.
// The link goes in a 0600 file in the data folder (paths.setupLink), never in the log: the log
// may be read by others (docker logs, a log shipper). `corev up` prints it on its own terminal.

const KEY = "instance.setup";
/** A restart makes a new link, so a short life costs nothing. */
const TTL_MS = 24 * 3_600_000;

interface Stored {
  hash: string;
  created_at: number;
}

export const setupNeeded = (control: ControlStore) => !anyInstanceAdmin(control);

/** A fresh setup token (the previous one stops working); null once an admin exists. */
export function issueSetupToken(control: ControlStore): string | null {
  if (!setupNeeded(control)) {
    control.setSetting(KEY, undefined);
    forgetSetupLink();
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
    forgetSetupLink();
    return true;
  })();
}

/** Writes the setup link to its 0600 file and returns the line for the log, which names the file but not the link. */
export function saveSetupLink(link: string): string {
  privateDir(paths.dir);
  writeFileSync(paths.setupLink, `${link}\n`, { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(paths.setupLink, 0o600);
  return `corev: no instance admin yet. The one-time setup link is in ${paths.setupLink} (only this user can read it). Open it to set up sign-in and become the admin; it works for 24 hours, until the next restart, or until it's used.`;
}

export function forgetSetupLink() {
  rmSync(paths.setupLink, { force: true });
}
