import type { IntegrationKind } from "@shared/integrations";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowRight, CheckCircle2, Clock, Link2, Link2Off, MessageSquare, ShieldAlert, TriangleAlert, UserRound } from "lucide-react";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { type ApiError, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";

// Opened from the one-time link a chat bot sends after `@corev link`: connects that chat
// account to the signed-in member, who must confirm. Anyone using that chat account then
// acts as this member in the bot, so the page says so plainly before the click.

interface LinkInfo {
  provider: IntegrationKind;
  app: string;
  account: string;
  user_id: string;
  team: string | null;
  state: "ready" | "used" | "expired";
  expires_at: number;
  linked: "you" | "someone_else" | null;
  you: { name: string; email: string | null };
}

const brandOf = (p: string) => guessBrand(p === "teams" ? "microsoft teams" : p === "googlechat" ? "google chat" : p);

export default function Page() {
  const { ws, token } = useParams({ from: "/w/$ws/link/chat/$token" });
  const info = useWsQuery<LinkInfo>(ws, `/chat/links/${encodeURIComponent(token)}`, { key: ["chat", "link", token], retry: false });
  const confirm = useWsMutation(ws, () => api<{ ok: boolean }>(wsPath(ws, `/chat/links/${encodeURIComponent(token)}`), { body: {} }), { invalidate: [["chat", "link", token]], success: "Account linked" });

  const i = info.data;
  const err = info.error as ApiError | null;
  return (
    <>
      <PageHeader title="Link your chat account" description="Connect the chat account that asked for this link to your corev account, so the bot knows who you are." />
      <div className="max-w-xl">
        {err ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">{err.status === 404 ? <Link2Off /> : <TriangleAlert />}</EmptyMedia>
              <EmptyTitle>{err.status === 404 ? "This link doesn't work" : "Couldn't open this link"}</EmptyTitle>
              <EmptyDescription>{err.message}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <p className="text-xs text-muted-foreground">
                Say <code className="font-mono">@corev link</code> to the bot for a new one. Links work once, for 15 minutes, and only for members of this organization.
              </p>
            </EmptyContent>
          </Empty>
        ) : !i ? (
          <Skeleton className="h-64 rounded-xl" />
        ) : confirm.isSuccess || (i.state === "used" && i.linked === "you") ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CheckCircle2 className="text-emerald-600 dark:text-emerald-400" />
              </EmptyMedia>
              <EmptyTitle>Linked</EmptyTitle>
              <EmptyDescription>
                {i.app} account <strong>{i.account}</strong> now acts as you in the corev bot. Go back to {i.app} and try <code className="font-mono">@corev status</code>.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" size="sm" asChild>
                <Link to="/w/$ws" params={{ ws }}>
                  <ArrowRight data-icon="inline-start" /> Go to corev
                </Link>
              </Button>
            </EmptyContent>
          </Empty>
        ) : i.state !== "ready" ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">{i.state === "expired" ? <Clock /> : <Link2Off />}</EmptyMedia>
              <EmptyTitle>{i.state === "expired" ? "This link has expired" : "This link was already used"}</EmptyTitle>
              <EmptyDescription>
                Say <code className="font-mono">@corev link</code> in {i.app} for a new one.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BrandIcon brand={brandOf(i.provider)} fallback={MessageSquare} className="size-5" /> {i.app} account
              </CardTitle>
              <CardDescription>Check that this is your own account before you link it.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <MessageSquare className="size-4" /> {i.app}
                </dt>
                <dd className="min-w-0 truncate">
                  <strong>{i.account}</strong> <span className="font-mono text-xs text-muted-foreground">{i.user_id}</span>
                  {i.team && <span className="font-mono text-xs text-muted-foreground"> · {i.team}</span>}
                </dd>
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <UserRound className="size-4" /> corev
                </dt>
                <dd className="min-w-0 truncate">
                  <strong>{i.you.name}</strong> {i.you.email && <span className="text-muted-foreground">{i.you.email}</span>}
                </dd>
              </dl>
              {i.linked === "someone_else" ? (
                <Alert variant="destructive">
                  <TriangleAlert />
                  <AlertTitle>Linked to someone else</AlertTitle>
                  <AlertDescription>This {i.app} account already acts as another corev member. They (or an admin) must unlink it first.</AlertDescription>
                </Alert>
              ) : (
                <Alert>
                  <ShieldAlert />
                  <AlertTitle>Anyone using this {i.app} account will act as you</AlertTitle>
                  <AlertDescription>They could start reviews and post them with your permissions. Only link an account you use yourself; if someone sent you this link, don't.</AlertDescription>
                </Alert>
              )}
              {confirm.error && (
                <Alert variant="destructive">
                  <TriangleAlert />
                  <AlertDescription>{confirm.error.message}</AlertDescription>
                </Alert>
              )}
            </CardContent>
            <CardFooter className="gap-2">
              <Button disabled={i.linked === "someone_else" || confirm.isPending} onClick={() => confirm.mutate()}>
                {confirm.isPending ? <Spinner data-icon="inline-start" /> : <Link2 data-icon="inline-start" />} Link to my account
              </Button>
              <span className="text-xs text-muted-foreground">Works once; expires {new Date(i.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.</span>
            </CardFooter>
          </Card>
        )}
      </div>
    </>
  );
}
