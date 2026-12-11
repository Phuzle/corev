import type { ControlStore } from "../store/control";
import type { Vault } from "../vault";
import { HttpError } from "../exec";

// The instance's own email (sign-in links and codes, invites, new-device notices), set
// up by an instance admin with the same provider presets as workspace email. Filled in
// by the sign-in work; invites call this too.

export interface InstanceMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export async function sendInstanceMail(_control: ControlStore, _vault: Vault, _msg: InstanceMail): Promise<void> {
  throw new HttpError(501, "set up the instance's email first (Settings → Instance → Email)");
}
