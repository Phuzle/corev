// The skill library: built-in skills plus this workspace's own, each on or off, as cards or a table.
// Built from the mockup's screens/skills.tsx; the marketplace tab is an honest empty state.
import type { SkillItem, SkillsResponse } from "@shared/engine";
import type { InstallInfo, UpdateView } from "@shared/skill-sources";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import {
  BookOpen,
  Bot,
  Check,
  CircleArrowUp,
  Download,
  Ellipsis,
  Eye,
  FileArchive,
  FileText,
  FilterX,
  GitFork,
  Languages,
  Layers,
  Library,
  ListChecks,
  Pencil,
  Pin,
  Plus,
  Power,
  PowerOff,
  RotateCcw,
  Scale,
  Search,
  ShieldAlert,
  Store,
  Trash2,
  Upload,
  UserCheck,
  Zap,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useMeta } from "@/app/meta";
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
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { useEnable, useExport } from "./hooks";
import { FormatIcon, ImportSkillDialog } from "./import-dialog";
import { DEFAULTS, KINDS, languageName, ORIGINS, plural, skillPath, SOURCES, sourceOf, triggerText, useWs } from "./lib";
import { Marketplace } from "./market";
import { AllowRevokedDialog, DeleteSkillDialog, Facets, LangIcon, MarketBadge, SourceBadge } from "./parts";
import { skillsRoute, type SkillsTab } from "./routes";
import { shortPin, SOURCE_AREAS, useInstalls, useSourcePolicy, useSources, useUpdates } from "./sources/api";
import { SourceChip, SourceMark } from "./sources/marks";

