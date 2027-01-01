// A person's own git accounts: what corev uses when they review, reply or resolve. Nobody else sees this page.
import type { DoneAsYou, GitAccount } from "@shared/accounts";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { CircleCheck, Clock, History, LoaderCircle, type LucideIcon, Plug, RotateCw, Settings, TriangleAlert, Unplug } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { type HostId, hostMeta, HostTile, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "@/lib/can";
import { ago, api, shortRef, useWsMutation, wsPath } from "@/lib/client";
import { ConnectDialog, useAccountChanged, useGitAccounts } from "./connect";
import { WHY } from "./why";

const LATER: HostId[] = ["gitlab", "azure", "gitea", "bitbucket"];
const good = "text-emerald-600 dark:text-emerald-400";
const warn = "text-amber-600 dark:text-amber-400";
const doneText: Record<DoneAsYou["what"], string> = {
  approved: "Approved",
  changes: "Requested changes on",
  commented: "Commented on",
  replied: "Replied on",
  resolved: "Resolved a thread on",
  reopened: "Reopened a thread on",
  posted: "Posted corev's review on",
};

export default function GitAccountsPage() {
  const { ws } = useParams({ from: "/w/$ws" });
  const search = useSearch({ from: "/w/$ws/git-accounts" });
  const navigate = useNavigate();
  const q = useGitAccounts(ws);
  const account = q.data?.accounts.find((a) => a.host === "github");
  const clear = () => void navigate({ to: "/w/$ws/git-accounts", params: { ws }, search: {}, replace: true });
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Your git accounts" description="Used only when you click. corev's agents never act as you." />
      {/* What the address says about success is only believed when the account is really there. */}
      {search.github === "connected" && account?.state === "connected" && (
        <Alert className="mb-6">
          <CircleCheck className={good} />
          <AlertTitle>Connected @{account.login}</AlertTitle>
          <AlertDescription>You can close this tab and go on where you were.</AlertDescription>
        </Alert>
      )}
      {search.github === "failed" && account?.state !== "connected" && (
        <Alert variant="destructive" className="mb-6">
          <TriangleAlert />
          <AlertTitle>Your account wasn't connected</AlertTitle>
          <AlertDescription className="break-words">{WHY[search.why ?? "again"]}</AlertDescription>
        </Alert>
      )}
      {q.isPending ? (
        <Card role="status" aria-label="Loading your git accounts" className="gap-0 py-0">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 border-b p-4 last:border-b-0">
              <Skeleton className="size-9 rounded-lg" />
              <Skeleton className="h-4 w-32" />
              <Skeleton className="ml-auto h-7 w-24" />
            </div>
          ))}
        </Card>
      ) : !q.data || !account ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Couldn't load your git accounts</AlertTitle>
          <AlertDescription>
            <p>{q.error?.message}</p>
            <Button size="sm" variant="outline" className="mt-3 text-foreground" disabled={q.isFetching} onClick={() => void q.refetch()}>
              <RotateCw className={cn(q.isFetching && "animate-spin")} /> Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <Accounts ws={ws} account={account} recent={q.data.recent} onChange={clear} />
      )}
    </div>
  );
}

function stateOf(a: GitAccount): { icon?: LucideIcon; tone?: string; text: string } {
  switch (a.state) {
    case "connected":
      return { icon: CircleCheck, tone: good, text: `@${a.login}` };
    case "expired":
      return { icon: TriangleAlert, tone: warn, text: `@${a.login} has to sign in again` };
    case "none":
      return { text: "Not connected" };
    case "no_app":
      return { text: "Needs corev's own GitHub App, which an admin sets up" };
    case "old_app":
      return { icon: TriangleAlert, tone: warn, text: "corev's GitHub App is too old for this. An admin has to create a new one" };
  }
}

function Accounts({ ws, account, recent, onChange }: { ws: string; account: GitAccount; recent: DoneAsYou[]; onChange: () => void }) {
  const can = useCan(ws);
  const [dialog, setDialog] = useState<"connect" | "disconnect" | null>(null);
  const changed = useAccountChanged(ws);
  const drop = useWsMutation(ws, () => api(wsPath(ws, "/me/git-accounts/github"), { method: "DELETE" }), {
    success: "Disconnected from GitHub",
    onSuccess: async () => {
      await changed();
      setDialog(null);
      onChange();
    },
  });
  const linked = account.state === "connected" || account.state === "expired";
  const needsApp = account.state === "no_app" || account.state === "old_app";
  return (
    <div className="space-y-6">
      <Card className="gap-0 divide-y py-0">
        <Row host="github" title={account.host_name === "github.com" ? "GitHub" : `GitHub (${account.host_name})`} state={stateOf(account)}>
          {(account.state === "none" || account.state === "expired") && can("review.act") && (
            <Button size="sm" onClick={() => setDialog("connect")}>
              <Plug /> {account.state === "expired" ? "Sign in again" : "Connect"}
            </Button>
          )}
          {needsApp && can("connectors.manage") && (
            <Button size="sm" variant="outline" asChild>
              <Link to="/w/$ws/git-hosts" params={{ ws }}>
                <Settings /> Git hosts
              </Link>
            </Button>
          )}
          {linked && (
            <Button size="sm" variant="outline" onClick={() => setDialog("disconnect")}>
              <Unplug /> Disconnect
            </Button>
          )}
        </Row>
        {LATER.map((h) => (
          <Row key={h} host={h} title={hostMeta[h].name} state={{ icon: Clock, text: "Not yet. Review there for now" }} />
        ))}
      </Card>

      {recent.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <History className="size-4 text-muted-foreground" /> Done as you
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2.5 text-sm">
              {recent.map((r) => (
                <li key={`${r.at} ${r.what}`} className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 break-words">
                    {doneText[r.what]} {shortRef(r.ref)}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{ago(r.at)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {dialog === "connect" && (
        <ConnectDialog
          ws={ws}
          onClose={() => setDialog(null)}
          onConnected={(login) => {
            setDialog(null);
            onChange();
            toast.success(`Connected @${login}`);
          }}
        />
      )}
      <AlertDialog open={dialog === "disconnect"} onOpenChange={(o) => !o && !drop.isPending && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect @{account.login}?</AlertDialogTitle>
            <AlertDialogDescription>corev deletes its access and tells GitHub to cancel it. Reviews you already posted stay.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={drop.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={drop.isPending}
              onClick={(e) => {
                e.preventDefault();
                drop.mutate();
              }}
            >
              {drop.isPending ? <LoaderCircle className="animate-spin" /> : <Unplug />} Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Row({ host, title, state, children }: { host: HostId; title: string; state: { icon?: LucideIcon; tone?: string; text: string }; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3 p-4">
      <HostTile host={host} />
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-sm font-medium">{title}</p>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {state.icon && <state.icon className={cn("size-3.5 shrink-0", state.tone)} />} {state.text}
        </p>
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}
