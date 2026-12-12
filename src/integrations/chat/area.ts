import type { ApiArea } from "../../api/types";
import type { MethodRule } from "../../auth/methods-types";
import { inWorker } from "../../worker/context";
import { slackManifest, slackManifestUrl, SLACK_BOT_SCOPES } from "../slack/manifest";
import { chatAppInfo } from "./info";
import { handleChatHook } from "./hooks";
import { chatRuntime } from "./run";

// Worker methods and /api routes of the chat bots (Slack and the rest). Connections
// themselves go through the shared /integrations/items API; account linking is in main
// (./main.ts).
export const chatArea: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/integrations/slack/manifest", async (c) => c.json(await call(c, "chat.slack.manifest", { slash: c.req.query("slash") !== "0" })));
    // Teams, Discord, Google Chat, Mattermost: endpoint URL, invite link, setup values for the page.
    app.get("/api/w/:ws/integrations/chat/:kind/info", async (c) => c.json(await call(c, "chat.app.info", { kind: c.req.param("kind"), id: c.req.query("id") ?? "", base: c.req.query("base") ?? "" })));
  },
  handlers: () => {
    // Tap review events as soon as the worker is up, so chat messages follow reviews.
    if (inWorker()) setTimeout(() => chatRuntime(), 0);
    return {
      "chat.slack.manifest": (p) => {
        const manifest = slackManifest({ slashCommand: p?.slash !== false });
        return { manifest, url: slackManifestUrl(manifest), scopes: [...SLACK_BOT_SCOPES] };
      },
      "chat.app.info": (p) => chatAppInfo(p),
      // An inbound request from a chat app (main's POST /hooks/chat/…): the running bot checks its signature.
      "chat.hook": (p) => handleChatHook(p),
    };
  },
};

/** What calling each chat method takes (merged into src/auth/methods.ts). */
export const CHAT_PERMS: Record<string, MethodRule> = {
  "chat.slack.manifest": "integrations.manage",
  "chat.app.info": "integrations.manage",
  "chat.hook": "webhook",
};
