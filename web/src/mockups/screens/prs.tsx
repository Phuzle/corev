import {
  Bot,
  CircleCheck,
  CircleDashed,
  ChevronDown,
  CircleDot,
  ClipboardCopy,
  FolderGit2,
  FolderPlus,
  GitPullRequest,
  Layers,
  ListChecks,
  MessagesSquare,
  Play,
  RefreshCw,
  RotateCcw,
  Server,
  Search,
  Tag,
  UserRound,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { hostMeta } from "../data";
import { HostIcon, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { Help, PrCard, prColumns, PrSheet } from "../prs/parts";
import { ciMeta, type CiState, nextMeta, type NextStep, people, type PR, prGroups, prs, type ReviewState, reviewMeta } from "../prs-data";

const ATTENTION: NextStep[] = ["fix-conflicts", "fix-ci", "address-changes", "resolve-threads", "ready", "draft"];
const WAITING: NextStep[] = ["wait-review", "wait-ci"];
const FILTERS = ["state", "repo", "author", "next", "ci", "review", "label", "host"] as const;
const STATES = [
  { value: "open", label: "Open" },
  { value: "merged", label: "Merged" },
  { value: "closed", label: "Closed" },
] as const;

type GroupBy = "none" | "repo" | "next" | "group";

const sortOptions: { id: string; label: string; dir: "asc" | "desc" }[] = [
  { id: "next", label: "Needs attention", dir: "asc" },
  { id: "updated", label: "Last update", dir: "asc" },
  { id: "size", label: "Size", dir: "desc" },
  { id: "title", label: "Title", dir: "asc" },
];

const groupKey = (groupBy: GroupBy) => (p: PR) => (groupBy === "repo" ? p.repo : groupBy === "next" ? nextMeta[p.next].label : (prGroups.find((g) => g.id === p.group)?.name ?? "Not in a group"));

export default function Prs() {
  const nav = useNav();
  const { go, screen } = nav;
  const own = Object.keys(nav.params).filter((k) => !["edition", "theme", "frame"].includes(k));
  // "prs-failing" shows the list as a shared link with filters would open it.
  const params: Record<string, string> = useMemo(
    () => (screen === "prs-failing" && own.length === 0 ? { ...nav.params, ci: "failed", show: "all", group_by: "next" } : nav.params),
    [screen, own.length, nav.params],
  );
  // Filters live in the address, several values each: ?repo=acme/api,acme/web&ci=failed
  const set = (k: string, v: string) => go(screen, { ...params, [k]: v });
  // Mine, Asked of me or Everyone: ?show=mine|asked|all (mine is the default).
  const show = params.show === "asked" || params.show === "all" ? params.show : "mine";
  const [q, setQ] = useState("");
  const [view, setView] = useViewMode("prs", "table");
  const [groupBy, setGroupBy] = useState<GroupBy>((params.group_by as GroupBy) || "none");
  const [sort, setSort] = useState<SortState | null>({ id: "next", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<PR | null>(null);

  const states = listParam(params, "state");
  const scope = useMemo(() => prs.filter((p) => (states.length ? states.includes(p.state) : p.state === "open") && (show === "asked" ? p.askedOfMe : show === "all" || p.mine)), [states, show]);

  const shown = useMemo(() => {
    const f = Object.fromEntries(FILTERS.map((k) => [k, listParam(params, k)]));
    const next = f.next.flatMap((v) => (v === "attention" ? ATTENTION : v === "waiting" ? WAITING : [v]));
    return scope.filter(
      (p) =>
        !(params.drafts === "0" && p.draft) &&
        !(params.bots === "0" && p.bot) &&
        (!f.repo.length || f.repo.includes(p.repo)) &&
        (!f.host.length || f.host.includes(p.host)) &&
        (!f.author.length || f.author.includes(p.author)) &&
        (!next.length || next.includes(p.next)) &&
        (!f.ci.length || f.ci.includes(p.ci)) &&
        (!f.review.length || f.review.includes(p.review)) &&
        (!f.label.length || p.labels.some((l) => f.label.includes(l))) &&
        (!q || `${p.title} ${p.repo} ${p.branch} ${p.author}`.toLowerCase().includes(q.toLowerCase())),
    );
  }, [scope, params, q]);

  const count = (pred: (p: PR) => boolean) => scope.filter(pred).length;
  const repoOpts: FilterOption[] = [...new Set(scope.map((p) => p.repo))].map((r) => {
    const host = scope.find((p) => p.repo === r)!.host;
    return { value: r, label: r, icon: <HostIcon host={host} />, hint: hostMeta[host].name, count: count((p) => p.repo === r) };
  });
  const authorOpts: FilterOption[] = [...new Set(scope.map((p) => p.author))].map((a) => ({
    value: a,
    label: `@${a}`,
    hint: people[a]?.name,
    avatar: { initials: people[a]?.initials ?? a.slice(0, 2).toUpperCase() },
    count: count((p) => p.author === a),
  }));
  const nextOpts: FilterOption[] = [
    { value: "attention", label: "Needs attention", hint: "Conflicts, CI, changes, threads, ready, draft", icon: <ListChecks />, count: count((p) => ATTENTION.includes(p.next)) },
    { value: "waiting", label: "Waiting on others", hint: "Review or CI", icon: <RotateCcw />, count: count((p) => WAITING.includes(p.next)) },
    ...(Object.keys(nextMeta) as NextStep[])
      .filter((s) => s !== "merged" && s !== "closed")
      .map((s) => {
        const M = nextMeta[s].icon;
        return { value: s, label: nextMeta[s].label, icon: <M />, count: count((p) => p.next === s) };
      }),
  ];
  const ciOpts: FilterOption[] = (Object.keys(ciMeta) as CiState[]).map((c) => ({
    value: c,
    label: ciMeta[c].label,
    icon: <CircleCheck className={ciMeta[c].tone} />,
    count: count((p) => p.ci === c),
  }));
  const reviewOpts: FilterOption[] = (Object.keys(reviewMeta) as ReviewState[]).map((r) => {
    const M = reviewMeta[r].icon;
    return { value: r, label: reviewMeta[r].label, icon: <M className={reviewMeta[r].tone} />, count: count((p) => p.review === r) };
  });
  const stateOpts: FilterOption[] = STATES.map((s) => ({ value: s.value, label: s.label, icon: <CircleDot />, count: prs.filter((p) => p.state === s.value).length }));
  const hosts = [...new Set(scope.map((p) => p.host))];
  const hostOpts: FilterOption[] = hosts.map((h) => ({ value: h, label: hostMeta[h].name, icon: <HostIcon host={h} />, count: count((p) => p.host === h) }));
  const labelOpts: FilterOption[] = [...new Set(scope.flatMap((p) => p.labels))].sort().map((l) => ({ value: l, label: l, icon: <Tag />, count: count((p) => p.labels.includes(l)) }));

  const filterCount = FILTERS.filter((k) => k !== "state" && params[k]).length + (params.drafts ? 1 : 0) + (params.bots ? 1 : 0);

  // Cards keep the same sort as the table headers.
  const sections = useMemo(() => {
    const col = sort && prColumns(() => {}).find((c) => c.id === sort.id);
    let rows = shown;
    if (col?.sortValue) {
      const get = col.sortValue;
      rows = [...shown].sort((a, b) => {
        const va = get(a) ?? Infinity;
        const vb = get(b) ?? Infinity;
        const d = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
        return sort!.dir === "desc" ? -d : d;
      });
    }
    if (groupBy === "none") return [{ key: "", items: rows }];
    const keyOf = groupKey(groupBy);
    const m = new Map<string, PR[]>();
    for (const p of rows) m.set(keyOf(p), [...(m.get(keyOf(p)) ?? []), p]);
    return [...m].map(([key, items]) => ({ key, items }));
  }, [shown, sort, groupBy]);

  const tiles = [
    { label: "Open", n: scope.length, k: "", v: "" },
    { label: "CI failing", n: count((p) => p.ci === "failed"), k: "ci", v: "failed" },
    { label: "Needs attention", n: count((p) => ATTENTION.includes(p.next)), k: "next", v: "attention" },
    { label: "Ready to merge", n: count((p) => p.next === "ready"), k: "next", v: "ready" },
  ];
  const toggle = (id: string, v: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (v) n.add(id);
      else n.delete(id);
      return n;
    });

  return (
    <>
      <PageHeader
        title="Pull requests"
        description="Every PR in the repositories corev reads, with its next step. Filters are kept in the address, so a reload or a shared link opens the same list."
        actions={
          <Button variant="outline" onClick={() => toast.info("Refreshed", { description: "Press r anywhere on this page" })}>
            <RefreshCw /> Refresh
          </Button>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => {
          const on = t.k ? params[t.k] === t.v : filterCount === 0;
          return (
            <button
              key={t.label}
              type="button"
              onClick={() => (t.k ? set(t.k, on ? "" : t.v) : go(screen, { show: params.show ?? "" }))}
              className={cn("rounded-lg border bg-card px-4 py-3 text-left transition-colors hover:border-primary/40", on && "border-primary ring-1 ring-primary/30")}
            >
              <div className="text-xs text-muted-foreground">{t.label}</div>
              <div className="text-2xl font-semibold tabular-nums">{t.n}</div>
            </button>
          );
        })}
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <ToggleGroup type="single" size="sm" variant="outline" value={show} onValueChange={(v) => v && set("show", v === "mine" ? "" : v)}>
          <ToggleGroupItem value="mine">Mine</ToggleGroupItem>
          <ToggleGroupItem value="asked">Asked of me</ToggleGroupItem>
          <ToggleGroupItem value="all">Everyone</ToggleGroupItem>
        </ToggleGroup>
        <div className="relative min-w-56 flex-1">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles, repos, branches, authors  ( / )" className="h-8 pl-8" />
        </div>
        <div className="flex items-center gap-2">
          <Select value={groupBy} onValueChange={(v) => setGroupBy(v as GroupBy)}>
            <SelectTrigger size="sm" className="w-40">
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
            <Select value={sort?.id ?? "next"} onValueChange={(id) => setSort({ id, dir: sortOptions.find((o) => o.id === id)!.dir })}>
              <SelectTrigger size="sm" className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sortOptions.map((o) => (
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
        <MultiSelectFilter label="State" icon={CircleDot} options={stateOpts} value={states} onChange={(v) => set("state", joinParam(v))} />
        <MultiSelectFilter label="Repository" icon={FolderGit2} options={repoOpts} value={listParam(params, "repo")} onChange={(v) => set("repo", joinParam(v))} />
        <MultiSelectFilter label="Author" icon={UserRound} options={authorOpts} value={listParam(params, "author")} onChange={(v) => set("author", joinParam(v))} />
        <MultiSelectFilter label="Next step" icon={GitPullRequest} options={nextOpts} value={listParam(params, "next")} onChange={(v) => set("next", joinParam(v))} />
        <MultiSelectFilter label="CI" icon={CircleCheck} options={ciOpts} value={listParam(params, "ci")} onChange={(v) => set("ci", joinParam(v))} />
        <MultiSelectFilter label="Review" icon={MessagesSquare} options={reviewOpts} value={listParam(params, "review")} onChange={(v) => set("review", joinParam(v))} />
        <MultiSelectFilter label="Label" icon={Tag} options={labelOpts} value={listParam(params, "label")} onChange={(v) => set("label", joinParam(v))} />
        {hosts.length > 1 && <MultiSelectFilter label="Host" icon={Server} options={hostOpts} value={listParam(params, "host")} onChange={(v) => set("host", joinParam(v))} />}
        <Toggle size="sm" variant="outline" className="h-8" pressed={params.drafts === "0"} onPressedChange={(v) => set("drafts", v ? "0" : "")}>
          <CircleDashed /> Hide drafts
        </Toggle>
        <Toggle size="sm" variant="outline" className="h-8" pressed={params.bots === "0"} onPressedChange={(v) => set("bots", v ? "0" : "")}>
          <Bot /> Hide bots
        </Toggle>
        {filterCount > 0 && (
          <Button size="sm" variant="ghost" className="h-8" onClick={() => go(screen, { show: params.show ?? "" })}>
            Reset
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {shown.length} of {scope.length}
        </span>
        <Help>Last-used filters are remembered in this browser, so /prs opens as you left it.</Help>
      </div>

      {view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable
            label="Pull requests"
            rows={shown}
            columns={prColumns(setOpen)}
            rowId={(p) => p.id}
            selected={selected}
            onSelectedChange={setSelected}
            sort={sort}
            onSortChange={setSort}
            groupBy={groupBy === "none" ? undefined : groupKey(groupBy)}
            empty="No pull requests match these filters."
          />
        </Card>
      ) : (
        <div className="space-y-6">
          {shown.length === 0 && <Card className="p-8 text-center text-sm text-muted-foreground">No pull requests match these filters.</Card>}
          {sections.map((s) => (
            <section key={s.key} className="space-y-2">
              {s.key && (
                <h3 className="text-xs font-medium text-muted-foreground">
                  {s.key} <span className="font-normal">· {s.items.length}</span>
                </h3>
              )}
              <CardGrid>
                {s.items.map((p) => (
                  <PrCard key={p.id} pr={p} selected={selected.has(p.id)} onSelect={(v) => toggle(p.id, v)} onOpen={() => setOpen(p)} />
                ))}
              </CardGrid>
            </section>
          ))}
        </div>
      )}

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        {/* A menu, not a Select: a Select with no value opens off-screen from a bar at the bottom. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-7 rounded-full">
              <FolderPlus /> Add to group <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" className="w-56">
            <DropdownMenuLabel>Add to PR group</DropdownMenuLabel>
            {prGroups
              .filter((g) => !g.archived)
              .map((g) => (
                <DropdownMenuItem
                  key={g.id}
                  onSelect={() => {
                    toast.success(`Added ${selected.size} PRs to ${g.name}`, { action: { label: "Undo", onClick: () => {} } });
                    setSelected(new Set());
                  }}
                >
                  <Layers /> {g.name}
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => toast("New group from the selected PRs")}>
          <FolderPlus /> New group
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => toast("New bundle review of the selected PRs")}>
          <Play /> Review together
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => toast.success("Copied as a Markdown checklist")}>
          <ClipboardCopy /> Copy
        </Button>
      </BulkBar>

      <PrSheet pr={open} onOpenChange={(o) => !o && setOpen(null)} />
    </>
  );
}
