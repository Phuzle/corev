// Making GitHub hold back a merge until corev's approval rules are met. Shows every change before writing it.
import { Ban, CircleCheck, CircleDashed, CirclePlus, Clock, ExternalLink, LoaderCircle, Lock, type LucideIcon, Power, RefreshCw, Search, SearchX, ShieldCheck, ShieldOff, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { BrandIcon } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useSelection } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { type Enforced, enforced, type EnforcedRepo } from "../../act/data";
import { Code, HostIcon, PageHeader } from "../../kit";
import { useNav } from "../../lib/nav";
import { Hint, LoadFailed, NoAccess, StateBar, useMockParam } from "../../lib/states";

const states = [
  { value: "normal", label: "Normal" },
  { value: "preview", label: "Before writing" },
  { value: "off", label: "Turned off" },
  { value: "loading", label: "Loading" },
  { value: "error", label: "Error" },
  { value: "noaccess", label: "No permission" },
] as const;

const meta: Record<Enforced, { label: string; icon: LucideIcon; tone: string; rank: number }> = {
  changed: { label: "Changed on GitHub", icon: TriangleAlert, tone: "text-amber-600 dark:text-amber-400", rank: 0 },
  permission: { label: "Needs permission", icon: Lock, tone: "text-amber-600 dark:text-amber-400", rank: 1 },
  off: { label: "Not enforced", icon: CircleDashed, tone: "text-muted-foreground", rank: 2 },
  on: { label: "Enforced", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400", rank: 3 },
  unsupported: { label: "Not yet", icon: Clock, tone: "text-muted-foreground", rank: 4 },
};

export default function ApprovalEnforceScreen() {
  const state = useMockParam(states);
  const [on, setOn] = useState(false);
  return (
    <>
      <StateBar options={states} className="mb-6" />
      {state === "noaccess" ? (
        <NoAccess title="You can't change rules on GitHub" need="policy.manage" />
      ) : (
        <>
          <PageHeader title="Enforce on GitHub" description="GitHub holds back the merge until corev's approval rules are met." />
          {state === "loading" ? (
            <Card role="status" aria-label="Reading the rules on GitHub" className="gap-0 py-0">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-center gap-3 border-b p-4 last:border-b-0">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="ml-auto h-4 w-24" />
                </div>
              ))}
            </Card>
          ) : state === "error" ? (
            <LoadFailed title="Couldn't read the rules on GitHub">GitHub didn't answer. Nothing was changed there.</LoadFailed>
          ) : state === "off" && !on ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ShieldOff />
                </EmptyMedia>
                <EmptyTitle>corev can't change GitHub's rules yet</EmptyTitle>
                <EmptyDescription>It needs the Administration permission, which an owner of the GitHub org accepts. Until then your rules show on pull requests but don't stop a merge.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  onClick={() => {
                    setOn(true);
                    toast.info("Opens the app's permissions on GitHub");
                  }}
                >
                  <BrandIcon brand="github" tone="mono" /> Ask for it on GitHub <ExternalLink data-icon="inline-end" />
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <Repos key={state} startWith={state === "preview" ? ["acme/web"] : undefined} />
          )}
        </>
      )}
    </>
  );
}

