// Marketplace → Sources: git repos and private servers that skills install from, as cards or a table,
// with the skills.sources and skills.require_approval policies. Built from the mockup's skill-sources.tsx.
import type { SourcesPolicy, SourceView } from "@shared/skill-sources";
import { cn } from "cn";
import {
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
  FileBadge,
  FilterX,
  FolderTree,
  GitBranch,
  Globe,
  KeyRound,
  Layers,
  Lock,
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
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useSelection } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Code, Locked, LockBadge } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldTitle } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api, wsPath } from "@/lib/client";
import { layerWord, useTenantSetting } from "@/pages/governance/hooks";
import { AddSourceDialog } from "./add-source";
import { shortPin, SOURCE_AREAS, useSourcePolicy } from "./api";
import { SourceTile } from "./marks";

// ───────────────────────── policy ─────────────────────────

const policyMeta: Record<SourcesPolicy, { label: string; detail: string; icon: LucideIcon }> = {
  any: { label: "Any source", detail: "Any git repo, private server or import.", icon: Layers },
  approved: { label: "Approved sources", detail: "Only sources an admin approved. Imports need approval too.", icon: ShieldCheck },
  marketplace: { label: "Marketplace only", detail: "Only phuzle/corev-skills. No other sources or imports.", icon: Store },
};

function PolicyCard({ ws, pol }: { ws: string; pol: ReturnType<typeof useSourcePolicy> }) {
  const sources = useTenantSetting(ws, "skills.sources");
  const approval = useTenantSetting(ws, "skills.require_approval");
  const lock = pol.lockedBy;
  const canSet = pol.canManage && !lock;
  const setPolicy = (p: SourcesPolicy) =>
    sources.set(p, {
      onSuccess: () => toast.info(`Skills from: ${policyMeta[p].label.toLowerCase()}`, { description: policyMeta[p].detail }),
      onError: (e) => toast.error("Couldn't change where skills come from", { description: e.message }),
    });
  const toggle = <PolicyToggle value={pol.policy} enterprise={pol.enterprise} disabled={!canSet || sources.pending} onChange={setPolicy} />;
  return (
    <Card size="sm">
      <CardContent className="space-y-4">
        <Field>
          <FieldTitle id="src-policy-label" className="flex flex-wrap items-center gap-2">
            Where skills can come from
            <Code className="text-[11px] font-normal">skills.sources</Code>
            {lock && <LockBadge layer={layerWord(lock.layer)} by={lock.by} />}
          </FieldTitle>
          {lock ? (
            <Locked layer={layerWord(lock.layer)} by={lock.by} className="w-full sm:w-fit">
              {toggle}
            </Locked>
          ) : !pol.canManage ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="inline-flex w-full cursor-not-allowed sm:w-fit">
                  {toggle}
                </span>
              </TooltipTrigger>
              <TooltipContent>You need the policy.manage permission</TooltipContent>
            </Tooltip>
          ) : (
            toggle
          )}
          <FieldDescription>{policyMeta[pol.policy].detail} Skills already installed keep working; they stop getting updates from a source that's no longer allowed.</FieldDescription>
        </Field>
        {pol.enterprise && (
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle className="flex flex-wrap items-center gap-2">
                <UserCheck className="size-4 text-muted-foreground" /> An admin turns on new skills and updates
                <Code className="text-[11px] font-normal">skills.require_approval</Code>
                {pol.approvalLockedBy && <LockBadge layer={layerWord(pol.approvalLockedBy.layer)} by={pol.approvalLockedBy.by} />}
              </FieldTitle>
              <FieldDescription>Anyone can install and review a skill. It stays off until an admin approves it; updates go through the same step.</FieldDescription>
            </FieldContent>
            <Switch
              checked={pol.requireApproval}
              disabled={!pol.canManage || !!pol.approvalLockedBy || approval.pending}
              onCheckedChange={(v) =>
                approval.set(v, {
                  onSuccess: () => toast.info(v ? "New skills wait for an admin" : "Members can turn on skills they review"),
                  onError: (e) => toast.error("Couldn't change the approval setting", { description: e.message }),
                })
              }
              aria-label="An admin turns on new skills and updates"
            />
          </Field>
        )}
      </CardContent>
    </Card>
  );
}

