// Pull requests: every PR in the repositories corev reads, with its next step. Filters,
// sorting and grouping live in the address, so a reload or a shared link opens the same list.
// Mockup: mockups/screens/prs.tsx.
import type { PrView } from "@shared/prs";
import { NEEDS_YOU_STEPS, NEXT_STEPS, WAITING_STEPS } from "@shared/prs";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  Bot,
  ChevronDown,
  CircleCheck,
  CircleDashed,
  CircleDot,
  ClipboardCopy,
  Clock,
  FolderGit2,
  FolderPlus,
  GitPullRequest,
  Layers,
  ListChecks,
  MessagesSquare,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  SearchX,
  Server,
  Tag,
  UserRound,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { HostIcon, PageHeader } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  checklist,
  ciMeta,
  copyText,
  gapsByHost,
  type GroupBy,
  hostName,
  inScope,
  joinList,
  LIST_FILTERS,
  type ListFilter,
  listOf,
  matches,
  nextMeta,
  plural,
  type PrsSearch,
  reviewMeta,
  STATES,
  stateLabel,
  STEP_SETS,
  usePrGroups,
  usePrList,
  useRefresh,
  useWs,
} from "./lib";
import { Disabled, Help, LoadError, PrCard, prColumns, PrProvider, RowsSkeleton, SourceErrors, usePrCtx } from "./parts";

const SORT_OPTIONS: { id: string; label: string; dir: "asc" | "desc" }[] = [
  { id: "next", label: "Needs attention", dir: "asc" },
  { id: "updated", label: "Last update", dir: "asc" },
  { id: "size", label: "Size", dir: "desc" },
  { id: "title", label: "Title", dir: "asc" },
];

const sortOf = (s: string | undefined): SortState | null => (s === "none" ? null : !s ? { id: "next", dir: "asc" } : s.startsWith("-") ? { id: s.slice(1), dir: "desc" } : { id: s, dir: "asc" });
const sortParam = (s: SortState | null) => (!s ? "none" : s.id === "next" && s.dir === "asc" ? undefined : `${s.dir === "desc" ? "-" : ""}${s.id}`);

function compare(a: string | number | null | undefined, b: string | number | null | undefined) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/** The cards keep the table's sort (same columns, nulls last). */
function sortRows(rows: PrView[], columns: Column<PrView>[], sort: SortState | null) {
  const get = sort && columns.find((c) => c.id === sort.id)?.sortValue;
  if (!get) return rows;
  const flip = sort.dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    return va == null || vb == null ? compare(va, vb) : flip * compare(va, vb);
  });
}

const storeKey = (ws: string) => `corev-prs-search:${ws}`;
const isEmpty = (s: PrsSearch) => Object.keys(s).length === 0;

/** Last-used filters, so /prs opens as it was left. */
function useRemembered(ws: string, search: PrsSearch, restore: (s: PrsSearch) => void) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (isEmpty(search)) {
        try {
          const saved = JSON.parse(localStorage.getItem(storeKey(ws)) ?? "{}") as PrsSearch;
          if (!isEmpty(saved)) return restore(saved);
        } catch {
          // a bad saved value: start clean
        }
      }
    }
    try {
      localStorage.setItem(storeKey(ws), JSON.stringify(search));
    } catch {
      // private mode
    }
  }, [ws, search, restore]);
}

export default function PrsPage() {
  const ws = useWs();
  const search = useSearch({ from: "/w/$ws/prs" });
  const navigate = useNavigate({ from: "/w/$ws/prs" });
  const setSearch = useMemo(() => (next: PrsSearch | ((s: PrsSearch) => PrsSearch)) => void navigate({ search: next as never, replace: true }), [navigate]);
  useRemembered(ws, search, setSearch);
  const list = usePrList(ws, listOf(search.state));
  const refresh = useRefresh(ws);
  const gaps = useMemo(() => gapsByHost(list.data?.gaps), [list.data?.gaps]);
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" finds, "r" reads the hosts again.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) || document.querySelector("[role=dialog],[role=menu]")) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key.toLowerCase() === "r" && !refresh.isPending) {
        e.preventDefault();
        refresh.mutate();
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [refresh]);

  return (
    <>
      <PageHeader
        title="Pull requests"
        description="Every PR in the repositories corev reads, with its next step. Filters are kept in the address, so a reload or a shared link opens the same list."
        actions={
          <Button variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending} title="Refresh (r)">
            {refresh.isPending ? <Spinner /> : <RefreshCw />} Refresh
          </Button>
        }
      />
      {list.isError ? (
        <LoadError what="the pull requests" error={list.error} retry={() => void list.refetch()} />
      ) : (
        <PrProvider ws={ws} gaps={gaps}>
          <SourceErrors errors={list.data?.errors} />
          <Body ws={ws} prs={list.data?.prs} search={search} setSearch={setSearch} searchRef={searchRef} />
        </PrProvider>
      )}
    </>
  );
}