export default function SkillsPage() {
  const ws = useWs();
  const navigate = useNavigate({ from: skillsRoute.fullPath });
  const { tab = "library" } = skillsRoute.useSearch();
  const [importOpen, setImportOpen] = useState(false);
  const meta = useMeta();
  const setTab = (t: SkillsTab) => void navigate({ search: { tab: t === "library" ? undefined : t }, replace: true });

  return (
    <>
      <PageHeader
        title="Skills"
        description="Checklists review agents follow. A review attaches the skills whose languages or paths match the change; agents read the full text only when they need it."
        actions={
          <>
            {meta && (
              <Button variant="ghost" asChild>
                <a href={`${meta.site_url}/docs/skills/`} target="_blank" rel="noreferrer">
                  <BookOpen /> Docs
                </a>
              </Button>
            )}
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
          <Marketplace ws={ws} onUpdates={() => void navigate({ search: { state: "update" }, replace: true })} />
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const exp = useExport(ws);

  const installs = useInstalls(ws);
  const updates = useUpdates(ws);
  const srcs = useSources(ws);
  const pol = useSourcePolicy(ws);
  const skills = q.data?.skills ?? [];
  const needle = query.trim().toLowerCase();
  const instOf = new Map((installs.data?.installs ?? []).map((i) => [i.ref, i]));
  const updOf = new Map((updates.data?.updates ?? []).map((u) => [u.ref, u]));
  const srcOf = new Map((srcs.data?.sources ?? []).map((x) => [x.id, x]));
  const originOf = (s: SkillItem): Origin | null => {
    const install = instOf.get(s.ref);
    if (!install) return null;
    const src = install.source_id ? srcOf.get(install.source_id) : undefined;
    return { install, update: updOf.get(s.ref), label: install.source ?? `${install.kind} import`, type: src ? src.type : install.source_id || install.kind === "git" ? "git" : "zip", url: src?.url, needsApproval: pol.enterprise && !install.approved };
  };
  const keyOf = (s: SkillItem) => {
    const o = originOf(s);
    return o ? `src:${o.label}` : sourceOf(s);
  };
  const stateOf = (s: SkillItem) => {
    const o = originOf(s);
    return [s.enabled ? "on" : "off", ...(s.market?.status === "revoked" ? ["revoked"] : []), ...(o?.update ? ["update"] : []), ...(o?.needsApproval ? ["approval"] : [])];
  };
  const rows = skills.filter(
    (s) =>
      (!sources.length || sources.includes(keyOf(s))) &&
      (!kinds.length || kinds.includes(s.kind)) &&
      (!langs.length || s.languages.some((l) => langs.includes(l))) &&
      (!agents.length || s.agents.some((a) => agents.includes(a))) &&
      (!states.length || stateOf(s).some((x) => states.includes(x))) &&
      (!needle ||
        s.ref.includes(needle) ||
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

  const { selected, setSelected, toggle, clear } = useSelection(rows.map((s) => s.ref));
  const picked = rows.filter((s) => selected.has(s.ref));
  // A revoked skill goes back on one at a time, with its reason read.
  const toTurnOn = picked.filter((s) => !s.enabled && s.enabled_because !== "revoked");
  const toTurnOff = picked.filter((s) => s.enabled);
  // Built-ins can't be deleted, and deleting an edited built-in resets it: that stays a one-skill action.
  const deletable = picked.filter((s) => s.source === "tenant" && !s.forks_builtin);
  const updatable = picked.filter((s) => originOf(s)?.update);
  const setEnabled = (items: SkillItem[], enabled: boolean) =>
    void bulk
      .run(items, (s) => api(wsPath(ws, `${skillPath(s.ref)}/enabled`), { method: "PUT", body: { enabled } }), {
        done: (n) => `Turned ${enabled ? "on" : "off"} ${countOf(n, "skill")}`,
        invalidate: [["skills"]],
        name: (s) => s.ref,
      })
      .then(clear);
  const deleteAll = () => {
    setConfirmDelete(false);
    void bulk
      .run(
        deletable,
        (s) => (instOf.has(s.ref) ? api(wsPath(ws, "/skill-installs/uninstall"), { body: { ref: s.ref } }) : api(wsPath(ws, skillPath(s.ref)), { method: "DELETE" })),
        { done: (n) => `Deleted ${countOf(n, "skill")}`, invalidate: SOURCE_AREAS, name: (s) => s.ref },
      )
      .then(clear);
  };

  const sourceCount = countBy(skills, keyOf);
  const origins = [...new Map(skills.flatMap((s) => (originOf(s) ? [originOf(s)!] : [])).map((o) => [o.label, o])).values()];
  const sourceOpts: FilterOption[] = [
    ...SOURCES.map((o) => ({ value: o.id, label: o.label, icon: <o.icon />, count: sourceCount.get(o.id) ?? 0 })),
    ...origins.map((o) => ({ value: `src:${o.label}`, label: o.label, icon: <OriginIcon o={o} />, count: sourceCount.get(`src:${o.label}`) ?? 0 })),
  ];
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
    ...(stateCount.get("revoked") ? [{ value: "revoked", label: "Revoked", icon: <ShieldAlert />, count: stateCount.get("revoked") }] : []),
    { value: "update", label: "Update available", icon: <CircleArrowUp />, count: stateCount.get("update") ?? 0 },
    ...(pol.enterprise && (pol.requireApproval || pol.policy === "approved") ? [{ value: "approval", label: "Needs approval", icon: <UserCheck />, count: stateCount.get("approval") ?? 0 }] : []),
  ];

  const open = (s: SkillItem) => void navigate({ to: "/w/$ws/skills/$name", params: { ws, name: s.ref } });
  const actions = (s: SkillItem) => (
    <SkillActions ws={ws} s={s} origin={originOf(s)} canApprove={pol.canManage} onDelete={() => setDeleting(s)} onExport={() => void exp.run(s.ref)} canPublish={!originOf(s)?.install.source_id && !s.forks_builtin && !s.ref.includes("/") && can("skills.publish")} exporting={exp.busy === s.ref} />
  );

  const columns: Column<SkillItem>[] = [
    {
      id: "name",
      header: "Skill",
      sortValue: (s) => s.ref,
      className: "w-full max-w-0",
      cell: (s) => (
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-mono text-sm font-medium">{s.ref}</span>
            <MarketBadge skill={s} />
          </div>
          <div className="truncate text-xs text-muted-foreground">{s.description}</div>
        </div>
      ),
    },
    { id: "source", header: "Source", hideBelow: "@3xl", sortValue: keyOf, cell: (s) => <OriginBadge s={s} o={originOf(s)} /> },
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
              rowId={(s) => s.ref}
              rowLabel={(s) => s.ref}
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
              <SkillCard key={s.ref} ws={ws} s={s} origin={originOf(s)} selected={selected.has(s.ref)} onSelect={(v) => toggle(s.ref, v)} actions={actions(s)} />
            ))}
          </CardGrid>
        ))
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {can("skills.manage") && (
          <>
            {updatable.length > 0 && (
              <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => void navigate({ to: "/w/$ws/skills/$name/update", params: { ws, name: updatable[0]!.ref } })}>
                <CircleArrowUp /> Review {updatable.length === 1 ? "update" : `${updatable.length} updates`}
              </Button>
            )}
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

      <DeleteSkillDialog ws={ws} skill={deleting} installed={!!deleting && instOf.has(deleting.ref)} open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} />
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

