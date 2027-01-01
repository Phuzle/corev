// Making GitHub hold back a merge until corev's approval rules are met. Shows every change before writing it.
import type { EnforcedRepo, Enforced, EnforcePlan, EnforcePreview, EnforceResponse, EnforceResult } from "@shared/approvals";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Ban, CircleCheck, CircleDashed, CirclePlus, Clock, ExternalLink, LoaderCircle, Lock, type LucideIcon, Plug, RefreshCw, Search, SearchX, ShieldCheck, ShieldOff, Trash2, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { BrandIcon } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Code, HostIcon, PageHeader } from "@/components/kit";
import { Hint } from "@/components/tips";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { api, qk, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { sentence } from "@/lib/utils";
import { useCan, useWs } from "../org/lib";
import { LoadFailed, NoAccess, RowsLoading } from "./states";

const warn = "text-amber-600 dark:text-amber-400";
const meta: Record<Enforced, { label: string; icon: LucideIcon; tone: string; rank: number }> = {
  changed: { label: "Out of step", icon: TriangleAlert, tone: warn, rank: 0 },
  permission: { label: "Needs permission", icon: Lock, tone: warn, rank: 1 },
  off: { label: "Not enforced", icon: CircleDashed, tone: "text-muted-foreground", rank: 2 },
  on: { label: "Enforced", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400", rank: 3 },
  unsupported: { label: "Not yet", icon: Clock, tone: "text-muted-foreground", rank: 4 },
};

export default function ApprovalEnforcePage() {
  const ws = useWs();
  const can = useCan(ws, "approvals.manage");
  const q = useWsQuery<EnforceResponse>(ws, "/approvals/enforce", { key: ["approvals", "enforce"], enabled: can === true, staleTime: 30_000 });
  return (
    <>
      <PageHeader title="Enforce on GitHub" description="GitHub holds back the merge until corev's approval rules are met." />
      {can === false ? (
        <NoAccess title="You can't change rules on GitHub" need="approvals.manage" />
      ) : q.data ? (
        <Content ws={ws} data={q.data} />
      ) : q.isPending ? (
        <RowsLoading label="Reading the rules on GitHub" />
      ) : (
        <LoadFailed title="Couldn't read the rules on GitHub" busy={q.isFetching} onRetry={() => void q.refetch()}>
          {sentence(q.error?.message ?? "It didn't answer")} Nothing was changed there.
        </LoadFailed>
      )}
    </>
  );
}

function Content({ ws, data }: { ws: string; data: EnforceResponse }) {
  const connect = !!useCan(ws, "connectors.manage");
  if (data.app === "none")
    return (
      <Nothing icon={Plug} title="This needs corev's own GitHub App" text="corev uses the app to post its check and to ask GitHub to wait for it. Your rules show on pull requests without it, but don't stop a merge.">
        {connect && (
          <Button asChild>
            <Link to="/w/$ws/git-hosts" params={{ ws }}>
              <Plug /> Set up the GitHub App
            </Link>
          </Button>
        )}
      </Nothing>
    );
  if (data.app === "no_permission")
    return (
      <Nothing icon={ShieldOff} title="corev can't change GitHub's rules yet" text="Its app needs two permissions: Administration, and Commit statuses, both read and write. An owner on GitHub accepts them. Until then your rules show on pull requests but don't stop a merge.">
        {data.url && (
          <Button asChild>
            <a href={data.url} target="_blank" rel="noreferrer">
              <BrandIcon brand="github" tone="mono" /> Open the app on GitHub <ExternalLink data-icon="inline-end" />
            </a>
          </Button>
        )}
      </Nothing>
    );
  if (!data.repos.length)
    return (
      <Nothing icon={ShieldCheck} title="No repository has an approval rule" text="Add a rule first. Then the repositories it applies to show here.">
        <Button variant="outline" asChild>
          <Link to={"/w/$ws/approvals" as string} params={{ ws }}>
            Approval rules <ArrowRight data-icon="inline-end" />
          </Link>
        </Button>
      </Nothing>
    );
  return <Repos ws={ws} repos={data.repos} />;
}

function Nothing({ icon: Icon, title, text, children }: { icon: LucideIcon; title: string; text: string; children?: ReactNode }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
      {children && <EmptyContent>{children}</EmptyContent>}
    </Empty>
  );
}

const mayWrite = (r: EnforcedRepo) => r.rules.length > 0 && (r.state === "off" || r.state === "changed");
const mayStop = (r: EnforcedRepo) => r.state === "on" || r.state === "changed";

/** Says what failed of several; true when nothing did. */
function report(r: EnforceResult, repos: EnforcedRepo[]): boolean {
  for (const f of r.failed) toast.error(repos.find((x) => x.key === f.key)?.name ?? f.key, { description: f.why });
  return !r.failed.length;
}

function Repos({ ws, repos }: { ws: string; repos: EnforcedRepo[] }) {
  const [q, setQ] = useState("");
  const [view, setView] = useViewMode("approval-enforce", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "state", dir: "asc" });
  const [writing, setWriting] = useState<EnforcedRepo[] | null>(null);
  const [removing, setRemoving] = useState<EnforcedRepo[] | null>(null);
  /** corev lost its access there, so it can only forget them. */
  const [lost, setLost] = useState<string[] | null>(null);
  const [stateF, setStateF] = useUrlList("enforced");
  const clearUrl = useClearUrl();
  const text = q.trim().toLowerCase();
  const shown = repos.filter((r) => (!stateF.length || stateF.includes(r.state)) && (!text || r.name.toLowerCase().includes(text)));
  const sel = useSelection(shown.map((r) => r.key));
  const picked = shown.filter((r) => sel.selected.has(r.key));
  const canWrite = picked.filter(mayWrite);
  const canRemove = picked.filter(mayStop);

  const stop = useWsMutation(ws, ({ keys, forget }: { keys: string[]; forget: boolean }) => api<EnforceResult>(wsPath(ws, "/approvals/enforce/stop"), { body: { repos: keys, forget } }), {
    invalidate: [["approvals", "enforce"]],
    onSuccess: (r, { forget }) => {
      if (r.done.length) toast.success(forget ? "corev stopped enforcing there" : "corev's rulesets were removed from GitHub");
      const gone = r.failed.filter((f) => f.lost);
      if (gone.length) setLost(gone.map((f) => f.key));
      if (report({ ...r, failed: r.failed.filter((f) => !f.lost) }, repos) && !gone.length) sel.clear();
    },
  });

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
      {r.note && <p className="text-xs text-pretty break-words whitespace-normal text-muted-foreground">{r.note}</p>}
      {view === "table" && <div className="pt-1 text-xs @xl:hidden">{status(r)}</div>}
    </div>
  );
  const action = (r: EnforcedRepo): ReactNode => {
    if (mayWrite(r))
      return (
        <Button size="sm" variant="outline" disabled={stop.isPending} onClick={() => setWriting([r])} aria-label={`${r.state === "off" ? "Enforce" : "Put back"} on ${r.name}`}>
          {r.state === "off" ? <ShieldCheck /> : <RefreshCw />} {r.state === "off" ? "Enforce" : "Put back"}
        </Button>
      );
    if (mayStop(r))
      return (
        <Button size="sm" variant="ghost" disabled={stop.isPending} onClick={() => setRemoving([r])} aria-label={`Stop enforcing on ${r.name}`}>
          <Ban /> Stop
        </Button>
      );
    if (r.state === "permission" && r.url)
      return (
        <Button size="sm" variant="outline" asChild>
          <a href={r.url} target="_blank" rel="noreferrer" aria-label={`Open GitHub for ${r.name}`}>
            <ExternalLink /> Open GitHub
          </a>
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
        <MultiSelectFilter label="On GitHub" icon={ShieldCheck} options={opts} value={stateF} onChange={setStateF} />
        <div className="flex items-center gap-2 sm:ml-auto">
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {!shown.length ? (
        <Nothing icon={SearchX} title="No repositories match" text="Try another name or state.">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setQ("");
              clearUrl(["enforced"]);
            }}
          >
            Clear filters
          </Button>
        </Nothing>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Repositories" rows={shown} columns={columns} rowId={(r) => r.key} rowLabel={(r) => r.name} sort={sort} onSortChange={setSort} selected={sel.selected} onSelectedChange={sel.setSelected} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((r) => (
            <Card key={r.key}>
              <CardHeader>
                <div className="flex min-w-0 items-start gap-3">
                  <CardCheck checked={sel.selected.has(r.key)} onChange={(on) => sel.toggle(r.key, on)} label={r.name} className="mt-0.5" />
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
          <Button size="sm" variant="outline" disabled={!canWrite.length || stop.isPending} onClick={() => setWriting(canWrite)}>
            <ShieldCheck /> Enforce {canWrite.length > 0 && canWrite.length}
          </Button>
          <Button size="sm" variant="outline" disabled={!canRemove.length || stop.isPending} onClick={() => setRemoving(canRemove)}>
            <Ban /> Stop {canRemove.length > 0 && canRemove.length}
          </Button>
        </BulkBar>
      )}

      {writing && <WriteDialog ws={ws} repos={writing} onClose={() => setWriting(null)} onDone={sel.clear} />}
      <ConfirmBulk
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing?.length === 1 ? `Stop enforcing on ${removing[0]!.name}?` : `Stop enforcing on ${removing?.length ?? 0} repositories?`}
        confirm="Stop"
        onConfirm={() => {
          if (removing) stop.mutate({ keys: removing.map((r) => r.key), forget: false });
          setRemoving(null);
        }}
      >
        corev deletes its own ruleset there. Pull requests can then merge without these approvals. Your other rules stay.
      </ConfirmBulk>
      <ConfirmBulk
        open={!!lost}
        onOpenChange={(o) => !o && setLost(null)}
        title={lost?.length === 1 ? `corev can't reach ${repos.find((r) => r.key === lost[0])?.name ?? "this repository"}` : `corev can't reach ${lost?.length ?? 0} repositories`}
        confirm="Stop anyway"
        onConfirm={() => {
          if (lost) stop.mutate({ keys: lost, forget: true });
          setLost(null);
        }}
      >
        Its GitHub App can't change rules there any more, so corev can't delete its rulesets. If you stop anyway, delete the rulesets called "corev approvals" on GitHub too: while they are there, merges keep waiting for a check that corev no longer sets.
      </ConfirmBulk>
    </div>
  );
}

