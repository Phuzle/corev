import { ArrowDownToLine, ArrowRight, Bot, Briefcase, Building2, Check, CircleAlert, CircleDot, Cpu, Database, Eye, FilterX, FolderGit2, Info, Layers, Lock, LockKeyhole, type LucideIcon, OctagonAlert, Play, RotateCcw, Search, SearchX, Send, Server, ShieldCheck, TriangleAlert, UserCheck, UsersRound, Workflow } from "lucide-react";
import { Fragment, useState } from "react";
import { cn } from "cn";
import { CardCheck, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useSelection } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { additive, bounded, builtin, controls, currentUser, type Edition, groupOrder, type LayerId, layerOrder, layerWord, members, policies, policyLayers, type PolicySetting, repos, roleMatrix, scopeOptions } from "../data";
import { HostIcon, Locked, PageHeader } from "../kit";
import { useNav } from "../lib/nav";

// ───────────────────────── resolution ─────────────────────────

type Mode = "inherit" | "default" | "lock";
interface Entry {
  mode: "default" | "lock";
  value: string;
  by: string;
}
type Edits = Record<string, Entry | null>;
type Ctx = Partial<Record<LayerId, string>>;

interface TrailItem {
  layer: LayerId;
  scope: string;
  value: string;
  locked: boolean;
  by: string;
  ignored: boolean;
}

interface Resolved {
  id: string;
  value: string;
  from: LayerId | "corev";
  lock?: { layer: LayerId; scope: string; by: string; value: string };
  trail: TrailItem[];
}

const key = (layer: LayerId, scope: string, id: string) => `${layer}|${scope}|${id}`;

function entryAt(edits: Edits, s: PolicySetting, layer: LayerId, scope: string | undefined): Entry | undefined {
  if (!scope) return undefined;
  const k = key(layer, scope, s.id);
  if (k in edits) return edits[k] ?? undefined;
  const e = s.entries.find((x) => x.layer === layer && x.scope === scope);
  return e ? { mode: e.locked ? "lock" : "default", value: e.value, by: e.by } : undefined;
}

function resolve(edits: Edits, s: PolicySetting, layers: LayerId[], ctx: Ctx): Resolved {
  let value = builtin[s.id] ?? "";
  let from: Resolved["from"] = "corev";
  let lock: Resolved["lock"];
  const trail: TrailItem[] = [];
  const parts: string[] = [];
  for (const layer of layers) {
    const scope = ctx[layer];
    const e = entryAt(edits, s, layer, scope);
    if (!e || !scope) continue;
    const ignored = !!lock && !bounded.has(s.id);
    trail.push({ layer, scope, value: e.value, locked: e.mode === "lock", by: e.by, ignored });
    if (ignored) continue;
    value = e.value;
    from = layer;
    parts.push(e.value.replace(/^\+\s*/, ""));
    if (e.mode === "lock" && !lock) lock = { layer, scope, by: e.by, value: e.value };
  }
  if (additive.has(s.id) && parts.length > 1) value = parts.join(", ");
  return { id: s.id, value, from, lock, trail };
}

function lockLabel(layer: LayerId, scope: string) {
  return layer === "instance" ? "instance" : `${layerWord[layer]} ${scope}`;
}

// ───────────────────────── icons ─────────────────────────

const layerIcon: Record<LayerId, LucideIcon> = { instance: Server, org: Building2, team: UsersRound, workspace: Briefcase, repo: FolderGit2, run: Play };

function LayerIcon({ layer, className }: { layer: LayerId; className?: string }) {
  const Icon = layerIcon[layer];
  return <Icon className={className} />;
}

const groupIcon: Record<PolicySetting["group"], LucideIcon> = { Run: Play, Agents: Bot, Models: Cpu, Posting: Send, Data: Database, Guardrails: ShieldCheck };

function GroupIcon({ group, className }: { group: PolicySetting["group"]; className?: string }) {
  const Icon = groupIcon[group];
  return <Icon className={className} />;
}

/** Icon for a select option, where the option is a known thing (severity, mode, agent group). */
function OptionIcon({ id, option }: { id: string; option: string }) {
  if (id === "min-severity") {
    if (option === "critical") return <OctagonAlert className="text-destructive" />;
    if (option === "major") return <TriangleAlert className="text-amber-600 dark:text-amber-400" />;
    if (option === "minor") return <CircleAlert className="text-sky-600 dark:text-sky-400" />;
    return <Info className="text-muted-foreground" />;
  }
  if (id === "mode") return option === "Auto-post" ? <Send /> : option === "Post after approval" ? <UserCheck /> : <Eye />;
  if (id === "group") return <Workflow />;
  return null;
}

