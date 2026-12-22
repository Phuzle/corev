// Marketplace → Sources: git repos and private servers that skills install from, as cards or a table,
// with the skills.sources and skills.require_approval policies, and the Add source dialog.
import { cn } from "cn";
import {
  BadgeCheck,
  BookOpen,
  Building2,
  Check,
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  CircleDashed,
  Clock,
  Copy,
  Ellipsis,
  EyeOff,
  FileArchive,
  FileBadge,
  FilterX,
  FolderTree,
  Fingerprint,
  GitBranch,
  Globe,
  KeyRound,
  KeySquare,
  Layers,
  Link2,
  Lock,
  LockOpen,
  type LucideIcon,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Store,
  Tag,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  WifiOff,
  Zap,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { type BrandId, BrandIcon, brandTitle } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { newRegistryProbe, newSourceProbe, requireApproval, type SkillRegistry, type SourcesPolicy, sourcesPolicy } from "../data";
import { Code, Locked, LockBadge } from "../kit";
import { useNav } from "../lib/nav";

// ───────────────────────── host marks ─────────────────────────

function registryHostBrand(url: string): BrandId | undefined {
  const host = urlHost(url);
  if (/github/i.test(host)) return "github";
  if (/gitlab/i.test(host)) return "gitlab";
  if (/bitbucket/i.test(host)) return "bitbucket";
  if (/codeberg/i.test(host)) return "codeberg";
  if (/gitea/i.test(host)) return "gitea";
  if (/dev\.azure\.com|visualstudio\.com/i.test(host)) return "azuredevops";
  return undefined;
}

/** Host part of an https or ssh URL: git@github.acme.dev:platform/x.git → github.acme.dev */
export function urlHost(url: string) {
  return url
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .split(/[/:]/)[0];
}

/** A git URL's host mark: the brand when there is one, else the fallback. */
export function GitHostIcon({ url, tone, fallback = Globe, className }: { url: string; tone?: "color" | "mono"; fallback?: LucideIcon; className?: string }) {
  const brand = registryHostBrand(url);
  return <BrandIcon brand={brand} tone={tone} fallback={fallback} title={brand && brandTitle(brand)} className={className} />;
}

/** A source's mark: a private server is always Server; a git repo shows its host's brand, or Server / Globe. */
export function SourceMark({ source, tone, className }: { source: Pick<SkillRegistry, "url" | "kind"> & { type?: SkillRegistry["type"] }; tone?: "color" | "mono"; className?: string }) {
  if (source.type === "server") return <Server className={cn("shrink-0", className)} aria-label="Private server" />;
  const brand = registryHostBrand(source.url);
  return (
    <BrandIcon
      brand={brand}
      tone={tone}
      fallback={source.kind === "private" ? Server : Globe}
      title={brand ? brandTitle(brand) : source.kind === "private" ? "Private git server" : "Git server"}
      className={className}
    />
  );
}

/** A source's mark in a small tile. */
export function RegistryTile({ registry, className }: { registry: Pick<SkillRegistry, "url" | "kind"> & { type?: SkillRegistry["type"] }; className?: string }) {
  return (
    <span className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-md border bg-background", className)}>
      <SourceMark source={registry} />
    </span>
  );
}

// ───────────────────────── policy ─────────────────────────

const policyMeta: Record<SourcesPolicy, { label: string; detail: string; icon: LucideIcon }> = {
  any: { label: "Any source", detail: "Any git repo, private server or import.", icon: Layers },
  approved: { label: "Approved sources", detail: "Only sources an admin approved. Imports need approval too.", icon: ShieldCheck },
  marketplace: { label: "Marketplace only", detail: "Only phuzle/corev-skills. No other sources or imports.", icon: Store },
};

/** Whether skills.sources lets a source's skills show and install. */
export function sourceAllowed(r: SkillRegistry, policy: SourcesPolicy) {
  if (policy === "marketplace") return !!r.official;
  if (policy === "approved") return r.approved;
  return true;
}

function PolicyCard({ policy, setPolicy }: { policy: SourcesPolicy; setPolicy: (p: SourcesPolicy) => void }) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const lock = sourcesPolicy.enterprise;
  const [approval, setApproval] = useState(requireApproval.value);
  return (
    <Card size="sm">
      <CardContent className="space-y-4">
        <Field>
          <FieldTitle id="src-policy-label" className="flex flex-wrap items-center gap-2">
            Where skills can come from
            <Code className="text-[11px] font-normal">skills.sources</Code>
            {enterprise && <LockBadge layer={lock.layer} by={lock.by} />}
          </FieldTitle>
          {enterprise ? (
            <Locked layer={lock.layer} by={lock.by} className="w-full sm:w-fit">
              <PolicyToggle value={policy} disabled />
            </Locked>
          ) : (
            <PolicyToggle
              value={policy}
              onChange={(p) => {
                setPolicy(p);
                toast.info(`Skills from: ${policyMeta[p].label.toLowerCase()}`, { description: policyMeta[p].detail });
              }}
            />
          )}
          <FieldDescription>{policyMeta[policy].detail} Skills already installed keep working; they stop getting updates from a source that's no longer allowed.</FieldDescription>
        </Field>
        {enterprise && (
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle className="flex flex-wrap items-center gap-2">
                <UserCheck className="size-4 text-muted-foreground" /> An admin turns on new skills and updates
                <Code className="text-[11px] font-normal">skills.require_approval</Code>
              </FieldTitle>
              <FieldDescription>Anyone can install and review a skill. It stays off until an admin approves it; updates go through the same step.</FieldDescription>
            </FieldContent>
            <Switch
              checked={approval}
              onCheckedChange={(v) => {
                setApproval(v);
                toast.info(v ? "New skills wait for an admin" : "Members can turn on skills they review");
              }}
              aria-label="An admin turns on new skills and updates"
            />
          </Field>
        )}
      </CardContent>
    </Card>
  );
}

