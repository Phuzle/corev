import type { AlertChannelItem, AlertChannelType } from "@shared/governance";
import { Link } from "@tanstack/react-router";
import { BellRing, MessageSquare } from "lucide-react";
import { guessBrand } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { IntegrationCard, Section } from "./integration-parts";

// Integrations → Chat: the chat bots (commands and replies), one card per app. Alerts to
// chat go through alert channels (incoming webhooks), offered here too.
// Owned by M7's chat parts: Slack (slack-page.tsx) and the rest (chat-app-page.tsx).

const CHAT: { type: AlertChannelType; name: string; m7: string }[] = [
  { type: "slack", name: "Slack", m7: "@corev review in threads, live progress and a Post to PR button." },
  { type: "teams", name: "Microsoft Teams", m7: "The same commands and replies as Slack, through a Teams bot." },
  { type: "discord", name: "Discord", m7: "A gateway bot: no public URL needed." },
  { type: "googlechat", name: "Google Chat", m7: "Commands and replies in spaces, as a Chat app." },
  { type: "mattermost", name: "Mattermost", m7: "A bot account for self-hosted chat." },
];

export function ChatSection({ ws, alertChannels, onAlertChannel }: { ws: string; alertChannels: AlertChannelItem[]; onAlertChannel: (type: AlertChannelType) => void }) {
  return (
    <Section title="Chat" icon={<MessageSquare />}>
      {CHAT.map((c) => {
        const list = alertChannels.filter((x) => x.type === c.type);
        return (
          <IntegrationCard key={c.type} title={c.name} brand={guessBrand(c.type === "teams" ? "microsoft teams" : c.type)} icon={MessageSquare} detail={list.length ? `Alerts: ${list.length} ${list.length === 1 ? "channel" : "channels"}` : "Bot · alerts by incoming webhook"} status="later"
            footer={
              list.length ? (
                <Button variant="outline" size="sm" asChild>
                  <Link to="/w/$ws/alerts" params={{ ws }}>
                    <BellRing data-icon="inline-start" /> Alert settings
                  </Link>
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={() => onAlertChannel(c.type)}>
                  <BellRing data-icon="inline-start" /> Send alerts here
                </Button>
              )
            }
          >
            {c.m7} Alerts work now, through an incoming webhook.
          </IntegrationCard>
        );
      })}
    </Section>
  );
}