/** A setting's value. Connector allowlists get each provider's mark. */
function ValueText({ id, value }: { id: string; value: string }) {
  if (id !== "models" || !value || value === "Any") return <>{value}</>;
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      {value.split(/,\s*/).map((v) => (
        <span key={v} className="inline-flex min-w-0 items-center gap-1">
          <BrandIcon brand={guessBrand(v)} tone="mono" fallback={Server} className="size-3" />
          <span className="truncate">{v}</span>
        </span>
      ))}
    </span>
  );
}

// ───────────────────────── row ─────────────────────────

function ValueControl({ s, value, disabled, onChange, edition }: { s: PolicySetting; value: string; disabled: boolean; onChange: (v: string) => void; edition: Edition }) {
  const c = controls[s.id] ?? { kind: "text" };
  if (c.kind === "switch") {
    return (
      <div className="flex items-center gap-2">
        <Switch checked={value === c.on} disabled={disabled} onCheckedChange={(v) => onChange(v ? c.on : c.off)} aria-label={s.label} />
        <span className="text-sm text-muted-foreground">{value}</span>
      </div>
    );
  }
  if (c.kind === "select") {
    const opts = c.options.filter((o) => edition === "enterprise" || !o.includes("review.autopost"));
    const all = opts.includes(value) ? opts : [value, ...opts];
    return (
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger size="sm" className="w-full min-w-0 sm:w-52" aria-label={s.label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {all.map((o) => (
            <SelectItem key={o} value={o}>
              <OptionIcon id={s.id} option={o} /> {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  return <Input value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label={s.label} className={c.mono ? "h-7 w-full font-mono text-xs sm:w-52" : "h-7 w-full sm:w-52"} />;
}

function Trail({ r, layerLabel }: { r: Resolved; layerLabel: (l: LayerId) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {r.trail.length === 0 && (
        <Badge variant="outline" className="text-muted-foreground">
          <CircleDot /> corev default
        </Badge>
      )}
      {r.trail.map((t, i) => (
        <Fragment key={`${t.layer}-${i}`}>
          {i > 0 && <ArrowRight className="size-3 text-muted-foreground" />}
          <Badge variant="outline" className={t.ignored ? "max-w-56 text-muted-foreground line-through" : "max-w-56"} title={`${layerLabel(t.layer)} ${t.scope} · ${t.locked ? "locked" : "default"} · set by ${t.by}`}>
            {t.locked ? <Lock /> : <LayerIcon layer={t.layer} />}
            <span className="text-muted-foreground">{layerLabel(t.layer)}</span>
            <span className="truncate">
              <ValueText id={r.id} value={t.value} />
            </span>
          </Badge>
        </Fragment>
      ))}
      <span className="ml-1 text-muted-foreground">=</span>
      <span className="min-w-0 truncate font-medium">{r.value ? <ValueText id={r.id} value={r.value} /> : "nothing"}</span>
    </div>
  );
}

type State = Mode | "locked_above";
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
];

/** One setting at the chosen layer: what the table, the cards and the filters need. */
interface Row {
  s: PolicySetting;
  k: string;
  mode: Mode;
  value: string;
  full: Resolved;
  fixed: boolean;
  lockedAbove?: Resolved["lock"];
  ceiling?: Resolved["lock"];
  states: State[];
}

function rowFor(s: PolicySetting, layer: LayerId, scope: string, layers: LayerId[], ctx: Ctx, edits: Edits): Row {
  const idx = layers.indexOf(layer);
  const parent = resolve(edits, s, layers.slice(0, idx), ctx);
  const full = resolve(edits, s, layers.slice(0, idx + 1), ctx);
  const here = entryAt(edits, s, layer, scope);
  const mode: Mode = here ? here.mode : "inherit";
  const fixed = s.id === "ai-header";
  const lockedAbove = !fixed && parent.lock && !bounded.has(s.id) ? parent.lock : undefined;
  return {
    s,
    k: key(layer, scope, s.id),
    mode,
    value: here ? here.value : parent.value,
    full,
    fixed,
    lockedAbove,
    ceiling: parent.lock && bounded.has(s.id) ? parent.lock : undefined,
    states: [fixed ? "lock" : mode, ...(lockedAbove || fixed ? (["locked_above"] as const) : [])],
  };
}

function Controls({ r, part, compact, edition, first, onEdit }: { r: Row; part: "mode" | "value" | "both"; compact?: boolean; edition: Edition; first: boolean; onEdit: (k: string, e: Entry | null) => void }) {
  const me = edition === "enterprise" ? currentUser.name : "you";
  const disabled = r.fixed || !!r.lockedAbove;
  const setMode = (m: string) => {
    if (!m) return;
    if (m === "inherit") onEdit(r.k, null);
    else onEdit(r.k, { mode: m as Entry["mode"], value: r.value, by: me });
  };
  const modes = MODES.map((m) => (m.value === "inherit" && first ? { ...m, label: "corev", icon: CircleDot } : m));
  const el = (
    <div className={cn("flex gap-2", part === "both" && "w-full flex-col sm:w-auto sm:flex-row sm:flex-wrap sm:items-center")}>
      {part !== "value" && (
        <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={r.fixed ? "lock" : r.mode} onValueChange={setMode} disabled={disabled} aria-label={`${r.s.label}: inherit, default or lock`}>
          {modes.map((m) =>
            compact ? (
              <Tooltip key={m.value}>
                <TooltipTrigger asChild>
                  <ToggleGroupItem value={m.value} aria-label={m.label}>
                    <m.icon />
                  </ToggleGroupItem>
                </TooltipTrigger>
                <TooltipContent>{m.label}</TooltipContent>
              </Tooltip>
            ) : (
              <ToggleGroupItem key={m.value} value={m.value}>
                <m.icon data-icon="inline-start" /> {m.label}
              </ToggleGroupItem>
            ),
          )}
        </ToggleGroup>
      )}
      {part !== "mode" && <ValueControl s={r.s} edition={edition} value={r.value} disabled={disabled || r.mode === "inherit"} onChange={(v) => onEdit(r.k, { mode: r.mode === "inherit" ? "default" : (r.mode as Entry["mode"]), value: v, by: me })} />}
    </div>
  );
  if (r.fixed)
    return (
      <Locked layer="corev · not configurable" className={part === "both" ? "w-full sm:w-auto" : undefined}>
        {el}
      </Locked>
    );
  if (r.lockedAbove)
    return (
      <Locked layer={lockLabel(r.lockedAbove.layer, r.lockedAbove.scope)} by={r.lockedAbove.by} className={part === "both" ? "w-full sm:w-auto" : undefined}>
        {el}
      </Locked>
    );
  return el;
}

function Notes({ r }: { r: Row }) {
  return (
    <>
      {r.ceiling && (
        <p className="text-xs text-muted-foreground">
          Can't go above {r.ceiling.value}, locked by {lockLabel(r.ceiling.layer, r.ceiling.scope)} · set by {r.ceiling.by}.
        </p>
      )}
      {r.lockedAbove && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3" /> Locked by {lockLabel(r.lockedAbove.layer, r.lockedAbove.scope)} · set by {r.lockedAbove.by}
        </p>
      )}
      {r.fixed && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3" /> Locked by corev on every post. Not configurable.
        </p>
      )}
    </>
  );
}

const trailOf = (r: Row): Resolved => (r.fixed ? { ...r.full, trail: [], value: "Always on" } : r.full);

// ───────────────────────── page ─────────────────────────

export default function Screen() {
  const { edition, params, go, screen } = useNav();
  const set = (k: string, v: string) => go(screen, { ...params, [k]: v });
  const layers = layerOrder[edition];
  const editionLayers = policyLayers.filter((l) => l.editions.includes(edition));
  const layerLabel = (l: LayerId) => policyLayers.find((x) => x.id === l)?.label ?? l;

  const [layer, setLayer] = useState<LayerId>(edition === "enterprise" ? "org" : "workspace");
  const [scopes, setScopes] = useState<Record<string, string>>({ instance: "corev.acme.dev", org: "Acme Inc.", team: "Payments", workspace: "Personal", repo: "acme/payments" });
  const [edits, setEdits] = useState<Edits>({});
  const [saved, setSaved] = useState<Edits>({});
  const [previewRepo, setPreviewRepo] = useState("acme/payments");
  const [previewMember, setPreviewMember] = useState(members[4].id);
  const [query, setQuery] = useState("");
  const [view, setView] = useViewMode("policies", "table");
  const [sort, setSort] = useState<SortState | null>(null);

  const activeLayer = layers.includes(layer) ? layer : layers[0];
  const visible = policies.filter((p) => edition === "enterprise" || p.personal);

  const ctxFor = (sel: LayerId, repoName = scopes.repo): Ctx => {
    const c: Ctx = { ...scopes };
    if (edition === "enterprise" && sel === "repo") c.team = repos.find((r) => r.name === repoName)?.team;
    if (sel === "repo") c.repo = repoName;
    return c;
  };
  const ctx = ctxFor(activeLayer);

  const dirty = [...new Set([...Object.keys(edits), ...Object.keys(saved)])].filter((k) => JSON.stringify(edits[k]) !== JSON.stringify(saved[k])).length;

  const first = layers.indexOf(activeLayer) === 0;
  const me = edition === "enterprise" ? currentUser.name : "you";
  const onEdit = (k: string, e: Entry | null) => setEdits((cur) => ({ ...cur, [k]: e }));
  const rows = groupOrder.flatMap((g) => visible.filter((p) => p.group === g)).map((s) => rowFor(s, activeLayer, scopes[activeLayer], layers, ctx, edits));
  const q = query.trim().toLowerCase();
  const cats = listParam(params, "category");
  const srcs = listParam(params, "source");
  const sts = listParam(params, "state");
  const shown = rows.filter((r) => (!cats.length || cats.includes(r.s.group)) && (!srcs.length || srcs.includes(r.full.from)) && (!sts.length || r.states.some((x) => sts.includes(x))) && (r.s.label.toLowerCase().includes(q) || r.s.description.toLowerCase().includes(q)));
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((r) => r.s.id));
  const picked = shown.filter((r) => selected.has(r.s.id));
  const editable = picked.filter((r) => !r.fixed && !r.lockedAbove);
  const filtered = !!(q || cats.length || srcs.length || sts.length);
  const reset = () => (setQuery(""), go(screen, { ...params, category: "", source: "", state: "" }));
  // Staged like single edits: nothing is saved until Save.
  const setModeFor = (m: Mode) => {
    setEdits((cur) => ({ ...cur, ...Object.fromEntries(editable.map((r) => [r.k, m === "inherit" ? null : { mode: m, value: r.value, by: me }])) }));
    toast(`${countOf(editable.length, "setting")}: ${MODES.find((x) => x.value === m)!.label.toLowerCase()}`, { description: "Not saved yet. Save to apply." });
    clear();
  };

  const catCount = countBy(rows, (r) => r.s.group);
  const categoryOpts: FilterOption[] = groupOrder.filter((g) => catCount.has(g)).map((g) => ({ value: g, label: g, icon: <GroupIcon group={g} />, count: catCount.get(g) }));
  const srcCount = countBy(rows, (r) => r.full.from);
  const sourceOpts: FilterOption[] = (["corev", ...layers] as const).filter((l) => srcCount.has(l)).map((l) => ({ value: l, label: l === "corev" ? "corev default" : layerLabel(l), icon: l === "corev" ? <CircleDot /> : <LayerIcon layer={l} />, count: srcCount.get(l) }));
  const stCount = countBy(rows, (r) => r.states);
  const stateOpts: FilterOption[] = STATES.filter((x) => stCount.has(x.value)).map((x) => ({ value: x.value, label: x.label, icon: <x.icon className={x.tone} />, count: stCount.get(x.value) }));

  const columns: Column<Row>[] = [
    {
      id: "setting",
      header: "Setting",
      sortValue: (r) => r.s.label,
      className: "min-w-48 whitespace-normal",
      cell: (r) => (
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5 font-medium">
            {r.s.label}
            {(r.lockedAbove || r.fixed) && <Lock className="size-3.5 text-muted-foreground" aria-label="Locked above" />}
          </div>
          <p className="hidden max-w-md text-xs text-muted-foreground @5xl:block">{r.s.description}</p>
        </div>
      ),
    },
    { id: "mode", header: "Mode", sortValue: (r) => MODES.findIndex((m) => m.value === r.mode), cell: (r) => <Controls r={r} part="mode" compact edition={edition} first={first} onEdit={onEdit} /> },
    { id: "value", header: "Value", sortValue: (r) => r.value, cell: (r) => <Controls r={r} part="value" edition={edition} first={first} onEdit={onEdit} /> },
    { id: "source", header: "Set by", hideBelow: "@4xl", sortValue: (r) => (r.full.from === "corev" ? -1 : layers.indexOf(r.full.from as LayerId)), className: "whitespace-normal", cell: (r) => <Trail r={trailOf(r)} layerLabel={layerLabel} /> },
  ];

  const previewCtx = ctxFor("repo", previewRepo);
  const member = members.find((m) => m.id === previewMember) ?? members[0];
  const canAutopost = roleMatrix[member.role].includes("review.autopost");
  const canRun = roleMatrix[member.role].includes("review.run");
  const previewTeam = repos.find((r) => r.name === previewRepo)?.team;

  return (
    <>
      <PageHeader
        title="Policies"
        description="Set a default that lower layers can change, or lock a value so they can't. Each setting shows which layers set it and the value a run gets."
        actions={
          <>
            <Button variant="outline" disabled={dirty === 0} onClick={() => setEdits(saved)}>
              <RotateCcw data-icon="inline-start" /> Discard
            </Button>
            <Button
              disabled={dirty === 0}
              onClick={() => {
                setSaved(edits);
                toast.success(`Saved ${dirty} ${dirty === 1 ? "change" : "changes"}`, { description: edition === "enterprise" ? "Written to the audit log. Applies from the next run." : "Applies from the next run." });
              }}
            >
              <Check data-icon="inline-start" /> Save{dirty > 0 ? ` ${dirty} ${dirty === 1 ? "change" : "changes"}` : ""}
            </Button>
          </>
        }
      />

      <div className="mb-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <ToggleGroup type="single" variant="outline" size="sm" value={activeLayer} onValueChange={(v) => v && (setLayer(v as LayerId), clear())} className="flex-wrap" aria-label="Policy layer">
            {editionLayers.map((l) => (
              <ToggleGroupItem key={l.id} value={l.id}>
                <LayerIcon layer={l.id} /> {l.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {activeLayer === "instance" ? (
            <span className="font-mono text-xs text-muted-foreground">corev.acme.dev</span>
          ) : (
            <Select value={scopes[activeLayer]} onValueChange={(v) => setScopes({ ...scopes, [activeLayer]: v })}>
              <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={`${layerLabel(activeLayer)} scope`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {scopeOptions(activeLayer, edition).map((o) => {
                  const host = activeLayer === "repo" ? repos.find((r) => r.name === o)?.host : undefined;
                  return (
                    <SelectItem key={o} value={o}>
                      {host ? <HostIcon host={host} /> : <LayerIcon layer={activeLayer} />} {o}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          )}
          {activeLayer === "repo" && edition === "enterprise" && ctx.team && <span className="text-xs text-muted-foreground">Team {ctx.team}</span>}
        </div>

        <Card size="sm" className="bg-muted/30">
          <CardContent className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <Info className="mr-1 size-4 text-muted-foreground" />
              {[...layers, "run" as LayerId].map((l, i) => (
                <Fragment key={l}>
                  {i > 0 && <ArrowRight className="size-3 text-muted-foreground" />}
                  <Badge variant={l === activeLayer ? "default" : "outline"}>
                    <LayerIcon layer={l} /> {l === "run" ? "This run" : layerLabel(l)}
                  </Badge>
                </Fragment>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              A run is resolved from left to right. A <span className="font-medium text-foreground">default</span> can be changed by any layer after it. A <span className="font-medium text-foreground">lock</span> can't: later layers
              and the run dialog see the value greyed out, with who locked it.
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="h-8 w-full sm:w-56">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput placeholder="Search settings" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search settings" />
            </InputGroup>
            <MultiSelectFilter label="Category" icon={Layers} options={categoryOpts} value={listParam(params, "category")} onChange={(v) => set("category", joinParam(v))} />
            <MultiSelectFilter label="Set by" icon={Briefcase} options={sourceOpts} value={listParam(params, "source")} onChange={(v) => set("source", joinParam(v))} />
            <MultiSelectFilter label="State" icon={Lock} options={stateOpts} value={listParam(params, "state")} onChange={(v) => set("state", joinParam(v))} />
            {filtered && (
              <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
                Reset
              </Button>
            )}
            <div className="flex items-center gap-2 sm:ml-auto">
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {rows.length}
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
                  <EmptyTitle>No settings match</EmptyTitle>
                  <EmptyDescription>Try another name, category, layer or state.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="outline" size="sm" onClick={reset}>
                    <FilterX data-icon="inline-start" /> Clear filters
                  </Button>
                </EmptyContent>
              </Empty>
            </Card>
          ) : view === "table" ? (
            <Card className="gap-0 py-0">
              <DataTable label="Policies" rows={shown} columns={columns} rowId={(r) => r.s.id} rowLabel={(r) => r.s.label} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} groupBy={(r) => r.s.group} />
            </Card>
          ) : (
            <CardGrid className="sm:grid-cols-1 2xl:grid-cols-2">
              {sortRows(shown, columns, sort).map((r) => {
                const on = selected.has(r.s.id);
                return (
                  <Card key={r.s.id} size="sm" className={cn("min-w-0", on && "ring-2 ring-primary/40")}>
                    <CardHeader>
                      <CardTitle className="flex min-w-0 items-center gap-2.5">
                        <CardCheck checked={on} onChange={(v) => toggle(r.s.id, v)} label={r.s.label} />
                        <span className="truncate">{r.s.label}</span>
                      </CardTitle>
                      <CardDescription className="text-xs">{r.s.description}</CardDescription>
                      <CardAction>
                        <Badge variant="outline" className="text-muted-foreground">
                          <GroupIcon group={r.s.group} /> {r.s.group}
                        </Badge>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="space-y-2.5">
                      <Controls r={r} part="both" edition={edition} first={first} onEdit={onEdit} />
                      <Trail r={trailOf(r)} layerLabel={layerLabel} />
                      <Notes r={r} />
                    </CardContent>
                  </Card>
                );
              })}
            </CardGrid>
          )}

          <BulkBar count={picked.length} onClear={clear}>
            {MODES.map((m) => (
              <Button key={m.value} size="sm" variant="outline" className="h-7 rounded-full" disabled={!editable.length} onClick={() => setModeFor(m.value)}>
                <m.icon /> {m.value === "inherit" && first ? "corev" : m.label}
                {editable.length < picked.length ? ` (${editable.length})` : ""}
              </Button>
            ))}
          </BulkBar>
        </div>

        <div className="min-w-0">
          <Card className="xl:sticky xl:top-20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Eye className="size-4 text-muted-foreground" /> Preview for…
              </CardTitle>
              <CardDescription>What a run gets{edition === "enterprise" ? " for this repo and member" : " in this repo"}, after every layer.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                <Field>
                  <FieldLabel>Repository</FieldLabel>
                  <Select value={previewRepo} onValueChange={setPreviewRepo}>
                    <SelectTrigger size="sm" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {scopeOptions("repo", edition).map((o) => {
                        const host = repos.find((r) => r.name === o)?.host;
                        return (
                          <SelectItem key={o} value={o}>
                            {host ? <HostIcon host={host} /> : <FolderGit2 />} {o}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </Field>
                {edition === "enterprise" && (
                  <Field>
                    <FieldLabel>Member</FieldLabel>
                    <Select value={previewMember} onValueChange={setPreviewMember}>
                      <SelectTrigger size="sm" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {members
                          .filter((m) => m.status === "active")
                          .map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name} · {m.role}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              </div>
              {edition === "enterprise" && (
                <p className="text-xs text-muted-foreground">
                  {previewTeam ? `Team ${previewTeam}. ` : "No team. "}
                  {member.name.split(" ")[0]} {canRun ? "can run reviews" : "can't run reviews"} and {canAutopost ? "can auto-post" : "can't auto-post"}.
                </p>
              )}
              <div className="divide-y rounded-lg border">
                {visible.map((s) => {
                  const r = resolve(edits, s, layers, previewCtx);
                  let value = r.value || "—";
                  if (edition === "enterprise" && s.id === "autopost" && value.includes("review.autopost")) value = canAutopost ? "Allowed" : `Off for ${member.name.split(" ")[0]}`;
                  const locked = s.id === "ai-header" || !!r.lock;
                  return (
                    <div key={s.id} className="flex items-baseline justify-between gap-3 px-3 py-2 text-xs">
                      <span className="shrink-0 text-muted-foreground">{s.label}</span>
                      <span className="flex min-w-0 items-center gap-1 text-right">
                        {locked && <Lock className="size-3 shrink-0 text-muted-foreground" />}
                        <span className="truncate font-medium">
                          <ValueText id={s.id} value={value} />
                        </span>
                        <span className="shrink-0 text-muted-foreground">· {s.id === "ai-header" ? "corev" : r.from === "corev" ? "default" : layerWord[r.from]}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
