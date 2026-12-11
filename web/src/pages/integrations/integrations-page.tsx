import type { AlertChannelItem, AlertChannelType, AlertTestResult, EmailSettings } from "@shared/governance";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowRight, BellRing, CheckCircle2, CircleDashed, CircleDot, Clock, type LucideIcon, Mail, MessageSquare, Plus, Send, Settings2, SquareTerminal, TriangleAlert, Webhook } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, type BrandId, guessBrand } from "@/components/brand-icon";
import { PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api, useWsQuery, wsPath } from "@/lib/client";
import { ChannelDialog } from "../governance/channels";

// Integrations. Email and outgoing webhooks work now; chat bots, issue trackers,
// CI and corev's MCP server arrive in M7, so their cards say so and offer nothing
// to click that would pretend otherwise. Chat apps can already receive alerts
// through their incoming webhooks, set up as alert channels.

function Tile({ brand, icon }: { brand?: BrandId; icon?: LucideIcon }) {
  return (
    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
      <BrandIcon brand={brand} fallback={icon} className="size-5" />
    </span>
  );
}

function Status({ kind }: { kind: "on" | "off" | "warn" | "later" }) {
  if (kind === "on")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 /> Set up
      </Badge>
    );
  if (kind === "warn")
    return (
      <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
        <TriangleAlert /> Failing
      </Badge>
    );
  if (kind === "later")
    return (
      <Badge variant="outline" className="text-muted-foreground">
        <Clock /> Coming in M7
      </Badge>
    );
  return (
    <Badge variant="outline" className="text-muted-foreground">
      <CircleDashed /> Not set up
    </Badge>
  );
}

function IntegrationCard({ title, detail, brand, icon, status, children, footer }: { title: string; detail: ReactNode; brand?: BrandId; icon?: LucideIcon; status: "on" | "off" | "warn" | "later"; children: ReactNode; footer?: ReactNode }) {
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <Tile brand={brand} icon={icon} />
          <div className="min-w-0 space-y-0.5">
            <CardTitle className="truncate">{title}</CardTitle>
            <CardDescription className="truncate text-xs">{detail}</CardDescription>
          </div>
        </div>
        <CardAction>
          <Status kind={status} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex-1 text-muted-foreground">{children}</CardContent>
      {footer && <CardFooter className="flex-wrap gap-2">{footer}</CardFooter>}
    </Card>
  );
}

function Section({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3" aria-label={title}>
      <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground [&_svg]:size-4">
        {icon}
        {title}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

const CHAT: { type: AlertChannelType; name: string; m7: string }[] = [
  { type: "slack", name: "Slack", m7: "@corev review in threads, live progress and a Post to PR button." },
  { type: "teams", name: "Microsoft Teams", m7: "The same commands and replies as Slack, through a Teams bot." },
  { type: "discord", name: "Discord", m7: "A gateway bot: no public URL needed." },
  { type: "googlechat", name: "Google Chat", m7: "Commands and replies in spaces, as a Chat app." },
  { type: "mattermost", name: "Mattermost", m7: "A bot account for self-hosted chat." },
];

const TRACKERS: { name: string; detail: string; m7: string }[] = [
  { name: "Jira", detail: "Cloud and Data Center", m7: "Turn findings into tickets, by hand or with rules, linked back to the review." },
  { name: "Linear", detail: "OAuth app", m7: "Turn findings into issues in the right team." },
  { name: "GitHub Issues", detail: "Uses the GitHub git host", m7: "File issues in the reviewed repository." },
  { name: "GitLab Issues", detail: "Uses the GitLab git host", m7: "File issues in the reviewed project." },
];

export default function Page() {
  const ws = useParams({ from: "/w/$ws" }).ws;
  const email = useWsQuery<EmailSettings>(ws, "/email", { key: ["email"] });
  const channels = useWsQuery<AlertChannelItem[]>(ws, "/alerts/channels", { key: ["alerts", "channels"] });
  const [hooksOpen, setHooksOpen] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; type: AlertChannelType; editing: AlertChannelItem | null }>({ open: false, type: "webhook", editing: null });
  const [testing, setTesting] = useState<string | null>(null);

  const hooks = (channels.data ?? []).filter((c) => c.type === "webhook");
  const byType = (t: AlertChannelType) => (channels.data ?? []).filter((c) => c.type === t);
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

        <Section title="Chat" icon={<MessageSquare />}>
          {CHAT.map((c) => {
            const list = byType(c.type);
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
                    <Button variant="outline" size="sm" onClick={() => setDialog({ open: true, type: c.type, editing: null })}>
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

        <Section title="Issue trackers" icon={<CircleDot />}>
          {TRACKERS.map((t) => (
            <IntegrationCard key={t.name} title={t.name} brand={guessBrand(t.name)} icon={CircleDot} detail={t.detail} status="later">
              {t.m7}
            </IntegrationCard>
          ))}
        </Section>

        <Section title="CI and MCP" icon={<SquareTerminal />}>
          <IntegrationCard title="CI" icon={SquareTerminal} brand={guessBrand("github actions")} detail="GitHub Action · GitLab template · CLI" status="later">
            Run corev from a pipeline with an API token, and fail the build on critical findings.
          </IntegrationCard>
          <IntegrationCard title="corev MCP server" brand={guessBrand("mcp")} detail="review_pr · get_review · list_findings" status="later">
            Let Claude Code and other agents ask corev for reviews and read the findings.
          </IntegrationCard>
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