/** Where an installed third-party skill came from, and what waits on it. */
interface Origin {
  install: InstallInfo;
  update: UpdateView | undefined;
  label: string;
  type: "git" | "server" | "zip";
  url?: string;
  needsApproval: boolean;
}

function OriginIcon({ o }: { o: Origin }) {
  return o.type === "zip" ? <FileArchive /> : <SourceMark source={{ url: o.url ?? "", type: o.type }} tone="mono" />;
}

function OriginBadge({ s, o }: { s: SkillItem; o: Origin | null }) {
  return o ? <SourceChip name={o.label} kind={o.type} url={o.url} className="max-w-44" /> : <SourceBadge skill={s} />;
}

/** A newer version found by the daily check. Opens the update review; nothing installs by itself. */
function UpdateBadge({ ws, s, u }: { ws: string; s: SkillItem; u: UpdateView }) {
  return (
    <Badge asChild className="gap-1 bg-sky-500/15 text-sky-700 hover:bg-sky-500/25 dark:text-sky-400">
      <Link to="/w/$ws/skills/$name/update" params={{ ws, name: s.ref }}>
        <CircleArrowUp /> {u.to.version !== u.from.version ? `v${u.to.version}` : u.moved ? "Tag moved" : "Update"}
      </Link>
    </Badge>
  );
}

