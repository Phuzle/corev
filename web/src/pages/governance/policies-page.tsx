import type { PolicyEntry, ResolvedSetting, SettingGroup, SettingMeta } from "@shared/governance";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { ArrowDownToLine, ArrowRight, Bot, Brain, Briefcase, Check, CircleAlert, CircleDot, Cpu, Database, Eye, FilterX, FolderGit2, Gauge, Info, Layers, Lock, LockKeyhole, type LucideIcon, PencilLine, Play, RotateCcw, Search, SearchX, Send, Server, ShieldCheck, UsersRound } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { CardCheck, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Locked, PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";
import { api, qk, useWsQuery, wsPath } from "@/lib/client";
import { formatValue, layerWord, plural, sameValue, useLayer, useRegistry, useResolved, useScopes, useWs } from "./hooks";
import { LoadError, RowsSkeleton, SettingControl, Tip } from "./lib";

// Policies (plan §6): every registry setting, per layer. A layer sets a default
// (lower layers may change it) or locks a value (they can't). The instance layer
// is set by flags and the instance settings, and is read-only here.

/** "team" only in Enterprise: between the org and its repos, for the team's members. */
type View = "instance" | "tenant" | "team" | "repo";
type Mode = "inherit" | "default" | "lock";
type Edit = { value: unknown; locked: boolean } | null;
type Source = ResolvedSetting["source"];
type State = Mode | "locked_above" | "unsaved";

const viewIcon: Record<View | "run", LucideIcon> = { instance: Server, tenant: Briefcase, team: UsersRound, repo: FolderGit2, run: Play };
const groupIcon: Record<SettingGroup, LucideIcon> = { review: Play, memory: Brain, models: Cpu, posting: Send, limits: Gauge, guardrails: ShieldCheck, data: Database, capacity: Bot };
const sourceOrder: Source[] = ["default", "instance", "tenant", "team", "repo", "run"];
const sourceIcon: Record<Source, LucideIcon> = { default: CircleDot, instance: Server, tenant: Briefcase, team: UsersRound, repo: FolderGit2, run: Play };
const MODES: { value: Mode; label: string; icon: LucideIcon }[] = [
  { value: "inherit", label: "Inherit", icon: ArrowDownToLine },
  { value: "default", label: "Default", icon: Check },
  { value: "lock", label: "Lock", icon: Lock },
];
const STATES: { value: State; label: string; icon: LucideIcon; tone?: string }[] = [
  { value: "inherit", label: "Inherits", icon: ArrowDownToLine },
  { value: "default", label: "Default here", icon: Check },
  { value: "lock", label: "Locked here", icon: Lock },
  { value: "locked_above", label: "Locked above", icon: LockKeyhole, tone: "text-muted-foreground" },
  { value: "unsaved", label: "Unsaved", icon: PencilLine, tone: "text-amber-600 dark:text-amber-400" },
];

function ViewIcon({ view, className }: { view: View | "run"; className?: string }) {
  const Icon = viewIcon[view];
  return <Icon className={className} />;
}

/** The layers that set a value, highest first, and what each set. */
function Trail({ def, instance, tenant, team, repo, resolved, showRepo }: { def: SettingMeta; instance?: PolicyEntry; tenant?: PolicyEntry; team?: PolicyEntry; repo?: PolicyEntry; resolved?: ResolvedSetting; showRepo: boolean }) {
  const lockedAt = resolved?.locked_by?.layer;
  const steps = [
    ["instance", instance],
    ["tenant", tenant],
    ["team", team],
    ...(showRepo ? [["repo", repo] as const] : []),
  ].filter((s): s is [View, PolicyEntry] => !!s[1]);
  const order: View[] = ["instance", "tenant", "team", "repo"];
  const ignored = (l: View) => !!lockedAt && lockedAt !== l && order.indexOf(l) > order.indexOf(lockedAt as View) && def.merge !== "min" && def.merge !== "max";
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {steps.length === 0 && (
        <Badge variant="outline" className="text-muted-foreground">
          <CircleDot /> corev default
        </Badge>
      )}
      {steps.map(([l, e], i) => (
        <Fragment key={l}>
          {i > 0 && <ArrowRight className="size-3 text-muted-foreground" aria-hidden />}
          <Badge variant="outline" className={ignored(l) ? "max-w-64 text-muted-foreground line-through" : "max-w-64"} title={`${layerWord(l)} · ${e.locked ? "locked" : "default"}${e.by ? ` · set by ${e.by}` : ""}${ignored(l) ? " · ignored: locked above" : ""}`}>
            {e.locked ? <Lock /> : <ViewIcon view={l} />}
            <span className="text-muted-foreground">{layerWord(l)}</span>
            <span className="truncate">{formatValue(def, e.value)}</span>
          </Badge>
        </Fragment>
      ))}
      <span className="ml-1 text-muted-foreground">=</span>
      <span className="min-w-0 truncate font-medium">{resolved ? formatValue(def, resolved.value) : "…"}</span>
    </div>
  );
}

