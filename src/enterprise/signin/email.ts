import { randomInt } from "node:crypto";
import { renderSignInEmail } from "../../alerts/render";
import { randomToken } from "../../crypto";
import type { EmailProvider } from "../../shared/signin";
import type { ControlStore } from "../../store/control";
import type { OrmDb } from "../../store/orm";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { sha256 } from "./session";

// Email sign-in: a one-time link, a 6-digit code, or both, sent over the instance's SMTP.
// control.db `signin_codes` keeps only hashes; a code's hash includes the address, so the
// same digits sent to two people never match each other. Five wrong codes end a code.

export const MAX_CODE_ATTEMPTS = 5;

/** What a sign-in carries through the email round trip. */
export interface FlowExtras {
  setup?: string;
  invite?: string;
  return_to?: string;
}

const linkHash = (token: string) => sha256(`link:${token}`);
const codeHash = (email: string, code: string) => sha256(`code:${email}:${code}`);

export interface Issued {
  link?: string;
  code?: string;
  expires_min: number;
}

/** Ends every unused link and code for this address (a new request, or a sign-in). */
export async function voidCodes(control: ControlStore, email: string, db: OrmDb = control.orm.db) {
  const s = control.orm.t.signin_codes;
  await db.update(s).set({ used_at: Date.now() }).where(and(eq(s.email, email), isNull(s.used_at)));
}

/** Creates a link and/or a code for `email`; the old ones stop working. */
export async function issueCodes(control: ControlStore, p: EmailProvider, email: string, base: string, extras: FlowExtras): Promise<Issued> {
  await voidCodes(control, email);
  const now = Date.now();
  const expires = now + p.expires_min * 60_000;
  const data = JSON.stringify(extras);
  const insert = (hash: string, purpose: string) => control.orm.db.insert(control.orm.t.signin_codes).values({ hash, email, purpose, created_at: now, expires_at: expires, data });
  const out: Issued = { expires_min: p.expires_min };
  if (p.mode !== "code") {
    const token = randomToken();
    await insert(linkHash(token), "link");
    out.link = `${base}/signin?email_token=${encodeURIComponent(token)}`;
  }
  if (p.mode !== "link") {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await insert(codeHash(email, code), "code");
    out.code = code;
  }
  return out;
}

export function signInEmail(instance: string, issued: Issued) {
  return renderSignInEmail({ link: issued.link, code: issued.code, expiresMin: issued.expires_min, instance });
}

interface CodeRow {
  hash: string;
  email: string;
  purpose: string;
  expires_at: number;
  used_at: number | null;
  attempts: number;
  data: string;
}

export type Redeemed = { ok: true; email: string; extras: FlowExtras } | { ok: false; reason: "expired" | "used" | "wrong" | "too_many" };

async function redeem(control: ControlStore, row: CodeRow | null | undefined, db: OrmDb): Promise<Redeemed> {
  if (!row) return { ok: false, reason: "wrong" };
  if (row.used_at) return { ok: false, reason: "used" };
  if (row.expires_at <= Date.now()) return { ok: false, reason: "expired" };
  if (row.attempts >= MAX_CODE_ATTEMPTS) return { ok: false, reason: "too_many" };
  // One use: the link and the code of this request both end now.
  await voidCodes(control, row.email, db);
  let extras: FlowExtras = {};
  try {
    extras = JSON.parse(row.data);
  } catch {}
  return { ok: true, email: row.email, extras };
}

export async function redeemLink(control: ControlStore, token: string): Promise<Redeemed> {
  if (!token || token.length > 100) return { ok: false, reason: "wrong" };
  const s = control.orm.t.signin_codes;
  return control.orm.tx(async (db) => {
    const [row] = (await db.select().from(s).where(and(eq(s.hash, linkHash(token)), eq(s.purpose, "link")))) as CodeRow[];
    return redeem(control, row, db);
  });
}

export async function redeemCode(control: ControlStore, email: string, code: string): Promise<Redeemed> {
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: "wrong" };
  const s = control.orm.t.signin_codes;
  return control.orm.tx(async (db): Promise<Redeemed> => {
    const [row] = (await db.select().from(s).where(and(eq(s.hash, codeHash(email, code)), eq(s.purpose, "code")))) as CodeRow[];
    if (row && !row.used_at && row.attempts < MAX_CODE_ATTEMPTS) return redeem(control, row, db);
    // A wrong guess counts against this address's live code.
    const [live] = await db
      .select({ hash: s.hash, attempts: s.attempts })
      .from(s)
      .where(and(eq(s.email, email), eq(s.purpose, "code"), isNull(s.used_at), gt(s.expires_at, Date.now())))
      .orderBy(desc(s.created_at), desc(s.hash))
      .limit(1);
    if (live) {
      await db.update(s).set({ attempts: sql`${s.attempts} + 1` }).where(eq(s.hash, live.hash));
      if (live.attempts + 1 >= MAX_CODE_ATTEMPTS) {
        await voidCodes(control, email, db);
        return { ok: false, reason: "too_many" };
      }
    }
    return row ? redeem(control, row, db) : { ok: false, reason: "wrong" };
  });
}

export async function pruneCodes(control: ControlStore) {
  const s = control.orm.t.signin_codes;
  await control.orm.db.delete(s).where(lt(s.expires_at, Date.now() - 24 * 3_600_000));
}

export const REASONS: Record<Exclude<Redeemed, { ok: true }>["reason"], string> = {
  wrong: "that code isn't right",
  expired: "that code or link has expired: ask for a new one",
  used: "that code or link was already used: ask for a new one",
  too_many: "too many wrong codes: ask for a new one",
};
