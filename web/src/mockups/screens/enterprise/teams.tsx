import { cn } from "cn";
import { Check, ChevronRight, CircleOff, Crown, Eye, Filter, FilterX, FolderGit2, GitPullRequest, Lock, type LucideIcon, Plug, Plus, Search, SearchX, Server, SlidersHorizontal, Star, Trash2, UserCog, UserPlus, Users, UsersRound, Wallet, Workflow, Wrench, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agentGroups, allowedGroupsByTeam, members, repos, type Role, type Team, teamOverrides, teams as allTeams } from "../../data";
import { HostIcon, PageHeader, PersonAvatar } from "../../kit";
import { useNav } from "../../lib/nav";

const roleIcon: Record<Role, LucideIcon> = { Owner: Crown, Admin: UserCog, Maintainer: Wrench, Reviewer: GitPullRequest, Viewer: Eye };

function RoleIcon({ role }: { role: Role }) {
  const Icon = roleIcon[role];
  return <Icon />;
}

/** Tiny glob for the mockup: a trailing * matches any suffix. */
const matches = (pattern: string, name: string) => (pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern);

type Limit = "repos" | "groups" | "connectors" | "budget" | "none";
const limitMeta: Record<Limit, { label: string; icon: LucideIcon }> = {
  repos: { label: "Repo scopes", icon: FolderGit2 },
  groups: { label: "Agent groups", icon: Workflow },
  connectors: { label: "Connectors", icon: Plug },
  budget: { label: "Budget", icon: Wallet },
  none: { label: "Doesn't narrow", icon: CircleOff },
};
function limitsOf(t: Team): Limit[] {
  const out: Limit[] = [];
  if (t.repoScopes.length) out.push("repos");
  if (t.groups.length) out.push("groups");
  if (t.connectors.length) out.push("connectors");
  if (t.budget) out.push("budget");
  return out.length ? out : ["none"];
}
const peopleIn = (t: Team) => members.filter((m) => m.teams.includes(t.name));

