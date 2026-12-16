import { sendMail } from "../alerts/channels/smtp";
import { HttpError } from "../exec";
import type { ControlStore } from "../store/control";
import type { Vault } from "../vault";
import { instanceMailReady, instanceSmtp } from "./instance/email";

// The instance's own email (sign-in links and codes, invites, new-device notices), set
// up by an instance admin with the same provider presets as workspace email.

export interface InstanceMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export { instanceMailReady };

/** Sends one email over the instance's SMTP. Throws HttpError 501 before email is set up, 502 when the server refuses. */
export async function sendInstanceMail(control: ControlStore, vault: Vault, msg: InstanceMail): Promise<void> {
  const smtp = await instanceSmtp(control, vault);
  if (!smtp) throw new HttpError(501, "set up the instance's email first (Settings → Instance → Email)");
  try {
    await sendMail(smtp, { to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html, headers: { "Auto-Submitted": "auto-generated" } });
  } catch (e) {
    throw new HttpError(502, `the instance's email server didn't take the message: ${(e as Error).message}`);
  }
}