/** One setting at the chosen layer, with everything the table, the cards and the filters need. */
interface Row {
  def: SettingMeta;
  group: string;
  edit: Edit | undefined;
  mode: Mode;
  /** What the control shows: this layer's value, or the inherited one. */
  value: unknown;
  lockedAbove?: ResolvedSetting["locked_by"];
  source: Source;
  states: State[];
  error?: string;
  trail: ReactNode;
}

function ModeToggle({ row, disabled, compact, onChange }: { row: Row; disabled: boolean; compact?: boolean; onChange: (m: Mode) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={row.mode} onValueChange={(m) => m && onChange(m as Mode)} disabled={disabled} aria-label={`${row.def.label}: inherit, default or lock`}>
      {MODES.map((m) =>
        compact ? (
          <Tip key={m.value} label={m.label}>
            <ToggleGroupItem value={m.value} aria-label={m.label}>
              <m.icon />
            </ToggleGroupItem>
          </Tip>
        ) : (
          <ToggleGroupItem key={m.value} value={m.value}>
            <m.icon data-icon="inline-start" /> {m.label}
          </ToggleGroupItem>
        ),
      )}
    </ToggleGroup>
  );
}

/** The mode toggle and the value control, greyed out with a tooltip when a higher layer locked it. */
function Controls({ row, view, compact, onEdit, part = "both" }: { row: Row; view: View; compact?: boolean; onEdit: (e: Edit) => void; part?: "mode" | "value" | "both" }) {
  const readOnly = view === "instance";
  const disabled = readOnly || !!row.lockedAbove;
  const setMode = (m: Mode) => onEdit(m === "inherit" ? null : { value: row.value, locked: m === "lock" });
  const el = (
    <div className={cn("flex gap-2", part === "both" && "w-full flex-col sm:w-auto sm:flex-row sm:flex-wrap sm:items-center")}>
      {part !== "value" &&
        (readOnly ? (
          <StateBadge state={row.mode} />
        ) : (
          <ModeToggle row={row} disabled={disabled} compact={compact} onChange={setMode} />
        ))}
      {part !== "mode" && <SettingControl id={`policy-${view}-${row.def.key}`} def={row.def} compact value={row.value} disabled={disabled || row.mode === "inherit"} onChange={(v) => onEdit({ value: v, locked: row.mode === "lock" })} />}
    </div>
  );
  return row.lockedAbove ? (
    <Locked layer={layerWord(row.lockedAbove.layer)} by={row.lockedAbove.by} className={part === "both" ? "w-full sm:w-auto" : undefined}>
      {el}
    </Locked>
  ) : (
    el
  );
}

function StateBadge({ state }: { state: State }) {
  const s = STATES.find((x) => x.value === state)!;
  return (
    <Badge variant="outline" className={cn("text-muted-foreground", s.tone)}>
      <s.icon /> {s.label}
    </Badge>
  );
}

/** The notes under a setting: locked above, and why the last save failed. */
function Notes({ row }: { row: Row }) {
  return (
    <>
      {row.lockedAbove && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3 shrink-0" aria-hidden /> Locked at the {layerWord(row.lockedAbove.layer)} level{row.lockedAbove.by ? ` by ${row.lockedAbove.by}` : ""}: this layer can't change it.
        </p>
      )}
      {row.error && (
        <p role="alert" className="flex items-start gap-1 text-xs text-destructive">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> Not saved: {row.error}
        </p>
      )}
    </>
  );
}

