import { HOST_KINDS, type HostAccountsResponse, type HostAccountView, type HostCheck, type HostKindInfo, type V2HostKind } from "@shared/hosts";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { CircleCheck, CircleDashed, CircleX, FilterX, FolderGit2, Layers, MoreHorizontal, Pencil, Plus, RefreshCw, Search, SearchX, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { HostIcon, HostTile } from "@/components/kit";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useCan } from "@/lib/can";
import { api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { HostAccountDialog } from "./host-account-dialog";
import { LoadError, StatusIcon, Tip } from "./parts";

// Connectors → Git hosts → More hosts: accounts on Gitea / Forgejo (Codeberg too),
// Bitbucket (Cloud and Data Center) and Azure DevOps (Services and Server).
// Several accounts per host are fine; each change uses the account for its host.
// The host tiles stay cards (one per host, to add an account); the accounts are a
// collection: cards or table, filters, and bulk Test / Remove.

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

type CheckState = "ok" | "failed" | "untested";
const checkOf = (a: HostAccountView): CheckState => (!a.checked ? "untested" : a.checked.ok ? "ok" : "failed");
const checkMeta: Record<CheckState, { label: string; icon: typeof CircleCheck; tone: string }> = {
  ok: { label: "Works", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" },
  failed: { label: "Test failed", icon: CircleX, tone: "text-destructive" },
  untested: { label: "Not tested yet", icon: CircleDashed, tone: "text-muted-foreground" },
};

const nameOf = (a: HostAccountView) => a.label || a.host;
const subOf = (a: HostAccountView) => {
  const base = a.api_base?.replace(/^https?:\/\//, "").replace(/\/api\/v1\/?$/, "");
  return `${a.label ? a.host : a.auth === "basic" ? a.username : "token"}${base && base !== a.host ? ` · ${base}` : ""}`;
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

interface Actions {
  test: (a: HostAccountView) => void;
  testing: (a: HostAccountView) => boolean;
  edit: (a: HostAccountView) => void;
  remove: (a: HostAccountView) => void;
}

function AccountActions({ a, act }: { a: HostAccountView; act: Actions }) {
  const name = nameOf(a);
  return (
    <div className="flex items-center justify-end gap-1">
      <Tip label="Test: ask the host who this account is">
        <Button variant="ghost" size="icon-sm" aria-label={`Test ${name}`} disabled={act.testing(a)} onClick={() => act.test(a)}>
          {act.testing(a) ? <Spinner /> : <RefreshCw />}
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
          <DropdownMenuItem onSelect={() => act.edit(a)}>
            <Pencil /> Edit
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => act.remove(a)}>
            <Trash2 /> Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function AccountCard({ a, kind, act, selected, onSelect }: { a: HostAccountView; kind: string; act: Actions; selected: boolean; onSelect: (v: boolean) => void }) {
  return (
    <Card size="sm" className={cn("transition-colors", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader>
        <div className="flex min-w-0 items-center gap-2.5">
          <CardCheck checked={selected} onChange={onSelect} label={nameOf(a)} />
          <HostTile host={a.kind} size="sm" />
          <div className="min-w-0">
            <CardTitle className="truncate">{nameOf(a)}</CardTitle>
            <CardDescription className="truncate font-mono text-xs" title={a.api_base ? `${a.host} · ${a.api_base}` : a.host}>
              {subOf(a)}
            </CardDescription>
          </div>
        </div>
        <CardAction>
          <AccountActions a={a} act={act} />
        </CardAction>
      </CardHeader>
      <CardContent>
        <CheckLine check={a.checked} />
      </CardContent>
      <CardFooter className="text-xs text-muted-foreground">{kind}</CardFooter>
    </Card>
  );
}

function HostKindCard({ kind, count, loading, onAdd }: { kind: HostKindInfo; count: number; loading: boolean; onAdd: () => void }) {
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex min-w-0 items-center gap-3">
          <HostTile host={kind.kind} />
          <div className="min-w-0">
            <CardTitle className="truncate">{kind.name}</CardTitle>
            <CardDescription>{loading ? <Skeleton className="h-3 w-16" /> : count ? countOf(count, "account") : "No account yet"}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="text-sm text-muted-foreground">{BLURB[kind.kind]}</p>
        <Button variant="outline" size="sm" className="mt-auto w-fit" onClick={onAdd}>
          <Plus data-icon="inline-start" /> {count ? "Add another" : "Add account"}
        </Button>
      </CardContent>
    </Card>
  );
}

// ───────────────────────── section ─────────────────────────

/** Hosts beyond GitHub and GitLab, plus local git. */
export function MoreHosts({ ws }: { ws: string }) {
  const q = useWsQuery<HostAccountsResponse>(ws, "/hosts", { key: ["hosts"] });
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const kinds = q.data?.kinds ?? HOST_KINDS;
  const accounts = q.data?.accounts ?? [];
  const kindOf = (k: V2HostKind) => kinds.find((x) => x.kind === k);
  const [adding, setAdding] = useState<HostKindInfo | null>(null);
  const [editing, setEditing] = useState<HostAccountView | null>(null);
  const [removing, setRemoving] = useState<HostAccountView | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [query, setQuery] = useState("");
  const [hosts, setHosts] = useUrlList("host");
  const [checks, setChecks] = useUrlList("check");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("host-accounts", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });

  const test = useWsMutation(ws, (a: HostAccountView) => api<HostCheck>(wsPath(ws, `/hosts/${encodeURIComponent(a.id)}/test`), { method: "POST" }), {
    invalidate: [["hosts"]],
    onSuccess: (c, a) => (c.ok ? toast.success(`${nameOf(a)}: acts as ${c.login ?? "?"}`) : toast.error(`${nameOf(a)}: the test failed`, { description: c.error ?? undefined })),
  });
  const remove = useWsMutation(ws, (a: HostAccountView) => api(wsPath(ws, `/hosts/${encodeURIComponent(a.id)}`), { method: "DELETE" }), {
    invalidate: [["hosts"], ["lists"]],
    success: (_, a) => `Removed ${nameOf(a)}`,
  });
  const act: Actions = {
    test: (a) => test.mutate(a),
    testing: (a) => test.isPending && test.variables?.id === a.id,
    edit: setEditing,
    remove: setRemoving,
  };

  const text = query.trim().toLowerCase();
  const shown = accounts.filter(
    (a) => (!hosts.length || hosts.includes(a.kind)) && (!checks.length || checks.includes(checkOf(a))) && [nameOf(a), a.host, a.api_base ?? "", a.username ?? "", a.checked?.login ?? ""].some((s) => s.toLowerCase().includes(text)),
  );
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((a) => a.id));
  const picked = shown.filter((a) => selected.has(a.id));
  const filtered = !!(text || hosts.length || checks.length);
  const resetFilters = () => {
    setQuery("");
    clearUrl(["host", "check"]);
  };
  const hostOpts: FilterOption[] = [...countBy(accounts, (a) => a.kind)].map(([k, n]) => ({ value: k, label: kindOf(k as V2HostKind)?.name ?? k, icon: <HostIcon host={k as V2HostKind} />, count: n }));
  const checkCount = countBy(accounts, checkOf);
  const checkOpts: FilterOption[] = (Object.keys(checkMeta) as CheckState[]).map((s) => {
    const M = checkMeta[s].icon;
    return { value: s, label: checkMeta[s].label, icon: <M className={checkMeta[s].tone} />, count: checkCount.get(s) ?? 0 };
  });

  // Bulk: one hosts.test or hosts.remove call per account.
  const testAll = () =>
    void bulk.run(
      picked,
      async (a) => {
        const c = await api<HostCheck>(wsPath(ws, `/hosts/${encodeURIComponent(a.id)}/test`), { method: "POST" });
        if (!c.ok) throw new Error(c.error ?? "the test failed");
      },
      { done: (n) => `${countOf(n, "account")} work`, invalidate: [["hosts"]], name: nameOf },
    );
  const removeAll = () =>
    void bulk
      .run(picked, (a) => api(wsPath(ws, `/hosts/${encodeURIComponent(a.id)}`), { method: "DELETE" }), { done: (n) => `Removed ${countOf(n, "account")}`, invalidate: [["hosts"], ["lists"]], name: nameOf })
      .then(() => (clear(), setConfirmRemove(false)));

  const columns: Column<HostAccountView>[] = [
    {
      id: "name",
      header: "Account",
      sortValue: nameOf,
      className: "w-full max-w-0",
      cell: (a) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <HostTile host={a.kind} size="sm" />
          <div className="min-w-0">
            <div className="truncate font-medium">{nameOf(a)}</div>
            <div className="truncate font-mono text-xs text-muted-foreground" title={a.api_base ? `${a.host} · ${a.api_base}` : a.host}>
              {subOf(a)}
            </div>
          </div>
        </div>
      ),
    },
    { id: "host", header: "Host", hideBelow: "@3xl", sortValue: (a) => kindOf(a.kind)?.name ?? a.kind, className: "text-muted-foreground", cell: (a) => kindOf(a.kind)?.name ?? a.kind },
    { id: "auth", header: "Auth", hideBelow: "@4xl", sortValue: (a) => a.auth, className: "text-muted-foreground", cell: (a) => (a.auth === "basic" ? "User name" : "Token") },
    { id: "check", header: "Last test", hideBelow: "@xl", sortValue: (a) => ["failed", "untested", "ok"].indexOf(checkOf(a)), className: "max-w-64", cell: (a) => <CheckLine check={a.checked} /> },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: (a) => <AccountActions a={a} act={act} /> },
  ];

  return (
    <section className="space-y-3" aria-labelledby="more-hosts">
      <h2 id="more-hosts" className="text-sm font-medium text-muted-foreground">
        More hosts
      </h2>
      {q.isError && <LoadError what="the other git host accounts" error={q.error} retry={() => void q.refetch()} />}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kinds.map((k) => (
          <HostKindCard key={k.kind} kind={k} count={accounts.filter((a) => a.kind === k.kind).length} loading={q.isPending} onAdd={() => setAdding(k)} />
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

      {accounts.length > 0 && (
        <div className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="h-8 w-full sm:w-64">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput placeholder="Search accounts" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search accounts" />
            </InputGroup>
            <MultiSelectFilter label="Host" icon={Layers} options={hostOpts} value={hosts} onChange={setHosts} />
            <MultiSelectFilter label="Last test" icon={CircleCheck} options={checkOpts} value={checks} onChange={setChecks} />
            {filtered && (
              <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
                Reset
              </Button>
            )}
            <div className="flex items-center gap-2 sm:ml-auto">
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {accounts.length}
              </span>
              {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
              <ViewToggle value={view} onChange={setView} />
            </div>
          </div>

          {shown.length === 0 ? (
            <Card>
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <SearchX />
                  </EmptyMedia>
                  <EmptyTitle>No accounts match</EmptyTitle>
                  <EmptyDescription>Try another name, host or test result.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="outline" size="sm" onClick={resetFilters}>
                    <FilterX data-icon="inline-start" /> Clear filters
                  </Button>
                </EmptyContent>
              </Empty>
            </Card>
          ) : view === "table" ? (
            <Card className="gap-0 py-0">
              <DataTable label="Git host accounts" rows={shown} columns={columns} rowId={(a) => a.id} rowLabel={nameOf} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
            </Card>
          ) : (
            <CardGrid>
              {sortRows(shown, columns, sort).map((a) => (
                <AccountCard key={a.id} a={a} kind={kindOf(a.kind)?.name ?? a.kind} act={act} selected={selected.has(a.id)} onSelect={(v) => toggle(a.id, v)} />
              ))}
            </CardGrid>
          )}
        </div>
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {can("connectors.manage") && (
          <>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={bulk.pending} onClick={testAll}>
              {bulk.pending ? <Spinner /> : <RefreshCw />} Test
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={bulk.pending} onClick={() => setConfirmRemove(true)}>
              <Trash2 /> Remove
            </Button>
          </>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmRemove} onOpenChange={setConfirmRemove} title={`Remove ${countOf(picked.length, "account")}?`} confirm="Remove" onConfirm={removeAll}>
        corev erases their saved tokens and stops using them. Links to those hosts need another account to be reviewed. Comments already posted stay on the host.
      </ConfirmBulk>

      {adding && <HostAccountDialog ws={ws} kind={adding} open onOpenChange={(o) => !o && setAdding(null)} />}
      {editing && kindOf(editing.kind) && <HostAccountDialog key={editing.id} ws={ws} kind={kindOf(editing.kind)!} account={editing} open onOpenChange={(o) => !o && setEditing(null)} />}
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing && nameOf(removing)}?</AlertDialogTitle>
            <AlertDialogDescription>corev erases the saved token and stops using this account. Links to {removing?.host} need another account to be reviewed. Comments already posted stay on the host.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && remove.mutate(removing)}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
