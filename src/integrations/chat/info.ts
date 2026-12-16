import { HttpError } from "../../exec";
import { tenant } from "../../worker/context";
import { integrations } from "../runtime";
import { DISCORD_PERMISSIONS, discordInviteUrl } from "./discord";
import { hookUrl } from "./hooks";

// What a chat app's settings page needs from the worker ("chat.app.info"): the endpoint URL
// the app must call (Teams, Google Chat, Mattermost buttons), and Discord's invite link.

const KINDS = new Set(["teams", "discord", "googlechat", "mattermost"]);

/** The Discord application id: a bot token's first part is the bot's user id, base64. */
export function discordAppId(token: string | undefined): string | null {
  const first = token?.split(".")[0];
  if (!first) return null;
  const id = Buffer.from(first, "base64").toString("utf8");
  return /^\d{15,22}$/.test(id) ? id : null;
}

export async function chatAppInfo(p: { kind?: unknown; id?: unknown; base?: unknown }) {
  const kind = String(p.kind ?? "");
  if (!KINDS.has(kind)) throw new HttpError(404, "no such chat app");
  const rec = typeof p.id === "string" && p.id ? await integrations().get(p.id) : undefined;
  if (rec && rec.kind !== kind) throw new HttpError(404, "no such integration");
  const configured = typeof rec?.config.public_url === "string" && rec.config.public_url ? rec.config.public_url : "";
  const asked = typeof p.base === "string" && /^https?:\/\/[\w.:[\]-]+$/.test(p.base) ? p.base : "";
  const base = configured || asked;
  const out: Record<string, unknown> = { kind, endpoint: rec && base ? hookUrl(base, tenant().id, rec.id) : null, https: base.startsWith("https://") };
  if (kind === "discord") {
    const app = rec ? discordAppId(await integrations().secret(rec.id, "bot_token")) : null;
    out.application_id = app;
    out.invite = app ? discordInviteUrl(app) : null;
    out.permissions = String(DISCORD_PERMISSIONS);
  }
  return out;
}