function PolicyCard({ row, view, selected, onSelect, onEdit }: { row: Row; view: View; selected: boolean; onSelect: (on: boolean) => void; onEdit: (e: Edit) => void }) {
  const Icon = groupIcon[row.def.group] ?? ShieldCheck;
  return (
    <Card size="sm" className={cn("min-w-0", selected && "ring-2 ring-primary/40")} data-dirty={row.edit !== undefined || undefined}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2.5">
          <CardCheck checked={selected} onChange={onSelect} label={row.def.label} />
          <label htmlFor={`policy-${view}-${row.def.key}`} className="min-w-0 truncate">
            {row.def.label}
          </label>
          {row.edit !== undefined && <Badge variant="secondary">Unsaved</Badge>}
        </CardTitle>
        {row.def.help && <CardDescription className="text-xs">{row.def.help}</CardDescription>}
        <CardAction>
          <Badge variant="outline" className="text-muted-foreground">
            <Icon /> {row.group}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-2.5">
        <Controls row={row} view={view} onEdit={onEdit} />
        {row.trail}
        <Notes row={row} />
        <p className="truncate font-mono text-xs text-muted-foreground">{row.def.key}</p>
      </CardContent>
    </Card>
  );
}

export default function Page() {
  const ws = useWs();
  const qc = useQueryClient();
  const can = useCan(ws);
  const registry = useRegistry(ws);
  const scopes = useScopes(ws);
  const [view, setView] = useState<View>("tenant");
  const [repo, setRepo] = useState("");
  const [team, setTeam] = useState("");
  const enterprise = useMeta()?.edition === "enterprise";
  const tenantWord = enterprise ? "Organization" : "Workspace";
  const teams = useWsQuery<{ id: string; name: string }[]>(ws, "/teams", { enabled: enterprise });
  const [newRepo, setNewRepo] = useState("");
  const [previewRepo, setPreviewRepo] = useState("");
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [categories, setCategories] = useUrlList("category");
  const [sources, setSources] = useUrlList("source");
  const [stateFilter, setStateFilter] = useUrlList("state");
  const clearUrl = useClearUrl();
  const [mode, setViewMode] = useViewMode("policies", "table");
  const [sort, setSort] = useState<SortState | null>(null);

  const tenantLayer = useLayer(ws, "tenant");
  const repoLayer = useLayer(ws, "repo", repo, view === "repo" && !!repo);
  const teamLayer = useLayer(ws, "team", team, view === "team" && !!team);
  const resolvedTop = useResolved(ws);
  const resolvedRepo = useResolved(ws, view === "repo" && repo ? repo : undefined);
  const preview = useResolved(ws, previewRepo || undefined);

  const repoOptions = useMemo(() => [...new Set([...(scopes.data?.with_entries ?? []), ...(scopes.data?.seen ?? [])])].sort(), [scopes.data]);
  const activeRepo = view === "repo" ? repo : view === "team" ? team : "";
  const layerEntries = view === "instance" ? scopes.data?.instance : view === "tenant" ? tenantLayer.data : view === "team" ? teamLayer.data : repoLayer.data;
  const dirty = Object.keys(edits).length;
  const sourceWord = (s: Source) => (s === "default" ? "corev default" : s === "tenant" ? tenantWord : s === "repo" ? "Repository" : s === "team" ? "Team" : s === "run" ? "This run" : "Instance");

  const save = async () => {
    setSaving(true);
    const failed: Record<string, string> = {};
    let ok = 0;
    for (const [key, e] of Object.entries(edits)) {
      try {
        await api(wsPath(ws, "/policy"), { method: "PUT", body: { layer: view === "instance" ? "tenant" : view, scope: activeRepo || undefined, key, value: e ? e.value : null, locked: e?.locked ?? false } });
        ok++;
      } catch (err) {
        failed[key] = (err as Error).message;
      }
    }
    setSaving(false);
    setErrors(failed);
    setEdits((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => k in failed)));
    void qc.invalidateQueries({ queryKey: qk(ws, "policy") });
    void qc.invalidateQueries({ queryKey: qk(ws, "usage") });
    if (ok) toast.success(`Saved ${plural(ok, "change")}`, { description: "Applies from the next run." });
    if (Object.keys(failed).length) toast.error(`Couldn't save ${plural(Object.keys(failed).length, "setting")}`, { description: Object.values(failed)[0] });
  };

  /** Records an edit; one that matches what's stored drops out of the unsaved set. */
  const stage = (key: string, e: Edit) => {
    const stored = layerEntries?.[key];
    const same = e === null ? !stored : !!stored && sameValue(stored.value, e.value) && !!stored.locked === e.locked;
    setEdits((cur) => {
      const next = { ...cur };
      if (same) delete next[key];
      else next[key] = e;
      return next;
    });
  };

  const settings = registry.data?.settings ?? [];
  const forView = (d: SettingMeta) => (enterprise || !d.enterprise) && (view === "instance" ? true : d.layers.includes(view));
  const resolved = view === "repo" ? resolvedRepo.data : resolvedTop.data;

  const all: Row[] = (registry.data?.groups ?? []).flatMap((g) =>
    settings
      .filter((d) => d.group === g.id && forView(d))
      .map((def): Row => {
        const r = resolved?.[def.key];
        const lockedAbove =
          view === "instance"
            ? undefined
            : view === "tenant"
              ? r?.locked_by?.layer === "instance"
                ? r.locked_by
                : undefined
              : view === "team"
                ? r?.locked_by && (r.locked_by.layer === "instance" || r.locked_by.layer === "tenant")
                  ? r.locked_by
                  : undefined
                : r?.locked_by && r.locked_by.layer !== "repo"
                  ? r.locked_by
                  : undefined;
        // What this layer inherits: the value with this layer's own entry left out.
        const parentValue =
          view === "repo"
            ? resolvedTop.data?.[def.key]?.value
            : view === "team"
              ? (tenantLayer.data?.[def.key]?.value ?? scopes.data?.instance[def.key]?.value ?? def.default)
              : view === "tenant"
                ? (scopes.data?.instance[def.key]?.value ?? def.default)
                : def.default;
        const here = layerEntries?.[def.key];
        const edit = edits[def.key];
        const current: Edit = edit === undefined ? (here ? { value: here.value, locked: !!here.locked } : null) : edit;
        const m: Mode = current ? (current.locked ? "lock" : "default") : "inherit";
        return {
          def,
          group: g.label,
          edit,
          mode: m,
          value: current ? current.value : parentValue,
          lockedAbove,
          source: r?.source ?? "default",
          states: [m, ...(lockedAbove ? (["locked_above"] as const) : []), ...(edit !== undefined ? (["unsaved"] as const) : [])],
          error: errors[def.key],
          trail: <Trail def={def} instance={scopes.data?.instance[def.key]} tenant={tenantLayer.data?.[def.key]} team={view === "team" ? teamLayer.data?.[def.key] : undefined} repo={repoLayer.data?.[def.key]} resolved={r} showRepo={view === "repo"} />,
        };
      }),
  );

  const q = query.trim().toLowerCase();
  const shown = all.filter(
    (r) =>
      (!categories.length || categories.includes(r.def.group)) &&
      (!sources.length || sources.includes(r.source)) &&
      (!stateFilter.length || r.states.some((s) => stateFilter.includes(s))) &&
      (r.def.label.toLowerCase().includes(q) || r.def.key.toLowerCase().includes(q) || r.def.help.toLowerCase().includes(q)),
  );
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((r) => r.def.key));
  const picked = shown.filter((r) => selected.has(r.def.key));
  const editable = view === "instance" ? [] : picked.filter((r) => !r.lockedAbove);
  const filtered = !!(q || categories.length || sources.length || stateFilter.length);
  const resetFilters = () => {
    setQuery("");
    clearUrl(["category", "source", "state"]);
  };
  // Bulk changes are staged like single ones: nothing is written until Save (one policy.set per setting).
  const setModeFor = (rows: Row[], m: Mode) => {
    for (const r of rows) stage(r.def.key, m === "inherit" ? null : { value: r.value, locked: m === "lock" });
    toast(`${countOf(rows.length, "setting")}: ${MODES.find((x) => x.value === m)!.label.toLowerCase()}`, { description: "Not saved yet. Save to apply." });
    clear();
  };

  const switchView = (v: View) => {
    if (dirty && !confirm(`Discard ${plural(dirty, "unsaved change")}?`)) return;
    setEdits({});
    setErrors({});
    clear();
    setView(v);
  };

  const categoryCount = countBy(all, (r) => r.def.group);
  const categoryOpts: FilterOption[] = (registry.data?.groups ?? [])
    .filter((g) => categoryCount.has(g.id))
    .map((g) => {
      const Icon = groupIcon[g.id] ?? ShieldCheck;
      return { value: g.id, label: g.label, icon: <Icon />, count: categoryCount.get(g.id) };
    });
  const sourceCount = countBy(all, (r) => r.source);
  const sourceOpts: FilterOption[] = sourceOrder
    .filter((s) => sourceCount.has(s))
    .map((s) => {
      const Icon = sourceIcon[s];
      return { value: s, label: sourceWord(s), icon: <Icon />, count: sourceCount.get(s) };
    });
  const stateCount = countBy(all, (r) => r.states);
  const stateOpts: FilterOption[] = STATES.filter((s) => stateCount.has(s.value)).map((s) => ({ value: s.value, label: s.label, icon: <s.icon className={s.tone} />, count: stateCount.get(s.value) }));

  const columns: Column<Row>[] = [
    {
      id: "setting",
      header: "Setting",
      sortValue: (r) => r.def.label,
      className: "min-w-48 whitespace-normal",
      cell: (r) => (
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <label htmlFor={`policy-${view}-${r.def.key}`} className="font-medium">
              {r.def.label}
            </label>
            {r.lockedAbove && <Lock className="size-3.5 text-muted-foreground" aria-label="Locked above" />}
            {r.edit !== undefined && <Badge variant="secondary">Unsaved</Badge>}
          </div>
          <p className="hidden max-w-md text-xs text-muted-foreground @5xl:block">{r.def.help}</p>
          <p className="font-mono text-xs text-muted-foreground">{r.def.key}</p>
          {r.error && (
            <p role="alert" className="flex items-start gap-1 text-xs text-destructive">
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> Not saved: {r.error}
            </p>
          )}
        </div>
      ),
    },
    { id: "mode", header: "Mode", sortValue: (r) => MODES.findIndex((m) => m.value === r.mode), cell: (r) => <Controls row={r} view={view} compact part="mode" onEdit={(e) => stage(r.def.key, e)} /> },
    { id: "value", header: "Value", sortValue: (r) => formatValue(r.def, r.value), cell: (r) => <Controls row={r} view={view} part="value" onEdit={(e) => stage(r.def.key, e)} /> },
    { id: "source", header: "Set by", hideBelow: "@4xl", sortValue: (r) => sourceOrder.indexOf(r.source), className: "whitespace-normal", cell: (r) => r.trail },
  ];

  const loading =
    registry.isLoading || scopes.isLoading || resolvedTop.isLoading || (view === "tenant" && tenantLayer.isLoading) || (view === "team" && !!team && teamLayer.isLoading) || (view === "repo" && !!repo && (repoLayer.isLoading || resolvedRepo.isLoading));
  const loadError = registry.error ?? scopes.error ?? resolvedTop.error ?? tenantLayer.error ?? teamLayer.error ?? repoLayer.error;
  const picking = (view === "team" && !team) || (view === "repo" && !repo);

  return (
    <>
      <PageHeader
        title="Policies"
        description="Set a default that lower layers can change, or lock a value so they can't. Each setting shows which layers set it and the value a run gets."
        actions={
          view !== "instance" && (
            <>
              <Button variant="outline" disabled={!dirty || saving} onClick={() => (setEdits({}), setErrors({}))}>
                <RotateCcw data-icon="inline-start" /> Discard
              </Button>
              <Need ws={ws} perm="policy.manage">
                <Button disabled={!dirty || saving} onClick={save}>
                  {saving ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} Save{dirty ? ` ${plural(dirty, "change")}` : ""}
                </Button>
              </Need>
            </>
          )
        }
      />

      <div className="mb-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => v && switchView(v as View)} className="flex-wrap" aria-label="Policy layer">
            <ToggleGroupItem value="instance">
              <Server /> Instance
            </ToggleGroupItem>
            <ToggleGroupItem value="tenant">
              <Briefcase /> {tenantWord}
            </ToggleGroupItem>
            {enterprise && (
              <ToggleGroupItem value="team">
                <UsersRound /> Team
              </ToggleGroupItem>
            )}
            <ToggleGroupItem value="repo">
              <FolderGit2 /> Repository
            </ToggleGroupItem>
          </ToggleGroup>
          {view === "team" && (
            <Select value={team} onValueChange={(v) => (dirty && !confirm(`Discard ${plural(dirty, "unsaved change")}?`) ? null : (setEdits({}), setErrors({}), setTeam(v)))}>
              <SelectTrigger size="sm" className="w-full sm:w-60" aria-label="Team">
                <SelectValue placeholder={teams.data?.length ? "Pick a team…" : "No teams yet"} />
              </SelectTrigger>
              <SelectContent>
                {(teams.data ?? []).map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    <UsersRound /> {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {view === "repo" && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Select value={repo} onValueChange={(v) => (dirty && !confirm(`Discard ${plural(dirty, "unsaved change")}?`) ? null : (setEdits({}), setErrors({}), setRepo(v)))}>
                <SelectTrigger size="sm" className="w-full sm:w-60" aria-label="Repository">
                  <SelectValue placeholder={repoOptions.length ? "Pick a repository…" : "No repositories yet"} />
                </SelectTrigger>
                <SelectContent>
                  {repoOptions.map((r) => (
                    <SelectItem key={r} value={r}>
                      <FolderGit2 /> {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const r = newRepo.trim();
                  if (!r) return;
                  setRepo(r);
                  setNewRepo("");
                  setEdits({});
                }}
              >
                <Input className="h-8 w-full font-mono text-xs sm:w-44" placeholder="owner/repo" aria-label="Another repository" value={newRepo} onChange={(e) => setNewRepo(e.target.value)} />
                <Button type="submit" variant="outline" size="sm" disabled={!newRepo.trim()}>
                  <FolderGit2 data-icon="inline-start" /> Open
                </Button>
              </form>
            </div>
          )}
        </div>

        <Card size="sm" className="bg-muted/30">
          <CardContent className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <Info className="mr-1 size-4 text-muted-foreground" aria-hidden />
              {(enterprise ? (["instance", "tenant", "team", "repo", "run"] as const) : (["instance", "tenant", "repo", "run"] as const)).map((l, i) => (
                <Fragment key={l}>
                  {i > 0 && <ArrowRight className="size-3 text-muted-foreground" aria-hidden />}
                  <Badge variant={l === view ? "default" : "outline"}>
                    <ViewIcon view={l} /> {l === "run" ? "This run" : l === "tenant" ? tenantWord : l === "team" ? "Team" : l === "repo" ? "Repository" : "Instance"}
                  </Badge>
                </Fragment>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              A run is resolved from left to right. A <span className="font-medium text-foreground">default</span> can be changed by any layer after it. A <span className="font-medium text-foreground">lock</span> can't: later layers and the run dialog
              see the value greyed out, with where it was locked.
              {view === "instance" && " The instance layer comes from flags and instance settings; it's read-only here."}
              {view === "team" && " A team's layer applies to runs its members start. Someone in several teams gets them in name order."}
            </p>
          </CardContent>
        </Card>
      </div>

      {loadError && <LoadError what="policies" error={loadError} />}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          {!picking && (
            <div className="flex flex-wrap items-center gap-2">
              <InputGroup className="h-8 w-full sm:w-56">
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput placeholder="Search settings" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search settings" />
              </InputGroup>
              <MultiSelectFilter label="Category" icon={Layers} options={categoryOpts} value={categories} onChange={setCategories} />
              <MultiSelectFilter label="Set by" icon={Briefcase} options={sourceOpts} value={sources} onChange={setSources} />
              <MultiSelectFilter label="State" icon={Lock} options={stateOpts} value={stateFilter} onChange={setStateFilter} />
              {filtered && (
                <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
                  Reset
                </Button>
              )}
              <div className="flex items-center gap-2 sm:ml-auto">
                {registry.data && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {shown.length} of {all.length}
                  </span>
                )}
                {mode === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
                <ViewToggle value={mode} onChange={setViewMode} />
              </div>
            </div>
          )}

          {view === "team" && !team ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <UsersRound className="size-4 text-muted-foreground" aria-hidden /> Pick a team
                </CardTitle>
                <CardDescription>Team policies apply to reviews its members run, on top of the organization's and under each repository's. A lock here wins over the repository's value.</CardDescription>
              </CardHeader>
            </Card>
          ) : view === "repo" && !repo ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FolderGit2 className="size-4 text-muted-foreground" aria-hidden /> Pick a repository
                </CardTitle>
                <CardDescription>Repo policies apply to reviews of that repository, on top of the workspace's. Pick one corev has reviewed, or type owner/repo.</CardDescription>
              </CardHeader>
            </Card>
          ) : loading ? (
            <RowsSkeleton rows={6} />
          ) : shown.length === 0 && all.length > 0 ? (
            <Card>
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <SearchX />
                  </EmptyMedia>
                  <EmptyTitle>No settings match</EmptyTitle>
                  <EmptyDescription>Try another name, category, layer or state.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="outline" size="sm" onClick={resetFilters}>
                    <FilterX data-icon="inline-start" /> Clear filters
                  </Button>
                </EmptyContent>
              </Empty>
            </Card>
          ) : mode === "table" ? (
            <Card className="gap-0 py-0">
              <DataTable
                label={`Policies at the ${layerWord(view)} layer`}
                rows={shown}
                columns={columns}
                rowId={(r) => r.def.key}
                rowLabel={(r) => r.def.label}
                selected={selected}
                onSelectedChange={setSelected}
                sort={sort}
                onSortChange={setSort}
                groupBy={(r) => r.group}
              />
            </Card>
          ) : (
            <CardGrid className="sm:grid-cols-1 2xl:grid-cols-2">
              {sortRows(shown, columns, sort).map((r) => (
                <PolicyCard key={r.def.key} row={r} view={view} selected={selected.has(r.def.key)} onSelect={(on) => toggle(r.def.key, on)} onEdit={(e) => stage(r.def.key, e)} />
              ))}
            </CardGrid>
          )}

          <BulkBar count={picked.length} onClear={clear}>
            {view !== "instance" && can("policy.manage") ? (
              MODES.map((m) => (
                <Button key={m.value} size="sm" variant="outline" className="h-7 rounded-full" disabled={!editable.length} onClick={() => setModeFor(editable, m.value)}>
                  <m.icon /> {m.label}
                  {editable.length < picked.length ? ` (${editable.length})` : ""}
                </Button>
              ))
            ) : (
              <span className="px-1 text-xs text-muted-foreground">{view === "instance" ? "The instance layer is read-only" : "You can't change policies"}</span>
            )}
          </BulkBar>
        </div>

        <div className="min-w-0">
          <Card className="xl:sticky xl:top-20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Eye className="size-4 text-muted-foreground" aria-hidden /> What a run gets
              </CardTitle>
              <CardDescription>Every setting after every layer, as saved.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Field>
                <FieldLabel htmlFor="preview-repo">Repository</FieldLabel>
                <Select value={previewRepo || "__none"} onValueChange={(v) => setPreviewRepo(v === "__none" ? "" : v)}>
                  <SelectTrigger id="preview-repo" size="sm" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">
                      <Briefcase /> Workspace only
                    </SelectItem>
                    {repoOptions.map((r) => (
                      <SelectItem key={r} value={r}>
                        <FolderGit2 /> {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>Unsaved changes aren't included.</FieldDescription>
              </Field>
              {preview.error ? (
                <p className="text-sm text-destructive">{preview.error.message}</p>
              ) : !preview.data ? (
                <RowsSkeleton rows={3} />
              ) : (
                <ul className="divide-y rounded-lg border">
                  {settings
                    .filter((d) => !d.enterprise && d.group !== "capacity")
                    .map((d) => {
                      const r = preview.data[d.key];
                      return (
                        <li key={d.key} className="flex items-baseline justify-between gap-3 px-3 py-2 text-xs">
                          <span className="min-w-0 truncate text-muted-foreground">{d.label}</span>
                          <span className="flex min-w-0 items-center gap-1 text-right">
                            {r?.locked_by && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Locked" />}
                            <span className="truncate font-medium">{formatValue(d, r?.value)}</span>
                            <span className="shrink-0 text-muted-foreground">· {layerWord(r?.source ?? "default")}</span>
                          </span>
                        </li>
                      );
                    })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