function PolicyToggle({ value, enterprise, onChange, disabled }: { value: SourcesPolicy; enterprise: boolean; onChange: (p: SourcesPolicy) => void; disabled?: boolean }) {
  // "Approved sources" needs an admin to approve: Enterprise only.
  const options = (Object.keys(policyMeta) as SourcesPolicy[]).filter((p) => enterprise || p !== "approved");
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      spacing={0}
      value={value}
      disabled={disabled}
      onValueChange={(v) => v && onChange(v as SourcesPolicy)}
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

type Status = "ok" | "updates" | "moved" | "offline" | "unapproved" | "unchecked";
const statusMeta: Record<Status, { label: string; icon: LucideIcon }> = {
  ok: { label: "Up to date", icon: CircleCheck },
  updates: { label: "Updates to review", icon: CircleArrowUp },
  moved: { label: "Tag moved", icon: Tag },
  offline: { label: "Can't reach", icon: WifiOff },
  unapproved: { label: "Not approved", icon: CircleDashed },
  unchecked: { label: "Not checked yet", icon: Clock },
};

/** A source as this view shows it: the API's view plus what it offers and whether a tag moved. */
export interface SourceRow extends SourceView {
  skills: number;
  moved: { tag: string; was: string; now: string } | null;
  private: boolean;
}

function statuses(r: SourceRow): Status[] {
  const out: Status[] = [];
  if (r.status.state === "error") out.push("offline");
  if (r.moved) out.push("moved");
  if (r.updates) out.push("updates");
  if (!r.approved) out.push("unapproved");
  if (out.length === 0) out.push(r.status.state === "unchecked" ? "unchecked" : "ok");
  return out;
}

const statusRank = (r: SourceRow) => ["offline", "moved", "updates", "unapproved", "unchecked", "ok"].indexOf(statuses(r)[0]!);
const checkedText = (r: SourceRow) => (r.status.state === "unchecked" ? "Never checked" : `Checked ${ago(r.status.at)}`);
const warn = "text-amber-700 dark:text-amber-400";

/** What the last fetch left out: skills that aren't offered, and files that weren't taken in. Nothing when it took everything. */
function LeftOut({ r }: { r: SourceRow }) {
  const n = r.problems.length;
  if (!n) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="flex items-center gap-1.5 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={(e) => e.stopPropagation()}>
          <CircleAlert className="size-3.5 shrink-0" /> {countOf(n, "thing")} left out
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)]" onClick={(e) => e.stopPropagation()}>
        <PopoverTitle>Left out of {r.name}</PopoverTitle>
        <ul className="max-h-64 list-disc space-y-1 overflow-y-auto pl-4 text-xs break-words text-muted-foreground">
          {r.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** The one line that says what needs doing about a source, if anything. */
function StatusLine({ r, enterprise, onUpdates }: { r: SourceRow; enterprise: boolean; onUpdates: () => void }) {
  const line = (icon: ReactNode, text: ReactNode, tone: string) => (
    <p className={cn("flex items-start gap-1.5 text-xs", tone)}>
      {icon}
      <span className="min-w-0">{text}</span>
    </p>
  );
  return (
    <div className="space-y-1">
      {r.status.state === "error" && line(<WifiOff className="mt-px size-3.5 shrink-0" />, <>{r.status.error}. Installed skills keep working from their saved copy.</>, warn)}
      {r.moved &&
        line(
          <Tag className="mt-px size-3.5 shrink-0" />,
          <>
            Tag {r.moved.tag} now points at <Code className="text-[11px]">{shortPin(r.moved.now)}</Code>. Installed skills stay on <Code className="text-[11px]">{shortPin(r.moved.was)}</Code> until you{" "}
            <button type="button" onClick={onUpdates} className="underline underline-offset-4">
              review the change
            </button>
            .
          </>,
          warn,
        )}
      {!!r.updates && line(<CircleArrowUp className="mt-px size-3.5 shrink-0" />, `${r.updates} installed ${r.updates === 1 ? "skill has an update" : "skills have updates"} to review`, "text-sky-700 dark:text-sky-400")}
      {!r.approved &&
        line(!r.allowed ? <EyeOff className="mt-px size-3.5 shrink-0" /> : <CircleDashed className="mt-px size-3.5 shrink-0" />, !r.allowed ? "Not approved: its skills are hidden" : "Not approved", !r.allowed ? warn : "text-muted-foreground")}
      {statuses(r)[0] === "unchecked" && line(<Clock className="mt-px size-3.5 shrink-0" />, "Not checked yet: check it to list its skills", "text-muted-foreground")}
      {statuses(r)[0] === "ok" &&
        line(<CircleCheck className="mt-px size-3.5 shrink-0" />, enterprise && r.scope === "workspace" ? "Approved · up to date" : "Up to date", "text-emerald-700 dark:text-emerald-400")}
      <LeftOut r={r} />
    </div>
  );
}

function StatusBadge({ r }: { r: SourceRow }) {
  const st = statuses(r)[0]!;
  const M = statusMeta[st].icon;
  const cls: Record<Status, string> = {
    ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    updates: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
    moved: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    offline: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    unapproved: "",
    unchecked: "",
  };
  return (
    <Badge variant={st === "unapproved" || st === "unchecked" ? "outline" : "default"} className={cn("gap-1", cls[st])}>
      <M /> {st === "updates" ? `${r.updates} ${r.updates === 1 ? "update" : "updates"}` : statusMeta[st].label}
    </Badge>
  );
}

function TypeBadge({ r }: { r: SourceRow }) {
  return (
    <Badge variant="outline" className="gap-1">
      {r.type === "server" ? <Server /> : <GitBranch />} {r.type === "server" ? "Private server" : "Git repo"}
    </Badge>
  );
}

/** Where installs are pinned: the followed ref and commit for git, the index sha256 for a server. */
function PinLine({ r }: { r: SourceRow }) {
  const pin = shortPin(r.pin);
  const ref = r.ref ?? "default branch";
  return (
    <span className="flex min-w-0 items-center gap-1" title={r.pin ? `Installs are pinned to ${r.pin}` : undefined}>
      <Pin className="size-3 shrink-0" />
      <span className="truncate font-mono">{!pin ? `${r.type === "git" ? ref : "index.json"} · not pinned yet` : r.type === "git" ? `${ref} @ ${pin}` : pin}</span>
    </span>
  );
}

const authText = (r: SourceRow) => {
  if (r.scope === "instance") return r.has_secret ? "Sign-in held by the instance" : null;
  switch (r.auth) {
    case "account":
      return `connected account · ${r.auth_user}`;
    case "token":
      return "token";
    case "deploy-key":
      return "deploy key";
    case "bearer":
      return "bearer token";
    case "basic":
      return `basic · ${r.auth_user ?? "user"}`;
    case "header":
      return r.auth_user ?? "header";
    default:
      return null;
  }
};

// ───────────────────────── Sources ─────────────────────────

export function SourcesView({
  ws,
  rows: all,
  loading,
  error,
  canManage,
  onUpdates,
}: {
  ws: string;
  rows: SourceRow[];
  loading: boolean;
  error: Error | null;
  /** skills.manage: add, check, remove. */
  canManage: boolean;
  /** Opens the library's updates. */
  onUpdates: () => void;
}) {
  const pol = useSourcePolicy(ws);
  const enterprise = pol.enterprise;
  const bulk = useBulk(ws);
  const [query, setQuery] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [access, setAccess] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [view, setView] = useViewMode("skill-sources", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "status", dir: "asc" });
  const [checking, setChecking] = useState<string[]>([]);
  const [removing, setRemoving] = useState<SourceRow[] | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<SourceRow | null>(null);

  // An instance-wide source belongs to the instance admin: an org can use it but not change or remove it.
  const managed = (r: SourceRow) => r.scope === "instance";
  const marketplaceOnly = pol.policy === "marketplace";

  const check = async (rs: SourceRow[]) => {
    const ids = rs.map((r) => r.id);
    setChecking((c) => [...c, ...ids]);
    const failed = await bulk.run(
      rs.filter((r) => !managed(r)),
      async (r) => {
        const res = await api<{ error?: string }>(wsPath(ws, `/skill-sources/${encodeURIComponent(r.id)}/check`), { method: "POST" });
        if (res.error) throw new Error(`${r.name}: ${res.error}. Installed skills keep working from their saved copy.`);
      },
      { done: (n) => `Checked ${countOf(n, "source")}`, invalidate: SOURCE_AREAS, name: (r) => r.name },
    );
    setChecking((c) => c.filter((id) => !ids.includes(id)));
    if (failed.length < rs.length) toast.info("Updates show on the Skills page", { description: "Nothing changes until you review one." });
  };
  // With the address on screen: one edited since is refused, not approved unseen.
  const approve = (rs: SourceRow[]) =>
    void bulk.run(rs, (r) => api(wsPath(ws, `/skill-sources/${encodeURIComponent(r.id)}/approve`), { body: { seen: { url: r.url, ref: r.ref, subfolder: r.subfolder } } }), {
      done: (n) => (n === 1 && rs.length === 1 ? `Approved ${rs[0]!.name}` : `Approved ${countOf(n, "source")}`),
      invalidate: SOURCE_AREAS,
      name: (r) => r.name,
    });
  const remove = (rs: SourceRow[]) => {
    setRemoving(null);
    void bulk
      .run(rs, (r) => api(wsPath(ws, `/skill-sources/${encodeURIComponent(r.id)}`), { method: "DELETE" }), {
        done: (n) => (n === 1 && rs.length === 1 ? `Removed ${rs[0]!.name}` : `Removed ${countOf(n, "source")}`),
        invalidate: SOURCE_AREAS,
        name: (r) => r.name,
      })
      .then(clear);
  };
  const copy = (r: SourceRow) =>
    void navigator.clipboard.writeText(r.url).then(
      () => toast.success("Copied the URL"),
      () => toast.error("Couldn't copy the URL"),
    );

  const q = query.trim().toLowerCase();
  const rows = all.filter(
    (r) =>
      (!types.length || types.includes(r.type)) &&
      (!access.length || access.includes(r.private ? "private" : "public")) &&
      (!states.length || statuses(r).some((s) => states.includes(s))) &&
      (!scopes.length || scopes.includes(r.scope)) &&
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

  const typeN = countBy(all, (r) => r.type);
  const typeOpts: FilterOption[] = [
    { value: "git", label: "Git repo", icon: <GitBranch />, count: typeN.get("git") ?? 0 },
    { value: "server", label: "Private server", icon: <Server />, count: typeN.get("server") ?? 0 },
  ];
  const accessN = countBy(all, (r) => (r.private ? "private" : "public"));
  const accessOpts: FilterOption[] = [
    { value: "public", label: "Public", icon: <Globe />, count: accessN.get("public") ?? 0 },
    { value: "private", label: "Private", icon: <Lock />, count: accessN.get("private") ?? 0 },
  ];
  const stateN = countBy(all, statuses);
  const stateOpts: FilterOption[] = (Object.keys(statusMeta) as Status[])
    .filter((k) => enterprise || k !== "unapproved")
    .map((k) => {
      const M = statusMeta[k].icon;
      return { value: k, label: statusMeta[k].label, icon: <M />, count: stateN.get(k) ?? 0 };
    });
  const scopeN = countBy(all, (r) => r.scope);
  const scopeOpts: FilterOption[] = [
    { value: "instance", label: "Whole instance", icon: <Building2 />, count: scopeN.get("instance") ?? 0 },
    { value: "workspace", label: pol.orgName, icon: <Users />, count: scopeN.get("workspace") ?? 0 },
  ];

  const { selected, setSelected, toggle, clear } = useSelection(rows.map((r) => r.id));
  const picked = rows.filter((r) => selected.has(r.id));
  const toCheck = picked.filter((r) => !managed(r));
  const toApprove = picked.filter((r) => !r.approved && !managed(r));
  const toRemove = picked.filter((r) => !managed(r));

  const menu = (r: SourceRow) => (
    <SourceMenu r={r} managed={managed(r)} canManage={canManage} canApprove={pol.canManage} checking={checking.includes(r.id)} onCheck={() => void check([r])} onApprove={() => approve([r])} onEdit={marketplaceOnly ? null : () => setEditing(r)} onRemove={() => setRemoving([r])} onCopy={() => copy(r)} />
  );

  const columns: Column<SourceRow>[] = [
    {
      id: "name",
      header: "Source",
      sortValue: (r) => r.name,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <SourceTile source={r} />
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-mono text-sm font-medium">{r.name}</span>
              {r.private && <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Private" />}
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
    {
      id: "synced",
      header: "Checked",
      hideBelow: "@4xl",
      sortValue: (r) => (r.status.state === "unchecked" ? null : -r.status.at),
      className: "text-muted-foreground",
      cell: (r) => (r.status.state === "unchecked" ? "Never" : ago(r.status.at)),
    },
    {
      id: "status",
      header: "Status",
      sortValue: statusRank,
      cell: (r) => (
        <div className="space-y-1">
          <StatusBadge r={r} />
          <LeftOut r={r} />
        </div>
      ),
    },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: (r) => <div onClick={(e) => e.stopPropagation()}>{menu(r)}</div> },
  ];

  const addButton = marketplaceOnly ? (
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
  ) : !canManage ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex cursor-not-allowed">
          <Button size="sm" disabled>
            <Plus /> Add source
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>You need the skills.manage permission</TooltipContent>
    </Tooltip>
  ) : (
    <Button size="sm" className="shrink-0" onClick={() => setAddOpen(true)}>
      <Plus /> Add source
    </Button>
  );

  return (
    <div className="space-y-4">
      {pol.loading ? <Skeleton className="h-28 w-full rounded-xl" /> : <PolicyCard ws={ws} pol={pol} />}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Git repos and private servers. corev only reads them, checks for updates daily, and keeps a copy of every installed skill.</p>
        {addButton}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-56">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search sources" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search sources" type="search" />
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
          {!loading && (
            <span className="text-xs text-muted-foreground tabular-nums" role="status">
              {rows.length} of {all.length}
            </span>
          )}
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTitle>Couldn't load sources</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      )}
      {loading ? (
        <CardGrid>
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-48 rounded-xl" />
          ))}
        </CardGrid>
      ) : error ? null : all.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Server />
            </EmptyMedia>
            <EmptyTitle>No sources</EmptyTitle>
            <EmptyDescription>Add a git repo or a private server to browse and install its skills.</EmptyDescription>
          </EmptyHeader>
          {!marketplaceOnly && canManage && (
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
          <DataTable label="Skill sources" rows={rows} columns={columns} rowId={(r) => r.id} rowLabel={(r) => r.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(rows, columns, sort).map((r) => (
            <SourceCard
              key={r.id}
              r={r}
              enterprise={enterprise}
              managed={managed(r)}
              canManage={canManage}
              canApprove={pol.canManage}
              checked={selected.has(r.id)}
              onCheck={(v) => toggle(r.id, v)}
              checking={checking.includes(r.id)}
              onCheckNow={() => void check([r])}
              onApprove={() => approve([r])}
              onUpdates={onUpdates}
              menu={menu(r)}
            />
          ))}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {canManage && (
          <>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toCheck.length || bulk.pending} onClick={() => void check(toCheck)}>
              {bulk.pending ? <Spinner /> : <RefreshCw />} Check now{toCheck.length < picked.length ? ` (${toCheck.length})` : ""}
            </Button>
            {enterprise && pol.canManage && (
              <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toApprove.length || bulk.pending} onClick={() => approve(toApprove)}>
                <Check /> Approve{toApprove.length < picked.length ? ` (${toApprove.length})` : ""}
              </Button>
            )}
            <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!toRemove.length || bulk.pending} onClick={() => setRemoving(toRemove)}>
              <Trash2 /> Remove{toRemove.length < picked.length ? ` (${toRemove.length})` : ""}
            </Button>
          </>
        )}
      </BulkBar>
      <ConfirmBulk
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing?.length === 1 ? `Remove ${removing[0]!.name}?` : `Remove ${removing?.length ?? 0} sources?`}
        confirm="Remove"
        onConfirm={() => removing && remove(removing)}
      >
        Their skills leave Browse and the sign-in secret is deleted. Skills you installed from {removing?.length === 1 ? "it" : "them"} stay installed, pinned where they are, and stop getting updates.
      </ConfirmBulk>

      <AddSourceDialog ws={ws} open={addOpen} onOpenChange={setAddOpen} pol={pol} />
      {editing && <AddSourceDialog key={editing.id} ws={ws} open onOpenChange={(o) => !o && setEditing(null)} pol={pol} editing={editing} />}
    </div>
  );
}

