// A person's own git accounts: what corev uses when they review, reply or resolve. Nobody else sees this page.
import { CircleCheck, Clock, History, LoaderCircle, type LucideIcon, Plug, TriangleAlert, Unplug } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { me } from "../act/data";
import { ConnectDialog } from "../act/review-as-you";
import { type HostId, hostMeta } from "../data";
import { HostTile, PageHeader } from "../kit";
import { LoadFailed, StateBar, useMockParam } from "../lib/states";

const states = [
  { value: "connected", label: "Connected" },
  { value: "none", label: "Not connected" },
  { value: "expired", label: "Needs a new sign-in" },
  { value: "loading", label: "Loading" },
  { value: "error", label: "Error" },
] as const;
type Link = "connected" | "none" | "expired";

const recent = [
  { text: "Approved acme/payments#482", when: "2 h ago" },
  { text: "Resolved a thread on acme/payments#482", when: "2 h ago" },
  { text: "Replied on acme/web#2236", when: "yesterday" },
];

export default function GitAccountsScreen() {
  const state = useMockParam(states);
  return (
    <div className="mx-auto max-w-2xl">
      <StateBar options={states} className="mb-6" />
      <PageHeader title="Your git accounts" description="Used only when you click. corev's agents never act as you." />
      {state === "loading" ? (
        <Card role="status" aria-label="Loading your git accounts" className="gap-0 py-0">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 border-b p-4 last:border-b-0">
              <Skeleton className="size-9 rounded-lg" />
              <Skeleton className="h-4 w-32" />
              <Skeleton className="ml-auto h-7 w-24" />
            </div>
          ))}
        </Card>
      ) : state === "error" ? (
        <LoadFailed title="Couldn't load your git accounts">The server didn't answer. Nothing has changed.</LoadFailed>
      ) : (
        <Accounts key={state} initial={state} />
      )}
    </div>
  );
}

function Accounts({ initial }: { initial: Link }) {
  const [link, setLink] = useState<Link>(initial);
  const [dialog, setDialog] = useState<"connect" | "disconnect" | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later: HostId[] = ["gitlab", "azure", "gitea", "bitbucket"];
  return (
    <div className="space-y-6">
      <Card className="gap-0 divide-y py-0">
        <Row host="github" title="GitHub" state={link === "connected" ? { icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400", text: `@${me.login}` } : link === "expired" ? { icon: TriangleAlert, tone: "text-amber-600 dark:text-amber-400", text: `@${me.login} has to sign in again` } : { text: "Not connected" }}>
          {link !== "connected" && (
            <Button size="sm" onClick={() => setDialog("connect")}>
              <Plug /> {link === "expired" ? "Sign in again" : "Connect"}
            </Button>
          )}
          {link !== "none" && (
            <Button size="sm" variant="outline" onClick={() => setDialog("disconnect")}>
              <Unplug /> Disconnect
            </Button>
          )}
        </Row>
        {later.map((h) => (
          <Row key={h} host={h} title={hostMeta[h].name} state={{ icon: Clock, text: "Not yet. Review there for now" }} />
        ))}
      </Card>

      {link !== "none" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <History className="size-4 text-muted-foreground" /> Done as you
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2.5 text-sm">
              {recent.map((r) => (
                <li key={r.text} className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 break-words">{r.text}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{r.when}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {dialog === "connect" && (
        <ConnectDialog
          open
          onOpenChange={() => setDialog(null)}
          onConnected={() => {
            setLink("connected");
            setDialog(null);
            toast.success(`Connected @${me.login}`);
          }}
        />
      )}
      <AlertDialog open={dialog === "disconnect"} onOpenChange={(o) => !o && !busy && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect @{me.login}?</AlertDialogTitle>
            <AlertDialogDescription>corev deletes its access and tells GitHub to cancel it. Reviews you already posted stay.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                setBusy(true);
                timer.current = setTimeout(() => {
                  setBusy(false);
                  setDialog(null);
                  setLink("none");
                  toast.success("Disconnected from GitHub");
                }, 800);
              }}
            >
              {busy ? <LoaderCircle className="animate-spin" /> : <Unplug />} Disconnect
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