export default function Screen() {
  const { go, screen, params } = useNav();
  const set = (k: string, v: string) => go(screen, { ...params, [k]: v });
  const [teams, setTeams] = useState<Team[]>(allTeams);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = teams.find((t) => t.id === openId) ?? null;
  const [q, setQ] = useState("");
  const memberF = listParam(params, "member");
  const limitF = listParam(params, "limit");
  const [view, setView] = useViewMode("org-teams", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);

  const s = q.trim().toLowerCase();
  const shown = teams.filter(
    (t) =>
      (!memberF.length || peopleIn(t).some((m) => memberF.includes(m.id))) &&
      (!limitF.length || limitsOf(t).some((l) => limitF.includes(l))) &&
      (!s || t.name.toLowerCase().includes(s) || t.repoScopes.some((r) => r.toLowerCase().includes(s))),
  );
  const picked = shown.filter((t) => selected.has(t.id));
  const clear = () => setSelected(new Set());
  const toggle = (id: string, on: boolean) => setSelected((x) => (on ? new Set(x).add(id) : new Set([...x].filter((y) => y !== id))));
  const filtered = !!(s || memberF.length || limitF.length);
  const resetFilters = () => {
    setQ("");
    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => k !== "member" && k !== "limit")));
  };
  const deleteAll = () => {
    setTeams((ts) => ts.filter((t) => !selected.has(t.id)));
    toast.success(`Deleted ${countOf(picked.length, "team")}`);
    clear();
    setConfirmDelete(false);
  };

  const memberCount = countBy(teams, (t) => peopleIn(t).map((m) => m.id));
  const memberOpts: FilterOption[] = members
    .filter((m) => memberCount.has(m.id))
    .map((m) => ({ value: m.id, label: m.name, hint: m.email, avatar: { initials: m.initials }, count: memberCount.get(m.id) }));
  const limitCount = countBy(teams, limitsOf);
  const limitOpts: FilterOption[] = (Object.keys(limitMeta) as Limit[]).map((l) => {
    const I = limitMeta[l].icon;
    return { value: l, label: limitMeta[l].label, icon: <I />, count: limitCount.get(l) ?? 0 };
  });

  const scopes = (t: Team) =>
    t.repoScopes.map((r) => (
      <Badge key={r} variant="outline" className="max-w-full font-mono">
        <span className="truncate">{r}</span>
      </Badge>
    ));
  const groups = (t: Team) =>
    t.groups.map((g) => (
      <Badge key={g} variant="secondary">
        <Workflow /> {g}
      </Badge>
    ));
  const connectors = (t: Team) =>
    t.connectors.map((c) => (
      <Badge key={c} variant="outline">
        <BrandIcon brand={guessBrand(c)} tone="mono" fallback={Server} className="size-3" /> {c}
      </Badge>
    ));

  const columns: Column<Team>[] = [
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
    {
      id: "lead",
      header: "Lead",
      hideBelow: "@2xl",
      sortValue: (t) => t.lead,
      cell: (t) => (
        <span className="flex min-w-0 items-center gap-1.5">
          <PersonAvatar initials={initialsOf(t.lead)} className="size-5" />
          <span className="truncate">{t.lead}</span>
        </span>
      ),
    },
    { id: "members", header: "Members", align: "right", sortValue: (t) => t.members, className: "tabular-nums", cell: (t) => t.members },
    { id: "repos", header: "Repo scopes", hideBelow: "@3xl", sortValue: (t) => t.repoScopes.length, className: "max-w-56", cell: (t) => <div className="flex flex-wrap gap-1">{scopes(t)}</div> },
    { id: "groups", header: "Groups", hideBelow: "@5xl", sortValue: (t) => t.groups.length, cell: (t) => <div className="flex flex-wrap gap-1">{groups(t)}</div> },
    { id: "connectors", header: "Connectors", hideBelow: "@6xl", sortValue: (t) => t.connectors.length, cell: (t) => <div className="flex flex-wrap gap-1">{connectors(t)}</div> },
    { id: "budget", header: "Budget", hideBelow: "@4xl", sortValue: (t) => t.budget, className: "text-muted-foreground", cell: (t) => t.budget },
  ];

  return (
    <>
      <PageHeader
        title="Teams"
        description="Teams sit on top of roles. Each one narrows which repos its members can review, which agent groups and connectors they can use, and what they can spend."
        actions={<NewTeam onCreate={(t) => setTeams((ts) => [...ts, t])} />}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search teams or repo scopes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search teams" />
        </InputGroup>
        <MultiSelectFilter label="Member" icon={Users} options={memberOpts} value={memberF} onChange={(v) => set("member", joinParam(v))} />
        <MultiSelectFilter label="Narrows" icon={Filter} options={limitOpts} value={limitF} onChange={(v) => set("limit", joinParam(v))} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {shown.length} of {teams.length}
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
          <DataTable label="Teams" rows={shown} columns={columns} rowId={(t) => t.id} rowLabel={(t) => t.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} onRowClick={(t) => setOpenId(t.id)} />
        </Card>
      ) : (
        <CardGrid className="2xl:grid-cols-2">
          {sortRows(shown, columns, sort).map((t) => (
            <Card key={t.id} className={cn("relative min-w-0 transition-colors hover:border-primary/40", selected.has(t.id) && "border-primary ring-1 ring-primary/30")}>
              <CardHeader>
                <CardTitle className="flex min-w-0 items-center gap-2">
                  <CardCheck checked={selected.has(t.id)} onChange={(v) => toggle(t.id, v)} label={t.name} className="z-10" />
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
                  <PersonAvatar initials={initialsOf(t.lead)} className="size-5" />
                  <span className="truncate">Lead: {t.lead}</span>
                  <span aria-hidden>·</span>
                  <span className="shrink-0">{t.members} members</span>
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
                  <span className="text-sm">{t.budget}</span>
                </Row>
              </CardContent>
            </Card>
          ))}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={clear}>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" onClick={() => setConfirmDelete(true)}>
          <Trash2 /> Delete
        </Button>
      </BulkBar>
      <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${countOf(picked.length, "team")}?`} confirm="Delete" onConfirm={deleteAll}>
        Their members stay in the organization. Repo scopes, grants and budgets from these teams end now.
      </ConfirmBulk>

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">{open && <TeamSheet team={open} />}</SheetContent>
      </Sheet>
    </>
  );
}

function initialsOf(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function Row({ label, icon: Icon, children }: { label: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5 sm:grid-cols-[7.5rem_1fr] sm:items-baseline">
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5 shrink-0" /> {label}
      </span>
      <div className="flex min-w-0 flex-wrap gap-1">{children}</div>
    </div>
  );
}

function TeamSheet({ team }: { team: Team }) {
  const [scopes, setScopes] = useState(team.repoScopes);
  const [draft, setDraft] = useState("");
  const people = members.filter((m) => m.teams.includes(team.name));
  const overrides = teamOverrides[team.id] ?? [];
  const groups = allowedGroupsByTeam[team.id] ?? [];

  const addScope = () => {
    const v = draft.trim();
    if (!v) return;
    setScopes((s) => [...s, v]);
    setDraft("");
    toast.success(`Added ${v} to ${team.name}`);
  };

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="flex items-center gap-2">
          <UsersRound className="size-4 text-muted-foreground" /> {team.name}
        </SheetTitle>
        <SheetDescription>
          Lead: {team.lead} · {team.members} members · {team.budget}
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
            <TabsTrigger value="policy" className="flex-none sm:flex-1">
              <SlidersHorizontal /> Policy overrides
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="members" className="min-h-0 overflow-y-auto p-4">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                Showing {people.length} of {team.members}.
              </p>
              <Button size="sm" variant="outline" onClick={() => toast.info("Mockup: pick people from the org")}>
                <UserPlus /> Add
              </Button>
            </div>
            <ul className="flex flex-col divide-y rounded-lg border">
              {people.map((m) => (
                <li key={m.id} className="flex min-w-0 items-center gap-2.5 px-3 py-2">
                  <PersonAvatar initials={m.initials} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{m.name}</span>
                      {m.name === team.lead && (
                        <Badge variant="secondary" className="shrink-0">
                          <Star /> Lead
                        </Badge>
                      )}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{m.email}</div>
                  </div>
                  <Badge variant="outline" className="shrink-0">
                    <RoleIcon role={m.role} /> {m.role}
                  </Badge>
                </li>
              ))}
            </ul>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium">Synced from identity provider groups</span>
              <div className="flex flex-wrap gap-1">
                {groups.map((g) => (
                  <Badge key={g} variant="outline" className="font-mono">
                    {g.startsWith("okta:") ? <BrandIcon brand="okta" tone="mono" className="size-3" /> : <UsersRound />} {g}
                  </Badge>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">People in these groups join the team when they sign in.</p>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="scopes" className="min-h-0 overflow-y-auto p-4">
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">Members can only run reviews on repos that match one of these patterns, even if their role allows more.</p>
            <ul className="flex flex-col divide-y rounded-lg border">
              {scopes.map((s) => {
                const hit = repos.filter((r) => matches(s, r.name));
                return (
                  <li key={s} className="flex min-w-0 flex-col gap-1.5 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate font-mono text-sm">{s}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {hit.length} {hit.length === 1 ? "repo" : "repos"}
                      </span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="ghost" size="icon-xs" aria-label={`Remove ${s}`} onClick={() => setScopes((x) => x.filter((y) => y !== s))}>
                            <X />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Remove scope</TooltipContent>
                      </Tooltip>
                    </div>
                    {hit.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {hit.map((r) => (
                          <span key={r.id} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <HostIcon host={r.host} className="size-3.5" /> {r.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex gap-2">
              <Input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addScope()} placeholder="acme/billing-*" className="font-mono" aria-label="Repo pattern" />
              <Button variant="outline" onClick={addScope}>
                <Plus /> Add
              </Button>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="policy" className="min-h-0 overflow-y-auto p-4">
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">Settings this team changes from the org. Locked values can't be changed by repos or members below the team.</p>
            {overrides.length === 0 && <p className="text-sm">No overrides. Everything comes from the org.</p>}
            <ul className="flex flex-col divide-y rounded-lg border">
              {overrides.map((o) => (
                <li key={o.label} className="flex min-w-0 flex-col gap-1 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{o.label}</span>
                    {o.state === "locked" ? (
                      <Badge variant="outline" className="gap-1 text-muted-foreground">
                        <Lock /> Locked
                      </Badge>
                    ) : (
                      <Badge variant="secondary">
                        <Check /> Default
                      </Badge>
                    )}
                  </div>
                  <span className="text-sm">{o.value}</span>
                  <span className="text-xs text-muted-foreground">Org: {o.org}</span>
                </li>
              ))}
            </ul>
          </div>
        </TabsContent>
      </Tabs>
    </>
  );
}

function NewTeam({ onCreate }: { onCreate: (t: Team) => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [lead, setLead] = useState(members[1].name);
  const [scopes, setScopes] = useState("");
  const [groups, setGroups] = useState<string[]>(["Standard"]);

  const create = () => {
    setSaving(true);
    setTimeout(() => {
      const n = name.trim() || "Data";
      onCreate({
        id: n.toLowerCase().replace(/\W+/g, "-"),
        name: n,
        lead,
        members: 1,
        repoScopes: scopes.split("\n").map((s) => s.trim()).filter(Boolean),
        groups,
        connectors: ["Anthropic"],
        budget: "no budget",
      });
      setSaving(false);
      setOpen(false);
      setName("");
      setScopes("");
      toast.success(`Created team ${n}`, { description: `${lead} is the lead.` });
    }, 700);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> New team
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New team</DialogTitle>
          <DialogDescription>You can add members, budgets and policy overrides after it's created.</DialogDescription>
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
                {members
                  .filter((m) => m.status === "active")
                  .map((m) => (
                    <SelectItem key={m.id} value={m.name}>
                      {m.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="team-scopes">Repo scopes</FieldLabel>
            <Textarea id="team-scopes" value={scopes} onChange={(e) => setScopes(e.target.value)} placeholder={"data/pipelines\ndata/*"} className="font-mono" rows={3} />
            <FieldDescription>One pattern per line. A trailing * matches any suffix.</FieldDescription>
          </Field>
          <FieldSet>
            <FieldLegend variant="label">Allowed agent groups</FieldLegend>
            <div className="grid grid-cols-2 gap-2">
              {agentGroups.map((g) => (
                <Field key={g.id} orientation="horizontal">
                  <Checkbox
                    id={`grp-${g.id}`}
                    checked={groups.includes(g.name)}
                    onCheckedChange={(v) => setGroups((gs) => (v ? [...gs, g.name] : gs.filter((x) => x !== g.name)))}
                  />
                  <FieldLabel htmlFor={`grp-${g.id}`} className="font-normal">
                    <Workflow className="size-4 text-muted-foreground" /> {g.name}
                  </FieldLabel>
                </Field>
              ))}
            </div>
          </FieldSet>
        </FieldGroup>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button onClick={create} disabled={saving}>
            {saving ? <Spinner /> : <Plus />} Create team
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
