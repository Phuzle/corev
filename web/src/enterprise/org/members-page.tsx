import type { OrgInvite, OrgMember, OrgRole } from "@shared/orgs";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowRight, Ban, FilterX, Layers, LogOut, Mail, MoreHorizontal, Search, SearchX, Trash2, User, UserCog, UserPlus, Users, UsersRound } from "lucide-react";
import { useMemo, useState } from "react";
import { PageHeader, PersonAvatar } from "@/components/kit";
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
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { grantable, IdentityIcon, identityMeta, personInitials, ROLES, RoleIcon, roleLabel, useAccess, useMembers, useRoles, useTeams, useWs } from "./lib";

// Members (plan §6): people in the org, their role, teams and sign-in identities.

export default function MembersPage() {
  const ws = useWs();
  const navigate = useNavigate();
  const access = useAccess(ws).data;
  const roles = useRoles(ws).data;
  const members = useMembers(ws);
  const teams = useTeams(ws).data ?? [];
  const manage = !!access?.perms.includes("members.manage");
  const invites = useWsQuery<OrgInvite[]>(ws, "/invites", { key: ["org", "invites"], enabled: manage });
  const [q, setQ] = useState("");
  const [role, setRole] = useState<"all" | OrgRole>("all");
  const [team, setTeam] = useState("all");
  const [removing, setRemoving] = useState<OrgMember | null>(null);

  const people = useMemo(() => members.data ?? [], [members.data]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return people.filter(
      (m) => (role === "all" || m.role === role) && (team === "all" || m.teams.some((t) => t.id === team)) && (!s || m.name.toLowerCase().includes(s) || m.email.toLowerCase().includes(s)),
    );
  }, [people, q, role, team]);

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
                  <RoleIcon role={r} /> {roleLabel[r]} <span className="text-muted-foreground tabular-nums">{people.filter((m) => m.role === r).length}</span>
                </Badge>
              ))}
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <InputGroup className="sm:max-w-72">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search members" />
          </InputGroup>
          <div className="flex gap-2">
            <Select value={role} onValueChange={(v) => setRole(v as "all" | OrgRole)}>
              <SelectTrigger className="flex-1 sm:w-36 sm:flex-none" aria-label="Filter by role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">
                  <Layers /> All roles
                </SelectItem>
                {ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    <RoleIcon role={r} /> {roleLabel[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={team} onValueChange={setTeam}>
              <SelectTrigger className="flex-1 sm:w-36 sm:flex-none" aria-label="Filter by team">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">
                  <Layers /> All teams
                </SelectItem>
                {teams.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    <UsersRound /> {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <span className="text-sm text-muted-foreground sm:ml-auto">
            {shown.length} of {people.length}
          </span>
        </div>

        {members.error ? (
          <LoadError what="members" error={members.error} onRetry={() => void members.refetch()} />
        ) : members.isPending ? (
          <RowsSkeleton rows={5} />
        ) : (
          <Card className="min-w-0 py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Member</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="hidden lg:table-cell">Teams</TableHead>
                  {manage && <TableHead className="hidden md:table-cell">Sign-in</TableHead>}
                  <TableHead className="hidden md:table-cell">Last active</TableHead>
                  <TableHead className="w-10 pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((m) => {
                  const isMe = m.id === access?.id;
                  const locked = lockReason(m);
                  const touchable = manage && !(m.role === "owner" && !isOwner);
                  const label = m.name || m.email;
                  return (
                    <TableRow key={m.id} className={cn(m.suspended && "text-muted-foreground")}>
                      <TableCell className="max-w-48 pl-4 sm:max-w-64">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <PersonAvatar initials={personInitials(m.name, m.email)} className={cn(m.suspended && "opacity-50")} />
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate font-medium">{label}</span>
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
                      </TableCell>
                      <TableCell>
                        {locked ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span tabIndex={0} className="inline-flex cursor-not-allowed">
                                <RoleSelect value={m.role} disabled onChange={() => undefined} allowed={[]} />
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>{locked}</TooltipContent>
                          </Tooltip>
                        ) : (
                          <RoleSelect value={m.role} allowed={canGive} onChange={(r) => patch.mutate({ m, body: { role: r }, done: `${label} is now ${roleLabel[r]}` })} />
                        )}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <div className="flex flex-wrap gap-1">
                          {m.teams.map((t) => (
                            <Badge key={t.id} variant="outline">
                              <UsersRound /> {t.name}
                            </Badge>
                          ))}
                          {m.teams.length === 0 && <span className="text-xs text-muted-foreground">No team</span>}
                        </div>
                      </TableCell>
                      {manage && (
                        <TableCell className="hidden md:table-cell">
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
                        </TableCell>
                      )}
                      <TableCell className="hidden text-muted-foreground md:table-cell">{m.last_seen ? ago(m.last_seen) : "never"}</TableCell>
                      <TableCell className="pr-4 text-right">
                        {(manage || isMe) && (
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
                                    disabled={isMe || !touchable}
                                    onSelect={() =>
                                      patch.mutate({ m, body: { suspended: !m.suspended }, done: m.suspended ? `Restored ${label}` : `Suspended ${label}: their API tokens are revoked` })
                                    }
                                  >
                                    <Ban /> {m.suspended ? "Restore access" : "Suspend"}
                                  </DropdownMenuItem>
                                </>
                              )}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem variant="destructive" disabled={!isMe && !touchable} onSelect={() => setRemoving(m)}>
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
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {shown.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6}>
                      <Empty className="py-10">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <SearchX />
                          </EmptyMedia>
                          <EmptyTitle>No members match</EmptyTitle>
                          <EmptyDescription>Try another name, role or team.</EmptyDescription>
                        </EmptyHeader>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setQ("");
                            setRole("all");
                            setTeam("all");
                          }}
                        >
                          <FilterX /> Clear filters
                        </Button>
                      </Empty>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Card>
        )}
      </div>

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