function Repos({ startWith }: { startWith?: string[] }) {
  const { go, screen, params } = useNav();
  const [repos, setRepos] = useState(enforced);
  const [q, setQ] = useState("");
  const [view, setView] = useViewMode("approval-enforce", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "state", dir: "asc" });
  const [writing, setWriting] = useState<string[] | null>(startWith ?? null);
  const [removing, setRemoving] = useState<string[] | null>(null);
  const stateF = listParam(params, "enforced");
  const text = q.trim().toLowerCase();
  const shown = repos.filter((r) => (!stateF.length || stateF.includes(r.state)) && (!text || r.name.toLowerCase().includes(text)));
  const sel = useSelection(shown.map((r) => r.name));
  const picked = shown.filter((r) => sel.selected.has(r.name));
  const canWrite = picked.filter((r) => r.state === "off" || r.state === "changed").map((r) => r.name);
  const canRemove = picked.filter((r) => r.state === "on" || r.state === "changed").map((r) => r.name);

  const n = countBy(repos, (r) => r.state);
  const opts: FilterOption[] = (Object.keys(meta) as Enforced[]).map((s) => {
    const M = meta[s];
    return { value: s, label: M.label, icon: <M.icon />, count: n.get(s) ?? 0 };
  });
  const status = (r: EnforcedRepo) => {
    const M = meta[r.state];
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <M.icon className={cn("size-4", M.tone)} /> {M.label}
      </span>
    );
  };
  const name = (r: EnforcedRepo) => (
    <div className="min-w-0">
      <p className="flex min-w-0 items-center gap-2 font-medium">
        <HostIcon host={r.host} /> <span className="truncate">{r.name}</span>
      </p>
      {r.note && <p className="text-xs text-pretty whitespace-normal text-muted-foreground">{r.note}</p>}
      {view === "table" && <div className="pt-1 text-xs @xl:hidden">{status(r)}</div>}
    </div>
  );
  const action = (r: EnforcedRepo): ReactNode => {
    if (r.state === "off")
      return (
        <Button size="sm" variant="outline" onClick={() => setWriting([r.name])}>
          <ShieldCheck /> Enforce
        </Button>
      );
    if (r.state === "changed")
      return (
        <Button size="sm" variant="outline" onClick={() => setWriting([r.name])}>
          <RefreshCw /> Put back
        </Button>
      );
    if (r.state === "on")
      return (
        <Button size="sm" variant="ghost" onClick={() => setRemoving([r.name])}>
          <Ban /> Stop
        </Button>
      );
    if (r.state === "permission")
      return (
        <Button size="sm" variant="outline" onClick={() => toast.info("Opens the app's permissions on GitHub")}>
          <ExternalLink /> Open GitHub
        </Button>
      );
    return null;
  };
  const columns: Column<EnforcedRepo>[] = [
    { id: "name", header: "Repository", sortValue: (r) => r.name, className: "w-full max-w-0", cell: name },
    { id: "rules", header: "Rules", hideBelow: "@2xl", align: "right", sortValue: (r) => r.rules.length, className: "tabular-nums", cell: (r) => r.rules.length },
    { id: "state", header: "On GitHub", hideBelow: "@xl", sortValue: (r) => meta[r.state].rank, cell: status },
    { id: "action", header: <span className="sr-only">Action</span>, align: "right", cell: action },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput type="search" placeholder="Search repositories" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search repositories" />
        </InputGroup>
        <MultiSelectFilter label="On GitHub" icon={ShieldCheck} options={opts} value={stateF} onChange={(v) => go(screen, { ...params, enforced: joinParam(v) })} />
        <div className="flex items-center gap-2 sm:ml-auto">
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {!shown.length ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX />
            </EmptyMedia>
            <EmptyTitle>No repositories match</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : view === "table" ? (
        <DataTable label="Repositories" rows={shown} columns={columns} rowId={(r) => r.name} sort={sort} onSortChange={setSort} selected={sel.selected} onSelectedChange={sel.setSelected} />
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((r) => (
            <Card key={r.name}>
              <CardHeader>
                <div className="flex min-w-0 items-start gap-3">
                  <CardCheck checked={sel.selected.has(r.name)} onChange={(on) => sel.toggle(r.name, on)} label={r.name} className="mt-0.5" />
                  {name(r)}
                </div>
              </CardHeader>
              <CardContent className="mt-auto flex min-h-8 items-center justify-between gap-2 text-sm">
                {status(r)} {action(r)}
              </CardContent>
            </Card>
          ))}
        </CardGrid>
      )}

      {picked.length > 0 && (
        <BulkBar count={picked.length} onClear={sel.clear}>
          <Button size="sm" variant="outline" disabled={!canWrite.length} onClick={() => setWriting(canWrite)}>
            <ShieldCheck /> Enforce {canWrite.length > 0 && canWrite.length}
          </Button>
          <Button size="sm" variant="outline" disabled={!canRemove.length} onClick={() => setRemoving(canRemove)}>
            <Ban /> Stop {canRemove.length > 0 && canRemove.length}
          </Button>
        </BulkBar>
      )}

      {writing && (
        <WriteDialog
          repos={repos.filter((r) => writing.includes(r.name))}
          onClose={() => setWriting(null)}
          onDone={() => {
            setRepos((all) => all.map((r) => (writing.includes(r.name) ? { ...r, state: "on", note: undefined } : r)));
            setWriting(null);
            sel.clear();
            toast.success(writing.length === 1 ? `GitHub now enforces the rules on ${writing[0]}` : `GitHub now enforces the rules on ${writing.length} repositories`);
          }}
        />
      )}
      <ConfirmBulk
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing?.length === 1 ? `Stop enforcing on ${removing[0]}?` : `Stop enforcing on ${removing?.length ?? 0} repositories?`}
        confirm="Stop"
        onConfirm={() => {
          setRepos((all) => all.map((r) => (removing?.includes(r.name) ? { ...r, state: "off", note: undefined } : r)));
          setRemoving(null);
          sel.clear();
          toast.success("corev's ruleset was removed from GitHub");
        }}
      >
        corev deletes its own ruleset there. Pull requests can then merge without these approvals. Your other rules stay.
      </ConfirmBulk>
    </div>
  );
}

/** What corev would write, before it writes it. */
function WriteDialog({ repos, onClose, onDone }: { repos: EnforcedRepo[]; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const back = repos.every((r) => r.state === "changed");
  const others = repos.reduce((a, r) => a + r.others, 0);
  const lines: { icon: LucideIcon; text: ReactNode }[] = [
    back ? { icon: Power, text: <>Turn the ruleset <Code>corev approvals</Code> back on</> } : { icon: CirclePlus, text: <>Add a ruleset called <Code>corev approvals</Code></> },
    { icon: CirclePlus, text: <>Require the check <Code>corev/approvals</Code> before merging into <Code>main</Code></> },
  ];
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{repos.length === 1 ? `Change the rules of ${repos[0]!.name}?` : `Change the rules of ${repos.length} repositories?`}</DialogTitle>
          <DialogDescription>corev will make these changes on GitHub.</DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-lg border text-sm">
          {lines.map((l, i) => (
            <li key={i} className="flex items-start gap-2.5 px-3 py-2.5">
              <l.icon className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="min-w-0">{l.text}</span>
            </li>
          ))}
          <li className="flex items-start gap-2.5 px-3 py-2.5 text-muted-foreground">
            <Lock className="mt-0.5 size-4 shrink-0" /> {others ? `${countOf(others, "other ruleset")} there ${others === 1 ? "stays as it is" : "stay as they are"}` : "Nothing else changes"}
          </li>
        </ul>
        <Alert>
          <TriangleAlert />
          <AlertTitle className="flex items-center gap-1">
            5 open pull requests will wait for approvals
            <Hint about="what happens when corev is down">If corev is down, its check can't turn green and merges wait. An admin can turn the ruleset off on GitHub.</Hint>
          </AlertTitle>
          <AlertDescription>They don't meet the rules yet.</AlertDescription>
        </Alert>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              timer.current = setTimeout(onDone, 1100);
            }}
          >
            {busy ? <LoaderCircle className="animate-spin" /> : <ShieldCheck />} {back ? "Put back" : "Enforce"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
