import type { AlertChannelItem, AlertChannelType, AlertTestResult, EmailSettings } from "@shared/governance";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowRight, Mail, Plus, Send, Settings2, SquareTerminal, Webhook } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { guessBrand } from "@/components/brand-icon";
import { PageHeader } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api, useWsQuery, wsPath } from "@/lib/client";
import { ChannelDialog } from "../governance/channels";
import { ChatSection } from "./chat-section";
import { CiCard } from "./ci-card";
import { IntegrationCard, Section, Tile } from "./integration-parts";
import { IssuesSection } from "./issues-section";
import { McpCard } from "./mcp-card";

// Integrations: email and outgoing webhooks here; chat bots, issue trackers, CI and
// corev's MCP server each in their own section file beside this one. Chat apps can
// also receive alerts through their incoming webhooks, set up as alert channels.

export default function Page() {
  const ws = useParams({ from: "/w/$ws" }).ws;
  const email = useWsQuery<EmailSettings>(ws, "/email", { key: ["email"] });
  const channels = useWsQuery<AlertChannelItem[]>(ws, "/alerts/channels", { key: ["alerts", "channels"] });
  const [hooksOpen, setHooksOpen] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; type: AlertChannelType; editing: AlertChannelItem | null }>({ open: false, type: "webhook", editing: null });
  const [testing, setTesting] = useState<string | null>(null);

  const hooks = (channels.data ?? []).filter((c) => c.type === "webhook");
  const failing = (list: AlertChannelItem[]) => list.some((c) => c.last && c.last.status !== "sent");

  const sendTest = async (c: AlertChannelItem) => {
    setTesting(c.id);
    try {
      const r = await api<AlertTestResult>(wsPath(ws, `/alerts/channels/${c.id}/test`), { body: {} });
      if (r.ok) toast.success(`Test sent to ${c.name}`, { description: r.response });
      else toast.error(`Test to ${c.name} failed`, { description: r.error });
    } catch (e) {
      toast.error(`Couldn't send a test to ${c.name}`, { description: (e as Error).message });
    } finally {
      setTesting(null);
      void channels.refetch();
    }
  };

  const e = email.data;
  return (
    <>
      <PageHeader title="Integrations" description="Email, outgoing webhooks, chat, issue trackers, CI and MCP. Secrets are stored encrypted for this workspace and never shown again." />

      <div className="space-y-8">
        <Section title="Email and webhooks" icon={<Mail />}>
          <IntegrationCard
            title="Email (SMTP)"
            icon={Mail}
            brand={e?.configured ? guessBrand(e.preset === "custom" ? null : e.preset) : undefined}
            detail={email.isLoading ? <Skeleton className="h-3 w-32" /> : e?.configured ? `${e.host}:${e.port} · ${e.security === "tls" ? "TLS" : e.security === "starttls" ? "STARTTLS" : "no TLS"}` : "Resend, Postmark, SES, Gmail and more"}
            status={email.isLoading ? "off" : e?.configured ? "on" : "off"}
            footer={
              <Button variant="outline" size="sm" asChild>
                <Link to="/w/$ws/integrations/email" params={{ ws }}>
                  {e?.configured ? <Settings2 data-icon="inline-start" /> : <Plus data-icon="inline-start" />} {e?.configured ? "Configure" : "Set up"}
                </Link>
              </Button>
            }
          >
            {email.error ? <span className="text-destructive">Couldn't load: {email.error.message}</span> : e?.configured ? `Alert emails go out from ${e.from}.` : "Send alert emails through any SMTP provider. Pick a preset and paste its key."}
          </IntegrationCard>

          <IntegrationCard
            title="Outgoing webhooks"
            icon={Webhook}
            detail={channels.isLoading ? <Skeleton className="h-3 w-24" /> : hooks.length ? `${hooks.length} ${hooks.length === 1 ? "endpoint" : "endpoints"} · signed JSON` : "Signed JSON to your endpoint"}
            status={hooks.length ? (failing(hooks) ? "warn" : "on") : "off"}
            footer={
              hooks.length ? (
                <Button variant="outline" size="sm" onClick={() => setHooksOpen(true)}>
                  <Settings2 data-icon="inline-start" /> Manage
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setDialog({ open: true, type: "webhook", editing: null })}>
                  <Plus data-icon="inline-start" /> Add endpoint
                </Button>
              )
            }
          >
            HMAC-signed, retried with backoff. Choose which events each endpoint gets in Alerts.
          </IntegrationCard>
        </Section>

        <ChatSection ws={ws} alertChannels={channels.data ?? []} onAlertChannel={(type) => setDialog({ open: true, type, editing: null })} />

        <IssuesSection ws={ws} />

        <Section title="CI and MCP" icon={<SquareTerminal />}>
          <CiCard ws={ws} />
          <McpCard ws={ws} />
        </Section>
      </div>

      <Sheet open={hooksOpen} onOpenChange={setHooksOpen}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          <SheetHeader className="border-b">
            <div className="flex min-w-0 items-center gap-3 pr-8">
              <Tile icon={Webhook} />
              <div className="min-w-0">
                <SheetTitle>Outgoing webhooks</SheetTitle>
                <SheetDescription>Signed with HMAC-SHA256 in X-Corev-Signature.</SheetDescription>
              </div>
            </div>
          </SheetHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {hooks.length === 0 ? (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Webhook />
                  </EmptyMedia>
                  <EmptyTitle>No endpoints</EmptyTitle>
                  <EmptyDescription>Add one to send signed JSON for the events you pick.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={() => setDialog({ open: true, type: "webhook", editing: null })}>
                    <Plus data-icon="inline-start" /> Add endpoint
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <ul className="divide-y rounded-lg border">
                {hooks.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{h.name}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {h.target} · {h.subscriptions} {h.subscriptions === 1 ? "subscription" : "subscriptions"}
                      </p>
                      {h.last?.error && h.last.status !== "sent" && <p className="truncate text-xs text-amber-700 dark:text-amber-400">{h.last.error}</p>}
                    </div>
                    <Button variant="outline" size="sm" onClick={() => sendTest(h)} disabled={testing === h.id}>
                      {testing === h.id ? <Spinner data-icon="inline-start" /> : <Send data-icon="inline-start" />} Test
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setDialog({ open: true, type: "webhook", editing: h })}>
                      <Settings2 data-icon="inline-start" /> Edit
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <SheetFooter className="flex-row flex-wrap justify-between border-t">
            <Button variant="link" className="h-auto px-0" asChild>
              <Link to="/w/$ws/alerts" params={{ ws }}>
                Events and delivery log in Alerts <ArrowRight data-icon="inline-end" />
              </Link>
            </Button>
            <Button onClick={() => setDialog({ open: true, type: "webhook", editing: null })}>
              <Plus data-icon="inline-start" /> Add endpoint
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ChannelDialog ws={ws} open={dialog.open} type={dialog.type} editing={dialog.editing} email={email.data} onOpenChange={(o) => setDialog((d) => ({ ...d, open: o }))} />
    </>
  );
}
