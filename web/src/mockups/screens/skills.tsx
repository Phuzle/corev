// Skills: the library (built-in, library, repo skills and skills installed from sources) as cards or a table,
// with multi-select filters in the address (?source=, ?kind=, ?agent=, ?state=) and bulk actions;
// the Marketplace tab is in skill-market.tsx, its Sources view in skill-sources.tsx.
import { cn } from "cn";
import {
  Bot,
  CircleArrowUp,
  Copy,
  Download,
  Ellipsis,
  FileArchive,
  FileText,
  FilterX,
  FlaskConical,
  FolderGit2,
  GitBranch,
  GitFork,
  Globe,
  Languages,
  Layers,
  Library,
  ListChecks,
  Package,
  Pencil,
  Pin,
  Plus,
  Power,
  PowerOff,
  Scale,
  Search,
  Server,
  ShieldCheck,
  Store,
  Trash2,
  Upload,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { repos, type Skill, type SkillOrigin, skills } from "../data";
import { Code, HostIcon, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { SkillDropZone } from "./skill-drop";
import { SkillImportDialog } from "./skill-import-dialog";
import { Marketplace } from "./skill-market";
import { type AddKind, GitHostIcon } from "./skill-sources";
import { CopyToWorkspaceDialog, ExportSkillsDialog } from "./skill-transfer";

type Tab = "library" | "market";
type Source = Skill["source"];
type Kind = "review" | "language";

const SOURCES: { id: Source; label: string; icon: typeof Package }[] = [
  { id: "built-in", label: "Built-in", icon: Package },
  { id: "library", label: "Library", icon: Library },
  { id: "repo", label: "Repo", icon: FolderGit2 },
];
const kindOf = (s: Skill): Kind => (s.id.startsWith("lang-") ? "language" : "review");
/** The Source filter's key: built-in, library or repo, or the name of the source a skill was installed from. */
const sourceKey = (s: Skill) => s.origin?.name ?? s.source;
/** On or off, plus "update" when a newer version waits for review. */
const statesOf = (s: Skill, on: boolean) => [on ? "on" : "off", ...(s.origin?.update ? ["update"] : [])];
const MARKET_SCREENS = ["skill-market", "skill-registries", "skill-source-add", "skill-source-ssh", "skill-source-server"];
const ADD_KIND: Record<string, AddKind> = { "skill-source-add": "git", "skill-source-ssh": "ssh", "skill-source-server": "server" };
const FILTERS = ["source", "kind", "agent", "state"];

export default function SkillsScreen() {
  const { go, screen, params, edition } = useNav();
  const market = MARKET_SCREENS.includes(screen);
  const [tab, setTab] = useState<Tab>(market ? "market" : "library");
  const [query, setQuery] = useState("");
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => Object.fromEntries(skills.map((s) => [s.id, s.enabled])));
  const [deleted, setDeleted] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [view, setView] = useViewMode("skills", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Skills the export or copy dialog acts on: the selection, or one skill from its menu.
  const [exportIds, setExportIds] = useState<string[] | null>(null);
  const [copyIds, setCopyIds] = useState<string[] | null>(null);

  const set = (k: string, v: string[]) => go(screen, { ...params, [k]: joinParam(v) });
  const f = Object.fromEntries(FILTERS.map((k) => [k, listParam(params, k)]));
  // On the Marketplace screens ?state= is the mockup state, not this filter.
  f.state = f.state.filter((v) => ["on", "off", "update"].includes(v));
  // The "Updates to review" mockup opens with the update filter on.
  if (screen === "skill-updates" && params.state === undefined) f.state = ["update"];
  const all = useMemo(() => skills.filter((s) => !deleted.includes(s.id)), [deleted]);
  const stateOf = (s: Skill) => statesOf(s, enabled[s.id]);
  const q = query.trim().toLowerCase();
  const rows = all.filter(
    (s) =>
      (!f.source.length || f.source.includes(sourceKey(s))) &&
      (!f.kind.length || f.kind.includes(kindOf(s))) &&
      (!f.agent.length || s.agents.some((a) => f.agent.includes(a))) &&
      (!f.state.length || stateOf(s).some((x) => f.state.includes(x))) &&
      (!q || s.id.includes(q) || s.description.toLowerCase().includes(q) || s.autoAttach.toLowerCase().includes(q)),
  );
  const filtered = !!(q || FILTERS.some((k) => f[k].length));
  const reset = () => {
    setQuery("");
    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => !FILTERS.includes(k))));
  };

  const sourceN = countBy(all, sourceKey);
  const kindN = countBy(all, kindOf);
  const agentN = countBy(all, (s) => s.agents);
  const stateN = countBy(all, stateOf);
  const origins = [...new Map(all.filter((s) => s.origin).map((s) => [s.origin!.name, s.origin!])).values()];
  const sourceOpts: FilterOption[] = [
    ...SOURCES.map((o) => ({ value: o.id, label: o.label, icon: <o.icon />, count: sourceN.get(o.id) ?? 0 })),
    ...origins.map((o) => ({ value: o.name, label: o.name, icon: <OriginIcon origin={o} />, count: sourceN.get(o.name) ?? 0 })),
  ];
  const kindOpts: FilterOption[] = [
    { value: "review", label: "Review", icon: <ListChecks />, count: kindN.get("review") ?? 0 },
    { value: "language", label: "Language pack", icon: <Languages />, count: kindN.get("language") ?? 0 },
  ];
  const agentOpts: FilterOption[] = [...agentN].sort(([a], [b]) => a.localeCompare(b)).map(([a, n]) => ({ value: a, label: a, icon: <Bot />, count: n }));
  const stateOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <Power />, count: stateN.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <PowerOff />, count: stateN.get("off") ?? 0 },
    { value: "update", label: "Update available", icon: <CircleArrowUp />, count: stateN.get("update") ?? 0 },
  ];

  const shownIds = new Set(rows.map((s) => s.id));
  const picked = rows.filter((s) => selected.has(s.id) && shownIds.has(s.id));
  const clear = () => setSelected(new Set());
  const toggle = (id: string, on: boolean) =>
    setSelected((sel) => {
      const n = new Set(sel);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const toTurnOn = picked.filter((s) => !enabled[s.id]);
  const toTurnOff = picked.filter((s) => enabled[s.id]);
  // Repo skills live on the base branch, so they can't be exported, copied or deleted here; built-ins can't be deleted.
  const movable = picked.filter((s) => s.source !== "repo");
  const deletable = picked.filter((s) => s.source === "library");
  const updatable = picked.filter((s) => s.origin?.update);
  const plural = (n: number) => `${n} ${n === 1 ? "skill" : "skills"}`;

  const setOn = (s: Skill, on: boolean) => {
    setEnabled((e) => ({ ...e, [s.id]: on }));
    toast.info(`${s.id} ${on ? "enabled" : "disabled"}`, { description: on ? "Agents can load it again." : "No agent loads it until you turn it back on." });
  };
  const setMany = (items: Skill[], on: boolean) => {
    setEnabled((e) => ({ ...e, ...Object.fromEntries(items.map((s) => [s.id, on])) }));
    toast.success(`Turned ${on ? "on" : "off"} ${plural(items.length)}`);
    clear();
  };
  const deleteAll = () => {
    setDeleted((d) => [...d, ...deletable.map((s) => s.id)]);
    toast.success(`Deleted ${plural(deletable.length)}`, { description: "Reviews stop using them from the next run." });
    setConfirmDelete(false);
    clear();
  };

  const actions = (s: Skill) => (
    <SkillActions
      skill={s}
      on={enabled[s.id]}
      onToggle={(on) => setOn(s, on)}
      onExport={() => setExportIds([s.id])}
      onDelete={() => {
        setDeleted((d) => [...d, s.id]);
        toast.success(`Deleted ${s.id}`, { description: "Reviews stop using it from the next run." });
      }}
    />
  );

  const columns: Column<Skill>[] = [
    {
      id: "name",
      header: "Skill",
      sortValue: (s) => s.id,
      className: "w-full max-w-0",
      cell: (s) => (
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-mono text-sm font-medium">{s.id}</span>
            {s.origin?.update && <UpdateBadge skill={s} />}
          </div>
          <div className="truncate text-xs text-muted-foreground">{s.description}</div>
        </div>
      ),
    },
    { id: "source", header: "Source", hideBelow: "@3xl", sortValue: sourceKey, cell: (s) => <SourceBadge skill={s} /> },
    { id: "kind", header: "Kind", hideBelow: "@5xl", sortValue: kindOf, className: "text-muted-foreground", cell: (s) => (kindOf(s) === "language" ? "Language pack" : "Review") },
    { id: "agents", header: "Agents", hideBelow: "@4xl", sortValue: (s) => s.agents[0] ?? null, className: "text-muted-foreground", cell: (s) => (s.agents.length > 1 ? `${s.agents[0]} +${s.agents.length - 1}` : s.agents[0]) },
    {
      id: "evals",
      header: "Evals",
      hideBelow: "@4xl",
      sortValue: (s) => (s.evals ? -hitRate(s.evals.found) : null),
      className: "text-muted-foreground tabular-nums",
      cell: (s) => (s.evals ? `${s.evals.found} found` : "—"),
    },
    { id: "files", header: "Files", align: "right", hideBelow: "@2xl", sortValue: (s) => s.files, className: "text-muted-foreground tabular-nums", cell: (s) => s.files },
    { id: "on", header: "On", align: "right", sortValue: (s) => (enabled[s.id] ? 0 : 1), cell: (s) => <div onClick={(e) => e.stopPropagation()}>{actions(s)}</div> },
  ];

  return (
    <>
      <PageHeader
        title="Skills"
        description="Checklists agents load while reviewing. Names and descriptions go in the prompt; an agent reads the full skill only when it needs it."
        actions={
          <>
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload /> Import
            </Button>
            <Button onClick={() => go("skill-editor")}>
              <Plus /> New skill
            </Button>
          </>
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="gap-4">
        <TabsList>
          <TabsTrigger value="library" className="px-2.5">
            <Library /> Library
          </TabsTrigger>
          <TabsTrigger value="market" className="px-2.5">
            <Store /> Marketplace
          </TabsTrigger>
        </TabsList>

        <TabsContent value="library" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="h-8 w-full sm:w-64">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput placeholder="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search skills" />
            </InputGroup>
            <MultiSelectFilter label="Source" icon={Layers} options={sourceOpts} value={f.source} onChange={(v) => set("source", v)} />
            <MultiSelectFilter label="Kind" icon={ListChecks} options={kindOpts} value={f.kind} onChange={(v) => set("kind", v)} />
            <MultiSelectFilter label="Agent" icon={Bot} options={agentOpts} value={f.agent} onChange={(v) => set("agent", v)} />
            <MultiSelectFilter label="State" icon={Power} options={stateOpts} value={f.state} onChange={(v) => set("state", v)} />
            {filtered && (
              <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
                Reset
              </Button>
            )}
            <div className="flex items-center gap-2 sm:ml-auto">
              <span className="text-xs text-muted-foreground tabular-nums">
                {rows.length} of {all.length}
              </span>
              {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
              <ViewToggle value={view} onChange={setView} />
            </div>
          </div>

          {rows.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Search />
                </EmptyMedia>
                <EmptyTitle>No skills match</EmptyTitle>
                <EmptyDescription>Clear the search or pick other filters.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={reset}>
                  <FilterX /> Show all skills
                </Button>
              </EmptyContent>
            </Empty>
          ) : view === "table" ? (
            <Card className="gap-0 py-0">
              <DataTable
                label="Skills"
                rows={rows}
                columns={columns}
                rowId={(s) => s.id}
                rowLabel={(s) => s.id}
                selected={selected}
                onSelectedChange={setSelected}
                sort={sort}
                onSortChange={setSort}
                onRowClick={(s) => go("skill-editor", s.source === "library" ? { skill: s.id } : undefined)}
              />
            </Card>
          ) : (
            <CardGrid>
              {sortRows(rows, columns, sort).map((s) => (
                <SkillCard key={s.id} skill={s} on={enabled[s.id]} checked={selected.has(s.id)} onCheck={(v) => toggle(s.id, v)} actions={actions(s)} />
              ))}
            </CardGrid>
          )}

          <BulkBar count={picked.length} onClear={clear}>
            {updatable.length > 0 && (
              <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => go("skill-install-update", { skill: updatable[0].id })}>
                <CircleArrowUp /> Review {updatable.length === 1 ? "update" : `${updatable.length} updates`}
              </Button>
            )}
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toTurnOn.length} onClick={() => setMany(toTurnOn, true)}>
              <Power /> Turn on{toTurnOn.length < picked.length ? ` (${toTurnOn.length})` : ""}
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toTurnOff.length} onClick={() => setMany(toTurnOff, false)}>
              <PowerOff /> Turn off{toTurnOff.length < picked.length ? ` (${toTurnOff.length})` : ""}
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!movable.length} onClick={() => setExportIds(movable.map((s) => s.id))}>
              <Download /> Export zip
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!movable.length} onClick={() => setCopyIds(movable.map((s) => s.id))}>
              <Copy /> Copy to workspace
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!deletable.length} onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete{deletable.length < picked.length ? ` (${deletable.length})` : ""}
            </Button>
          </BulkBar>
          <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${plural(deletable.length)}?`} confirm="Delete" onConfirm={deleteAll}>
            Reviews stop using {deletable.length === 1 ? "it" : "them"}. This can't be undone; export first to keep a copy. Built-in and repo skills in the selection aren't affected.
          </ConfirmBulk>

          <RepoNote />
        </TabsContent>

        <TabsContent value="market">
          <Marketplace key={edition} initialView={screen === "skill-market" ? "browse" : "registries"} initialAdd={ADD_KIND[screen]} />
        </TabsContent>
      </Tabs>

      <SkillImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <SkillDropZone forceShow={screen === "skill-drop"} />
      <ExportSkillsDialog open={exportIds !== null} onOpenChange={(o) => !o && setExportIds(null)} selected={exportIds ?? []} />
      <CopyToWorkspaceDialog open={copyIds !== null} onOpenChange={(o) => !o && setCopyIds(null)} selected={copyIds ?? []} />
    </>
  );
}

/** "17/20" → 0.85, for sorting by eval hit rate. */
function hitRate(found: string) {
  const [a, b] = found.split("/").map(Number);
  return b ? a / b : 0;
}

function OriginIcon({ origin: o }: { origin: SkillOrigin }) {
  if (o.kind === "server") return <Server />;
  if (o.kind === "zip") return <FileArchive />;
  return <GitHostIcon url={o.url ?? ""} tone="mono" fallback={o.url && /^[\w.-]+@/.test(o.url) ? Server : Globe} />;
}

/** A newer version found by the daily check. Opens the update review; nothing installs by itself. */
function UpdateBadge({ skill: s }: { skill: Skill }) {
  const { href } = useNav();
  return (
    <Badge asChild className="relative z-10 shrink-0 gap-1 bg-sky-500/15 text-sky-700 hover:bg-sky-500/25 dark:text-sky-400">
      <a href={href("skill-install-update", { skill: s.id })} onClick={(e) => e.stopPropagation()}>
        <CircleArrowUp /> v{s.origin!.update}
      </a>
    </Badge>
  );
}

function SourceBadge({ skill: s }: { skill: Skill }) {
  if (s.origin) {
    const o = s.origin;
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="secondary" className="max-w-48 gap-1" tabIndex={0}>
            <OriginIcon origin={o} />
            <span className="truncate font-mono text-xs font-normal">{o.name}</span>
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          {o.kind === "zip" ? "Imported once from a zip" : o.kind === "server" ? "Private server" : "Git repo"} · v{o.version} · pinned to {o.kind === "git" ? `commit ${o.pin}` : o.pin}
        </TooltipContent>
      </Tooltip>
    );
  }
  if (s.source === "built-in")
    return (
      <Badge variant="outline" className="gap-1">
        <Package /> Built-in
      </Badge>
    );
  if (s.source === "repo")
    return (
      <Badge variant="secondary" className="gap-1">
        <GitBranch /> Repo
      </Badge>
    );
  return (
    <Badge variant="secondary" className="gap-1">
      {s.forked ? <GitFork /> : <Library />} {s.forked ? "Fork" : "Library"}
    </Badge>
  );
}

function SkillCard({ skill: s, on, checked, onCheck, actions }: { skill: Skill; on: boolean; checked: boolean; onCheck: (v: boolean) => void; actions: ReactNode }) {
  const { href } = useNav();
  const library = s.source === "library";
  const repoName = s.repo?.split(" ")[0];
  const repoHost = repos.find((r) => r.name === repoName)?.host ?? "github";
  return (
    <Card size="sm" className={cn("transition-colors", checked && "border-primary ring-1 ring-primary/30", !on && "bg-muted/30")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2.5">
          <CardCheck checked={checked} onChange={onCheck} label={s.id} />
          <a href={href("skill-editor", library ? { skill: s.id } : undefined)} className="min-w-0 truncate font-mono text-sm hover:underline">
            {s.id}
          </a>
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-1.5">
          <SourceBadge skill={s} />
          {s.source === "built-in" && <Badge variant="outline">{s.updated}</Badge>}
          {s.origin && <Badge variant="outline">v{s.origin.version}</Badge>}
          {s.origin?.update && <UpdateBadge skill={s} />}
          {kindOf(s) === "language" && (
            <Badge variant="outline" className="gap-1">
              <Languages /> Language pack
            </Badge>
          )}
          {!on && (
            <Badge variant="outline" className="gap-1 text-muted-foreground">
              <PowerOff /> Off
            </Badge>
          )}
        </CardDescription>
        <CardAction>{actions}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2">
        <p className="line-clamp-2 text-sm text-muted-foreground">{s.description}</p>
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground/80">Auto-attaches when</span> {s.autoAttach}
        </p>
        <div className="flex flex-wrap items-center gap-1">
          {s.agents.map((a) => (
            <Badge key={a} variant="outline" className="gap-1 font-normal">
              <Bot className="text-muted-foreground" /> {a}
            </Badge>
          ))}
        </div>
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <FileText className="size-3.5" /> {s.files} {s.files === 1 ? "file" : "files"}
          </span>
          {s.repo && (
            <span className="flex min-w-0 items-center gap-1">
              <HostIcon host={repoHost} className="size-3.5" />
              <span className="min-w-0 truncate font-mono">{s.repo}</span>
            </span>
          )}
          {s.origin && (
            <span className="flex items-center gap-1" title={`Pinned to ${s.origin.pin}`}>
              <Pin className="size-3.5" /> <span className="font-mono">{s.origin.pin}</span>
            </span>
          )}
          {s.origin && (
            <span className="flex items-center gap-1">
              <Scale className="size-3.5" /> {s.origin.licence || "No licence stated"}
            </span>
          )}
          {s.source !== "built-in" && <span>{s.updated}</span>}
          {s.evals && (
            <span className="flex items-center gap-1">
              <FlaskConical className="size-3.5" />
              <span className="font-medium text-foreground/80">{s.evals.found}</span> found · {s.evals.falsePositives} false {s.evals.falsePositives === "1" ? "positive" : "positives"}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** The on/off switch and the actions menu, the same in a card and a table row. */
function SkillActions({ skill: s, on, onToggle, onExport, onDelete }: { skill: Skill; on: boolean; onToggle: (on: boolean) => void; onExport: () => void; onDelete: () => void }) {
  const { go } = useNav();
  const library = s.source === "library";
  // Library skills open by id; the editor shows the built-in statechart otherwise.
  const editParams = library ? { skill: s.id } : undefined;
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      <Switch checked={on} onCheckedChange={onToggle} aria-label={`${s.id} enabled`} className="mx-1" />
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${s.id}`}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Actions</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end">
          {s.origin?.update && (
            <DropdownMenuItem onSelect={() => go("skill-install-update", { skill: s.id })}>
              <CircleArrowUp /> Review update to v{s.origin.update}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => {
              if (s.origin) toast.info(`Editing makes ${s.id} a fork`, { description: `It stops getting updates from ${s.origin.name}.` });
              go("skill-editor", editParams);
            }}
          >
            <Pencil /> {s.origin ? "Edit as a fork" : "Edit"}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => toast.info(`Forked ${s.id} to your library`)}>
            <GitFork /> Fork
          </DropdownMenuItem>
          {s.source !== "repo" && (
            <DropdownMenuItem onSelect={onExport}>
              <Download /> Export
            </DropdownMenuItem>
          )}
          {library && !s.origin && (
            <DropdownMenuItem onSelect={() => go("skill-publish", { skill: s.id })}>
              <Store /> Publish to marketplace
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onToggle(!on)}>
            {on ? <PowerOff /> : <Power />} {on ? "Disable" : "Enable"}
          </DropdownMenuItem>
          {library && (
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <Trash2 /> {s.origin ? "Uninstall" : "Delete"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function RepoNote() {
  return (
    <Card size="sm" className="bg-muted/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> Repo skills come from the base branch
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-muted-foreground">
        <p>
          corev reads <Code>.corev/skills/**</Code> and <Code>.claude/skills/**</Code> from the base branch only, so a PR can't add or change its own instructions.
        </p>
        <p>Scripts inside a skill are never run. Agents can read them as reference.</p>
      </CardContent>
    </Card>
  );
}
