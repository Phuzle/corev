import type { AlertChannelItem, AlertChannelType } from "@shared/governance";
import type { IntegrationRecord } from "@shared/integrations";
import { Link } from "@tanstack/react-router";
import { BellRing, MessageSquare, Settings2 } from "lucide-react";
import { guessBrand } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { useWsQuery } from "@/lib/client";
import { type CardStatus, IntegrationCard, Section } from "./integration-parts";

// Integrations → Chat: the chat bots (commands and replies), one card per app. Alerts to
// chat go through alert channels (incoming webhooks), offered here too.
// Owned by M7's chat parts: Slack (slack-page.tsx) and the rest (chat-app-page.tsx).

const CHAT: { type: AlertChannelType; name: string; m7: string }[] = [
  { type: "slack", name: "Slack", m7: "@corev review in threads, live progress and a Post to PR button." },
  { type: "teams", name: "Microsoft Teams", m7: "@corev in channels and chats through an Azure Bot, with live cards and Post to PR. Needs a public HTTPS URL." },
  { type: "discord", name: "Discord", m7: "@corev, /corev and DMs through a Gateway bot, with live embeds and Post to PR. No public URL needed." },
  { type: "googlechat", name: "Google Chat", m7: "@corev in spaces and DMs as a Chat app, with live cards and Post to PR. Needs a public HTTPS URL." },
  { type: "mattermost", name: "Mattermost", m7: "@corev in channels and DMs through a bot account, with live updates and Post to PR." },
];

/** The Slack bot's card: its connection, a link to its page, and its alert channels. */
function SlackCard({ ws, alerts }: { ws: string; alerts: AlertChannelItem[] }) {
  const items = useWsQuery<IntegrationRecord[]>(ws, "/integrations/items?kind=slack", { key: ["integrations", "items", "slack"] });
  const rec = items.data?.[0];
  const status: CardStatus = !rec || !rec.enabled ? "off" : rec.status.state === "error" ? "warn" : "on";
  const bot = !rec ? "Bot not set up" : !rec.enabled ? "Bot turned off" : rec.status.state === "connected" ? "Bot connected" : rec.status.state === "error" ? "Bot not connected" : "Bot connecting";
  return (
    <IntegrationCard
      title="Slack"
      brand={guessBrand("slack")}
      icon={MessageSquare}
      detail={[bot, alerts.length ? `alerts: ${alerts.length} ${alerts.length === 1 ? "channel" : "channels"}` : ""].filter(Boolean).join(" · ")}
      status={status}
      footer={
        <>
          <Button variant="outline" size="sm" asChild>
            <Link to="/w/$ws/integrations/slack" params={{ ws }}>
              <Settings2 data-icon="inline-start" /> {rec ? "Manage bot" : "Set up bot"}
            </Link>
          </Button>
          {alerts.length > 0 && (
            <Button variant="ghost" size="sm" asChild>
              <Link to="/w/$ws/alerts" params={{ ws }}>
                <BellRing data-icon="inline-start" /> Alert settings
              </Link>
            </Button>
          )}
        </>
      }
    >
      {rec?.status.state === "error" && rec.enabled ? rec.status.detail : "@corev review in threads, live progress and a Post to PR button. Alerts go through an incoming webhook (Alerts)."}
    </IntegrationCard>
  );
}

/** Teams, Discord, Google Chat or Mattermost: the bot's real status, a link to its page (chat-app-page.tsx), and its alert channels. */
function BotCard({ ws, type, name, blurb, alerts, onAlertChannel }: { ws: string; type: AlertChannelType; name: string; blurb: string; alerts: AlertChannelItem[]; onAlertChannel: (type: AlertChannelType) => void }) {
  const items = useWsQuery<IntegrationRecord[]>(ws, `/integrations/items?kind=${type}`, { key: ["integrations", "items", type] });
  const rec = items.data?.[0];
  const status: CardStatus = !rec || !rec.enabled ? "off" : rec.status.state === "error" ? "warn" : "on";
  const ready = type === "teams" || type === "googlechat" ? "Bot ready" : "Bot connected";
  const bot = !rec ? "Bot not set up" : !rec.enabled ? "Bot turned off" : rec.status.state === "connected" ? ready : rec.status.state === "error" ? "Bot not connected" : "Bot connecting";
  return (
    <IntegrationCard
      title={name}
      brand={guessBrand(type === "teams" ? "microsoft teams" : type)}
      icon={MessageSquare}
      detail={[bot, alerts.length ? `alerts: ${alerts.length} ${alerts.length === 1 ? "channel" : "channels"}` : ""].filter(Boolean).join(" · ")}
      status={status}
      footer={
        <>
          <Button variant="outline" size="sm" asChild>
            <Link to="/w/$ws/integrations/chat/$kind" params={{ ws, kind: type }}>
              <Settings2 data-icon="inline-start" /> {rec ? "Manage bot" : "Set up bot"}
            </Link>
          </Button>
          {alerts.length > 0 ? (
            <Button variant="ghost" size="sm" asChild>
              <Link to="/w/$ws/alerts" params={{ ws }}>
                <BellRing data-icon="inline-start" /> Alert settings
              </Link>
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => onAlertChannel(type)}>
              <BellRing data-icon="inline-start" /> Send alerts here
            </Button>
          )}
        </>
      }
    >
      {rec?.status.state === "error" && rec.enabled ? rec.status.detail : `${blurb} Alerts go through an incoming webhook (Alerts).`}
    </IntegrationCard>
  );
}

export function ChatSection({ ws, alertChannels, onAlertChannel }: { ws: string; alertChannels: AlertChannelItem[]; onAlertChannel: (type: AlertChannelType) => void }) {
  return (
    <Section title="Chat" icon={<MessageSquare />}>
      {CHAT.map((c) => {
        const list = alertChannels.filter((x) => x.type === c.type);
        if (c.type === "slack") return <SlackCard key="slack" ws={ws} alerts={list} />;
        return <BotCard key={c.type} ws={ws} type={c.type} name={c.name} blurb={c.m7} alerts={list} onAlertChannel={onAlertChannel} />;
      })}
    </Section>
  );
}