function SourceCard({
  r,
  enterprise,
  managed,
  canManage,
  canApprove,
  checked,
  onCheck,
  checking,
  onCheckNow,
  onApprove,
  onUpdates,
  menu,
}: {
  r: SourceRow;
  enterprise: boolean;
  managed: boolean;
  canManage: boolean;
  canApprove: boolean;
  checked: boolean;
  onCheck: (v: boolean) => void;
  checking: boolean;
  onCheckNow: () => void;
  onApprove: () => void;
  onUpdates: () => void;
  menu: ReactNode;
}) {
  const auth = authText(r);
  return (
    <Card size="sm" className={cn("transition-colors", checked && "border-primary ring-1 ring-primary/30", !r.allowed && "bg-muted/30")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2.5">
          <CardCheck checked={checked} onChange={onCheck} label={r.name} />
          <SourceTile source={r} />
          <span className="min-w-0 truncate font-mono text-sm">{r.name}</span>
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-1.5">
          <TypeBadge r={r} />
          {r.private ? (
            <Badge variant="secondary" className="gap-1">
              <Lock /> Private
            </Badge>
          ) : (
            <Badge variant="outline" className="gap-1">
              <Globe /> Public
            </Badge>
          )}
          {r.scope === "instance" && (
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
            <Clock className="size-3" /> {checkedText(r)}
          </span>
          {auth && (
            <span className="flex items-center gap-1">
              <KeyRound className="size-3" /> {auth}
            </span>
          )}
          {r.ca && (
            <span className="flex items-center gap-1">
              <FileBadge className="size-3" /> Own CA certificate
            </span>
          )}
          {enterprise && r.created_by && (
            <span className="flex items-center gap-1">
              <UserPlus className="size-3" /> Added by {r.created_by}
            </span>
          )}
        </div>
        <div className="mt-auto pt-1">
          <StatusLine r={r} enterprise={enterprise} onUpdates={onUpdates} />
        </div>
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        {enterprise && canApprove && !r.approved && !managed && (
          <Button size="sm" onClick={onApprove}>
            <Check /> Approve
          </Button>
        )}
        {(!!r.updates || r.moved) && (
          <Button size="sm" onClick={onUpdates}>
            <CircleArrowUp /> Review {r.updates === 1 ? "update" : "updates"}
          </Button>
        )}
        {!managed && canManage && (
          <Button size="sm" variant="outline" onClick={onCheckNow} disabled={checking}>
            {checking ? <Spinner /> : <RefreshCw />} Check now
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

function SourceMenu({
  r,
  managed,
  canManage,
  canApprove,
  checking,
  onCheck,
  onApprove,
  onEdit,
  onRemove,
  onCopy,
}: {
  r: SourceRow;
  managed: boolean;
  canManage: boolean;
  canApprove: boolean;
  checking: boolean;
  onCheck: () => void;
  onApprove: () => void;
  /** Null where sources can't be edited (marketplace only). */
  onEdit: (() => void) | null;
  onRemove: () => void;
  onCopy: () => void;
}) {
  const mine = !managed && canManage;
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
        {mine && (
          <DropdownMenuItem onSelect={onCheck} disabled={checking}>
            <RefreshCw /> Check now
          </DropdownMenuItem>
        )}
        {!r.approved && !managed && canApprove && (
          <DropdownMenuItem onSelect={onApprove}>
            <Check /> Approve
          </DropdownMenuItem>
        )}
        {mine && onEdit && (
          <DropdownMenuItem onSelect={onEdit}>
            <Pencil /> Edit
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={onCopy}>
          <Copy /> Copy URL
        </DropdownMenuItem>
        {mine && (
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
