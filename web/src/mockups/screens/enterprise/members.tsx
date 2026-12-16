import { cn } from "cn";
import { ArrowRight, Ban, CircleCheck, Crown, Eye, FilterX, GitPullRequest, KeyRound, type LucideIcon, Mail, MoreHorizontal, RotateCcw, Search, SearchX, Trash2, User, UserCog, UserPlus, Users, UsersRound, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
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
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { currentUser, invites, type Member, members as allMembers, type Role, roles, teams } from "../../data";
import { PageHeader, PersonAvatar } from "../../kit";
import { useNav } from "../../lib/nav";

/** Sign-in identity → brand. Email links aren't a product, so they get a lucide icon. */
const identityMeta: Record<Member["identities"][number], { brand?: BrandId; name: string }> = {
  github: { brand: "github", name: "GitHub" },
  gitlab: { brand: "gitlab", name: "GitLab" },
  slack: { brand: "slack", name: "Slack" },
  oidc: { brand: "okta", name: "Okta (OIDC)" },
  email: { name: "Email link" },
};

const roleIcon: Record<Role, LucideIcon> = { Owner: Crown, Admin: UserCog, Maintainer: Wrench, Reviewer: GitPullRequest, Viewer: Eye };

function RoleIcon({ role, className }: { role: Role; className?: string }) {
  const Icon = roleIcon[role];
  return <Icon className={className} />;
}

type Status = Member["status"];
const statusMeta: Record<Status, { label: string; icon: LucideIcon }> = { active: { label: "Active", icon: CircleCheck }, suspended: { label: "Suspended", icon: Ban } };

export default function Screen() {
  const { go, href, screen, params } = useNav();
  const set = (k: string, v: string) => go(screen, { ...params, [k]: v });
  const [people, setPeople] = useState<Member[]>(allMembers);
  const [q, setQ] = useState("");
  const roleF = listParam(params, "role");
  const teamF = listParam(params, "team");
  const statusF = listParam(params, "status");
  const signinF = listParam(params, "signin");
  const [view, setView] = useViewMode("org-members", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [removing, setRemoving] = useState<Member | null>(null);
  const [confirm, setConfirm] = useState<"remove" | "suspend" | null>(null);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return people.filter(
      (m) =>
        (!roleF.length || roleF.includes(m.role)) &&
        (!teamF.length || (m.teams.length ? m.teams.some((t) => teamF.includes(t)) : teamF.includes("none"))) &&
        (!statusF.length || statusF.includes(m.status)) &&
        (!signinF.length || m.identities.some((i) => signinF.includes(i))) &&
        (!s || m.name.toLowerCase().includes(s) || m.email.toLowerCase().includes(s)),
    );
  }, [people, q, roleF, teamF, statusF, signinF]);
  const picked = shown.filter((m) => selected.has(m.id));
  const clear = () => setSelected(new Set());
  const toggle = (id: string, on: boolean) => setSelected((x) => (on ? new Set(x).add(id) : new Set([...x].filter((y) => y !== id))));
  const filtered = !!(q.trim() || roleF.length || teamF.length || statusF.length || signinF.length);
  const resetFilters = () => {
    setQ("");
    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => !["role", "team", "status", "signin"].includes(k))));
  };

  const pending = invites.filter((i) => i.status === "pending");
  const active = people.filter((m) => m.status === "active");
  const suspended = people.length - active.length;

  const update = (id: string, patch: Partial<Member>) => setPeople((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const lockedOf = (m: Member) => m.role === "Owner" || m.id === currentUser.id;

  const changeRole = (m: Member, r: Role) => {
    if (r === m.role) return;
    update(m.id, { role: r });
    toast.success(`${m.name} is now ${r}`, { description: "Recorded in the audit log." });
  };

  const toggleTeam = (m: Member, t: string) => {
    const has = m.teams.includes(t);
    update(m.id, { teams: has ? m.teams.filter((x) => x !== t) : [...m.teams, t] });
    toast.success(has ? `Removed ${m.name} from ${t}` : `Added ${m.name} to ${t}`);
  };

  const toggleSuspend = (m: Member) => {
    const next = m.status === "active" ? "suspended" : "active";
    update(m.id, { status: next });
    toast.success(next === "suspended" ? `Suspended ${m.name}` : `Restored ${m.name}`, {
      description: next === "suspended" ? "Their sessions and API tokens stop working now." : "They can sign in again.",
    });
  };

  // Bulk: one call per member in the real page; here the list changes and a toast says how many.
  const others = picked.filter((m) => !lockedOf(m));
  const suspendable = others.filter((m) => m.status === "active");
  const restorable = others.filter((m) => m.status === "suspended");
  const bulkRole = (r: Role) => {
    const to = others.filter((m) => m.role !== r);
    setPeople((ps) => ps.map((p) => (to.some((m) => m.id === p.id) ? { ...p, role: r } : p)));
    toast.success(`${countOf(to.length, "member")} now ${r}`);
    clear();
  };
  const bulkTeam = (t: string) => {
    const to = picked.filter((m) => !m.teams.includes(t));
    setPeople((ps) => ps.map((p) => (to.some((m) => m.id === p.id) ? { ...p, teams: [...p.teams, t] } : p)));
    toast.success(`Added ${countOf(to.length, "member")} to ${t}`);
    clear();
  };
  const bulkStatus = (to: Member[], status: Status) => {
    setPeople((ps) => ps.map((p) => (to.some((m) => m.id === p.id) ? { ...p, status } : p)));
    toast.success(status === "suspended" ? `Suspended ${countOf(to.length, "member")}: their API tokens are revoked` : `Restored ${countOf(to.length, "member")}`);
    clear();
    setConfirm(null);
  };
  const bulkRemove = () => {
    setPeople((ps) => ps.filter((p) => !others.some((m) => m.id === p.id)));
    toast.success(`Removed ${countOf(others.length, "member")}`);
    clear();
    setConfirm(null);
  };

  const roleCount = countBy(people, (m) => m.role);
  const roleOpts: FilterOption[] = roles.map((r) => ({ value: r, label: r, icon: <RoleIcon role={r} />, count: roleCount.get(r) ?? 0 }));
  const teamCount = countBy(people, (m) => (m.teams.length ? m.teams : "none"));
  const teamOpts: FilterOption[] = [...teams.map((t) => ({ value: t.name, label: t.name, icon: <UsersRound />, count: teamCount.get(t.name) ?? 0 })), { value: "none", label: "No team", icon: <Users />, count: teamCount.get("none") ?? 0 }];
  const statusCount = countBy(people, (m) => m.status);
  const statusOpts: FilterOption[] = (["active", "suspended"] as Status[]).map((st) => {
    const I = statusMeta[st].icon;
    return { value: st, label: statusMeta[st].label, icon: <I />, count: statusCount.get(st) ?? 0 };
  });
  const signinCount = countBy(people, (m) => m.identities);
  const signinOpts: FilterOption[] = [...signinCount].map(([id, n]) => ({ value: id, label: identityMeta[id as Member["identities"][number]].name, icon: <BrandIcon brand={identityMeta[id as Member["identities"][number]].brand} tone="mono" fallback={Mail} />, count: n }));

  const who = (m: Member) => (
    <div className="flex min-w-0 items-center gap-2.5">
      <PersonAvatar initials={m.initials} className={cn(m.status === "suspended" && "opacity-50")} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium">{m.name}</span>
          {m.id === currentUser.id && (
            <Badge variant="secondary" className="shrink-0">
              <User /> you
            </Badge>
          )}
          {m.status === "suspended" && (
            <Badge variant="destructive" className="shrink-0">
              <Ban /> suspended
            </Badge>
          )}
        </div>
        <div className="truncate text-xs text-muted-foreground">{m.email}</div>
      </div>
    </div>
  );
  const roleCell = (m: Member) =>
    lockedOf(m) ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex cursor-not-allowed">
            <RoleSelect value={m.role} disabled onChange={() => undefined} />
          </span>
        </TooltipTrigger>
        <TooltipContent>{m.id === currentUser.id ? "You can't change your own role" : "Transfer ownership to change the Owner"}</TooltipContent>
      </Tooltip>
    ) : (
      <RoleSelect value={m.role} onChange={(r) => changeRole(m, r)} />
    );
  const teamBadges = (m: Member) => (
    <div className="flex flex-wrap gap-1">
      {m.teams.map((t) => (
        <Badge key={t} variant="outline">
          <UsersRound /> {t}
        </Badge>
      ))}
      {m.teams.length === 0 && <span className="text-xs text-muted-foreground">No team</span>}
    </div>
  );
  const identities = (m: Member) => (
    <div className="flex gap-2">
      {m.identities.map((id) => (
        <Tooltip key={id}>
          <TooltipTrigger asChild>
            <span tabIndex={0} className="inline-flex text-muted-foreground" aria-label={identityMeta[id].name}>
              <BrandIcon brand={identityMeta[id].brand} tone="mono" fallback={Mail} />
            </span>
          </TooltipTrigger>
          <TooltipContent>{identityMeta[id].name}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
  const menu = (m: Member) => {
    const locked = lockedOf(m);
    return (
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${m.name}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>More actions</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel className="truncate text-xs text-muted-foreground">{m.name}</DropdownMenuLabel>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={locked}>
              <UserCog /> Change role
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent className="w-40">
                <DropdownMenuRadioGroup value={m.role} onValueChange={(v) => changeRole(m, v as Role)}>
                  {roles
                    .filter((r) => r !== "Owner")
                    .map((r) => (
                      <DropdownMenuRadioItem key={r} value={r}>
                        <RoleIcon role={r} /> {r}
                      </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <UsersRound /> Add to team
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent className="w-40">
                {teams.map((t) => (
                  <DropdownMenuCheckboxItem key={t.id} checked={m.teams.includes(t.name)} onSelect={(e) => e.preventDefault()} onCheckedChange={() => toggleTeam(m, t.name)}>
                    {t.name}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuItem disabled={locked} onSelect={() => toggleSuspend(m)}>
            <Ban /> {m.status === "suspended" ? "Restore access" : "Suspend"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={locked} onSelect={() => setRemoving(m)}>
            <Trash2 /> Remove from org
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const columns: Column<Member>[] = [
    { id: "name", header: "Member", sortValue: (m) => m.name, className: "w-full max-w-0", cell: who },
    { id: "role", header: "Role", sortValue: (m) => roles.indexOf(m.role), cell: roleCell },
    { id: "teams", header: "Teams", hideBelow: "@4xl", sortValue: (m) => m.teams.length, className: "whitespace-normal", cell: teamBadges },
    { id: "signin", header: "Sign-in", hideBelow: "@3xl", sortValue: (m) => m.identities.length, cell: identities },
    { id: "last", header: "Last active", hideBelow: "@xl", className: "text-muted-foreground", cell: (m) => m.lastActive },
    { id: "menu", header: <span className="sr-only">Actions</span>, align: "right", cell: menu },
  ];

  return (
    <>
      <PageHeader
        title="Members"
        description="People in Acme Inc., their roles, teams and the identities they sign in with."
        actions={
          <Button onClick={() => go("invites")}>
            <UserPlus /> Invite people
          </Button>
        }
      />

      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Card size="sm" className="min-w-0">
            <CardHeader>
              <CardDescription className="flex items-center gap-1.5">
                <Users className="size-3.5" /> Members
              </CardDescription>
              <CardTitle className="text-2xl font-semibold">{people.length}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {active.length} active · {suspended} suspended
            </CardContent>
          </Card>
          <Card size="sm" className="min-w-0">
            <CardHeader>
              <CardDescription className="flex items-center gap-1.5">
                <Mail className="size-3.5" /> Pending invites
              </CardDescription>
              <CardTitle className="text-2xl font-semibold">{pending.length}</CardTitle>
              <CardAction>
                <Button variant="link" size="sm" className="h-auto px-0" asChild>
                  <a href={href("invites")}>
                    Manage <ArrowRight data-icon="inline-end" />
                  </a>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="truncate text-xs text-muted-foreground">{pending.map((i) => i.email).join(", ")}</CardContent>
          </Card>
          <Card size="sm" className="min-w-0">
            <CardHeader>
              <CardDescription className="flex items-center gap-1.5">
                <UserCog className="size-3.5" /> Seats by role
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-1.5">
              {roles.map((r) => (
                <Badge key={r} variant="outline" className="gap-1.5">
                  <RoleIcon role={r} /> {r} <span className="text-muted-foreground tabular-nums">{roleCount.get(r) ?? 0}</span>
                </Badge>
              ))}
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search members" />
          </InputGroup>
          <MultiSelectFilter label="Role" icon={UserCog} options={roleOpts} value={roleF} onChange={(v) => set("role", joinParam(v))} />
          <MultiSelectFilter label="Team" icon={UsersRound} options={teamOpts} value={teamF} onChange={(v) => set("team", joinParam(v))} />
          <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={statusF} onChange={(v) => set("status", joinParam(v))} />
          <MultiSelectFilter label="Sign-in" icon={KeyRound} options={signinOpts} value={signinF} onChange={(v) => set("signin", joinParam(v))} />
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
              Reset
            </Button>
          )}
          <div className="flex items-center gap-2 sm:ml-auto">
            <span className="text-xs text-muted-foreground tabular-nums">
              {shown.length} of {people.length}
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
                <EmptyTitle>No members match</EmptyTitle>
                <EmptyDescription>Try another name, role, team or status.</EmptyDescription>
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
            <DataTable label="Members" rows={shown} columns={columns} rowId={(m) => m.id} rowLabel={(m) => m.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
          </Card>
        ) : (
          <CardGrid>
            {sortRows(shown, columns, sort).map((m) => (
              <Card key={m.id} size="sm" className={cn("min-w-0", selected.has(m.id) && "border-primary ring-1 ring-primary/30", m.status === "suspended" && "text-muted-foreground")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    <CardCheck checked={selected.has(m.id)} onChange={(v) => toggle(m.id, v)} label={m.name} />
                    {who(m)}
                  </CardTitle>
                  <CardAction>{menu(m)}</CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">
                      <RoleIcon role={m.role} /> {m.role}
                    </Badge>
                    {teamBadges(m)}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    {identities(m)}
                    <span>Active {m.lastActive}</span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        )}
      </div>

      <BulkBar count={picked.length} onClear={clear}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-7 rounded-full">
              <UserCog /> Change role
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="w-44">
            {roles
              .filter((r) => r !== "Owner")
              .map((r) => (
                <DropdownMenuItem key={r} onSelect={() => bulkRole(r)}>
                  <RoleIcon role={r} /> {r}
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-7 rounded-full">
              <UsersRound /> Add to team
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="w-44">
            {teams.map((t) => (
              <DropdownMenuItem key={t.id} onSelect={() => bulkTeam(t.name)}>
                <UsersRound /> {t.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {restorable.length > 0 && (
          <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => bulkStatus(restorable, "active")}>
            <RotateCcw /> Restore{restorable.length < picked.length ? ` (${restorable.length})` : ""}
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!suspendable.length} onClick={() => setConfirm("suspend")}>
          <Ban /> Suspend{suspendable.length < picked.length ? ` (${suspendable.length})` : ""}
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!others.length} onClick={() => setConfirm("remove")}>
          <Trash2 /> Remove{others.length < picked.length ? ` (${others.length})` : ""}
        </Button>
      </BulkBar>
      <ConfirmBulk open={confirm === "suspend"} onOpenChange={(o) => !o && setConfirm(null)} title={`Suspend ${countOf(suspendable.length, "member")}?`} confirm="Suspend" onConfirm={() => bulkStatus(suspendable, "suspended")}>
        They can't sign in until restored, and their API tokens here are revoked now. You and the Owner are skipped.
      </ConfirmBulk>
      <ConfirmBulk open={confirm === "remove"} onOpenChange={(o) => !o && setConfirm(null)} title={`Remove ${countOf(others.length, "member")}?`} confirm="Remove" onConfirm={bulkRemove}>
        They lose access now and their API tokens here are revoked. Reviews they started stay, with their names on them. You and the Owner are skipped.
      </ConfirmBulk>

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              They lose access to Acme Inc. now. Their sessions and API tokens are revoked. Reviews they started stay, with their name on them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!removing) return;
                setPeople((ps) => ps.filter((p) => p.id !== removing.id));
                toast.success(`Removed ${removing.name}`, { description: "Recorded in the audit log." });
              }}
            >
              <Trash2 /> Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function RoleSelect({ value, onChange, disabled }: { value: Role; onChange: (r: Role) => void; disabled?: boolean }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Role)} disabled={disabled}>
      <SelectTrigger size="sm" className="w-36" aria-label="Role">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {roles.map((r) => (
          <SelectItem key={r} value={r} disabled={r === "Owner"}>
            <RoleIcon role={r} /> {r}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