// ---------------------------------------------------------------- before writing

/** moved: the rules changed while the person was reading, so this is a new preview. */
type Writing = { at: "reading" } | { at: "failed"; why: string } | { at: "ready"; preview: EnforcePreview; moved: boolean } | { at: "writing"; preview: EnforcePreview };

/** What corev would write, before it writes it. */
function WriteDialog({ ws, repos, onClose, onDone }: { ws: string; repos: EnforcedRepo[]; onClose: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const keys = repos.map((r) => r.key);
  const [state, setState] = useState<Writing>({ at: "reading" });
  const [round, setRound] = useState({ n: 0, moved: false });
  const at = keys.join(" ");
  useEffect(() => {
    const ac = new AbortController();
    setState({ at: "reading" });
    api<EnforcePreview>(wsPath(ws, "/approvals/enforce/preview"), { body: { repos: at.split(" ") }, signal: ac.signal })
      .then((preview) => !ac.signal.aborted && setState({ at: "ready", preview, moved: round.moved }))
      .catch((e: Error) => !ac.signal.aborted && setState({ at: "failed", why: e.message }));
    return () => ac.abort();
  }, [ws, at, round]);

  const apply = async (preview: EnforcePreview) => {
    setState({ at: "writing", preview });
    try {
      const r = await api<EnforceResult>(wsPath(ws, "/approvals/enforce/apply"), { body: { repos: keys, hash: preview.hash } });
      if (r.done.length) toast.success(r.done.length === 1 ? `GitHub now enforces the rules on ${repos.find((x) => x.key === r.done[0])?.name}` : `GitHub now enforces the rules on ${r.done.length} repositories`);
      if (report(r, repos)) onDone();
      onClose();
    } catch (e) {
      if ((e as { status?: number }).status === 412) setRound((x) => ({ n: x.n + 1, moved: true }));
      else setState({ at: "failed", why: (e as Error).message });
    } finally {
      void qc.invalidateQueries({ queryKey: qk(ws, "approvals", "enforce") });
    }
  };

  const busy = state.at === "writing";
  const preview = state.at === "ready" || state.at === "writing" ? state.preview : null;
  const back = repos.every((r) => r.state === "changed");
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{repos.length === 1 ? `Change the rules of ${repos[0]!.name}?` : `Change the rules of ${repos.length} repositories?`}</DialogTitle>
          <DialogDescription>corev will make these changes on GitHub.</DialogDescription>
        </DialogHeader>
        {state.at === "reading" && (
          <div role="status" aria-label="Reading the rules on GitHub" className="space-y-3 rounded-lg border p-3">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        )}
        {state.at === "failed" && (
          <LoadFailed title="That didn't work" busy={false} onRetry={() => setRound((x) => ({ n: x.n + 1, moved: false }))}>
            {sentence(state.why)}
          </LoadFailed>
        )}
        {state.at === "ready" && state.moved && (
          <Alert>
            <TriangleAlert />
            <AlertTitle>The rules changed while you were reading</AlertTitle>
            <AlertDescription>Nothing was written. This is what corev would do now.</AlertDescription>
          </Alert>
        )}
        {preview && <Plan plans={preview.plans} />}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
          <Button disabled={!preview || busy} onClick={() => preview && void apply(preview)}>
            {busy ? <LoaderCircle className="animate-spin" /> : <ShieldCheck />} {back ? "Put back" : "Enforce"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const Branches = ({ of }: { of: string[] }) => of.map((b, i) => [i > 0 && ", ", <Code key={b}>{b}</Code>]);

function Plan({ plans }: { plans: EnforcePlan[] }) {
  const sum = (f: (p: EnforcePlan) => number) => plans.reduce((a, p) => a + f(p), 0);
  const [others, kept, waiting] = [sum((p) => p.others), sum((p) => p.kept), sum((p) => p.waiting)];
  const same = (a: EnforcePlan, b: EnforcePlan) => [a.branches, a.add, a.fix, a.drop].join("|") === [b.branches, b.add, b.fix, b.drop].join("|");
  const alike = plans.every((p) => same(p, plans[0]!));
  const lines: { icon: LucideIcon; quiet?: boolean; text: ReactNode }[] = [
    ...(alike ? plans.slice(0, 1) : plans).flatMap((p) => {
      const where = alike ? null : <>{p.name}: </>;
      return [
        ...(p.add.length ? [{ icon: CirclePlus, text: <>{where}{p.add.length === 1 ? "Add a ruleset for " : "Add a ruleset each for "}<Branches of={p.add} /></> }] : []),
        ...(p.fix.length ? [{ icon: RefreshCw, text: <>{where}Turn on and correct corev's {p.fix.length === 1 ? "ruleset" : "rulesets"} for <Branches of={p.fix} /></> }] : []),
        ...(p.drop.length ? [{ icon: Trash2, text: <>{where}Delete corev's {p.drop.length === 1 ? "ruleset" : "rulesets"} for <Branches of={p.drop} />, which no rule names any more</> }] : []),
        {
          icon: ShieldCheck,
          text: (
            <>
              {where}Merging into <Branches of={p.branches} /> needs {p.branches.length === 1 ? <>the check <Code>{`corev/approvals (${p.branches[0]})`}</Code></> : <>a check of its own for each, like <Code>{`corev/approvals (${p.branches[0]})`}</Code></>}
            </>
          ),
        },
      ];
    }),
    { icon: Ban, quiet: true, text: "Pushing straight to these branches, force pushing and deleting them stop working too" },
    ...(kept ? [{ icon: Lock, quiet: true, text: `${countOf(kept, "change")} other people made to corev's rulesets ${kept === 1 ? "stays" : "stay"}` }] : []),
    { icon: Lock, quiet: true, text: others ? `${countOf(others, "other ruleset")} there ${others === 1 ? "stays as it is" : "stay as they are"}` : "Nothing else changes" },
  ];
  return (
    <>
      <ul className="divide-y rounded-lg border text-sm">
        {lines.map((l, i) => (
          <li key={i} className={cn("flex items-start gap-2.5 px-3 py-2.5", l.quiet && "text-muted-foreground")}>
            <l.icon className={cn("mt-0.5 size-4 shrink-0", !l.quiet && "text-emerald-600 dark:text-emerald-400")} />
            <span className="min-w-0 break-words">{l.text}</span>
          </li>
        ))}
      </ul>
      <Alert>
        {waiting ? <TriangleAlert /> : <CircleCheck />}
        <AlertTitle className="flex items-center gap-1">
          {waiting ? `${countOf(waiting, "open pull request")} will wait for approvals` : "No open pull request has to wait"}
          <Hint about="what happens when corev is down">If corev is down, its check can't turn green and merges wait. An admin can turn the rulesets off on GitHub.</Hint>
        </AlertTitle>
        <AlertDescription>{waiting ? "They don't meet the rules yet." : "They all meet the rules."}</AlertDescription>
      </Alert>
    </>
  );
}
