// The skill library: built-in skills plus this workspace's own, each on or off, as cards or a table.
// Built from the mockup's screens/skills.tsx; the marketplace tab is an honest empty state.
import type { SkillItem, SkillsResponse } from "@shared/engine";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { BookOpen, Bot, Download, Ellipsis, Eye, FileText, FilterX, GitFork, Languages, Layers, Library, ListChecks, Pencil, Plus, Power, PowerOff, RotateCcw, Search, Store, Trash2, Upload, Zap } from "lucide-react";
import { type ReactNode, useState } from "react";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";
import { ago, api, useWsQuery, wsPath } from "@/lib/client";
import { useEnable, useExport } from "./hooks";
import { FormatIcon, ImportSkillDialog } from "./import-dialog";
import { DEFAULTS, KINDS, languageName, ORIGINS, plural, skillPath, SOURCES, sourceOf, triggerText, useWs } from "./lib";
import { Marketplace } from "./market";
import { DeleteSkillDialog, Facets, LangIcon, PublishDialog, SourceBadge } from "./parts";
import { skillsRoute, type SkillsTab } from "./routes";

export default function SkillsPage() {
  const ws = useWs();
  const navigate = useNavigate({ from: skillsRoute.fullPath });
  const { tab = "library" } = skillsRoute.useSearch();
  const [importOpen, setImportOpen] = useState(false);
  const setTab = (t: SkillsTab) => void navigate({ search: (s) => ({ ...s, tab: t === "library" ? undefined : t }), replace: true });

  return (
    <>
      <PageHeader
        title="Skills"
        description="Checklists review agents follow. A review attaches the skills whose languages or paths match the change; agents read the full text only when they need it."
        actions={
          <>
            <Need ws={ws} perm="skills.manage">
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload /> Import
              </Button>
            </Need>
            <Button asChild>
              <Link to="/w/$ws/skills/new" params={{ ws }}>
                <Plus /> New skill
              </Link>
            </Button>
          </>
        }
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as SkillsTab)} className="gap-4">
        <TabsList>
          <TabsTrigger value="library" className="px-2.5">
            <Library /> Library
          </TabsTrigger>
          <TabsTrigger value="market" className="px-2.5">
            <Store /> Marketplace
          </TabsTrigger>
        </TabsList>
        <TabsContent value="library">
          <LibraryTab ws={ws} onImport={() => setImportOpen(true)} />
        </TabsContent>
        <TabsContent value="market">
          <Marketplace ws={ws} onImport={() => setImportOpen(true)} />
        </TabsContent>
      </Tabs>
      <ImportSkillDialog ws={ws} open={importOpen} onOpenChange={setImportOpen} />
    </>
  );
}

const FILTER_KEYS = ["source", "kind", "lang", "agent", "state"];