function SkillCard({ ws, s, origin: o, selected, onSelect, actions }: { ws: string; s: SkillItem; origin: Origin | null; selected: boolean; onSelect: (v: boolean) => void; actions: ReactNode }) {
  return (
    <Card size="sm" className={cn("transition-colors", selected && "border-primary ring-1 ring-primary/30", !s.enabled && "bg-muted/30")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2.5">
          <CardCheck checked={selected} onChange={onSelect} label={s.ref} />
          <Link to="/w/$ws/skills/$name" params={{ ws, name: s.ref }} className="min-w-0 truncate font-mono text-sm hover:underline">
            {s.ref}
          </Link>
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-1.5">
          <OriginBadge s={s} o={o} />
          {o?.update && <UpdateBadge ws={ws} s={s} u={o.update} />}
          {o?.needsApproval && (
            <Badge variant="outline" className="gap-1 text-amber-700 dark:text-amber-400">
              <UserCheck /> Needs approval
            </Badge>
          )}
          {s.kind === "language" && (
            <Badge variant="outline" className="gap-1">
              <Languages /> Language pack
            </Badge>
          )}
          <MarketBadge skill={s} />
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
          {!o && s.origin && s.origin !== "editor" && (
            <span className="flex items-center gap-1">
              <FormatIcon format={s.origin} className="size-3.5" /> From {ORIGINS[s.origin].label}
            </span>
          )}
          {o && (
            <span className="flex items-center gap-1" title={`Pinned to ${o.install.pin}`}>
              <Pin className="size-3.5" /> <span className="font-mono">{shortPin(o.install.pin)}</span>
            </span>
          )}
          {o && (
            <span className="flex items-center gap-1">
              <Scale className="size-3.5" /> {o.install.licence || "No licence stated"}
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
function SkillActions({
  ws,
  s,
  origin: o,
  canApprove,
  onDelete,
  onExport,
  canPublish,
  exporting,
}: {
  ws: string;
  s: SkillItem;
  origin: Origin | null;
  canApprove: boolean;
  onDelete: () => void;
  onExport: () => void;
  canPublish: boolean;
  exporting: boolean;
}) {
  const navigate = useNavigate();
  const en = useEnable(ws, s);
  const approve = useWsMutation(ws, () => api(wsPath(ws, "/skill-installs/approve"), { body: { ref: s.ref } }), { invalidate: SOURCE_AREAS, success: `Approved ${s.ref}: it can be turned on` });
  const on = en.on;
  const builtin = s.source === "builtin";
  const open = (customize?: boolean) => void navigate({ to: "/w/$ws/skills/$name", params: { ws, name: s.ref }, search: { customize: customize || undefined } });
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      {/* Waiting for an admin: only an admin can turn it on, by approving it first. */}
      <Switch
        checked={on}
        disabled={en.pending || (!on && !!o?.needsApproval && !canApprove)}
        onCheckedChange={en.set}
        aria-label={o?.needsApproval && !canApprove ? `${s.ref} waits for an admin to approve it` : `Use ${s.ref} in reviews`}
        title={o?.needsApproval && !canApprove ? "An admin has to approve this version first" : undefined}
        className="mx-1"
      />
      <AllowRevokedDialog ws={ws} skill={s} en={en} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${s.ref}`}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onSelect={() => open()}>
            {builtin ? <Eye /> : <Pencil />} {builtin ? "Open" : "Edit"}
          </DropdownMenuItem>
          {o?.update && (
            <DropdownMenuItem onSelect={() => void navigate({ to: "/w/$ws/skills/$name/update", params: { ws, name: s.ref } })}>
              <CircleArrowUp /> Review update
            </DropdownMenuItem>
          )}
          {o?.install.source && (
            <DropdownMenuItem onSelect={() => void navigate({ to: "/w/$ws/skills/market/$source/$name", params: { ws, source: o.install.source!, name: s.name } })}>
              <Store /> Open in Marketplace
            </DropdownMenuItem>
          )}
          {o?.needsApproval && canApprove && (
            <DropdownMenuItem onSelect={() => approve.mutate()} disabled={approve.isPending}>
              <Check /> Approve this version
            </DropdownMenuItem>
          )}
          {builtin && (
            <DropdownMenuItem onSelect={() => open(true)}>
              <GitFork /> Customize
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={onExport} disabled={exporting}>
            <Download /> Export as .md
          </DropdownMenuItem>
          {!builtin && canPublish && (
            <DropdownMenuItem onSelect={() => void navigate({ to: "/w/$ws/skills/$name/publish", params: { ws, name: s.ref } })}>
              <Store /> Publish
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => en.set(!on)}>
            {on ? <PowerOff /> : <Power />} {on ? "Turn off" : "Turn on"}
          </DropdownMenuItem>
          {!builtin && (
            <DropdownMenuItem variant={s.forks_builtin ? "default" : "destructive"} onSelect={onDelete}>
              {s.forks_builtin ? <RotateCcw /> : <Trash2 />} {s.forks_builtin ? "Reset to built-in" : o ? "Uninstall" : "Delete"}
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
