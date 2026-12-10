import { cn } from "cn";
import { ArrowRight, Ban, Crown, Eye, FilterX, GitPullRequest, Layers, type LucideIcon, Mail, MoreHorizontal, Search, SearchX, Trash2, User, UserCog, UserPlus, Users, UsersRound, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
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

export default function Screen() {
  const { go, href } = useNav();
  const [people, setPeople] = useState<Member[]>(allMembers);
  const [q, setQ] = useState("");
  const [role, setRole] = useState<"all" | Role>("all");
  const [team, setTeam] = useState("all");
  const [removing, setRemoving] = useState<Member | null>(null);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return people.filter(
      (m) => (role === "all" || m.role === role) && (team === "all" || m.teams.includes(team)) && (!s || m.name.toLowerCase().includes(s) || m.email.toLowerCase().includes(s)),
    );
  }, [people, q, role, team]);

  const pending = invites.filter((i) => i.status === "pending");
  const active = people.filter((m) => m.status === "active");
  const suspended = people.length - active.length;

  const update = (id: string, patch: Partial<Member>) => setPeople((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));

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
                  <RoleIcon role={r} /> {r} <span className="text-muted-foreground tabular-nums">{people.filter((m) => m.role === r).length}</span>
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
            <Select value={role} onValueChange={(v) => setRole(v as "all" | Role)}>
              <SelectTrigger className="flex-1 sm:w-36 sm:flex-none" aria-label="Filter by role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">
                  <Layers /> All roles
                </SelectItem>
                {roles.map((r) => (
                  <SelectItem key={r} value={r}>
                    <RoleIcon role={r} /> {r}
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
                  <SelectItem key={t.id} value={t.name}>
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

        <Card className="min-w-0 py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="hidden lg:table-cell">Teams</TableHead>
                <TableHead className="hidden md:table-cell">Sign-in</TableHead>
                <TableHead className="hidden md:table-cell">Last active</TableHead>
                <TableHead className="w-10 pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((m) => {
                const isOwner = m.role === "Owner";
                const isMe = m.id === currentUser.id;
                const locked = isOwner || isMe;
                return (
                  <TableRow key={m.id} className={cn(m.status === "suspended" && "text-muted-foreground")}>
                    <TableCell className="max-w-48 pl-4 sm:max-w-64">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <PersonAvatar initials={m.initials} className={cn(m.status === "suspended" && "opacity-50")} />
                        <div className="min-w-0">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-medium">{m.name}</span>
                            {isMe && (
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
                    </TableCell>
                    <TableCell>
                      {locked ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span tabIndex={0} className="inline-flex cursor-not-allowed">
                              <RoleSelect value={m.role} disabled onChange={() => undefined} />
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{isMe ? "You can't change your own role" : "Transfer ownership to change the Owner"}</TooltipContent>
                        </Tooltip>
                      ) : (
                        <RoleSelect value={m.role} onChange={(r) => changeRole(m, r)} />
                      )}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <div className="flex flex-wrap gap-1">
                        {m.teams.map((t) => (
                          <Badge key={t} variant="outline">
                            <UsersRound /> {t}
                          </Badge>
                        ))}
                        {m.teams.length === 0 && <span className="text-xs text-muted-foreground">No team</span>}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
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
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">{m.lastActive}</TableCell>
                    <TableCell className="pr-4 text-right">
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
      </div>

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