function LibraryTab({ ws, onImport }: { ws: string; onImport: () => void }) {
  const q = useWsQuery<SkillsResponse>(ws, "/skills", { key: ["skills"] });
  const navigate = useNavigate();
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const [query, setQuery] = useState("");
  const [sources, setSources] = useUrlList("source");
  const [kinds, setKinds] = useUrlList("kind");
  const [langs, setLangs] = useUrlList("lang");
  const [agents, setAgents] = useUrlList("agent");
  const [states, setStates] = useUrlList("state");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("skills", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [deleting, setDeleting] = useState<SkillItem | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const exp = useExport(ws);

  const skills = q.data?.skills ?? [];
  const needle = query.trim().toLowerCase();
  const stateOf = (s: SkillItem) => (s.enabled ? "on" : "off");
  const rows = skills.filter(
    (s) =>
      (!sources.length || sources.includes(sourceOf(s))) &&
      (!kinds.length || kinds.includes(s.kind)) &&
      (!langs.length || s.languages.some((l) => langs.includes(l))) &&
      (!agents.length || s.agents.some((a) => agents.includes(a))) &&
      (!states.length || states.includes(stateOf(s))) &&
      (!needle ||
        s.name.includes(needle) ||
        s.description.toLowerCase().includes(needle) ||
        s.agents.some((a) => a.includes(needle)) ||
        s.languages.some((l) => l.includes(needle) || languageName(l).toLowerCase().includes(needle)) ||
        s.paths.some((p) => p.toLowerCase().includes(needle))),
  );
  const yours = skills.filter((s) => s.source === "tenant").length;
  const filtered = !!(needle || sources.length || kinds.length || langs.length || agents.length || states.length);
  const resetFilters = () => {
    setQuery("");
    clearUrl(FILTER_KEYS);
  };

  const { selected, setSelected, toggle, clear } = useSelection(rows.map((s) => s.name));
  const picked = rows.filter((s) => selected.has(s.name));
  const toTurnOn = picked.filter((s) => !s.enabled);
  const toTurnOff = picked.filter((s) => s.enabled);
  // Built-ins can't be deleted, and deleting an edited built-in resets it: that stays a one-skill action.
  const deletable = picked.filter((s) => s.source === "tenant" && !s.forks_builtin);
  const setEnabled = (items: SkillItem[], enabled: boolean) =>
    void bulk
      .run(items, (s) => api(wsPath(ws, `${skillPath(s.name)}/enabled`), { method: "PUT", body: { enabled } }), {
        done: (n) => `Turned ${enabled ? "on" : "off"} ${countOf(n, "skill")}`,
        invalidate: [["skills"]],
        name: (s) => s.name,
      })
      .then(clear);
  const deleteAll = () => {
    setConfirmDelete(false);
    void bulk
      .run(deletable, (s) => api(wsPath(ws, skillPath(s.name)), { method: "DELETE" }), { done: (n) => `Deleted ${countOf(n, "skill")}`, invalidate: [["skills"]], name: (s) => s.name })
      .then(clear);
  };

  const sourceCount = countBy(skills, sourceOf);
  const sourceOpts: FilterOption[] = SOURCES.map((o) => ({ value: o.id, label: o.label, icon: <o.icon />, count: sourceCount.get(o.id) ?? 0 }));
  const kindCount = countBy(skills, (s) => s.kind);
  const kindOpts: FilterOption[] = KINDS.map((k) => ({ value: k.id, label: k.label, icon: k.id === "language" ? <Languages /> : <ListChecks />, count: kindCount.get(k.id) ?? 0 }));
  const langCount = countBy(skills, (s) => s.languages);
  const langOpts: FilterOption[] = [...langCount]
    .sort(([a], [b]) => languageName(a).localeCompare(languageName(b)))
    .map(([l, n]) => ({ value: l, label: languageName(l), icon: <LangIcon id={l} />, count: n }));
  const agentCount = countBy(skills, (s) => s.agents);
  const agentOpts: FilterOption[] = [...agentCount].sort(([a], [b]) => a.localeCompare(b)).map(([a, n]) => ({ value: a, label: a, icon: <Bot />, count: n }));
  const stateCount = countBy(skills, stateOf);
  const stateOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <Power />, count: stateCount.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <PowerOff />, count: stateCount.get("off") ?? 0 },
  ];

  const open = (s: SkillItem) => void navigate({ to: "/w/$ws/skills/$name", params: { ws, name: s.name } });
  const actions = (s: SkillItem) => (
    <SkillActions ws={ws} s={s} onDelete={() => setDeleting(s)} onExport={() => void exp.run(s.name)} onPublish={() => setPublishing(s.name)} exporting={exp.busy === s.name} />
  );

  const columns: Column<SkillItem>[] = [
    {
      id: "name",
      header: "Skill",
      sortValue: (s) => s.name,
      className: "w-full max-w-0",
      cell: (s) => (
        <div className="min-w-0">
          <div className="truncate font-mono text-sm font-medium">{s.name}</div>
          <div className="truncate text-xs text-muted-foreground">{s.description}</div>
        </div>
      ),
    },
    { id: "source", header: "Source", hideBelow: "@3xl", sortValue: (s) => sourceOf(s), cell: (s) => <SourceBadge skill={s} /> },
    { id: "kind", header: "Kind", hideBelow: "@5xl", sortValue: (s) => s.kind, className: "text-muted-foreground", cell: (s) => KINDS.find((k) => k.id === s.kind)?.label },
    { id: "languages", header: "Languages", hideBelow: "@4xl", sortValue: (s) => (s.languages[0] ? languageName(s.languages[0]) : null), cell: (s) => <LangIcons languages={s.languages} /> },
    { id: "attaches", header: "Attaches", hideBelow: "@4xl", sortValue: (s) => DEFAULTS.findIndex((d) => d.id === s.default), className: "text-muted-foreground", cell: (s) => DEFAULTS.find((d) => d.id === s.default)?.label },
    { id: "saved", header: "Saved", hideBelow: "@2xl", sortValue: (s) => (s.updated ? -s.updated : null), className: "text-muted-foreground", cell: (s) => (s.updated ? ago(s.updated) : "—") },
    { id: "on", header: "On", align: "right", sortValue: (s) => (s.enabled ? 0 : 1), cell: (s) => <div onClick={(e) => e.stopPropagation()}>{actions(s)}</div> },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search skills" type="search" />
        </InputGroup>
        <MultiSelectFilter label="Source" icon={Layers} options={sourceOpts} value={sources} onChange={setSources} />
        <MultiSelectFilter label="Kind" icon={ListChecks} options={kindOpts} value={kinds} onChange={setKinds} />
        <MultiSelectFilter label="Language" icon={Languages} options={langOpts} value={langs} onChange={setLangs} />
        <MultiSelectFilter label="Agent" icon={Bot} options={agentOpts} value={agents} onChange={setAgents} />
        <MultiSelectFilter label="State" icon={Power} options={stateOpts} value={states} onChange={setStates} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          {q.data && (
            <span className="text-xs text-muted-foreground tabular-nums" role="status">
              {rows.length} of {skills.length}
            </span>
          )}
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {q.error && (
        <Alert variant="destructive">
          <AlertTitle>Couldn't load skills</AlertTitle>
          <AlertDescription>{q.error.message}</AlertDescription>
        </Alert>
      )}
      {q.isLoading && <CardsSkeleton />}

      {q.data && sources.length === 1 && sources[0] === "yours" && yours === 0 && !needle ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpen />
            </EmptyMedia>
            <EmptyTitle>No skills of your own yet</EmptyTitle>
            <EmptyDescription>Write one for your codebase's rules, import a rules file you already use, or customise a built-in.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            <Button asChild>
              <Link to="/w/$ws/skills/new" params={{ ws }}>
                <Plus /> New skill
              </Link>
            </Button>
            <Button variant="outline" onClick={onImport}>
              <Upload /> Import
            </Button>
          </EmptyContent>
        </Empty>
      ) : q.data && rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No skills match</EmptyTitle>
            <EmptyDescription>{states.length === 1 && states[0] === "off" && !needle ? "Every skill is on." : "Clear the search or pick other filters."}</EmptyDescription>
          </EmptyHeader>
          {filtered && (
            <EmptyContent>
              <Button variant="outline" onClick={resetFilters}>
                <FilterX /> Show all skills
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        q.data &&
        (view === "table" ? (
          <Card className="gap-0 py-0">
            <DataTable
              label="Skills"
              rows={rows}
              columns={columns}
              rowId={(s) => s.name}
              rowLabel={(s) => s.name}
              selected={selected}
              onSelectedChange={setSelected}
              sort={sort}
              onSortChange={setSort}
              onRowClick={open}
            />
          </Card>
        ) : (
          <CardGrid>
            {sortRows(rows, columns, sort).map((s) => (
              <SkillCard key={s.name} ws={ws} s={s} selected={selected.has(s.name)} onSelect={(v) => toggle(s.name, v)} actions={actions(s)} />
            ))}
          </CardGrid>
        ))
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {can("skills.manage") && (
          <>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toTurnOn.length || bulk.pending} onClick={() => setEnabled(toTurnOn, true)}>
              {bulk.pending ? <Spinner /> : <Power />} Turn on{toTurnOn.length < picked.length ? ` (${toTurnOn.length})` : ""}
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toTurnOff.length || bulk.pending} onClick={() => setEnabled(toTurnOff, false)}>
              <PowerOff /> Turn off{toTurnOff.length < picked.length ? ` (${toTurnOff.length})` : ""}
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!deletable.length || bulk.pending} onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete{deletable.length < picked.length ? ` (${deletable.length})` : ""}
            </Button>
          </>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${countOf(deletable.length, "skill")}?`} confirm="Delete" onConfirm={deleteAll}>
        Reviews in this workspace stop using {deletable.length === 1 ? "it" : "them"}. This can't be undone; export first to keep a copy. Built-ins and edited built-ins in the selection aren't affected.
      </ConfirmBulk>

      <DeleteSkillDialog ws={ws} skill={deleting} open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} />
      <PublishDialog name={publishing ?? ""} open={publishing !== null} onOpenChange={(o) => !o && setPublishing(null)} onExport={() => publishing && void exp.run(publishing)} />
    </div>
  );
}

function LangIcons({ languages, max = 3 }: { languages: string[]; max?: number }) {
  if (!languages.length) return <span className="text-muted-foreground">Any</span>;
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      {languages.slice(0, max).map((l) => (
        <span key={l} title={languageName(l)} className="inline-flex">
          <LangIcon id={l} className="size-4" />
          <span className="sr-only">{languageName(l)}</span>
        </span>
      ))}
      {languages.length > max && <span className="text-xs">+{languages.length - max}</span>}
    </span>
  );
}

function SkillCard({ ws, s, selected, onSelect, actions }: { ws: string; s: SkillItem; selected: boolean; onSelect: (v: boolean) => void; actions: ReactNode }) {
  return (
    <Card size="sm" className={cn("transition-colors", selected && "border-primary ring-1 ring-primary/30", !s.enabled && "bg-muted/30")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2.5">
          <CardCheck checked={selected} onChange={onSelect} label={s.name} />
          <Link to="/w/$ws/skills/$name" params={{ ws, name: s.name }} className="min-w-0 truncate font-mono text-sm hover:underline">
            {s.name}
          </Link>
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-1.5">
          <SourceBadge skill={s} />
          {s.kind === "language" && (
            <Badge variant="outline" className="gap-1">
              <Languages /> Language pack
            </Badge>
          )}
          {!s.enabled && (
            <Badge variant="outline" className="gap-1 text-muted-foreground">
              <PowerOff /> Off
            </Badge>
          )}
        </CardDescription>
        <CardAction>{actions}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2">
        <p className="line-clamp-2 text-sm text-muted-foreground">{s.description}</p>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Zap className="size-3.5 shrink-0" />
          <span>
            <span className="font-medium text-foreground/80">{DEFAULTS.find((d) => d.id === s.default)?.label}</span> · {triggerText(s)}
          </span>
        </p>
        <Facets skill={s} max={3} />
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {s.files.length > 0 && (
            <span className="flex items-center gap-1">
              <FileText className="size-3.5" /> {plural(s.files.length + 1, "file")}
            </span>
          )}
          {s.origin && s.origin !== "editor" && (
            <span className="flex items-center gap-1">
              <FormatIcon format={s.origin} className="size-3.5" /> From {ORIGINS[s.origin].label}
            </span>
          )}
          {s.updated && <span>Saved {ago(s.updated)}</span>}
          <span>v{s.version}</span>
        </div>
      </CardContent>
    </Card>
  );
}

/** The on/off switch and the actions menu, the same in a card and a table row. */
function SkillActions({ ws, s, onDelete, onExport, onPublish, exporting }: { ws: string; s: SkillItem; onDelete: () => void; onExport: () => void; onPublish: () => void; exporting: boolean }) {
  const navigate = useNavigate();
  const en = useEnable(ws, s);
  const on = en.on;
  const builtin = s.source === "builtin";
  const open = (customize?: boolean) => void navigate({ to: "/w/$ws/skills/$name", params: { ws, name: s.name }, search: { customize: customize || undefined } });
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      <Switch checked={on} disabled={en.pending} onCheckedChange={en.set} aria-label={`Use ${s.name} in reviews`} className="mx-1" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${s.name}`}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => open()}>
            {builtin ? <Eye /> : <Pencil />} {builtin ? "Open" : "Edit"}
          </DropdownMenuItem>
          {builtin && (
            <DropdownMenuItem onSelect={() => open(true)}>
              <GitFork /> Customize
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={onExport} disabled={exporting}>
            <Download /> Export as .md
          </DropdownMenuItem>
          {!builtin && (
            <DropdownMenuItem onSelect={onPublish}>
              <Store /> Publish
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => en.set(!on)}>
            {on ? <PowerOff /> : <Power />} {on ? "Turn off" : "Turn on"}
          </DropdownMenuItem>
          {!builtin && (
            <DropdownMenuItem variant={s.forks_builtin ? "default" : "destructive"} onSelect={onDelete}>
              {s.forks_builtin ? <RotateCcw /> : <Trash2 />} {s.forks_builtin ? "Reset to built-in" : "Delete"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function CardsSkeleton() {
  return (
    <CardGrid>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="space-y-2 rounded-xl border p-4" aria-hidden>
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-3 w-64 max-w-full" />
          <div className="flex gap-1">
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-5 w-24" />
          </div>
        </div>
      ))}
    </CardGrid>
  );
}
