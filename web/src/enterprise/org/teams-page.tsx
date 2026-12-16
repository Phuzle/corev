import type { AgentsResponse } from "@shared/api";
import type { ConnectorsResponse, ReposResponse } from "@shared/connections";
import type { OrgMember, OrgTeam, TeamBudget } from "@shared/orgs";
import { cn } from "cn";
import { Check, ChevronRight, CircleOff, Filter, FilterX, FolderGit2, Pencil, Plug, Plus, Search, SearchX, Server, Star, Trash2, UserPlus, Users, UsersRound, Wallet, Workflow, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, fmtTokens, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { MemberAvatar, personOption, RoleIcon, roleLabel, Tip, useCan, useMembers, useTeams, useWs } from "./lib";

// Teams (plan §6): each narrows which repos its members can review, which agent groups
// and model connectors they can use, and what they can spend. Owners and Admins aren't
// narrowed by repo patterns or grants; budgets apply to everyone in the team.

/** Same glob as the server's repoMatches: `*` stays in a path segment, `**` crosses them. */
function matches(pattern: string, key: string) {
  const esc = pattern
    .split("**")
    .map((part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "."))
    .join(".*");
  try {
    return new RegExp(`^${esc}$`, "i").test(key);
  } catch {
    return false;
  }
}

function budgetText(b: TeamBudget) {
  const parts = [
    typeof b.monthly_cost_usd === "number" ? `$${b.monthly_cost_usd}/month` : null,
    typeof b.daily_tokens === "number" ? `${fmtTokens(b.daily_tokens)} tokens/day` : null,
    typeof b.reviews_per_day === "number" ? `${b.reviews_per_day} reviews/day` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No budget";
}

function Row({ label, icon: Icon, children }: { label: string; icon: typeof Users; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5 shrink-0" /> {label}
      </span>
      <div className="flex min-w-0 flex-wrap gap-1">{children}</div>
    </div>
  );
}

function useNames(ws: string) {
  const agents = useWsQuery<AgentsResponse>(ws, "/agents", { key: ["agents", "list"], staleTime: 60_000 });
  const connectors = useWsQuery<ConnectorsResponse>(ws, "/connectors", { key: ["connectors"], staleTime: 60_000 });
  const groups = agents.data?.groups ?? [];
  const conns = connectors.data?.connectors ?? [];
  return {
    groups,
    connectors: conns,
    group: (id: string) => groups.find((g) => g.id === id)?.name ?? id,
    connector: (id: string) => conns.find((c) => c.id === id)?.name ?? id,
  };
}

type Limit = "repos" | "groups" | "connectors" | "budget" | "none";
const limitMeta: Record<Limit, { label: string; icon: typeof Users }> = {
  repos: { label: "Repo scopes", icon: FolderGit2 },
  groups: { label: "Agent groups", icon: Workflow },
  connectors: { label: "Connectors", icon: Plug },
  budget: { label: "Budget", icon: Wallet },
  none: { label: "Doesn't narrow", icon: CircleOff },
};
const hasBudget = (b: TeamBudget) => Object.values(b).some((v) => typeof v === "number");
function limitsOf(t: OrgTeam): Limit[] {
  const out: Limit[] = [];
  if (t.repos.length) out.push("repos");
  if (t.groups !== null) out.push("groups");
  if (t.connectors !== null) out.push("connectors");
  if (hasBudget(t.budget)) out.push("budget");
  return out.length ? out : ["none"];
}

export default function TeamsPage() {
  const ws = useWs();
  const teams = useTeams(ws);
  const people = useMembers(ws).data ?? [];
  const manage = !!useCan(ws, "members.manage");
  const names = useNames(ws);
  const bulk = useBulk(ws);
  const [openId, setOpenId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [memberF, setMemberF] = useUrlList("member");
  const [limitF, setLimitF] = useUrlList("limit");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("org-teams", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const all = teams.data ?? [];
  const open = all.find((t) => t.id === openId) ?? null;
  const avatarOf = new Map(people.map((m) => [m.id, m.avatar]));

  const s = q.trim().toLowerCase();
  const shown = all.filter(
    (t) =>
      (!memberF.length || t.members.some((m) => memberF.includes(m.id))) &&
      (!limitF.length || limitsOf(t).some((l) => limitF.includes(l))) &&
      (!s || t.name.toLowerCase().includes(s) || (t.description ?? "").toLowerCase().includes(s) || t.repos.some((r) => r.toLowerCase().includes(s))),
  );
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((t) => t.id));
  const picked = shown.filter((t) => selected.has(t.id));
  const filtered = !!(s || memberF.length || limitF.length);
  const resetFilters = () => {
    setQ("");
    clearUrl(["member", "limit"]);
  };
  const deleteAll = () =>
    void bulk
      .run(picked, (t) => api(wsPath(ws, `/teams/${t.id}`), { method: "DELETE" }), { done: (n) => `Deleted ${countOf(n, "team")}`, invalidate: [["org"]], name: (t) => t.name })
      .then(() => (clear(), setConfirmDelete(false)));

  const memberCount = countBy(all, (t) => t.members.map((m) => m.id));
  const memberOpts: FilterOption[] = [...new Map(all.flatMap((t) => t.members).map((m) => [m.id, m])).values()]
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))
    .map((m) => personOption({ ...m, avatar: avatarOf.get(m.id) }, memberCount.get(m.id)));
  const limitCount = countBy(all, limitsOf);
  const limitOpts: FilterOption[] = (Object.keys(limitMeta) as Limit[]).map((l) => {
    const I = limitMeta[l].icon;
    return { value: l, label: limitMeta[l].label, icon: <I />, count: limitCount.get(l) ?? 0 };
  });

  const leadOf = (t: OrgTeam) => t.members.find((m) => m.lead);
  const lead = (t: OrgTeam, small?: boolean) => {
    const l = leadOf(t);
    return l ? (
      <span className="flex min-w-0 items-center gap-1.5">
        <MemberAvatar name={l.name} email={l.email} src={avatarOf.get(l.id)} className={small ? "size-5" : undefined} />
        <span className="truncate">{small ? `Lead: ${l.name || l.email}` : l.name || l.email}</span>
      </span>
    ) : (
      <span className="text-muted-foreground">No lead</span>
    );
  };
  const scopes = (t: OrgTeam) =>
    t.repos.length ? (
      t.repos.map((r) => (
        <Badge key={r} variant="outline" className="max-w-full font-mono">
          <span className="truncate">{r}</span>
        </Badge>
      ))
    ) : (
      <span className="text-sm text-muted-foreground">Doesn't narrow repos</span>
    );
  const groups = (t: OrgTeam) =>
    t.groups === null ? (
      <span className="text-sm text-muted-foreground">Every group</span>
    ) : (
      t.groups.map((g) => (
        <Badge key={g} variant="secondary">
          <Workflow /> {names.group(g)}
        </Badge>
      ))
    );
  const connectors = (t: OrgTeam) =>
    t.connectors === null ? (
      <span className="text-sm text-muted-foreground">Every connector</span>
    ) : (
      t.connectors.map((c) => (
        <Badge key={c} variant="outline">
          <BrandIcon brand={guessBrand(names.connector(c))} tone="mono" fallback={Server} className="size-3" /> {names.connector(c)}
        </Badge>
      ))
    );

  const columns: Column<OrgTeam>[] = [
    {
      id: "name",
      header: "Team",
      sortValue: (t) => t.name,
      className: "w-full max-w-0",
      cell: (t) => (
        <div className="flex min-w-0 items-center gap-2">
          <UsersRound className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">{t.name}</span>
        </div>
      ),
    },
    { id: "lead", header: "Lead", hideBelow: "@2xl", sortValue: (t) => leadOf(t)?.name || leadOf(t)?.email || null, className: "max-w-48", cell: (t) => lead(t) },
    { id: "members", header: "Members", align: "right", sortValue: (t) => t.members.length, className: "tabular-nums", cell: (t) => t.members.length },
    { id: "repos", header: "Repo scopes", hideBelow: "@3xl", sortValue: (t) => t.repos.length, className: "max-w-56", cell: (t) => <div className="flex flex-wrap gap-1">{scopes(t)}</div> },
    { id: "groups", header: "Groups", hideBelow: "@5xl", sortValue: (t) => (t.groups === null ? null : t.groups.length), cell: (t) => <div className="flex flex-wrap gap-1">{groups(t)}</div> },
    { id: "connectors", header: "Connectors", hideBelow: "@6xl", sortValue: (t) => (t.connectors === null ? null : t.connectors.length), cell: (t) => <div className="flex flex-wrap gap-1">{connectors(t)}</div> },
    { id: "budget", header: "Budget", hideBelow: "@4xl", sortValue: (t) => (hasBudget(t.budget) ? budgetText(t.budget) : null), className: "text-muted-foreground", cell: (t) => budgetText(t.budget) },
  ];

  return (
    <>
      <PageHeader
        title="Teams"
        description="Teams sit on top of roles. Each one narrows which repos its members can review, which agent groups and connectors they can use, and what they can spend."
        actions={manage && <NewTeam ws={ws} onCreated={setOpenId} />}
      />

      {teams.error ? (
        <LoadError what="teams" error={teams.error} onRetry={() => void teams.refetch()} />
      ) : teams.isPending ? (
        <RowsSkeleton rows={3} />
      ) : all.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersRound />
            </EmptyMedia>
            <EmptyTitle>No teams yet</EmptyTitle>
            <EmptyDescription>Without teams, every member's role applies to every repo of the organization.</EmptyDescription>
          </EmptyHeader>
          {manage && <NewTeam ws={ws} onCreated={setOpenId} />}
        </Empty>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <InputGroup className="h-8 w-full sm:w-64">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput placeholder="Search teams or repo scopes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search teams" />
            </InputGroup>
            <MultiSelectFilter label="Member" icon={Users} options={memberOpts} value={memberF} onChange={setMemberF} />
            <MultiSelectFilter label="Narrows" icon={Filter} options={limitOpts} value={limitF} onChange={setLimitF} />
            {filtered && (
              <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
                Reset
              </Button>
            )}
            <div className="flex items-center gap-2 sm:ml-auto">
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {all.length}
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
                  <EmptyTitle>No teams match</EmptyTitle>
                  <EmptyDescription>Try another name, member or limit.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="outline" size="sm" onClick={resetFilters}>
                    <FilterX /> Clear filters
                  </Button>
                </EmptyContent>
              </Empty>
            </Card>
          ) : view === "table" ? (
            <Card className="gap-0 py-0">
              <DataTable
                label="Teams"
                rows={shown}
                columns={columns}
                rowId={(t) => t.id}
                rowLabel={(t) => t.name}
                selected={manage ? selected : undefined}
                onSelectedChange={manage ? setSelected : undefined}
                sort={sort}
                onSortChange={setSort}
                onRowClick={(t) => setOpenId(t.id)}
              />
            </Card>
          ) : (
            <CardGrid className="2xl:grid-cols-2">
              {sortRows(shown, columns, sort).map((t) => (
                <Card key={t.id} className={cn("relative min-w-0 transition-colors hover:border-primary/40", selected.has(t.id) && "border-primary ring-1 ring-primary/30")}>
                  <CardHeader>
                    <CardTitle className="flex min-w-0 items-center gap-2">
                      {manage && <CardCheck checked={selected.has(t.id)} onChange={(v) => toggle(t.id, v)} label={t.name} className="z-10" />}
                      <UsersRound className="size-4 shrink-0 text-muted-foreground" />
                      <button
                        type="button"
                        onClick={() => setOpenId(t.id)}
                        className="min-w-0 truncate text-left after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                      >
                        {t.name}
                      </button>
                    </CardTitle>
                    <CardDescription className="flex min-w-0 items-center gap-1.5">
                      {lead(t, true)}
                      <span aria-hidden>·</span>
                      <span className="shrink-0">{countOf(t.members.length, "member")}</span>
                    </CardDescription>
                    <CardAction>
                      <ChevronRight className="size-4 text-muted-foreground" />
                    </CardAction>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <Row label="Repo scopes" icon={FolderGit2}>
                      {scopes(t)}
                    </Row>
                    <Row label="Allowed groups" icon={Workflow}>
                      {groups(t)}
                    </Row>
                    <Row label="Connectors" icon={Plug}>
                      {connectors(t)}
                    </Row>
                    <Row label="Budget" icon={Wallet}>
                      <span className="text-sm">{budgetText(t.budget)}</span>
                    </Row>
                  </CardContent>
                </Card>
              ))}
            </CardGrid>
          )}
        </>
      )}

      {manage && (
        <BulkBar count={picked.length} onClear={clear}>
          <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={bulk.pending} onClick={() => setConfirmDelete(true)}>
            {bulk.pending ? <Spinner /> : <Trash2 />} Delete
          </Button>
        </BulkBar>
      )}
      <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${countOf(picked.length, "team")}?`} confirm="Delete" onConfirm={deleteAll}>
        Their members stay in the organization. Repo scopes, grants and budgets from these teams end now.
      </ConfirmBulk>

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">{open && <TeamSheet ws={ws} team={open} manage={manage} names={names} onDeleted={() => setOpenId(null)} />}</SheetContent>
      </Sheet>
    </>
  );
}

function TeamSheet({ ws, team, manage, names, onDeleted }: { ws: string; team: OrgTeam; manage: boolean; names: ReturnType<typeof useNames>; onDeleted: () => void }) {
  const members = useMembers(ws).data ?? [];
  const repos = useWsQuery<ReposResponse>(ws, "/repos", { key: ["repos"], staleTime: 60_000 }).data?.repos ?? [];
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const lead = team.members.find((m) => m.lead);

  const save = useWsMutation(ws, (b: Record<string, unknown>) => api<OrgTeam>(wsPath(ws, `/teams/${team.id}`), { method: "PATCH", body: b }), { invalidate: [["org"]] });
  const person = useWsMutation(ws, (v: { id: string; on: boolean; lead?: boolean }) => api(wsPath(ws, `/teams/${team.id}/members/${v.id}`), { method: v.on ? "PUT" : "DELETE", body: v.on ? { lead: !!v.lead } : undefined }), {
    invalidate: [["org"]],
  });
  const remove = useWsMutation(ws, () => api(wsPath(ws, `/teams/${team.id}`), { method: "DELETE" }), { invalidate: [["org"]], success: `Deleted team ${team.name}`, onSuccess: onDeleted });

  const addScope = () => {
    const v = draft.trim();
    if (!v || team.repos.includes(v)) return;
    save.mutate({ repos: [...team.repos, v] }, { onSuccess: () => setDraft("") });
  };
  const outside = members.filter((m) => !team.members.some((x) => x.id === m.id));

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="flex items-center gap-2">
          <UsersRound className="size-4 text-muted-foreground" />
          {renaming === null ? (
            <>
              {team.name}
              {manage && (
                <Tip label="Rename">
                  <Button variant="ghost" size="icon-xs" aria-label="Rename team" onClick={() => setRenaming(team.name)}>
                    <Pencil />
                  </Button>
                </Tip>
              )}
            </>
          ) : (
            <form
              className="flex flex-1 gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate({ name: renaming }, { onSuccess: () => setRenaming(null) });
              }}
            >
              <Input autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} aria-label="Team name" className="h-8" />
              <Button size="sm" type="submit" disabled={save.isPending}>
                {save.isPending ? <Spinner /> : <Check />} Save
              </Button>
            </form>
          )}
        </SheetTitle>
        <SheetDescription>
          {lead ? `Lead: ${lead.name || lead.email}` : "No lead"} · {team.members.length} {team.members.length === 1 ? "member" : "members"} · {budgetText(team.budget)}
        </SheetDescription>
      </SheetHeader>
      <Tabs defaultValue="members" className="min-h-0 flex-1 gap-0">
        <div className="px-4 pt-3">
          <TabsList className="no-scrollbar w-full justify-start overflow-x-auto overflow-y-hidden">
            <TabsTrigger value="members" className="flex-none sm:flex-1">
              <Users /> Members
            </TabsTrigger>
            <TabsTrigger value="scopes" className="flex-none sm:flex-1">
              <FolderGit2 /> Repo scopes
            </TabsTrigger>
            <TabsTrigger value="grants" className="flex-none sm:flex-1">
              <Wallet /> Grants & budget
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="members" className="min-h-0 overflow-y-auto p-4">
          <div className="flex flex-col gap-3">
            {manage && (
              <div className="flex gap-2">
                <Select value={adding} onValueChange={setAdding}>
                  <SelectTrigger className="min-w-0 flex-1" aria-label="Pick someone to add">
                    <SelectValue placeholder={outside.length ? "Add someone from the org" : "Everyone is in this team"} />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {outside.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name || m.email} <span className="text-muted-foreground">{m.email}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="outline" disabled={!adding || person.isPending} onClick={() => person.mutate({ id: adding, on: true }, { onSuccess: () => setAdding("") })}>
                  {person.isPending ? <Spinner /> : <UserPlus />} Add
                </Button>
              </div>
            )}
            {team.members.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nobody yet.</p>
            ) : (
              <ul className="flex flex-col divide-y rounded-lg border">
                {team.members.map((m) => (
                  <li key={m.id} className="flex min-w-0 items-center gap-2.5 px-3 py-2">
                    <MemberAvatar name={m.name} email={m.email} src={members.find((x) => x.id === m.id)?.avatar} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium">{m.name || m.email}</span>
                        {m.lead && (
                          <Badge variant="secondary" className="shrink-0">
                            <Star /> Lead
                          </Badge>
                        )}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">{m.email}</div>
                    </div>
                    <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">
                      <RoleIcon role={m.role} /> {roleLabel[m.role]}
                    </Badge>
                    {manage && (
                      <>
                        <Tip label={m.lead ? "Not the lead" : "Make lead"}>
                          <Button variant="ghost" size="icon-xs" aria-label={m.lead ? `${m.email} isn't the lead` : `Make ${m.email} the lead`} onClick={() => person.mutate({ id: m.id, on: true, lead: !m.lead })}>
                            <Star className={m.lead ? "fill-current" : undefined} />
                          </Button>
                        </Tip>
                        <Tip label="Remove from team">
                          <Button variant="ghost" size="icon-xs" aria-label={`Remove ${m.email} from ${team.name}`} onClick={() => person.mutate({ id: m.id, on: false })}>
                            <X />
                          </Button>
                        </Tip>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </TabsContent>

        <TabsContent value="scopes" className="min-h-0 overflow-y-auto p-4">
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Members can only review repos that match one of these patterns, even if their role allows more. Write <span className="font-mono text-xs">github:acme/*</span> for one org's repos,{" "}
              <span className="font-mono text-xs">gitlab:acme/**</span> to include subgroups.
            </p>
            {team.repos.length === 0 ? (
              <p className="text-sm">No patterns: this team doesn't narrow which repos its members see.</p>
            ) : (
              <ul className="flex flex-col divide-y rounded-lg border">
                {team.repos.map((s) => {
                  const hit = repos.filter((r) => matches(s, r.key));
                  return (
                    <li key={s} className="flex min-w-0 flex-col gap-1.5 px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-sm">{s}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {hit.length} known {hit.length === 1 ? "repo" : "repos"}
                        </span>
                        {manage && (
                          <Tip label="Remove scope">
                            <Button variant="ghost" size="icon-xs" aria-label={`Remove ${s}`} onClick={() => save.mutate({ repos: team.repos.filter((x) => x !== s) })}>
                              <X />
                            </Button>
                          </Tip>
                        )}
                      </div>
                      {hit.length > 0 && (
                        <div className="flex flex-wrap gap-x-2.5 gap-y-1">
                          {hit.slice(0, 12).map((r) => (
                            <span key={r.key} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                              <FolderGit2 className="size-3.5" /> {r.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {manage && (
              <div className="flex gap-2">
                <Input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addScope()} placeholder="github:acme/billing-*" className="font-mono" aria-label="Repo pattern" />
                <Button variant="outline" onClick={addScope} disabled={save.isPending}>
                  <Plus /> Add
                </Button>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="grants" className="min-h-0 overflow-y-auto p-4">
          <Grants team={team} manage={manage} names={names} saving={save.isPending} onSave={(b) => save.mutate(b, { onSuccess: () => undefined })} />
        </TabsContent>
      </Tabs>
      {manage && (
        <SheetFooter className="border-t">
          <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleting(true)}>
            <Trash2 /> Delete team
          </Button>
        </SheetFooter>
      )}
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {team.name}?</AlertDialogTitle>
            <AlertDialogDescription>Its members stay in the organization. Their repo scope, grants and budget from this team end now.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              <Trash2 /> Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function PickList({ label, all, ids, items, disabled, onChange }: { label: string; all: string; ids: string[] | null; items: { id: string; name: string; icon: ReactNode }[]; disabled: boolean; onChange: (v: string[] | null) => void }) {
  return (
    <FieldSet>
      <FieldLegend variant="label">{label}</FieldLegend>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor={`${label}-all`}>{all}</FieldLabel>
        </FieldContent>
        <Switch id={`${label}-all`} checked={ids === null} disabled={disabled} onCheckedChange={(v) => onChange(v ? null : items.map((i) => i.id))} />
      </Field>
      {ids !== null && (
        <div className="grid gap-2 sm:grid-cols-2">
          {items.map((i) => (
            <Field key={i.id} orientation="horizontal">
              <Checkbox id={`${label}-${i.id}`} checked={ids.includes(i.id)} disabled={disabled} onCheckedChange={(v) => onChange(v ? [...ids, i.id] : ids.filter((x) => x !== i.id))} />
              <FieldLabel htmlFor={`${label}-${i.id}`} className="min-w-0 font-normal">
                {i.icon} <span className="truncate">{i.name}</span>
              </FieldLabel>
            </Field>
          ))}
          {items.length === 0 && <p className="text-sm text-muted-foreground">None set up yet.</p>}
        </div>
      )}
    </FieldSet>
  );
}

function Grants({ team, manage, names, saving, onSave }: { team: OrgTeam; manage: boolean; names: ReturnType<typeof useNames>; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [groups, setGroups] = useState(team.groups);
  const [connectors, setConnectors] = useState(team.connectors);
  const [budget, setBudget] = useState(() => ({
    monthly_cost_usd: team.budget.monthly_cost_usd?.toString() ?? "",
    daily_tokens: team.budget.daily_tokens?.toString() ?? "",
    reviews_per_day: team.budget.reviews_per_day?.toString() ?? "",
  }));
  const [seen, setSeen] = useState({ groups: team.groups, connectors: team.connectors });
  if (seen.groups !== team.groups || seen.connectors !== team.connectors) {
    setSeen({ groups: team.groups, connectors: team.connectors });
    setGroups(team.groups);
    setConnectors(team.connectors);
  }
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  const fields: { key: keyof typeof budget; label: string; unit: string }[] = [
    { key: "monthly_cost_usd", label: "Cost per month", unit: "USD" },
    { key: "daily_tokens", label: "Tokens per day", unit: "tokens" },
    { key: "reviews_per_day", label: "Reviews per day", unit: "reviews" },
  ];

  return (
    <FieldGroup>
      <p className="text-sm text-muted-foreground">Owners and Admins can always use every group and connector. Budgets add up across the team's members and apply to everyone in it.</p>
      <PickList
        label="Agent groups"
        all="Every agent group"
        ids={groups}
        disabled={!manage}
        onChange={setGroups}
        items={names.groups.map((g) => ({ id: g.id, name: g.name, icon: <Workflow className="size-4 text-muted-foreground" /> }))}
      />
      <PickList
        label="Model connectors"
        all="Every connector"
        ids={connectors}
        disabled={!manage}
        onChange={setConnectors}
        items={names.connectors.map((c) => ({ id: c.id, name: c.name, icon: <BrandIcon brand={guessBrand(c.name) ?? guessBrand(c.type)} tone="mono" fallback={Server} /> }))}
      />
      <FieldSet>
        <FieldLegend variant="label">Budget</FieldLegend>
        <FieldDescription>Leave a box empty for no limit. Runs warn at 80% and stop at 100%.</FieldDescription>
        <div className="grid gap-3 sm:grid-cols-3">
          {fields.map((f) => (
            <Field key={f.key}>
              <FieldLabel htmlFor={`budget-${f.key}`}>{f.label}</FieldLabel>
              <InputGroup>
                <InputGroupInput
                  id={`budget-${f.key}`}
                  inputMode="decimal"
                  value={budget[f.key]}
                  disabled={!manage}
                  placeholder="No limit"
                  onChange={(e) => setBudget((b) => ({ ...b, [f.key]: e.target.value }))}
                />
                <InputGroupAddon align="inline-end" className="text-xs">
                  {f.unit}
                </InputGroupAddon>
              </InputGroup>
            </Field>
          ))}
        </div>
      </FieldSet>
      {manage && (
        <div className="flex justify-end">
          <Button
            disabled={saving}
            onClick={() =>
              onSave({ groups, connectors, budget: { monthly_cost_usd: num(budget.monthly_cost_usd), daily_tokens: num(budget.daily_tokens), reviews_per_day: num(budget.reviews_per_day) } })
            }
          >
            {saving ? <Spinner /> : <Check />} Save grants
          </Button>
        </div>
      )}
    </FieldGroup>
  );
}

function NewTeam({ ws, onCreated }: { ws: string; onCreated: (id: string) => void }) {
  const members = useMembers(ws).data ?? [];
  const names = useNames(ws);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [lead, setLead] = useState("none");
  const [scopes, setScopes] = useState("");
  const [groups, setGroups] = useState<string[] | null>(null);
  const create = useWsMutation(
    ws,
    () =>
      api<OrgTeam>(wsPath(ws, "/teams"), {
        method: "POST",
        body: { name, lead: lead === "none" ? undefined : lead, repos: scopes.split("\n").map((s) => s.trim()).filter(Boolean), groups },
      }),
    {
      invalidate: [["org"]],
      success: (t) => `Created team ${t.name}`,
      onSuccess: (t) => {
        setOpen(false);
        setName("");
        setScopes("");
        setLead("none");
        setGroups(null);
        onCreated(t.id);
      },
    },
  );
  const active = members.filter((m: OrgMember) => !m.suspended);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> New team
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New team</DialogTitle>
          <DialogDescription>You can add members, connectors and budgets after it's created.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="team-name">Name</FieldLabel>
            <Input id="team-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Data" />
          </Field>
          <Field>
            <FieldLabel htmlFor="team-lead">Lead</FieldLabel>
            <Select value={lead} onValueChange={setLead}>
              <SelectTrigger id="team-lead" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="none">No lead</SelectItem>
                {active.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name || m.email}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="team-scopes">Repo scopes</FieldLabel>
            <Textarea id="team-scopes" value={scopes} onChange={(e) => setScopes(e.target.value)} placeholder={"github:acme/data-*\ngitlab:acme/pipelines/**"} className="font-mono" rows={3} />
            <FieldDescription>One pattern per line. * matches within a path segment, ** across them. Leave empty to not narrow repos.</FieldDescription>
          </Field>
          <PickList
            label="Allowed agent groups"
            all="Every agent group"
            ids={groups}
            disabled={false}
            onChange={setGroups}
            items={names.groups.map((g) => ({ id: g.id, name: g.name, icon: <Workflow className="size-4 text-muted-foreground" /> }))}
          />
        </FieldGroup>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button onClick={() => create.mutate()} disabled={create.isPending || !name.trim()}>
            {create.isPending ? <Spinner /> : <Plus />} Create team
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