function PolicyToggle({ value, onChange, disabled }: { value: SourcesPolicy; onChange?: (p: SourcesPolicy) => void; disabled?: boolean }) {
  const { edition } = useNav();
  // "Approved sources" needs an admin to approve: Enterprise only.
  const options = (Object.keys(policyMeta) as SourcesPolicy[]).filter((p) => edition === "enterprise" || p !== "approved");
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      spacing={0}
      value={value}
      disabled={disabled}
      onValueChange={(v) => v && onChange?.(v as SourcesPolicy)}
      aria-labelledby="src-policy-label"
      className="w-full sm:w-fit"
    >
      {options.map((p) => {
        const M = policyMeta[p].icon;
        return (
          <ToggleGroupItem key={p} value={p} className="flex-1 px-3 sm:flex-none">
            <M /> {policyMeta[p].label}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}

// ───────────────────────── status ─────────────────────────

type Status = "ok" | "updates" | "moved" | "offline" | "unapproved";
const statusMeta: Record<Status, { label: string; icon: LucideIcon }> = {
  ok: { label: "Up to date", icon: CircleCheck },
  updates: { label: "Updates to review", icon: CircleArrowUp },
  moved: { label: "Tag moved", icon: Tag },
  offline: { label: "Can't reach", icon: WifiOff },
  unapproved: { label: "Not approved", icon: CircleDashed },
};

function statuses(r: SkillRegistry): Status[] {
  const out: Status[] = [];
  if (r.status === "offline") out.push("offline");
  if (r.status === "moved") out.push("moved");
  if (r.updates) out.push("updates");
  if (!r.approved) out.push("unapproved");
  if (out.length === 0) out.push("ok");
  return out;
}

const statusRank = (r: SkillRegistry) => ["offline", "moved", "updates", "unapproved", "ok"].indexOf(statuses(r)[0]);

/** The one line that says what needs doing about a source, if anything. */
function StatusLine({ r, hidden }: { r: SkillRegistry; hidden: boolean }) {
  const { href, edition } = useNav();
  const line = (icon: ReactNode, text: ReactNode, tone: string) => <p className={cn("flex items-start gap-1.5 text-xs", tone)}>{icon}<span className="min-w-0">{text}</span></p>;
  const warn = "text-amber-700 dark:text-amber-400";
  return (
    <div className="space-y-1">
      {r.status === "offline" && line(<WifiOff className="mt-px size-3.5 shrink-0" />, <>{r.statusNote}. Installed skills keep working from their saved copy.</>, warn)}
      {r.status === "moved" &&
        line(
          <Tag className="mt-px size-3.5 shrink-0" />,
          <>
            {r.statusNote}. Installed skills stay on <Code className="text-[11px]">{r.pin}</Code> until you{" "}
            <a href={href("skill-install-moved")} className="underline underline-offset-4">
              review the change
            </a>
            .
          </>,
          warn,
        )}
      {!!r.updates && line(<CircleArrowUp className="mt-px size-3.5 shrink-0" />, `${r.updates} installed ${r.updates === 1 ? "skill has an update" : "skills have updates"} to review`, "text-sky-700 dark:text-sky-400")}
      {!r.approved && line(hidden ? <EyeOff className="mt-px size-3.5 shrink-0" /> : <CircleDashed className="mt-px size-3.5 shrink-0" />, hidden ? "Not approved: its skills are hidden" : "Not approved", hidden ? warn : "text-muted-foreground")}
      {statuses(r)[0] === "ok" && line(<CircleCheck className="mt-px size-3.5 shrink-0" />, edition === "enterprise" && r.approved && !r.official ? "Approved · up to date" : "Up to date", "text-emerald-700 dark:text-emerald-400")}
    </div>
  );
}

function StatusBadge({ r }: { r: SkillRegistry }) {
  const st = statuses(r)[0];
  const M = statusMeta[st].icon;
  const cls: Record<Status, string> = {
    ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    updates: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
    moved: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    offline: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    unapproved: "",
  };
  return (
    <Badge variant={st === "unapproved" ? "outline" : "default"} className={cn("gap-1", cls[st])}>
      <M /> {st === "updates" ? `${r.updates} ${r.updates === 1 ? "update" : "updates"}` : statusMeta[st].label}
    </Badge>
  );
}

function TypeBadge({ r }: { r: SkillRegistry }) {
  return (
    <Badge variant="outline" className="gap-1">
      {r.type === "server" ? <Server /> : <GitBranch />} {r.type === "server" ? "Private server" : "Git repo"}
    </Badge>
  );
}

/** Where installs are pinned: the followed ref and commit for git, the index sha256 for a server. */
function PinLine({ r }: { r: SkillRegistry }) {
  return (
    <span className="flex min-w-0 items-center gap-1" title={r.type === "git" ? `Installs are pinned to commit ${r.pin}` : `Installs are pinned to ${r.pin}`}>
      <Pin className="size-3 shrink-0" />
      <span className="truncate font-mono">{r.pin === "—" ? `${r.ref ?? "main"} · not pinned yet` : r.type === "git" ? `${r.ref ?? "main"} @ ${r.pin}` : r.pin}</span>
    </span>
  );
}

// ───────────────────────── Sources ─────────────────────────

export function Sources({
  registries,
  setRegistries,
  policy,
  setPolicy,
  initialAdd,
}: {
  registries: SkillRegistry[];
  setRegistries: (fn: (r: SkillRegistry[]) => SkillRegistry[]) => void;
  policy: SourcesPolicy;
  setPolicy: (p: SourcesPolicy) => void;
  /** Open the Add source dialog on load (the mockup screens for it). */
  initialAdd?: AddKind;
}) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const [query, setQuery] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [access, setAccess] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [view, setView] = useViewMode("skill-sources", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "status", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [checking, setChecking] = useState<string[]>([]);
  const [removing, setRemoving] = useState<SkillRegistry[] | null>(null);
  const [addOpen, setAddOpen] = useState(!!initialAdd);

  const update = (names: string[], patch: Partial<SkillRegistry>) => setRegistries((rs) => rs.map((r) => (names.includes(r.name) ? { ...r, ...patch } : r)));
  // An instance-wide source belongs to the instance admin: an org can use it but not change or remove it.
  const managed = (r: SkillRegistry) => enterprise && r.scope === "instance";
  const canRemove = (r: SkillRegistry) => !r.official && !managed(r);
  const marketplaceOnly = policy === "marketplace";

  const check = (rs: SkillRegistry[]) => {
    const names = rs.map((r) => r.name);
    setChecking((c) => [...c, ...names]);
    setTimeout(() => {
      setChecking((c) => c.filter((n) => !names.includes(n)));
      update(
        names.filter((n) => registries.find((r) => r.name === n)?.status !== "offline"),
        { synced: "just now" },
      );
      const offline = rs.filter((r) => r.status === "offline");
      if (offline.length) toast.warning(`Couldn't reach ${offline.map((r) => r.name).join(", ")}`, { description: "Installed skills keep working from their saved copy." });
      const ok = rs.length - offline.length;
      if (ok) toast.info(`Checked ${ok} ${ok === 1 ? "source" : "sources"}`, { description: "Updates show on the Skills page. Nothing changes until you review one." });
    }, 1200);
  };
  const approve = (rs: SkillRegistry[]) => {
    update(
      rs.map((r) => r.name),
      { approved: true },
    );
    toast.success(rs.length === 1 ? `Approved ${rs[0].name}` : `Approved ${rs.length} sources`, { description: "Their skills now show in Browse." });
  };
  const remove = (rs: SkillRegistry[]) => {
    const names = rs.map((r) => r.name);
    setRegistries((all) => all.filter((r) => !names.includes(r.name)));
    setSelected(new Set());
    toast.success(rs.length === 1 ? `Removed ${rs[0].name}` : `Removed ${rs.length} sources`, { description: "Skills installed from them stay installed, pinned where they are, with no more updates." });
    setRemoving(null);
  };

  const q = query.trim().toLowerCase();
  const rows = registries.filter(
    (r) =>
      (!types.length || types.includes(r.type)) &&
      (!access.length || access.includes(r.kind)) &&
      (!states.length || statuses(r).some((s) => states.includes(s))) &&
      (!scopes.length || scopes.includes(r.scope ?? "org")) &&
      (!q || r.name.toLowerCase().includes(q) || r.url.toLowerCase().includes(q)),
  );
  const filtered = !!(q || types.length || access.length || states.length || scopes.length);
  const reset = () => {
    setQuery("");
    setTypes([]);
    setAccess([]);
    setStates([]);
    setScopes([]);
  };

  const typeN = countBy(registries, (r) => r.type);
  const typeOpts: FilterOption[] = [
    { value: "git", label: "Git repo", icon: <GitBranch />, count: typeN.get("git") ?? 0 },
    { value: "server", label: "Private server", icon: <Server />, count: typeN.get("server") ?? 0 },
  ];
  const accessN = countBy(registries, (r) => r.kind);
  const accessOpts: FilterOption[] = [
    { value: "public", label: "Public", icon: <Globe />, count: accessN.get("public") ?? 0 },
    { value: "private", label: "Private", icon: <Lock />, count: accessN.get("private") ?? 0 },
  ];
  const stateN = countBy(registries, statuses);
  const stateOpts: FilterOption[] = (Object.keys(statusMeta) as Status[]).filter((k) => enterprise || k !== "unapproved").map((k) => {
    const M = statusMeta[k].icon;
    return { value: k, label: statusMeta[k].label, icon: <M />, count: stateN.get(k) ?? 0 };
  });
  const scopeN = countBy(registries, (r) => r.scope ?? "org");
  const scopeOpts: FilterOption[] = [
    { value: "instance", label: "Whole instance", icon: <Building2 />, count: scopeN.get("instance") ?? 0 },
    { value: "org", label: "Acme Inc.", icon: <Users />, count: scopeN.get("org") ?? 0 },
  ];

  const shown = new Set(rows.map((r) => r.name));
  const picked = registries.filter((r) => selected.has(r.name) && shown.has(r.name));
  const toApprove = picked.filter((r) => !r.approved && !managed(r));
  const toRemove = picked.filter(canRemove);
  const toggle = (name: string, on: boolean) =>
    setSelected((sel) => {
      const n = new Set(sel);
      if (on) n.add(name);
      else n.delete(name);
      return n;
    });

  const menu = (r: SkillRegistry) => (
    <SourceMenu r={r} managed={managed(r)} canRemove={canRemove(r)} checking={checking.includes(r.name)} onCheck={() => check([r])} onApprove={() => approve([r])} onRemove={() => setRemoving([r])} />
  );

  const columns: Column<SkillRegistry>[] = [
    {
      id: "name",
      header: "Source",
      sortValue: (r) => r.name,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <RegistryTile registry={r} />
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-mono text-sm font-medium">{r.name}</span>
              {r.official && <BadgeCheck className="size-3.5 shrink-0 text-sky-700 dark:text-sky-400" aria-label="Official" />}
              {r.kind === "private" && <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Private" />}
            </div>
            <div className="truncate font-mono text-xs text-muted-foreground">{r.url}</div>
          </div>
        </div>
      ),
    },
    { id: "type", header: "Type", hideBelow: "@3xl", sortValue: (r) => r.type, cell: (r) => <TypeBadge r={r} /> },
    { id: "pin", header: "Pinned to", hideBelow: "@5xl", sortValue: (r) => r.pin, className: "text-xs text-muted-foreground", cell: (r) => <PinLine r={r} /> },
    {
      id: "skills",
      header: "Installed",
      align: "right",
      hideBelow: "@2xl",
      sortValue: (r) => -r.installed,
      className: "text-muted-foreground tabular-nums",
      cell: (r) => (
        <span>
          <span className="font-medium text-foreground">{r.installed}</span> of {r.skills}
        </span>
      ),
    },
    { id: "synced", header: "Checked", hideBelow: "@4xl", sortValue: (r) => r.synced, className: "text-muted-foreground", cell: (r) => (r.synced === "never" ? "Never" : r.synced) },
    { id: "status", header: "Status", sortValue: statusRank, cell: (r) => <StatusBadge r={r} /> },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: (r) => <div onClick={(e) => e.stopPropagation()}>{menu(r)}</div> },
  ];

  return (
    <div className="space-y-4">
      <PolicyCard policy={policy} setPolicy={setPolicy} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Git repos and private servers. corev only reads them, checks for updates daily, and keeps a copy of every installed skill.
        </p>
        {marketplaceOnly ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="inline-flex cursor-not-allowed">
                <Button size="sm" disabled>
                  <Plus /> Add source
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>Only the marketplace is allowed</TooltipContent>
          </Tooltip>
        ) : (
          <Button size="sm" className="shrink-0" onClick={() => setAddOpen(true)}>
            <Plus /> Add source
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-56">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search sources" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search sources" />
        </InputGroup>
        <MultiSelectFilter label="Type" icon={Layers} options={typeOpts} value={types} onChange={setTypes} />
        <MultiSelectFilter label="Access" icon={Lock} options={accessOpts} value={access} onChange={setAccess} />
        <MultiSelectFilter label="Status" icon={CircleCheck} options={stateOpts} value={states} onChange={setStates} />
        {enterprise && <MultiSelectFilter label="Added for" icon={Building2} options={scopeOpts} value={scopes} onChange={setScopes} />}
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {rows.length} of {registries.length}
          </span>
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {registries.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Server />
            </EmptyMedia>
            <EmptyTitle>No sources</EmptyTitle>
            <EmptyDescription>Add a git repo or a private server to browse and install its skills.</EmptyDescription>
          </EmptyHeader>
          {!marketplaceOnly && (
            <EmptyContent>
              <Button size="sm" onClick={() => setAddOpen(true)}>
                <Plus /> Add source
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No sources match</EmptyTitle>
            <EmptyDescription>Clear the search or pick other filters.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" size="sm" onClick={reset}>
              <FilterX /> Show all sources
            </Button>
          </EmptyContent>
        </Empty>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Skill sources" rows={rows} columns={columns} rowId={(r) => r.name} rowLabel={(r) => r.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(rows, columns, sort).map((r) => (
            <SourceCard
              key={r.name}
              r={r}
              hidden={!sourceAllowed(r, policy)}
              managed={managed(r)}
              checked={selected.has(r.name)}
              onCheck={(v) => toggle(r.name, v)}
              checking={checking.includes(r.name)}
              onCheckNow={() => check([r])}
              onApprove={() => approve([r])}
              menu={menu(r)}
            />
          ))}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={() => setSelected(new Set())}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => check(picked)}>
          <RefreshCw /> Check now
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toApprove.length} onClick={() => approve(toApprove)}>
          <Check /> Approve{toApprove.length < picked.length ? ` (${toApprove.length})` : ""}
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!toRemove.length} onClick={() => setRemoving(toRemove)}>
          <Trash2 /> Remove{toRemove.length < picked.length ? ` (${toRemove.length})` : ""}
        </Button>
      </BulkBar>
      <ConfirmBulk
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing?.length === 1 ? `Remove ${removing[0].name}?` : `Remove ${removing?.length ?? 0} sources?`}
        confirm="Remove"
        onConfirm={() => removing && remove(removing)}
      >
        Their skills leave Browse and the sign-in secret is deleted. Skills you installed from {removing?.length === 1 ? "it" : "them"} stay installed, pinned where they are, and stop getting updates.
      </ConfirmBulk>

      <AddSourceDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        initialKind={initialAdd}
        approvalNeeded={policy === "approved"}
        onAdd={(r) => setRegistries((rs) => [...rs, r])}
      />
    </div>
  );
}

