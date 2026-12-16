import type { OrgInvite, OrgMember, OrgRole } from "@shared/orgs";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowRight, Ban, CircleCheck, FilterX, KeyRound, LogOut, Mail, MoreHorizontal, RotateCcw, Search, SearchX, Trash2, User, UserCog, UserPlus, Users, UsersRound } from "lucide-react";
import { useMemo, useState } from "react";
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
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { grantable, IdentityIcon, identityMeta, MemberAvatar, ROLES, RoleIcon, roleLabel, RoleText, useAccess, useMembers, useRoles, useTeams, useWs } from "./lib";

// Members (plan §6): people in the org, their role, teams and sign-in identities.

type Status = "active" | "suspended";
const statusOf = (m: OrgMember): Status => (m.suspended ? "suspended" : "active");
const statusMeta: Record<Status, { label: string; icon: typeof Ban }> = { active: { label: "Active", icon: CircleCheck }, suspended: { label: "Suspended", icon: Ban } };
/** "github", "oidc", "email"… (an OIDC provider's own id is dropped). */
const providerKey = (p: string) => p.split(":")[0]!.toLowerCase();
const signinsOf = (m: OrgMember) => (m.identities.length ? [...new Set(m.identities.map((i) => providerKey(i.provider)))] : ["none"]);

