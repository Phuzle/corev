import { timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomToken } from "../../crypto";
import { paths, privateDir } from "../../paths";
import type { ControlStore } from "../../store/control";
import type { OrmDb } from "../../store/orm";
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

export const setupNeeded = async (control: ControlStore) => !(await anyInstanceAdmin(control));

/** A fresh setup token (the previous one stops working); null once an admin exists. */
export async function issueSetupToken(control: ControlStore): Promise<string | null> {
  if (!(await setupNeeded(control))) {
    await control.setSetting(KEY, undefined);
    forgetSetupLink();
    return null;
  }
  const token = randomToken(24);
  await control.setSetting(KEY, { hash: sha256(token), created_at: Date.now() } satisfies Stored);
  return token;
}

export async function checkSetupToken(control: ControlStore, token: unknown, db?: OrmDb): Promise<boolean> {
  if (typeof token !== "string" || !token || token.length > 100 || !(await setupNeeded(control))) return false;
  const s = await control.getSetting<Stored>(KEY, db);
  if (!s || Date.now() - s.created_at > TTL_MS) return false;
  const a = Buffer.from(sha256(token));
  const b = Buffer.from(s.hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Makes `userId` the instance admin if `token` is still the setup token; true when it was. */
export async function consumeSetupToken(control: ControlStore, token: unknown, userId: string): Promise<boolean> {
  const { t } = control.orm;
  return control.orm.tx(async (db) => {
    if (!(await checkSetupToken(control, token, db))) return false;
    await db.update(t.users).set({ instance_admin: 1 }).where(eq(t.users.id, userId));
    await control.setSetting(KEY, undefined, db);
    forgetSetupLink();
    return true;
  });
}

/** Writes the setup link to its 0600 file and returns the line for the log, which names the file but not the link. */
export function saveSetupLink(link: string): string {
  privateDir(paths.dir);
  writeFileSync(paths.setupLink, `${link}\n`, { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(paths.setupLink, 0o600);
  return `corev: no instance admin yet. The one-time setup link is in ${paths.setupLink} (only this user can read it). Open it to set up sign-in and become the admin; it works for 24 hours, until the next restart, or until it's used.`;
}

/** For `corev up`: the setup link and how to use it, while the server has one in its file. */
export function setupNotice(): string | null {
  let link: string;
  try {
    link = readFileSync(paths.setupLink, "utf8").trim();
  } catch {
    return null;
  }
  if (!link) return null;
  return `No instance admin yet. Open this one-time setup link to set up sign-in and become the admin:\n  ${link}\n(also in ${paths.setupLink}; it works until someone uses it, the server restarts, or 24 hours pass)`;
}

export function forgetSetupLink() {
  rmSync(paths.setupLink, { force: true });
}