function SourceCard({
  r,
  hidden,
  managed,
  checked,
  onCheck,
  checking,
  onCheckNow,
  onApprove,
  menu,
}: {
  r: SkillRegistry;
  hidden: boolean;
  managed: boolean;
  checked: boolean;
  onCheck: (v: boolean) => void;
  checking: boolean;
  onCheckNow: () => void;
  onApprove: () => void;
  menu: ReactNode;
}) {
  const { edition, go } = useNav();
  const enterprise = edition === "enterprise";
  return (
    <Card size="sm" className={cn("transition-colors", checked && "border-primary ring-1 ring-primary/30", hidden && "bg-muted/30")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2.5">
          <CardCheck checked={checked} onChange={onCheck} label={r.name} />
          <RegistryTile registry={r} />
          <span className="min-w-0 truncate font-mono text-sm">{r.name}</span>
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-1.5">
          {r.official && (
            <Badge variant="outline" className="gap-1 border-sky-500/30 text-sky-700 dark:text-sky-400">
              <BadgeCheck /> Official
            </Badge>
          )}
          <TypeBadge r={r} />
          {r.kind === "private" ? (
            <Badge variant="secondary" className="gap-1">
              <Lock /> Private
            </Badge>
          ) : (
            <Badge variant="outline" className="gap-1">
              <Globe /> Public
            </Badge>
          )}
          {enterprise && r.scope === "instance" && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="outline" className="gap-1" tabIndex={0}>
                  <Building2 /> Whole instance
                </Badge>
              </TooltipTrigger>
              <TooltipContent className="max-w-64">Added by an instance admin and fetched by corev itself. Orgs can install from it but never see its sign-in.</TooltipContent>
            </Tooltip>
          )}
        </CardDescription>
        <CardAction>{menu}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2">
        <p className="truncate font-mono text-xs text-muted-foreground" title={r.url}>
          {r.url}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <PinLine r={r} />
          {r.subfolder && (
            <span className="flex items-center gap-1">
              <FolderTree className="size-3" /> <span className="font-mono">{r.subfolder}/</span>
            </span>
          )}
          <span className="flex items-center gap-1">
            <BookOpen className="size-3" />
            <span className="font-medium text-foreground/80 tabular-nums">{r.installed}</span> of {r.skills} installed
          </span>
          <span className="flex items-center gap-1">
            <Clock className="size-3" /> {r.synced === "never" ? "Never checked" : `Checked ${r.synced}`}
          </span>
          {r.auth && (
            <span className="flex items-center gap-1">
              <KeyRound className="size-3" /> {managed && r.auth ? "Sign-in held by the instance" : r.auth}
            </span>
          )}
          {r.ca && (
            <span className="flex items-center gap-1">
              <FileBadge className="size-3" /> CA <span className="font-mono">{r.ca}</span>
            </span>
          )}
          {enterprise && r.addedBy && (
            <span className="flex items-center gap-1">
              <UserPlus className="size-3" /> Added by {r.addedBy}
            </span>
          )}
        </div>
        <div className="mt-auto pt-1">
          <StatusLine r={r} hidden={hidden} />
        </div>
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        {!r.approved && !managed && (
          <Button size="sm" onClick={onApprove}>
            <Check /> Approve
          </Button>
        )}
        {!!r.updates && (
          <Button size="sm" onClick={() => go("skill-updates")}>
            <CircleArrowUp /> Review {r.updates === 1 ? "update" : "updates"}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onCheckNow} disabled={checking}>
          {checking ? <Spinner /> : <RefreshCw />} Check now
        </Button>
      </CardFooter>
    </Card>
  );
}

function SourceMenu({
  r,
  managed,
  canRemove,
  checking,
  onCheck,
  onApprove,
  onRemove,
}: {
  r: SkillRegistry;
  managed: boolean;
  canRemove: boolean;
  checking: boolean;
  onCheck: () => void;
  onApprove: () => void;
  onRemove: () => void;
}) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${r.name}`}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Actions</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onCheck} disabled={checking}>
          <RefreshCw /> Check now
        </DropdownMenuItem>
        {!r.approved && !managed && (
          <DropdownMenuItem onSelect={onApprove}>
            <Check /> Approve
          </DropdownMenuItem>
        )}
        {!r.official && !managed && (
          <DropdownMenuItem onSelect={() => toast.info(`Editing ${r.name}`, { description: "Change the ref, folder or sign-in. The old secret is replaced, never shown." })}>
            <Pencil /> Edit
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => toast.success("Copied the URL")}>
          <Copy /> Copy URL
        </DropdownMenuItem>
        {canRemove && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onRemove}>
              <Trash2 /> Remove
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ───────────────────────── Add source ─────────────────────────

export type AddKind = "git" | "ssh" | "server";
export type GitAuth = "none" | "account" | "token" | "deploy-key";
type ServerAuth = "none" | "bearer" | "basic" | "header";

const isSsh = (url: string) => /^(ssh:\/\/|[\w.-]+@[\w.-]+:)/.test(url.trim());

/** Repo-name part of a git URL: https://github.com/acme/x.git → acme/x */
function repoName(url: string) {
  const path = url
    .trim()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^[^@/]+@/, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  const parts = path.split(/[/:]/).filter(Boolean);
  return parts.slice(-2).join("/") || "new-source";
}

/** Problems with a URL before anything is fetched. Plain http, other schemes and passwords in the URL are refused. */
export function urlProblem(url: string, kind: "git" | "server"): string | null {
  const u = url.trim();
  if (!u) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]*@/i.test(u)) return "Take the password out of the URL. Use a sign-in option below instead.";
  if (kind === "server") {
    if (/^http:\/\//i.test(u)) return "Use https. corev doesn't fetch skills over plain http.";
    if (!/^https:\/\//i.test(u)) return "Give the https URL of the server's index.json.";
    return null;
  }
  if (/^http:\/\//i.test(u)) return "Use https or ssh. corev doesn't clone over plain http.";
  if (/^(git|file|ftp):\/\//i.test(u) || u.startsWith("/") || u.startsWith(".")) return "Only https and ssh URLs can be cloned.";
  return null;
}

function AddSourceDialog({
  open,
  onOpenChange,
  initialKind,
  approvalNeeded,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialKind?: AddKind;
  approvalNeeded: boolean;
  onAdd: (r: SkillRegistry) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-xl">
        {/* Lives inside the content, so it resets on every open. */}
        <AddSourceBody
          initialKind={initialKind}
          approvalNeeded={approvalNeeded}
          onCancel={() => onOpenChange(false)}
          onAdd={(r) => {
            onAdd(r);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function AddSourceBody({ initialKind, approvalNeeded, onCancel, onAdd }: { initialKind?: AddKind; approvalNeeded: boolean; onCancel: () => void; onAdd: (r: SkillRegistry) => void }) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const [type, setType] = useState<"git" | "server">(initialKind === "server" ? "server" : "git");
  // Git
  const [gitUrl, setGitUrl] = useState(initialKind === "ssh" ? "git@github.acme.dev:platform/review-skills.git" : initialKind === "git" ? "https://github.com/lena-k/review-skills" : "");
  const [ref, setRef] = useState("main");
  const [folder, setFolder] = useState("");
  const [gitAuth, setGitAuth] = useState<GitAuth>(initialKind === "ssh" ? "deploy-key" : "none");
  const [account, setAccount] = useState(newSourceProbe.connectedAccounts[0].id);
  const [hostTrusted, setHostTrusted] = useState(false);
  // Server
  const [serverUrl, setServerUrl] = useState(initialKind === "server" ? "https://skills.acme.internal/review/index.json" : "");
  const [serverAuth, setServerAuth] = useState<ServerAuth>(initialKind === "server" ? "bearer" : "none");
  const [headerName, setHeaderName] = useState("X-Api-Key");
  const [ca, setCa] = useState<string | null>(null);
  const [caOpen, setCaOpen] = useState(false);
  // Shared
  const [secret, setSecret] = useState("");
  const [user, setUser] = useState("");
  const [scope, setScope] = useState<"org" | "instance">("org");
  const [test, setTest] = useState<"idle" | "running" | "hostkey" | "ok">(initialKind === "ssh" ? "hostkey" : "idle");

  const url = type === "git" ? gitUrl : serverUrl;
  const problem = urlProblem(url, type);
  const ssh = type === "git" && isSsh(gitUrl);
  const host = urlHost(url) || "the source's host";
  const hasSecret = type === "git" ? gitAuth === "token" || gitAuth === "deploy-key" : serverAuth !== "none";

  const changed = () => setTest("idle");
  const runTest = () => {
    if (ssh && !hostTrusted) {
      setTest("hostkey");
      return;
    }
    setTest("running");
    setTimeout(() => setTest("ok"), 1100);
  };
  const trustHost = () => {
    setHostTrusted(true);
    setTest("running");
    setTimeout(() => setTest("ok"), 900);
  };

  const add = () => {
    const name = type === "git" ? repoName(gitUrl) : urlHost(serverUrl);
    const probe = type === "git" ? newSourceProbe.git : newSourceProbe.server;
    const authLabel =
      type === "git"
        ? { none: undefined, account: newSourceProbe.connectedAccounts.find((a) => a.id === account)?.label, token: "token ····8f2a", "deploy-key": `deploy key ····${newRegistryProbe.keyTail}` }[gitAuth]
        : { none: undefined, bearer: "bearer token ····41b9", basic: `basic · ${user || "user"}`, header: `${headerName} ····e07c` }[serverAuth];
    onAdd({
      name,
      url: url.trim(),
      type,
      kind: (type === "git" ? gitAuth : serverAuth) === "none" ? "public" : "private",
      skills: probe.skills,
      synced: "just now",
      approved: !(enterprise || approvalNeeded),
      addedBy: enterprise ? "Maya Chen" : undefined,
      auth: authLabel,
      ref: type === "git" ? ref : undefined,
      subfolder: type === "git" && folder.trim() ? folder.trim().replace(/\/$/, "") : undefined,
      pin: type === "git" ? newSourceProbe.git.commit : newSourceProbe.server.sha256,
      ca: type === "server" && ca ? ca : undefined,
      scope: enterprise ? scope : undefined,
      installed: 0,
      status: "ok",
    });
    toast.success(`Added ${name}`, {
      description: enterprise || approvalNeeded ? `Approve it to show its ${probe.skills} skills.` : `${probe.skills} skills now show in Browse. Nothing is installed yet.`,
    });
  };

  return (
    <>
      <DialogHeader className="border-b p-4 pr-12">
        <DialogTitle>Add a source</DialogTitle>
        <DialogDescription>corev reads it, never writes to it, and checks it for updates once a day.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <FieldGroup className="gap-5">
          <Field>
            <FieldTitle id="src-type-label">Type</FieldTitle>
            <ToggleGroup
              type="single"
              variant="outline"
              spacing={0}
              value={type}
              onValueChange={(v) => {
                if (!v) return;
                setType(v as "git" | "server");
                setSecret("");
                changed();
              }}
              aria-labelledby="src-type-label"
              className="w-full sm:w-fit"
            >
              <ToggleGroupItem value="git" className="flex-1 px-3 sm:flex-none">
                <GitBranch /> Git repo
              </ToggleGroupItem>
              <ToggleGroupItem value="server" className="flex-1 px-3 sm:flex-none">
                <Server /> Private server
              </ToggleGroupItem>
            </ToggleGroup>
            <FieldDescription>
              {type === "git" ? (
                <>
                  Any host. corev finds skills in <Code>skills/*/SKILL.md</Code>, <Code>.claude/skills</Code>, <Code>.corev/skills</Code>, a root <Code>SKILL.md</Code> or{" "}
                  <Code>.claude-plugin/marketplace.json</Code>.
                </>
              ) : (
                <>An https server with an index.json and one zip per skill, the same layout as a corev-skills release.</>
              )}
            </FieldDescription>
          </Field>

          {type === "git" ? (
            <>
              <Field data-invalid={!!problem || undefined}>
                <FieldLabel htmlFor="src-git-url">Repository URL</FieldLabel>
                <InputGroup>
                  <InputGroupAddon>
                    <GitHostIcon url={gitUrl} />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="src-git-url"
                    placeholder="https://github.com/acme/review-skills or git@host:org/repo.git"
                    className="font-mono text-xs md:text-xs"
                    value={gitUrl}
                    aria-invalid={!!problem}
                    onChange={(e) => {
                      setGitUrl(e.target.value);
                      setHostTrusted(false);
                      changed();
                    }}
                  />
                </InputGroup>
                {problem ? <FieldError>{problem}</FieldError> : <FieldDescription>https or ssh.</FieldDescription>}
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="src-ref">Branch, tag or commit</FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <GitBranch />
                    </InputGroupAddon>
                    <InputGroupInput id="src-ref" className="font-mono text-xs md:text-xs" value={ref} onChange={(e) => (setRef(e.target.value), changed())} />
                  </InputGroup>
                </Field>
                <Field>
                  <FieldLabel htmlFor="src-folder">
                    Folder <span className="font-normal text-muted-foreground">(optional)</span>
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <FolderTree />
                    </InputGroupAddon>
                    <InputGroupInput id="src-folder" placeholder="whole repo" className="font-mono text-xs md:text-xs" value={folder} onChange={(e) => (setFolder(e.target.value), changed())} />
                  </InputGroup>
                </Field>
              </div>
              <GitSignIn
                idPrefix="src"
                auth={gitAuth}
                setAuth={(a) => {
                  setGitAuth(a);
                  setSecret("");
                  changed();
                }}
                account={account}
                setAccount={setAccount}
                secret={secret}
                setSecret={setSecret}
              />
              <CloneNote />
            </>
          ) : (
            <>
              <Field data-invalid={!!problem || undefined}>
                <FieldLabel htmlFor="src-server-url">Index URL</FieldLabel>
                <InputGroup>
                  <InputGroupAddon>
                    <Link2 />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="src-server-url"
                    placeholder="https://skills.example.com/index.json"
                    className="font-mono text-xs md:text-xs"
                    value={serverUrl}
                    aria-invalid={!!problem}
                    onChange={(e) => {
                      setServerUrl(e.target.value);
                      changed();
                    }}
                  />
                </InputGroup>
                {problem ? <FieldError>{problem}</FieldError> : <FieldDescription>https only. Zips are fetched from the same host.</FieldDescription>}
              </Field>
              <Field>
                <FieldTitle id="src-server-auth-label">Sign-in</FieldTitle>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  spacing={0}
                  value={serverAuth}
                  onValueChange={(v) => {
                    if (!v) return;
                    setServerAuth(v as ServerAuth);
                    setSecret("");
                    changed();
                  }}
                  aria-labelledby="src-server-auth-label"
                  className="w-full flex-wrap sm:w-fit"
                >
                  <ToggleGroupItem value="none" className="flex-1 sm:flex-none">
                    <LockOpen /> None
                  </ToggleGroupItem>
                  <ToggleGroupItem value="bearer" className="flex-1 sm:flex-none">
                    <KeySquare /> Bearer token
                  </ToggleGroupItem>
                  <ToggleGroupItem value="basic" className="flex-1 sm:flex-none">
                    <UserCheck /> Basic
                  </ToggleGroupItem>
                  <ToggleGroupItem value="header" className="flex-1 sm:flex-none">
                    <KeyRound /> Header
                  </ToggleGroupItem>
                </ToggleGroup>
              </Field>
              {serverAuth === "bearer" && (
                <Field>
                  <FieldLabel htmlFor="src-bearer">Token</FieldLabel>
                  <Input id="src-bearer" type="password" autoComplete="off" placeholder="Sent as Authorization: Bearer …" value={secret} onChange={(e) => setSecret(e.target.value)} />
                </Field>
              )}
              {serverAuth === "basic" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="src-basic-user">Username</FieldLabel>
                    <Input id="src-basic-user" autoComplete="off" value={user} onChange={(e) => setUser(e.target.value)} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="src-basic-pass">Password</FieldLabel>
                    <Input id="src-basic-pass" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
                  </Field>
                </div>
              )}
              {serverAuth === "header" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="src-header-name">Header name</FieldLabel>
                    <Input id="src-header-name" autoComplete="off" className="font-mono text-xs md:text-xs" value={headerName} onChange={(e) => setHeaderName(e.target.value)} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="src-header-value">Value</FieldLabel>
                    <Input id="src-header-value" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
                  </Field>
                </div>
              )}
              <Field>
                <FieldTitle>
                  CA certificate <span className="font-normal text-muted-foreground">(optional)</span>
                </FieldTitle>
                {ca ? (
                  <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                    <FileBadge className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{ca}</span>
                    <Button variant="ghost" size="xs" onClick={() => setCa(null)}>
                      Remove
                    </Button>
                  </div>
                ) : caOpen ? (
                  <div className="space-y-2">
                    <Textarea aria-label="CA certificate in PEM" placeholder="-----BEGIN CERTIFICATE-----" className="h-24 font-mono text-xs" />
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => (setCa("acme-root-ca.pem"), setCaOpen(false))}>
                        <Check /> Use this certificate
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setCaOpen(false)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button size="sm" variant="outline" className="w-fit self-start" onClick={() => setCaOpen(true)}>
                    <FileBadge /> Add a CA certificate
                  </Button>
                )}
                <FieldDescription>For a server signed by your own CA. corev always checks the certificate; there's no option to skip it.</FieldDescription>
              </Field>
            </>
          )}

          {test === "hostkey" && (
            <Alert>
              <Fingerprint />
              <AlertTitle>Check the host key of {newSourceProbe.hostKey.host}</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>First time corev connects to this host over ssh. Compare the fingerprint with the one your git admin publishes.</p>
                <Code className="block rounded-md border px-2.5 py-1.5 text-xs break-all">
                  {newSourceProbe.hostKey.type} {newSourceProbe.hostKey.fingerprint}
                </Code>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" onClick={trustHost}>
                    <ShieldCheck /> It matches, trust this host
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setTest("idle")}>
                    Cancel
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" onClick={runTest} disabled={!url.trim() || !!problem || test === "running" || test === "hostkey"}>
              {test === "running" ? <Spinner /> : <Zap />} Test
            </Button>
            {test === "ok" && (
              <span className="flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
                <CircleCheck className="size-4" />
                {type === "git" ? (
                  <>
                    {newSourceProbe.git.skills} skills in <Code className="text-xs">{newSourceProbe.git.layout}</Code> at <Code className="text-xs">{newSourceProbe.git.commit}</Code>
                  </>
                ) : (
                  <>
                    index.json · {newSourceProbe.server.skills} skills · <Code className="text-xs">{newSourceProbe.server.sha256}</Code>
                  </>
                )}
              </span>
            )}
            {test === "idle" && <span className="text-xs text-muted-foreground">{type === "git" ? "Clones the ref and lists its skills." : "Fetches the index and lists its skills."}</span>}
          </div>

          {enterprise && (
            <Field>
              <FieldTitle id="src-scope-label">Added for</FieldTitle>
              <RadioGroup value={scope} onValueChange={(v) => setScope(v as "org" | "instance")} aria-labelledby="src-scope-label" className="gap-2">
                <FieldLabel htmlFor="src-scope-org">
                  <Field orientation="horizontal">
                    <RadioGroupItem value="org" id="src-scope-org" />
                    <FieldContent>
                      <FieldTitle>
                        <Users className="size-4 text-muted-foreground" /> Acme Inc.
                      </FieldTitle>
                      <FieldDescription className="text-xs">The org's own source. Its admins can see and change it.</FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
                <FieldLabel htmlFor="src-scope-instance">
                  <Field orientation="horizontal">
                    <RadioGroupItem value="instance" id="src-scope-instance" />
                    <FieldContent>
                      <FieldTitle>
                        <Building2 className="size-4 text-muted-foreground" /> Whole instance
                      </FieldTitle>
                      <FieldDescription className="text-xs">Instance admins only. corev fetches it itself; orgs can install from it but never see the sign-in.</FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
              </RadioGroup>
            </Field>
          )}

          <SecretNote host={host} show={hasSecret} />
          {(enterprise || approvalNeeded) && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="mt-px size-3.5 shrink-0" /> New sources start unapproved. Their skills stay hidden until an admin approves the source.
            </p>
          )}
        </FieldGroup>
      </div>
      <DialogFooter className="m-0">
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={add} disabled={test !== "ok"}>
          <Plus /> Add source
        </Button>
      </DialogFooter>
    </>
  );
}

/** Where a sign-in secret goes, and where it never goes. */
export function SecretNote({ host, show }: { host: string; show: boolean }) {
  const { edition } = useNav();
  if (!show) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <Lock className="mt-px size-3.5 shrink-0" />
      <span>
        Encrypted for {edition === "enterprise" ? "this org" : "this workspace"} and sent only to <span className="font-mono text-foreground">{host}</span>. If it redirects to another host, corev drops the sign-in. It's never shown again.
      </span>
    </p>
  );
}

/** Git sign-in: none, a connected git account, a token, or a deploy key corev generates. Also used by the import dialog. */
export function GitSignIn({
  idPrefix,
  auth,
  setAuth,
  account,
  setAccount,
  secret,
  setSecret,
}: {
  idPrefix: string;
  auth: GitAuth;
  setAuth: (a: GitAuth) => void;
  account: string;
  setAccount: (v: string) => void;
  secret: string;
  setSecret: (v: string) => void;
}) {
  const labelId = `${idPrefix}-auth-label`;
  return (
    <>
      <Field>
        <FieldTitle id={labelId}>Sign-in</FieldTitle>
        <ToggleGroup type="single" variant="outline" spacing={0} value={auth} onValueChange={(v) => v && setAuth(v as GitAuth)} aria-labelledby={labelId} className="w-full flex-wrap sm:w-fit">
          <ToggleGroupItem value="none" className="flex-1 sm:flex-none">
            <LockOpen /> None
          </ToggleGroupItem>
          <ToggleGroupItem value="account" className="flex-1 sm:flex-none">
            <UserCheck /> Connected account
          </ToggleGroupItem>
          <ToggleGroupItem value="token" className="flex-1 sm:flex-none">
            <KeySquare /> Token
          </ToggleGroupItem>
          <ToggleGroupItem value="deploy-key" className="flex-1 sm:flex-none">
            <KeyRound /> Deploy key
          </ToggleGroupItem>
        </ToggleGroup>
        {auth === "none" && <FieldDescription>For public repos.</FieldDescription>}
      </Field>
      {auth === "account" && (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-account`}>Account</FieldLabel>
          <Select value={account} onValueChange={setAccount}>
            <SelectTrigger id={`${idPrefix}-account`} className="w-full sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {newSourceProbe.connectedAccounts.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  <BrandIcon brand={a.host as BrandId} tone="mono" /> {a.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>One of your git connectors. Its token is used for this host only.</FieldDescription>
        </Field>
      )}
      {auth === "token" && (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-token`}>Access token</FieldLabel>
          <Input id={`${idPrefix}-token`} type="password" autoComplete="off" placeholder="Read access to this repo only" value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
      )}
      {auth === "deploy-key" && (
        <Field>
          <FieldTitle>Public key</FieldTitle>
          <div className="flex items-start gap-2">
            <Code className="min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-xs break-all">{newRegistryProbe.publicKey}</Code>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Copy public key" onClick={() => toast.success("Copied the public key")}>
                  <Copy />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Copy public key</TooltipContent>
            </Tooltip>
          </div>
          <FieldDescription>Add it to the repo as a read-only deploy key. corev keeps the private half and uses it over ssh.</FieldDescription>
        </Field>
      )}
    </>
  );
}

/** Clone limits, said once where a clone starts. */
export function CloneNote() {
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <CircleAlert className="mt-px size-3.5 shrink-0" />
      Shallow clone of one commit in a sandbox: no hooks, submodules or LFS. Scripts in a skill are kept as reference and never run.
    </p>
  );
}

/** A skill's source as a badge, for the Skills page. */
export function SourceChip({ name, kind, url, className }: { name: string; kind: "git" | "server" | "zip"; url?: string; className?: string }) {
  return (
    <Badge variant="secondary" className={cn("max-w-full gap-1 font-normal", className)}>
      {kind === "server" && <Server />}
      {kind === "zip" && <FileArchive />}
      {kind === "git" && <SourceMark source={{ url: url ?? "", kind: "public", type: "git" }} tone="mono" />}
      <span className="truncate font-mono text-xs">{name}</span>
    </Badge>
  );
}
