import { FolderPlus, Layers, ListFilter, Play, RefreshCw, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { Help, PrRow, PrSheet } from "../prs/parts";
import { type CiState, ciMeta, nextMeta, type NextStep, type PR, prGroups, prs, type ReviewState, reviewMeta } from "../prs-data";

const ATTENTION: NextStep[] = ["fix-conflicts", "fix-ci", "address-changes", "resolve-threads", "ready", "draft"];
const WAITING: NextStep[] = ["wait-review", "wait-ci"];

type GroupBy = "none" | "repo" | "next" | "group";
type Sort = "attention" | "updated" | "age" | "number" | "size";

const sorters: Record<Sort, (a: PR, b: PR) => number> = {
  attention: (a, b) => nextMeta[a.next].rank - nextMeta[b.next].rank,
  updated: () => 0,
  age: (a, b) => b.opened.localeCompare(a.opened),
  number: (a, b) => b.number - a.number,
  size: (a, b) => b.additions + b.deletions - (a.additions + a.deletions),
};

export default function Prs() {
  const nav = useNav();
  const { go, screen } = nav;
  const own = Object.keys(nav.params).filter((k) => !["edition", "theme", "frame"].includes(k));
  // The "prs-failing" screen shows the list as a shared link with filters would open it.
  const params: Record<string, string> = useMemo(
    () => (screen === "prs-failing" && own.length === 0 ? { ...nav.params, ci: "failed", mine: "0", group_by: "next" } : nav.params),
    [screen, own.length, nav.params],
  );
  // Filters live in the address (?mine=1&ci=failed&repo=…), as on the real page.
  const set = (k: string, v: string) => go(screen, { ...params, [k]: v });
  const mine = params.mine !== "0";
  const [q, setQ] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>((params.group_by as GroupBy) || "repo");
  const [sort, setSort] = useState<Sort>("attention");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<PR | null>(null);

  const shown = useMemo(() => {
    let list = prs.filter((p) => (params.state ? p.state === params.state : p.state === "open"));
    if (params.asked === "1") list = list.filter((p) => p.askedOfMe);
    else if (mine) list = list.filter((p) => p.mine);
    if (params.drafts === "0") list = list.filter((p) => !p.draft);
    if (params.bots === "0") list = list.filter((p) => !p.bot);
    if (params.ci) list = list.filter((p) => p.ci === params.ci);
    if (params.review) list = list.filter((p) => p.review === params.review);
    if (params.repo) list = list.filter((p) => p.repo === params.repo);
    if (params.next === "attention") list = list.filter((p) => ATTENTION.includes(p.next));
    else if (params.next === "waiting") list = list.filter((p) => WAITING.includes(p.next));
    else if (params.next) list = list.filter((p) => p.next === params.next);
    if (q) list = list.filter((p) => `${p.title} ${p.repo} ${p.branch} ${p.author}`.toLowerCase().includes(q.toLowerCase()));
    return [...list].sort(sorters[sort]);
  }, [params, mine, q, sort]);

  const sections = useMemo(() => {
    if (groupBy === "none") return [{ key: "all", label: "", items: shown }];
    const keyOf = (p: PR) => (groupBy === "repo" ? p.repo : groupBy === "next" ? nextMeta[p.next].label : (prGroups.find((g) => g.id === p.group)?.name ?? "Not in a group"));
    const m = new Map<string, PR[]>();
    for (const p of shown) m.set(keyOf(p), [...(m.get(keyOf(p)) ?? []), p]);
    return [...m].map(([key, items]) => ({ key, label: key, items }));
  }, [shown, groupBy]);

  const chips = Object.entries(params)
    .filter(([k]) => !["edition", "theme", "frame", "mine", "group_by"].includes(k))
    .map(([k, v]) => ({
      k,
      label:
        k === "ci" ? `CI: ${ciMeta[v as CiState]?.label ?? v}` : k === "review" ? `Review: ${reviewMeta[v as ReviewState]?.label ?? v}` : k === "next" ? `Next: ${v === "attention" ? "needs attention" : v === "waiting" ? "waiting on others" : (nextMeta[v as NextStep]?.label ?? v)}` : k === "asked" ? "Asked of you" : k === "drafts" ? "No drafts" : k === "bots" ? "No bots" : k === "updated" ? `Updated in ${v}` : `${k}: ${v}`,
    }));

  const open_ = prs.filter((p) => p.state === "open" && (mine ? p.mine : true));
  const tiles = [
    { label: "Open", n: open_.length, k: "", v: "" },
    { label: "CI failing", n: open_.filter((p) => p.ci === "failed").length, k: "ci", v: "failed" },
    { label: "Needs attention", n: open_.filter((p) => ATTENTION.includes(p.next)).length, k: "next", v: "attention" },
    { label: "Ready to merge", n: open_.filter((p) => p.next === "ready").length, k: "next", v: "ready" },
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
        description={
          <>
            Every PR in the repositories corev reads, with its next step. Filters are kept in the address, so a reload or a shared link opens the same list.
          </>
        }
        actions={
          <Button variant="outline" onClick={() => toast.info("Refreshed", { description: "Press r anywhere on this page" })}>
            <RefreshCw /> Refresh
          </Button>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => {
          const on = t.k ? params[t.k] === t.v : !params.ci && !params.next;
          return (
            <button
              key={t.label}
              type="button"
              onClick={() => (t.k ? set(t.k, on ? "" : t.v) : go(screen, { mine: params.mine ?? "" }))}
              className={cn("rounded-lg border bg-card px-4 py-3 text-left transition-colors hover:border-primary/40", on && "border-primary ring-1 ring-primary/30")}
            >
              <div className="text-xs text-muted-foreground">{t.label}</div>
              <div className="text-2xl font-semibold tabular-nums">{t.n}</div>
            </button>
          );
        })}
      </div>

      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center">
        <ToggleGroup type="single" size="sm" variant="outline" value={mine ? "mine" : "all"} onValueChange={(v) => v && set("mine", v === "mine" ? "" : "0")}>
          <ToggleGroupItem value="mine">Mine</ToggleGroupItem>
          <ToggleGroupItem value="all">Everyone</ToggleGroupItem>
        </ToggleGroup>
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles, repos, branches, authors  ( / )" className="h-8 pl-8" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline">
                <ListFilter /> Filters {chips.length > 0 && <Badge className="ml-0.5 h-4 px-1 text-[10px]">{chips.length}</Badge>}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 space-y-3">
              <div className="flex gap-4">
                <Label className="flex items-center gap-2 font-normal">
                  <Checkbox checked={params.drafts === "0"} onCheckedChange={(v) => set("drafts", v ? "0" : "")} /> Hide drafts
                </Label>
                <Label className="flex items-center gap-2 font-normal">
                  <Checkbox checked={params.bots === "0"} onCheckedChange={(v) => set("bots", v ? "0" : "")} /> Hide bots
                </Label>
              </div>
              {(
                [
                  ["ci", "CI", Object.entries(ciMeta).map(([v, m]) => [v, m.label])],
                  ["review", "Review", Object.entries(reviewMeta).map(([v, m]) => [v, m.label])],
                  ["next", "Next step", Object.entries(nextMeta).filter(([v]) => v !== "merged" && v !== "closed").map(([v, m]) => [v, m.label])],
                  ["repo", "Repository", [...new Set(prs.map((p) => p.repo))].map((r) => [r, r])],
                  ["updated", "Last update", [["1d", "Today"], ["7d", "This week"], ["30d", "This month"]]],
                ] as [string, string, string[][]][]
              ).map(([k, label, opts]) => (
                <div key={k} className="grid grid-cols-[6rem_1fr] items-center gap-2">
                  <Label className="text-xs text-muted-foreground">{label}</Label>
                  <Select value={params[k] ?? "any"} onValueChange={(v) => set(k, v === "any" ? "" : v)}>
                    <SelectTrigger size="sm" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="any">Any</SelectItem>
                      {opts.map(([v, l]) => (
                        <SelectItem key={v} value={v}>
                          {l}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">Author and label filters work the same way. The last filters you used are remembered in this browser.</p>
            </PopoverContent>
          </Popover>
          <Select value={groupBy} onValueChange={(v) => setGroupBy(v as GroupBy)}>
            <SelectTrigger size="sm" className="w-44">
              <Layers /> <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No grouping</SelectItem>
              <SelectItem value="repo">By repository</SelectItem>
              <SelectItem value="next">By next step</SelectItem>
              <SelectItem value="group">By PR group</SelectItem>
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={(v) => setSort(v as Sort)}>
            <SelectTrigger size="sm" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="attention">Needs attention</SelectItem>
              <SelectItem value="updated">Last update</SelectItem>
              <SelectItem value="age">Age</SelectItem>
              <SelectItem value="number">Number</SelectItem>
              <SelectItem value="size">Size</SelectItem>
            </SelectContent>
          </Select>
          <Help>Needs attention puts blocked PRs first: conflicts and failing CI, then requested changes, open threads, and so on.</Help>
        </div>
      </div>

      {chips.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <Badge key={c.k} variant="secondary" className="gap-1 pr-1">
              {c.label}
              <button type="button" onClick={() => set(c.k, "")} className="rounded-sm p-0.5 hover:bg-background" aria-label={`Remove ${c.label}`}>
                <X className="size-3" />
              </button>
            </Badge>
          ))}
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => go(screen, {})}>
            Clear all
          </Button>
        </div>
      )}

      <Card className="gap-0 py-0">
        {shown.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">No pull requests match these filters.</p>}
        {sections.map((s) => (
          <div key={s.key}>
            {s.label && (
              <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-1.5 text-xs font-medium text-muted-foreground first:rounded-t-xl">
                {s.label} <span className="font-normal">· {s.items.length}</span>
              </div>
            )}
            <ul className="@container divide-y border-b last:border-b-0">
              {s.items.map((p) => (
                <PrRow key={p.id} pr={p} selected={selected.has(p.id)} onSelect={(v) => toggle(p.id, v)} onOpen={() => setOpen(p)} />
              ))}
            </ul>
          </div>
        ))}
      </Card>

      {selected.size > 0 && (
        <div className="sticky bottom-4 z-10 mx-auto mt-4 flex w-fit items-center gap-2 rounded-full border bg-popover px-3 py-1.5 shadow-lg">
          <span className="px-1 text-sm">{selected.size} selected</span>
          <Select onValueChange={(g) => (toast.success(`Added ${selected.size} PRs to ${prGroups.find((x) => x.id === g)?.name}`), setSelected(new Set()))}>
            <SelectTrigger size="sm" className="h-7 rounded-full">
              <FolderPlus /> Add to group
            </SelectTrigger>
            <SelectContent>
              {prGroups
                .filter((g) => !g.archived)
                .map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => toast("New group from the selected PRs")}>
            <FolderPlus /> New group
          </Button>
          <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => toast("New bundle review of the selected PRs")}>
            <Play /> Review together
          </Button>
          <Button size="icon" variant="ghost" className="size-7 rounded-full" onClick={() => setSelected(new Set())} aria-label="Clear the selection">
            <X />
          </Button>
        </div>
      )}

      <PrSheet pr={open} onOpenChange={(o) => !o && setOpen(null)} />
    </>
  );
}