function Body({
  ws,
  prs,
  search,
  setSearch,
  searchRef,
}: {
  ws: string;
  prs: PrView[] | undefined;
  search: PrsSearch;
  setSearch: (next: PrsSearch | ((s: PrsSearch) => PrsSearch)) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const ctx = usePrCtx();
  const groups = usePrGroups(ws);
  const [view, setView] = useViewMode("prs", "table");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const set = (k: keyof PrsSearch, v: string | number | undefined) => setSearch((s) => ({ ...s, [k]: v === "" ? undefined : v }));
  const show = search.show ?? "mine";
  const groupBy: GroupBy = search.group_by ?? "none";
  const sort = sortOf(search.sort);
  const columns = useMemo(() => prColumns(), []);
  const loading = !prs;

  const scope = useMemo(() => (prs ?? []).filter((p) => inScope(p, search)), [prs, search]);
  const shown = useMemo(() => scope.filter((p) => matches(p, search)), [scope, search]);
  const picked = shown.filter((p) => selected.has(p.ref));
  const count = (pred: (p: PrView) => boolean) => scope.filter(pred).length;

  const groupName = useMemo(() => new Map((groups.data?.groups ?? []).map((g) => [g.id, g.name])), [groups.data]);
  const keyOf = useMemo(
    () =>
      groupBy === "none"
        ? undefined
        : (p: PrView) => (groupBy === "repo" ? p.repo : groupBy === "next" ? nextMeta[p.next].label : p.groups.length ? (groupName.get(p.groups[0]) ?? "A group") : "Not in a group"),
    [groupBy, groupName],
  );

  // Filter options: each value with its icon or avatar and how many PRs in scope have it.
  const opts = useMemo(() => {
    const count = (pred: (p: PrView) => boolean) => scope.filter(pred).length;
    const uniq = <T,>(xs: T[]) => [...new Set(xs)];
    const repos = uniq(scope.map((p) => p.key)).map((k): FilterOption => {
      const p = scope.find((x) => x.key === k)!;
      return { value: k, label: p.repo, icon: <HostIcon host={p.host} />, hint: p.host_name, count: count((x) => x.key === k) };
    });
    const authors = uniq(scope.map((p) => p.author)).map((a): FilterOption => {
      const p = scope.find((x) => x.author === a)!;
      return {
        value: a,
        label: `@${a}`,
        hint: p.mine ? "You" : p.bot ? "Bot" : undefined,
        avatar: { src: p.author_avatar ?? undefined, initials: a.slice(0, 2).toUpperCase() },
        count: count((x) => x.author === a),
      };
    });
    const next: FilterOption[] = [
      { value: "attention", label: "Needs attention", hint: "Conflicts, CI, changes, threads, ready, draft", icon: <ListChecks />, count: count((p) => NEEDS_YOU_STEPS.includes(p.next)) },
      { value: "waiting", label: "Waiting on others", hint: "Review or CI", icon: <RotateCcw />, count: count((p) => WAITING_STEPS.includes(p.next)) },
      ...NEXT_STEPS.filter((s) => s !== "merged" && s !== "closed").map((s) => {
        const M = nextMeta[s].icon;
        return { value: s, label: nextMeta[s].label, icon: <M />, count: count((p) => p.next === s) };
      }),
    ];
    const ci = (Object.keys(ciMeta) as (keyof typeof ciMeta)[]).map((c) => ({
      value: c,
      label: ciMeta[c].label,
      icon: <CircleCheck className={ciMeta[c].tone} />,
      count: count((p) => p.ci.state === c),
    }));
    const review = (Object.keys(reviewMeta) as (keyof typeof reviewMeta)[]).map((r) => {
      const M = reviewMeta[r].icon;
      return { value: r, label: reviewMeta[r].label, icon: <M className={reviewMeta[r].tone} />, count: count((p) => p.review.state === r) };
    });
    const labels = uniq(scope.flatMap((p) => p.labels))
      .sort()
      .map((l) => ({ value: l, label: l, icon: <Tag />, count: count((p) => p.labels.includes(l)) }));
    const hosts = uniq(scope.map((p) => p.host)).map((h) => ({ value: h, label: hostName(h), icon: <HostIcon host={h} />, count: count((p) => p.host === h) }));
    // Counted on everything read, not the scope: the state filter widens the scope itself.
    const states = STATES.map((s) => ({ value: s, label: stateLabel[s], icon: s === "open" ? <GitPullRequest /> : s === "merged" ? <nextMeta.merged.icon /> : <CircleDashed /> }));
    return { repo: repos, author: authors, next, ci, review, label: labels, host: hosts, state: states } satisfies Record<ListFilter, FilterOption[]>;
  }, [scope]);

  const filterCount = LIST_FILTERS.filter((k) => k !== "state" && search[k]).length + (search.drafts === 0 ? 1 : 0) + (search.bots === 0 ? 1 : 0) + (search.updated ? 1 : 0) + (search.q ? 1 : 0);
  const reset = () => setSearch((s) => ({ show: s.show, state: s.state, group_by: s.group_by, sort: s.sort }));
  const states = listOf(search.state);

  const tiles: { label: string; n: number; k?: "ci" | "next"; v?: string }[] = [
    { label: states.length && states.join() !== "open" ? states.map((s) => stateLabel[s as keyof typeof stateLabel] ?? s).join(" + ") : "Open", n: scope.length },
    { label: "CI failing", n: count((p) => p.ci.state === "failed"), k: "ci", v: "failed" },
    { label: "Needs attention", n: count((p) => STEP_SETS.attention.includes(p.next)), k: "next", v: "attention" },
    { label: "Ready to merge", n: count((p) => p.next === "ready"), k: "next", v: "ready" },
  ];

  const sections = useMemo(() => {
    const rows = sortRows(shown, columns, sort);
    if (!keyOf) return [{ key: "", items: rows }];
    const m = new Map<string, PrView[]>();
    for (const p of rows) m.set(keyOf(p), [...(m.get(keyOf(p)) ?? []), p]);
    return [...m].map(([key, items]) => ({ key, items }));
  }, [shown, columns, sort, keyOf]);

  const toggle = (id: string, v: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (v) n.add(id);
      else n.delete(id);
      return n;
    });
  const clear = () => setSelected(new Set());

  const empty =
    scope.length === 0 ? (
      <Empty className="py-10">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <GitPullRequest />
          </EmptyMedia>
          <EmptyTitle>{show === "mine" ? "You have no pull requests here" : show === "asked" ? "Nobody asked you to review" : "No pull requests"}</EmptyTitle>
          <EmptyDescription>
            {show === "all" ? "corev reads PRs from your git host accounts and the repositories on the Repositories page." : "Switch to Everyone to see every PR corev reads."}
          </EmptyDescription>
        </EmptyHeader>
        {show !== "all" && (
          <EmptyContent>
            <Button variant="outline" onClick={() => set("show", "all")}>
              Show everyone's
            </Button>
          </EmptyContent>
        )}
      </Empty>
    ) : (
      <Empty className="py-10">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SearchX />
          </EmptyMedia>
          <EmptyTitle>No pull requests match these filters</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={reset}>
            Reset the filters
          </Button>
        </EmptyContent>
      </Empty>
    );

  const filter = (k: ListFilter, label: string, icon: typeof Tag) => (
    <MultiSelectFilter key={k} label={label} icon={icon} options={opts[k]} value={listOf(search[k])} onChange={(v) => set(k, joinList(v))} />
  );

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => {
          const on = t.k ? search[t.k] === t.v : filterCount === 0;
          return (
            <button
              key={t.label}
              type="button"
              aria-pressed={on}
              onClick={() => (t.k ? set(t.k, on ? undefined : t.v) : reset())}
              className={cn(
                "rounded-lg border bg-card px-4 py-3 text-left transition-colors outline-none hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring",
                on && "border-primary ring-1 ring-primary/30",
              )}
            >
              <div className="truncate text-xs text-muted-foreground">{t.label}</div>
              <div className="text-2xl font-semibold tabular-nums">{loading ? <Spinner className="my-2 size-4" /> : t.n}</div>
            </button>
          );
        })}
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <ToggleGroup type="single" size="sm" variant="outline" value={show} onValueChange={(v) => v && set("show", v === "mine" ? undefined : v)} aria-label="Whose pull requests">
          <ToggleGroupItem value="mine">Mine</ToggleGroupItem>
          <ToggleGroupItem value="asked">Asked of me</ToggleGroupItem>
          <ToggleGroupItem value="all">Everyone</ToggleGroupItem>
        </ToggleGroup>
        <InputGroup className="h-8 w-auto min-w-56 flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            value={search.q ?? ""}
            onChange={(e) => set("q", e.target.value || undefined)}
            placeholder="Search titles, repos, branches, authors"
            aria-label="Search pull requests"
          />
          <InputGroupAddon align="inline-end" className="hidden sm:flex">
            <Kbd>/</Kbd>
          </InputGroupAddon>
        </InputGroup>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={groupBy} onValueChange={(v) => set("group_by", v === "none" ? undefined : v)}>
            <SelectTrigger size="sm" className="w-40" aria-label="Group by">
              <Layers /> <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No grouping</SelectItem>
              <SelectItem value="repo">By repository</SelectItem>
              <SelectItem value="next">By next step</SelectItem>
              <SelectItem value="group">By PR group</SelectItem>
            </SelectContent>
          </Select>
          {view === "cards" && (
            <Select value={sort?.id ?? "next"} onValueChange={(id) => set("sort", sortParam({ id, dir: SORT_OPTIONS.find((o) => o.id === id)!.dir }))}>
              <SelectTrigger size="sm" className="w-40" aria-label="Sort">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {filter("state", "State", CircleDot)}
        {filter("repo", "Repository", FolderGit2)}
        {filter("author", "Author", UserRound)}
        {filter("next", "Next step", GitPullRequest)}
        {filter("ci", "CI", CircleCheck)}
        {filter("review", "Review", MessagesSquare)}
        {filter("label", "Label", Tag)}
        {opts.host.length > 1 && filter("host", "Host", Server)}
        <Select value={search.updated ?? "any"} onValueChange={(v) => set("updated", v === "any" ? undefined : v)}>
          <SelectTrigger size="sm" className={cn("h-8 w-auto", !search.updated && "border-dashed")} aria-label="Updated within">
            <Clock /> <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any time</SelectItem>
            <SelectItem value="1d">Updated today</SelectItem>
            <SelectItem value="7d">In the last 7 days</SelectItem>
            <SelectItem value="30d">In the last 30 days</SelectItem>
          </SelectContent>
        </Select>
        <Toggle size="sm" variant="outline" className="h-8" pressed={search.drafts === 0} onPressedChange={(v) => set("drafts", v ? 0 : undefined)}>
          <CircleDashed /> Hide drafts
        </Toggle>
        <Toggle size="sm" variant="outline" className="h-8" pressed={search.bots === 0} onPressedChange={(v) => set("bots", v ? 0 : undefined)}>
          <Bot /> Hide bots
        </Toggle>
        {filterCount > 0 && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{loading ? "Reading…" : `${shown.length} of ${scope.length}`}</span>
        <Help>Last-used filters are remembered in this browser, so Pull requests opens as you left it. Press r to read the hosts again.</Help>
      </div>

      {loading ? (
        <Card className="gap-0 py-0">
          <RowsSkeleton rows={6} />
        </Card>
      ) : shown.length === 0 ? (
        <Card className="py-0">{empty}</Card>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable
            label="Pull requests"
            rows={shown}
            columns={columns}
            rowId={(p) => p.ref}
            selected={selected}
            onSelectedChange={setSelected}
            sort={sort}
            onSortChange={(s) => set("sort", sortParam(s))}
            groupBy={keyOf}
          />
        </Card>
      ) : (
        <div className="space-y-6">
          {sections.map((s) => (
            <section key={s.key} className="space-y-2">
              {s.key && (
                <h3 className="text-xs font-medium text-muted-foreground">
                  {s.key} <span className="font-normal">· {s.items.length}</span>
                </h3>
              )}
              <CardGrid>
                {s.items.map((p) => (
                  <PrCard key={p.ref} pr={p} selected={selected.has(p.ref)} onSelect={(v) => toggle(p.ref, v)} />
                ))}
              </CardGrid>
            </section>
          ))}
        </div>
      )}

      <BulkBar count={picked.length} onClear={clear}>
        <Disabled why={ctx.writeWhy ?? (ctx.groups.length ? null : "No groups in progress: start one with New group")}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!!ctx.writeWhy || !ctx.groups.length}>
                <FolderPlus /> Add to group <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" side="top" className="w-56">
              {ctx.groups.map((g) => (
                <DropdownMenuItem
                  key={g.id}
                  onSelect={() => {
                    ctx.add(g, picked);
                    clear();
                  }}
                >
                  <Layers /> <span className="truncate">{g.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </Disabled>
        <Disabled why={ctx.writeWhy}>
          <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!!ctx.writeWhy} onClick={() => ctx.newGroup(picked)}>
            <FolderPlus /> New group
          </Button>
        </Disabled>
        <Disabled why={ctx.writeWhy ?? (picked.some((p) => p.state !== "open") ? "Only open PRs can be reviewed: unselect the merged and closed ones" : null)}>
          <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!!ctx.writeWhy || picked.some((p) => p.state !== "open")} onClick={() => ctx.review(picked)}>
            <Play /> Review together
          </Button>
        </Disabled>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => void copyText(checklist(picked), `${plural(picked.length, "PR")} as a Markdown checklist`)}>
          <ClipboardCopy /> Copy
        </Button>
      </BulkBar>
    </>
  );
}
