import { HOST_KINDS, type HostAccountsResponse, type HostAccountView, type HostCheck, type HostKindInfo, type V2HostKind } from "@shared/hosts";
import { Link } from "@tanstack/react-router";
import { FolderGit2, MoreHorizontal, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { HostTile } from "@/components/kit";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { HostAccountDialog } from "./host-account-dialog";
import { LoadError, StatusIcon, Tip } from "./parts";

// Connectors → Git hosts → More hosts: accounts on Gitea / Forgejo (Codeberg too),
// Bitbucket (Cloud and Data Center) and Azure DevOps (Services and Server).
// Several accounts per host are fine; each change uses the account for its host.

const BLURB: Record<V2HostKind, string> = {
  gitea: "Codeberg, Forgejo and Gitea servers. Posts one comment-only review.",
  bitbucket: "Cloud and Data Center. Posts inline comments and a summary.",
  azure: "Services and Server. Posts threads; never votes.",
};

const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};

function CheckLine({ check }: { check: HostCheck | null }) {
  if (!check)
    return (
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <StatusIcon status="untested" /> Not tested yet
      </div>
    );
  if (check.ok)
    return (
      <div className="flex min-w-0 items-center gap-2 text-xs" title={`Tested ${new Date(check.at).toLocaleString()}`}>
        <StatusIcon status="ok" />
        <span className="truncate">
          <span className="font-medium">Acts as {check.login ?? "?"}</span>
          {check.via && <span className="text-muted-foreground"> via {check.via}</span>}
        </span>
      </div>
    );
  return (
    <div className="flex min-w-0 items-start gap-2 text-xs">
      <StatusIcon status="error" />
      <span className="min-w-0">
        <span className="font-medium">Test failed</span> <span className="text-muted-foreground">· {ago(check.at)}</span>
        {check.error && <span className="mt-0.5 line-clamp-3 break-words text-muted-foreground">{check.error}</span>}
      </span>
    </div>
  );
}

function AccountRow({ ws, kind, a }: { ws: string; kind: HostKindInfo; a: HostAccountView }) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const name = a.label || a.host;
  const base = a.api_base?.replace(/^https?:\/\//, "").replace(/\/api\/v1\/?$/, "");
  const test =useWsMutation(ws, () => api<HostCheck>(wsPath(ws, `/hosts/${encodeURIComponent(a.id)}/test`), { method: "POST" }), {
    invalidate: [["hosts"]],
    onSuccess: (c) => (c.ok ? toast.success(`${name}: acts as ${c.login ?? "?"}`) : toast.error(`${name}: the test failed`, { description: c.error ?? undefined })),
  });
  const remove = useWsMutation(ws, () => api(wsPath(ws, `/hosts/${encodeURIComponent(a.id)}`), { method: "DELETE" }), {
    invalidate: [["hosts"], ["lists"]],
    success: `Removed ${name}`,
  });
  return (
    <li className="space-y-2 rounded-lg border p-3">
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{name}</div>
          <div className="truncate font-mono text-xs text-muted-foreground" title={a.api_base ? `${a.host} · ${a.api_base}` : a.host}>
            {a.label ? a.host : a.auth === "basic" ? a.username : "token"}
            {base && base !== a.host && ` · ${base}`}
          </div>
        </div>
        <Tip label="Test: ask the host who this account is">
          <Button variant="ghost" size="icon-sm" aria-label={`Test ${name}`} disabled={test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? <Spinner /> : <RefreshCw />}
          </Button>
        </Tip>
        <DropdownMenu>
          <Tip label="More actions">
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${name}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setEditing(true)}>
              <Pencil /> Edit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(true)}>
              <Trash2 /> Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <CheckLine check={a.checked} />
      {editing && <HostAccountDialog ws={ws} kind={kind} account={a} open={editing} onOpenChange={setEditing} />}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
            <AlertDialogDescription>corev erases the saved token and stops using this account. Links to {a.host} need another account to be reviewed. Comments already posted stay on the host.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

function HostKindCard({ ws, kind, accounts, loading }: { ws: string; kind: HostKindInfo; accounts: HostAccountView[]; loading: boolean }) {
  const [adding, setAdding] = useState(false);
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex min-w-0 items-center gap-3">
          <HostTile host={kind.kind} />
          <div className="min-w-0">
            <CardTitle className="truncate">{kind.name}</CardTitle>
            {accounts.length > 0 && <CardDescription>{accounts.length === 1 ? "1 account" : `${accounts.length} accounts`}</CardDescription>}
          </div>
        </div>
        {accounts.length > 0 && (
          <CardAction>
            <Tip label={`Add another ${kind.name} account`}>
              <Button variant="ghost" size="icon-sm" aria-label={`Add a ${kind.name} account`} onClick={() => setAdding(true)}>
                <Plus />
              </Button>
            </Tip>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {loading ? (
          <Skeleton className="h-16 w-full rounded-lg" />
        ) : accounts.length ? (
          <ul className="space-y-2" aria-label={`${kind.name} accounts`}>
            {accounts.map((a) => (
              <AccountRow key={a.id} ws={ws} kind={kind} a={a} />
            ))}
          </ul>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{BLURB[kind.kind]}</p>
            <Button variant="outline" size="sm" className="mt-auto w-fit" onClick={() => setAdding(true)}>
              <Plus data-icon="inline-start" /> Add account
            </Button>
          </>
        )}
      </CardContent>
      {adding && <HostAccountDialog ws={ws} kind={kind} open={adding} onOpenChange={setAdding} />}
    </Card>
  );
}

// ───────────────────────── section ─────────────────────────

/** Hosts beyond GitHub and GitLab, plus local git. */
export function MoreHosts({ ws }: { ws: string }) {
  const q = useWsQuery<HostAccountsResponse>(ws, "/hosts", { key: ["hosts"] });
  const kinds = q.data?.kinds ?? HOST_KINDS;
  const accounts = q.data?.accounts ?? [];
  return (
    <section className="space-y-3" aria-labelledby="more-hosts">
      <h2 id="more-hosts" className="text-sm font-medium text-muted-foreground">
        More hosts
      </h2>
      {q.isError && <LoadError what="the other git host accounts" error={q.error} retry={() => void q.refetch()} />}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kinds.map((k) => (
          <HostKindCard key={k.kind} ws={ws} kind={k} accounts={accounts.filter((a) => a.kind === k.kind)} loading={q.isPending} />
        ))}
        <Card size="sm">
          <CardHeader>
            <div className="flex min-w-0 items-center gap-3">
              <HostTile host="local" />
              <CardTitle className="min-w-0 truncate">Local git</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3">
            <p className="text-sm text-muted-foreground">Uncommitted work or a branch in any repo on this machine, from any host. Copy the review as Markdown.</p>
            <Button variant="outline" size="sm" className="mt-auto w-fit" asChild>
              <Link to="/w/$ws/repos" params={{ ws }}>
                <FolderGit2 data-icon="inline-start" /> Manage folders
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
