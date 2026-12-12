import { randomInt } from "node:crypto";
import { renderSignInEmail } from "../../alerts/render";
import { randomToken } from "../../crypto";
import type { EmailProvider } from "../../shared/signin";
import type { ControlStore } from "../../store/control";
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
export function voidCodes(control: ControlStore, email: string) {
  control.db.query("UPDATE signin_codes SET used_at = ? WHERE email = ? AND used_at IS NULL").run(Date.now(), email);
}

/** Creates a link and/or a code for `email`; the old ones stop working. */
export function issueCodes(control: ControlStore, p: EmailProvider, email: string, base: string, extras: FlowExtras): Issued {
  voidCodes(control, email);
  const now = Date.now();
  const expires = now + p.expires_min * 60_000;
  const data = JSON.stringify(extras);
  const insert = control.db.query("INSERT INTO signin_codes (hash, email, purpose, created_at, expires_at, data) VALUES (?, ?, ?, ?, ?, ?)");
  const out: Issued = { expires_min: p.expires_min };
  if (p.mode !== "code") {
    const token = randomToken();
    insert.run(linkHash(token), email, "link", now, expires, data);
    out.link = `${base}/signin?email_token=${encodeURIComponent(token)}`;
  }
  if (p.mode !== "link") {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    insert.run(codeHash(email, code), email, "code", now, expires, data);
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

function redeem(control: ControlStore, row: CodeRow | null): Redeemed {
  if (!row) return { ok: false, reason: "wrong" };
  if (row.used_at) return { ok: false, reason: "used" };
  if (row.expires_at <= Date.now()) return { ok: false, reason: "expired" };
  if (row.attempts >= MAX_CODE_ATTEMPTS) return { ok: false, reason: "too_many" };
  // One use: the link and the code of this request both end now.
  voidCodes(control, row.email);
  let extras: FlowExtras = {};
  try {
    extras = JSON.parse(row.data);
  } catch {}
  return { ok: true, email: row.email, extras };
}

export function redeemLink(control: ControlStore, token: string): Redeemed {
  if (!token || token.length > 100) return { ok: false, reason: "wrong" };
  return control.db.transaction(() => redeem(control, control.db.query("SELECT * FROM signin_codes WHERE hash = ? AND purpose = 'link'").get(linkHash(token)) as CodeRow | null))();
}

export function redeemCode(control: ControlStore, email: string, code: string): Redeemed {
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: "wrong" };
  return control.db.transaction((): Redeemed => {
    const row = control.db.query("SELECT * FROM signin_codes WHERE hash = ? AND purpose = 'code'").get(codeHash(email, code)) as CodeRow | null;
    if (row && !row.used_at && row.attempts < MAX_CODE_ATTEMPTS) return redeem(control, row);
    // A wrong guess counts against this address's live code.
    const live = control.db.query("SELECT hash, attempts FROM signin_codes WHERE email = ? AND purpose = 'code' AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1").get(email, Date.now()) as
      | { hash: string; attempts: number }
      | null;
    if (live) {
      control.db.query("UPDATE signin_codes SET attempts = attempts + 1 WHERE hash = ?").run(live.hash);
      if (live.attempts + 1 >= MAX_CODE_ATTEMPTS) {
        voidCodes(control, email);
        return { ok: false, reason: "too_many" };
      }
    }
    return row ? redeem(control, row) : { ok: false, reason: "wrong" };
  })();
}

export function pruneCodes(control: ControlStore) {
  control.db.query("DELETE FROM signin_codes WHERE expires_at < ?").run(Date.now() - 24 * 3_600_000);
}

export const REASONS: Record<Exclude<Redeemed, { ok: true }>["reason"], string> = {
  wrong: "that code isn't right",
  expired: "that code or link has expired: ask for a new one",
  used: "that code or link was already used: ask for a new one",
  too_many: "too many wrong codes: ask for a new one",
};
