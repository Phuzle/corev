import { IS_DEV } from "../../edition";
import { runAs, SYSTEM_ACTOR } from "../../auth/worker";
import { chatConfigProblems } from "../chat/config";
import { chatRuntime } from "../chat/run";
import type { IntegrationDriver } from "../types";
import { slackApiBase, slackRequest } from "./api";
import { SlackBot } from "./bot";
import { SLACK_BOT_SCOPES, SLACK_REQUIRED_SCOPES } from "./manifest";

// The Slack bot (plan §7a): one Slack app per tenant, created from a prefilled manifest
// (manifest.ts), connected over Socket Mode from the tenant's worker (socket.ts), with
// the shared chat runtime (../chat/run.ts) deciding who may do what.
//
// Secrets: bot_token (xoxb-…, Web API calls) and app_token (xapp-…, connections:write,
// opens the socket). Config: the shared chat settings (allow, match_email, channels),
// plus `api_base` for a fake Slack in development (ignored by release builds).

const KNOWN = new Set(["allow", "match_email", "channels", "api_base"]);

export const slackDriver: IntegrationDriver = {
  kind: "slack",
  name: "Slack",
  category: "chat",
  secretFields: ["bot_token", "app_token"],

  validate(config, secrets) {
    const out = chatConfigProblems(config);
    for (const k of Object.keys(config)) if (!KNOWN.has(k)) out.push(`"${k}" isn't a Slack setting`);
    if (config.api_base !== undefined) {
      if (!IS_DEV) out.push("api_base is for development only");
      else if (typeof config.api_base !== "string" || !/^https?:\/\/[^\s]+$/.test(config.api_base)) out.push("api_base must be an http(s) URL");
    }
    if (secrets.bot_token !== undefined && !/^xoxb-[\w-]{8,}$/.test(secrets.bot_token)) out.push("the bot token starts with xoxb- (OAuth & Permissions → Bot User OAuth Token)");
    if (secrets.app_token !== undefined && !/^xapp-[\w-]{8,}$/.test(secrets.app_token)) out.push("the app-level token starts with xapp- (Basic Information → App-Level Tokens, with connections:write)");
    return out;
  },

  async test(ctx) {
    const base = slackApiBase(ctx.record.config.api_base);
    const bot = ctx.secret("bot_token");
    const app = ctx.secret("app_token");
    if (!bot) return { ok: false, detail: "Paste the bot token (xoxb-…) first." };
    const a = await slackRequest<{ user?: string; team?: string }>("auth.test", bot, {}, { base });
    const who = `@${a.body.user ?? "corev"}${a.body.team ? ` in ${a.body.team}` : ""}`;
    const missing = a.scopes ? SLACK_BOT_SCOPES.filter((s) => !a.scopes!.includes(s)) : [];
    const required = missing.filter((s) => (SLACK_REQUIRED_SCOPES as readonly string[]).includes(s));
    if (required.length) return { ok: false, detail: `The bot token works (${who}) but lacks ${required.join(", ")}: add the scopes and reinstall the app.` };
    if (!app) return { ok: false, detail: `The bot token works (${who}). Paste the app-level token (xapp-…) too.` };
    // Asks for a socket URL without connecting: proves the app token and that Socket Mode is on.
    await slackRequest("apps.connections.open", app, {}, { base });
    return { ok: true, detail: `Connected as ${who}.${missing.length ? ` Missing optional scopes: ${missing.join(", ")}.` : ""}` };
  },

  start(ctx) {
    const bot = ctx.secret("bot_token");
    const app = ctx.secret("app_token");
    if (!bot || !app) {
      ctx.setStatus({ state: "error", detail: `Paste the ${!bot ? "bot token (xoxb-…)" : "app-level token (xapp-…)"} to connect.` });
      return { stop() {} };
    }
    // The socket's callbacks would otherwise run as whoever's call started it (async context).
    return runAs(SYSTEM_ACTOR, async () => {
      const b = new SlackBot({ record: ctx.record, botToken: bot, appToken: app, base: slackApiBase(ctx.record.config.api_base), runtime: chatRuntime(), setStatus: ctx.setStatus });
      await b.start();
      return { stop: () => b.stop() };
    });
  },
};