export default function MembersPage() {
  const ws = useWs();
  const navigate = useNavigate();
  const access = useAccess(ws).data;
  const roles = useRoles(ws).data;
  const members = useMembers(ws);
  const teams = useTeams(ws).data ?? [];
  const manage = !!access?.perms.includes("members.manage");
  const invites = useWsQuery<OrgInvite[]>(ws, "/invites", { key: ["org", "invites"], enabled: manage });
  const bulk = useBulk(ws);
  const [q, setQ] = useState("");
  const [roleF, setRoleF] = useUrlList("role");
  const [teamF, setTeamF] = useUrlList("team");
  const [statusF, setStatusF] = useUrlList("status");
  const [signinF, setSigninF] = useUrlList("signin");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("org-members", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [removing, setRemoving] = useState<OrgMember | null>(null);
  const [confirm, setConfirm] = useState<"remove" | "suspend" | null>(null);

  const people = useMemo(() => members.data ?? [], [members.data]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return people.filter(
      (m) =>
        (!roleF.length || roleF.includes(m.role)) &&
        (!teamF.length || (m.teams.length ? m.teams.some((t) => teamF.includes(t.id)) : teamF.includes("none"))) &&
        (!statusF.length || statusF.includes(statusOf(m))) &&
        (!signinF.length || signinsOf(m).some((p) => signinF.includes(p))) &&
        (!s || m.name.toLowerCase().includes(s) || m.email.toLowerCase().includes(s)),
    );
  }, [people, q, roleF, teamF, statusF, signinF]);
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((m) => m.id));
  const picked = shown.filter((m) => selected.has(m.id));
  const filtered = !!(q.trim() || roleF.length || teamF.length || statusF.length || signinF.length);
  const resetFilters = () => {
    setQ("");
    clearUrl(["role", "team", "status", "signin"]);
  };

  const pending = (invites.data ?? []).filter((i) => i.status === "pending" && i.kind === "email");
  const suspended = people.filter((m) => m.suspended).length;
  const canGive = grantable(access, roles);
  const isOwner = access?.role === "owner";

  const patch = useWsMutation(ws, (v: { m: OrgMember; body: Record<string, unknown>; done: string }) => api(wsPath(ws, `/members/${v.m.id}`), { method: "PATCH", body: v.body }), {
    invalidate: [["org"]],
    success: (_, v) => v.done,
  });
  const remove = useWsMutation(ws, (m: OrgMember) => api(wsPath(ws, `/members/${m.id}`), { method: "DELETE" }), {
    invalidate: [["org"]],
    success: (_, m) => (m.id === access?.id ? "You left the organization" : `Removed ${m.name || m.email}`),
    onSuccess: (_, m) => {
      if (m.id === access?.id) void navigate({ to: "/" });
    },
  });
  const teamToggle = useWsMutation(ws, (v: { m: OrgMember; team: string; on: boolean }) => api(wsPath(ws, `/teams/${v.team}/members/${v.m.id}`), { method: v.on ? "PUT" : "DELETE", body: v.on ? {} : undefined }), {
    invalidate: [["org"]],
  });

  /** Why this member's role can't be changed by the caller, or null. */
  const lockReason = (m: OrgMember): string | null => {
    if (!manage) return "You need the members.manage permission";
    if (m.id === access?.id && !isOwner) return "You can't change your own role";
    if (m.role === "owner" && !isOwner) return "Only Owners can change an Owner";
    return null;
  };
  const touchable = (m: OrgMember) => manage && !(m.role === "owner" && !isOwner);
  const nameOf = (m: OrgMember) => m.name || m.email;

  // Bulk: the same calls as the row menu, one per member, skipping the ones the server would refuse.
  const others = picked.filter((m) => m.id !== access?.id && touchable(m));
  const suspendable = others.filter((m) => !m.suspended);
  const restorable = others.filter((m) => m.suspended);
  const bulkRole = (r: OrgRole) => {
    const to = picked.filter((m) => !lockReason(m) && m.role !== r);
    void bulk
      .run(to, (m) => api(wsPath(ws, `/members/${m.id}`), { method: "PATCH", body: { role: r } }), { done: (n) => `${countOf(n, "member")} now ${roleLabel[r]}`, invalidate: [["org"]], name: nameOf })
      .then(clear);
  };
  const bulkTeam = (team: { id: string; name: string }) => {
    const to = picked.filter((m) => !m.teams.some((t) => t.id === team.id));
    void bulk
      .run(to, (m) => api(wsPath(ws, `/teams/${team.id}/members/${m.id}`), { method: "PUT", body: {} }), { done: (n) => `Added ${countOf(n, "member")} to ${team.name}`, invalidate: [["org"]], name: nameOf })
      .then(clear);
  };
  const bulkSuspend = (on: boolean) => {
    const to = on ? suspendable : restorable;
    void bulk
      .run(to, (m) => api(wsPath(ws, `/members/${m.id}`), { method: "PATCH", body: { suspended: on } }), {
        done: (n) => (on ? `Suspended ${countOf(n, "member")}: their API tokens are revoked` : `Restored ${countOf(n, "member")}`),
        invalidate: [["org"]],
        name: nameOf,
      })
      .then(() => (clear(), setConfirm(null)));
  };
  const bulkRemove = () =>
    void bulk
      .run(others, (m) => api(wsPath(ws, `/members/${m.id}`), { method: "DELETE" }), { done: (n) => `Removed ${countOf(n, "member")}`, invalidate: [["org"]], name: nameOf })
      .then(() => (clear(), setConfirm(null)));

  const roleCount = countBy(people, (m) => m.role);
  const roleOpts: FilterOption[] = ROLES.map((r) => ({ value: r, label: roleLabel[r], icon: <RoleIcon role={r} />, count: roleCount.get(r) ?? 0 }));
  const teamCount = countBy(people, (m) => (m.teams.length ? m.teams.map((t) => t.id) : "none"));
  const teamOpts: FilterOption[] = [
    ...teams.map((t) => ({ value: t.id, label: t.name, icon: <UsersRound />, count: teamCount.get(t.id) ?? 0 })),
    { value: "none", label: "No team", icon: <Users />, count: teamCount.get("none") ?? 0 },
  ];
  const statusCount = countBy(people, statusOf);
  const statusOpts: FilterOption[] = (["active", "suspended"] as Status[]).map((s) => {
    const I = statusMeta[s].icon;
    return { value: s, label: statusMeta[s].label, icon: <I />, count: statusCount.get(s) ?? 0 };
  });
  const signinCount = countBy(people, signinsOf);
  const signinOpts: FilterOption[] = [...signinCount].map(([p, n]) =>
    p === "none" ? { value: p, label: "Not signed in yet", icon: <User />, count: n } : { value: p, label: identityMeta(p).name, icon: <IdentityIcon provider={p} />, count: n },
  );

  const roleCell = (m: OrgMember) => {
    const locked = lockReason(m);
    return locked ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex cursor-not-allowed">
            <RoleSelect value={m.role} disabled onChange={() => undefined} allowed={[]} />
          </span>
        </TooltipTrigger>
        <TooltipContent>{locked}</TooltipContent>
      </Tooltip>
    ) : (
      <RoleSelect value={m.role} allowed={canGive} onChange={(r) => patch.mutate({ m, body: { role: r }, done: `${nameOf(m)} is now ${roleLabel[r]}` })} />
    );
  };

  const identities = (m: OrgMember) => (
    <div className="flex gap-2">
      {m.identities.map((id) => (
        <Tooltip key={`${id.provider}:${id.login ?? id.email}`}>
          <TooltipTrigger asChild>
            <span tabIndex={0} className="inline-flex text-muted-foreground" aria-label={identityMeta(id.provider).name}>
              <IdentityIcon provider={id.provider} />
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {identityMeta(id.provider).name}
            {id.login ? ` · ${id.login}` : ""}
          </TooltipContent>
        </Tooltip>
      ))}
      {m.identities.length === 0 && <span className="text-xs text-muted-foreground">Not signed in yet</span>}
    </div>
  );

  const teamBadges = (m: OrgMember) => (
    <div className="flex flex-wrap gap-1">
      {m.teams.map((t) => (
        <Badge key={t.id} variant="outline">
          <UsersRound /> {t.name}
        </Badge>
      ))}
      {m.teams.length === 0 && <span className="text-xs text-muted-foreground">No team</span>}
    </div>
  );

  const who = (m: OrgMember) => {
    const isMe = m.id === access?.id;
    return (
      <div className="flex min-w-0 items-center gap-2.5">
        <MemberAvatar name={m.name} email={m.email} src={m.avatar} className={cn(m.suspended && "opacity-50")} />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium">{nameOf(m)}</span>
            {isMe && (
              <Badge variant="secondary" className="shrink-0">
                <User /> you
              </Badge>
            )}
            {m.suspended && (
              <Badge variant="destructive" className="shrink-0">
                <Ban /> suspended
              </Badge>
            )}
          </div>
          <div className="truncate text-xs text-muted-foreground">{m.email}</div>
        </div>
      </div>
    );
  };

  const menu = (m: OrgMember) => {
    const isMe = m.id === access?.id;
    if (!manage && !isMe) return null;
    const locked = lockReason(m);
    const label = nameOf(m);
    return (
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${label}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>More actions</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel className="truncate text-xs text-muted-foreground">{label}</DropdownMenuLabel>
          {manage && (
            <>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={!!locked}>
                  <UserCog /> Change role
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent className="w-40">
                    <DropdownMenuRadioGroup value={m.role} onValueChange={(v) => patch.mutate({ m, body: { role: v }, done: `${label} is now ${roleLabel[v as OrgRole]}` })}>
                      {canGive.map((r) => (
                        <DropdownMenuRadioItem key={r} value={r}>
                          <RoleIcon role={r} /> {roleLabel[r]}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={teams.length === 0}>
                  <UsersRound /> Teams
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent className="w-44">
                    {teams.map((t) => {
                      const on = m.teams.some((x) => x.id === t.id);
                      return (
                        <DropdownMenuCheckboxItem key={t.id} checked={on} onSelect={(e) => e.preventDefault()} onCheckedChange={() => teamToggle.mutate({ m, team: t.id, on: !on })}>
                          {t.name}
                        </DropdownMenuCheckboxItem>
                      );
                    })}
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
              <DropdownMenuItem
                disabled={isMe || !touchable(m)}
                onSelect={() => patch.mutate({ m, body: { suspended: !m.suspended }, done: m.suspended ? `Restored ${label}` : `Suspended ${label}: their API tokens are revoked` })}
              >
                <Ban /> {m.suspended ? "Restore access" : "Suspend"}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={!isMe && !touchable(m)} onSelect={() => setRemoving(m)}>
            {isMe ? (
              <>
                <LogOut /> Leave organization
              </>
            ) : (
              <>
                <Trash2 /> Remove from org
              </>
            )}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const columns: Column<OrgMember>[] = [
    { id: "name", header: "Member", sortValue: nameOf, className: "w-full max-w-0", cell: who },
    { id: "role", header: "Role", sortValue: (m) => ROLES.indexOf(m.role), cell: roleCell },
    { id: "teams", header: "Teams", hideBelow: "@4xl", sortValue: (m) => m.teams.length, className: "whitespace-normal", cell: teamBadges },
    ...(manage ? [{ id: "signin", header: "Sign-in", hideBelow: "@3xl", sortValue: (m: OrgMember) => m.identities.length, cell: identities } satisfies Column<OrgMember>] : []),
    { id: "last", header: "Last active", hideBelow: "@xl", sortValue: (m) => (m.last_seen ? -m.last_seen : null), className: "text-muted-foreground", cell: (m) => (m.last_seen ? ago(m.last_seen) : "never") },
    { id: "joined", header: "Joined", hideBelow: "@5xl", sortValue: (m) => -m.joined_at, className: "text-muted-foreground", cell: (m) => ago(m.joined_at) },
    { id: "menu", header: <span className="sr-only">Actions</span>, align: "right", cell: menu },
  ];

  return (
    <>
      <PageHeader
        title="Members"
        description="People in this organization, their roles, teams and the identities they sign in with."
        actions={
          manage && (
            <Button asChild>
              <Link to="/w/$ws/invites" params={{ ws }}>
                <UserPlus /> Invite people
              </Link>
            </Button>
          )
        }
      />

      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Card size="sm" className="min-w-0">
            <CardHeader>
              <CardDescription className="flex items-center gap-1.5">
                <Users className="size-3.5" /> Members
              </CardDescription>
              <CardTitle className="text-2xl font-semibold tabular-nums">{people.length}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {people.length - suspended} active · {suspended} suspended
            </CardContent>
          </Card>
          {manage ? (
            <Card size="sm" className="min-w-0">
              <CardHeader>
                <CardDescription className="flex items-center gap-1.5">
                  <Mail className="size-3.5" /> Pending invites
                </CardDescription>
                <CardTitle className="text-2xl font-semibold tabular-nums">{pending.length}</CardTitle>
                <CardAction>
                  <Button variant="link" size="sm" className="h-auto px-0" asChild>
                    <Link to="/w/$ws/invites" params={{ ws }}>
                      Manage <ArrowRight data-icon="inline-end" />
                    </Link>
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="truncate text-xs text-muted-foreground">{pending.map((i) => i.email).join(", ") || "None"}</CardContent>
            </Card>
          ) : (
            <Card size="sm" className="min-w-0">
              <CardHeader>
                <CardDescription className="flex items-center gap-1.5">
                  <UsersRound className="size-3.5" /> Teams
                </CardDescription>
                <CardTitle className="text-2xl font-semibold tabular-nums">{teams.length}</CardTitle>
              </CardHeader>
              <CardContent className="truncate text-xs text-muted-foreground">{teams.map((t) => t.name).join(", ") || "None yet"}</CardContent>
            </Card>
          )}
          <Card size="sm" className="min-w-0">
            <CardHeader>
              <CardDescription className="flex items-center gap-1.5">
                <UserCog className="size-3.5" /> Seats by role
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-1.5">
              {ROLES.map((r) => (
                <Badge key={r} variant="outline" className="gap-1.5">
                  <RoleIcon role={r} /> {roleLabel[r]} <span className="text-muted-foreground tabular-nums">{roleCount.get(r) ?? 0}</span>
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
          <MultiSelectFilter label="Role" icon={UserCog} options={roleOpts} value={roleF} onChange={setRoleF} />
          <MultiSelectFilter label="Team" icon={UsersRound} options={teamOpts} value={teamF} onChange={setTeamF} />
          <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={statusF} onChange={setStatusF} />
          {manage && <MultiSelectFilter label="Sign-in" icon={KeyRound} options={signinOpts} value={signinF} onChange={setSigninF} />}
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
              Reset
            </Button>
          )}
          <div className="flex items-center gap-2 sm:ml-auto">
            {members.data && (
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {people.length}
              </span>
            )}
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>

        {members.error ? (
          <LoadError what="members" error={members.error} onRetry={() => void members.refetch()} />
        ) : members.isPending ? (
          <RowsSkeleton rows={5} />
        ) : shown.length === 0 ? (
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
            <DataTable
              label="Members"
              rows={shown}
              columns={columns}
              rowId={(m) => m.id}
              rowLabel={nameOf}
              selected={manage ? selected : undefined}
              onSelectedChange={manage ? setSelected : undefined}
              sort={sort}
              onSortChange={setSort}
            />
          </Card>
        ) : (
          <CardGrid>
            {sortRows(shown, columns, sort).map((m) => (
              <Card key={m.id} size="sm" className={cn("min-w-0", selected.has(m.id) && "border-primary ring-1 ring-primary/30", m.suspended && "text-muted-foreground")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    {manage && <CardCheck checked={selected.has(m.id)} onChange={(v) => toggle(m.id, v)} label={nameOf(m)} />}
                    {who(m)}
                  </CardTitle>
                  <CardAction>{menu(m)}</CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">
                      <RoleText role={m.role} />
                    </Badge>
                    {teamBadges(m)}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    {manage ? identities(m) : <span />}
                    <span>{m.last_seen ? `Active ${ago(m.last_seen)}` : "Never active"}</span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        )}
      </div>

      {manage && (
        <BulkBar count={picked.length} onClear={clear}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={bulk.pending}>
                {bulk.pending ? <Spinner /> : <UserCog />} Change role
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" className="w-44">
              {canGive.map((r) => (
                <DropdownMenuItem key={r} onSelect={() => bulkRole(r)}>
                  <RoleIcon role={r} /> {roleLabel[r]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {teams.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={bulk.pending}>
                  <UsersRound /> Add to team
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="w-44">
                {teams.map((t) => (
                  <DropdownMenuItem key={t.id} onSelect={() => bulkTeam(t)}>
                    <UsersRound /> {t.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {restorable.length > 0 && (
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={bulk.pending} onClick={() => bulkSuspend(false)}>
              <RotateCcw /> Restore{restorable.length < picked.length ? ` (${restorable.length})` : ""}
            </Button>
          )}
          <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!suspendable.length || bulk.pending} onClick={() => setConfirm("suspend")}>
            <Ban /> Suspend{suspendable.length < picked.length ? ` (${suspendable.length})` : ""}
          </Button>
          <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!others.length || bulk.pending} onClick={() => setConfirm("remove")}>
            <Trash2 /> Remove{others.length < picked.length ? ` (${others.length})` : ""}
          </Button>
        </BulkBar>
      )}
      <ConfirmBulk open={confirm === "suspend"} onOpenChange={(o) => !o && setConfirm(null)} title={`Suspend ${countOf(suspendable.length, "member")}?`} confirm="Suspend" onConfirm={() => bulkSuspend(true)}>
        They can't sign in until restored, and their API tokens here are revoked now. You and members you can't manage are skipped.
      </ConfirmBulk>
      <ConfirmBulk open={confirm === "remove"} onOpenChange={(o) => !o && setConfirm(null)} title={`Remove ${countOf(others.length, "member")}?`} confirm="Remove" onConfirm={bulkRemove}>
        They lose access now and their API tokens here are revoked. Reviews they started stay, with their names on them. You and members you can't manage are skipped.
      </ConfirmBulk>

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{removing?.id === access?.id ? "Leave this organization?" : `Remove ${removing?.name || removing?.email}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {removing?.id === access?.id
                ? "You lose access now and your API tokens here are revoked. An admin can invite you back."
                : "They lose access now and their API tokens here are revoked. Reviews they started stay, with their name on them."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && remove.mutate(removing)}>
              {removing?.id === access?.id ? <LogOut /> : <Trash2 />} {removing?.id === access?.id ? "Leave" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function RoleSelect({ value, onChange, disabled, allowed }: { value: OrgRole; onChange: (r: OrgRole) => void; disabled?: boolean; allowed: OrgRole[] }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as OrgRole)} disabled={disabled}>
      <SelectTrigger size="sm" className="w-36" aria-label="Role">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {ROLES.map((r) => (
          <SelectItem key={r} value={r} disabled={r !== value && !allowed.includes(r)}>
            <RoleIcon role={r} /> {roleLabel[r]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
