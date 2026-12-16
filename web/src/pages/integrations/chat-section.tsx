import type { AlertChannelItem, AlertChannelType } from "@shared/governance";
import type { IntegrationRecord } from "@shared/integrations";
import { Link, useNavigate } from "@tanstack/react-router";
import { BellRing, MessageSquare, Settings2 } from "lucide-react";
import { guessBrand } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { useCan } from "@/lib/can";
import { useWsQuery } from "@/lib/client";
import type { CardStatus, CatalogueItem } from "./integration-parts";

// Integrations → Chat: the chat bots (commands and replies), one item per app. Alerts to
// chat go through alert channels (incoming webhooks), offered here too.
// Owned by M7's chat parts: Slack (slack-page.tsx) and the rest (chat-app-page.tsx).

const CHAT: { type: AlertChannelType; name: string; m7: string }[] = [
  { type: "slack", name: "Slack", m7: "@corev review in threads, live progress and a Post to PR button." },
  { type: "teams", name: "Microsoft Teams", m7: "@corev in channels and chats through an Azure Bot, with live cards and Post to PR. Needs a public HTTPS URL." },
  { type: "discord", name: "Discord", m7: "@corev, /corev and DMs through a Gateway bot, with live embeds and Post to PR. No public URL needed." },
  { type: "googlechat", name: "Google Chat", m7: "@corev in spaces and DMs as a Chat app, with live cards and Post to PR. Needs a public HTTPS URL." },
  { type: "mattermost", name: "Mattermost", m7: "@corev in channels and DMs through a bot account, with live updates and Post to PR." },
];

/** Slack, Teams, Discord, Google Chat and Mattermost: each bot's real status, a link to its page, and its alert channels. */
export function useChatItems(ws: string, alertChannels: AlertChannelItem[], onAlertChannel: (type: AlertChannelType) => void): CatalogueItem[] {
  const can = useCan(ws);
  const navigate = useNavigate();
  // One list for every kind (integrations.items.list needs integrations.manage; others see "not set up", as before).
  const items = useWsQuery<IntegrationRecord[]>(ws, "/integrations/items", { key: ["integrations", "items"], enabled: can("integrations.manage") });
  return CHAT.map((c) => {
    const alerts = alertChannels.filter((x) => x.type === c.type);
    const rec = items.data?.find((r) => r.kind === c.type);
    const slack = c.type === "slack";
    const status: CardStatus = !rec || !rec.enabled ? "off" : rec.status.state === "error" ? "warn" : "on";
    const ready = c.type === "teams" || c.type === "googlechat" ? "Bot ready" : "Bot connected";
    const bot = !rec ? "Bot not set up" : !rec.enabled ? "Bot turned off" : rec.status.state === "connected" ? ready : rec.status.state === "error" ? "Bot not connected" : "Bot connecting";
    const detailText = [bot, alerts.length ? `alerts: ${alerts.length} ${alerts.length === 1 ? "channel" : "channels"}` : ""].filter(Boolean).join(" · ");
    const open = () => void (slack ? navigate({ to: "/w/$ws/integrations/slack", params: { ws } }) : navigate({ to: "/w/$ws/integrations/chat/$kind", params: { ws, kind: c.type } }));
    return {
      id: c.type,
      title: c.name,
      category: "chat",
      brand: guessBrand(c.type === "teams" ? "microsoft teams" : c.type),
      icon: MessageSquare,
      detail: detailText,
      detailText,
      status,
      blurb: rec?.status.state === "error" && rec.enabled ? rec.status.detail : `${c.m7} Alerts go through an incoming webhook (Alerts).`,
      open,
      actions: (
        <>
          <Button variant="outline" size="sm" asChild>
            {slack ? (
              <Link to="/w/$ws/integrations/slack" params={{ ws }}>
                <Settings2 data-icon="inline-start" /> {rec ? "Manage bot" : "Set up bot"}
              </Link>
            ) : (
              <Link to="/w/$ws/integrations/chat/$kind" params={{ ws, kind: c.type }}>
                <Settings2 data-icon="inline-start" /> {rec ? "Manage bot" : "Set up bot"}
              </Link>
            )}
          </Button>
          {alerts.length > 0 ? (
            <Button variant="ghost" size="sm" asChild>
              <Link to="/w/$ws/alerts" params={{ ws }}>
                <BellRing data-icon="inline-start" /> Alert settings
              </Link>
            </Button>
          ) : (
            !slack && (
              <Button variant="ghost" size="sm" onClick={() => onAlertChannel(c.type)}>
                <BellRing data-icon="inline-start" /> Send alerts here
              </Button>
            )
          )}
        </>
      ),
    };
  });
}
