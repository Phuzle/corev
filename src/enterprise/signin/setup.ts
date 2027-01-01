import { timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { holdActive } from "../../auth/active";
import { DEFAULT_PORT } from "../../config";
import { randomToken } from "../../crypto";
import { startUrl } from "../../origin";
import { paths, privateDir } from "../../paths";
import type { ControlStore } from "../../store/control";
import type { OrmDb } from "../../store/orm";
import { signInSettings } from "../instance/settings";
import { sha256 } from "./session";
import { anyInstanceAdmin } from "./users";

// First run: while no instance admin exists, corev makes a one-time setup URL at start-up.
// The link lets its holder set up sign-in providers and instance email, then sign in;
// whoever signs in through it becomes the instance admin and the link stops working.
// The link goes in a 0600 file in the data folder (paths.setupLink), never in the log: the log
// may be read by others (docker logs, a log shipper). `corev up` prints it on its own terminal.
//
// Later, when no admin can sign in any more, `corev-enterprise admin reset` makes the same kind of
// link (src/enterprise/admin-cli.ts). That one works although the instance has admins.

const KEY = "instance.setup";
/** A restart makes a new first-run link, so a short life costs nothing. */
const TTL_MS = 24 * 3_600_000;

interface Stored {
  hash: string;
  created_at: number;
  /** Made by `admin reset`: works while admins exist, and a restart keeps it. */
  reset?: true;
}

export const setupNeeded = async (control: ControlStore, db?: OrmDb) => !(await anyInstanceAdmin(control, db));

const fresh = (s: Stored) => Date.now() - s.created_at <= TTL_MS;

async function newToken(control: ControlStore, reset: boolean, db?: OrmDb): Promise<string> {
  const token = randomToken(24);
  await control.setSetting(KEY, { hash: sha256(token), created_at: Date.now(), ...(reset ? { reset: true } : {}) } satisfies Stored, db);
  return token;
}

/** At start-up: a fresh first-run token (the previous one stops working); null once an admin exists. */
export async function issueSetupToken(control: ControlStore): Promise<string | null> {
  if (await setupNeeded(control)) return newToken(control, false);
  const s = await control.getSetting<Stored>(KEY);
  // Somebody is getting back in with `admin reset`: leave them their link.
  if (s?.reset && fresh(s)) return null;
  await control.setSetting(KEY, undefined);
  forgetSetupLink();
  return null;
}

/** `corev-enterprise admin reset`: a token that makes whoever uses it an instance admin, next to those there are. */
export const issueResetToken = (control: ControlStore, db?: OrmDb) => newToken(control, true, db);

async function stored(control: ControlStore, token: unknown, db?: OrmDb): Promise<Stored | null> {
  if (typeof token !== "string" || !token || token.length > 100) return null;
  const s = await control.getSetting<Stored>(KEY, db);
  if (!s || !fresh(s) || !(s.reset || (await setupNeeded(control, db)))) return null;
  const a = Buffer.from(sha256(token));
  const b = Buffer.from(s.hash);
  return a.length === b.length && timingSafeEqual(a, b) ? s : null;
}

export const checkSetupToken = async (control: ControlStore, token: unknown, db?: OrmDb): Promise<boolean> => !!(await stored(control, token, db));

/** Makes `userId` the instance admin if `token` is still the setup token; true when it was. A turned-off account can't use it. */
export async function consumeSetupToken(control: ControlStore, token: unknown, userId: string): Promise<boolean> {
  const { t } = control.orm;
  const used = await control.orm.tx(async (db) => {
    const s = await stored(control, token, db);
    if (!s || !(await holdActive(control, db, userId))) return false;
    // Taking the row is what makes the link one-time: of two people at once, one gets it.
    const taken = await db
      .delete(t.settings)
      .where(and(eq(t.settings.key, KEY), eq(t.settings.value, JSON.stringify(s))))
      .returning({ key: t.settings.key });
    if (!taken.length) return false;
    await db.update(t.users).set({ instance_admin: 1 }).where(eq(t.users.id, userId));
    return true;
  });
  if (used) forgetSetupLink();
  return used;
}

/** Where a setup token is opened: the public URL once one is set, else where the server's own flags say people open it. */
export async function setupUrl(control: ControlStore, token: string, argv: string[] = process.argv): Promise<string> {
  const flag = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const port = flag("public-port") || process.env.COREV_PUBLIC_PORT || flag("port") || process.env.COREV_PORT || DEFAULT_PORT;
  const names = [...(process.env.COREV_ALLOWED_HOSTS ?? "").split(","), ...argv.filter((a) => a.startsWith("--allow-host=")).map((a) => a.slice(13))].filter(Boolean);
  return `${(await signInSettings(control)).public_url || startUrl(Number(port), names)}/setup/${token}`;
}

function writeSetupLink(link: string) {
  privateDir(paths.dir);
  writeFileSync(paths.setupLink, `${link}\n`, { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(paths.setupLink, 0o600);
}

/** Writes the setup link to its 0600 file and returns the line for the log, which names the file but not the link. */
export function saveSetupLink(link: string): string {
  writeSetupLink(link);
  return `corev: no instance admin yet. The one-time setup link is in ${paths.setupLink} (only this user can read it). Open it to set up sign-in and become the admin; it works for 24 hours, until the next restart, or until it's used.`;
}

/** The same file for `admin reset`; returns what its terminal shows, link included. */
export function saveResetLink(link: string): string {
  writeSetupLink(link);
  return `Open this one-time setup link in a browser where you're signed out of corev:
  ${link}

Whoever signs in through it becomes an instance admin. It works once, for 24 hours, and replaces any earlier link.
It's also in ${paths.setupLink} (only this user can read it). Don't share it.
Nobody else's access changed: existing admins stay admins.`;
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
  return `Open this one-time setup link to set up sign-in and become an instance admin:\n  ${link}\n(also in ${paths.setupLink}; it works until someone uses it or 24 hours pass, and a first-run link also ends when the server restarts)`;
}

export function forgetSetupLink() {
  rmSync(paths.setupLink, { force: true });
}
