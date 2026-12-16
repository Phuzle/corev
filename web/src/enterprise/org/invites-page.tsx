import type { InviteLinkCreated, InviteSent, InviteStatus, OrgInvite, OrgRole, OrgSettings } from "@shared/orgs";
import type { SignInOptions } from "@shared/signin";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Ban, CalendarX, Check, CheckCircle2, CircleOff, Clock, Copy, DoorOpen, FilterX, Globe, KeyRound, Link2, type LucideIcon, Mail, MailPlus, Plus, RotateCw, Search, SearchX, Send, TriangleAlert, UserCog, UsersRound, X } from "lucide-react";
import { useState } from "react";
import { BrandIcon, type BrandId } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { copy, grantable, relDays, ROLES, RoleIcon, roleLabel, RoleText, Tip, useAccess, useOrgSettings, useRoles, useTeams, useWs } from "./lib";

// Invites (plan §6): by email or as a shareable link, each with a role and teams. corev keeps
// only a hash of each invite, so a link is shown once, when it's made.

const statusClass: Record<InviteStatus, string> = {
  pending: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  expired: "bg-muted text-muted-foreground",
  revoked: "bg-muted text-muted-foreground",
  used_up: "bg-muted text-muted-foreground",
  accepted: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
};
const statusIcon: Record<InviteStatus, LucideIcon> = { pending: Clock, expired: CalendarX, revoked: Ban, used_up: CircleOff, accepted: CheckCircle2 };
const statusWord: Record<InviteStatus, string> = { pending: "pending", expired: "expired", revoked: "revoked", used_up: "used up", accepted: "accepted" };

function StatusBadge({ status }: { status: InviteStatus }) {
  const Icon = statusIcon[status];
  return (
    <Badge className={statusClass[status]}>
      <Icon /> {statusWord[status]}
    </Badge>
  );
}

const STATUSES: InviteStatus[] = ["pending", "accepted", "expired", "used_up", "revoked"];
const teamText = (i: OrgInvite) => (i.teams.length ? i.teams.map((t) => t.name).join(", ") : "—");
const nameOf = (i: OrgInvite) => (i.kind === "email" ? (i.email ?? "") : (i.label ?? "Invite link"));
const resendable = (i: OrgInvite) => i.kind === "email" && i.status !== "accepted" && i.status !== "revoked";

export default function InvitesPage() {
  const ws = useWs();
  const access = useAccess(ws).data;
  const manage = !!access?.perms.includes("members.manage");
  const list = useWsQuery<OrgInvite[]>(ws, "/invites", { key: ["org", "invites"], enabled: manage });
  const teams = useTeams(ws).data ?? [];
  const bulk = useBulk(ws);
  const [links, setLinks] = useState<InviteSent[] | null>(null);
  const [q, setQ] = useState("");
  const [kindF, setKindF] = useUrlList("kind");
  const [statusF, setStatusF] = useUrlList("status");
  const [roleF, setRoleF] = useUrlList("role");
  const [teamF, setTeamF] = useUrlList("team");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("org-invites", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "status", dir: "asc" });
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const revoke = useWsMutation(ws, (i: OrgInvite) => api(wsPath(ws, `/invites/${i.id}`), { method: "DELETE" }), {
    invalidate: [["org", "invites"]],
    success: (_, i) => (i.kind === "email" ? `Revoked the invite for ${i.email}` : `Disabled "${i.label}"`),
  });
  const resend = useWsMutation(ws, (i: OrgInvite) => api<InviteSent>(wsPath(ws, `/invites/${i.id}/resend`), { method: "POST" }), {
    invalidate: [["org", "invites"]],
    onSuccess: (s) => (s.mailed ? undefined : setLinks([s])),
    success: (s) => (s.mailed ? `Sent a new invite to ${s.email}` : `New link for ${s.email}`),
  });

  const all = list.data ?? [];
  const s = q.trim().toLowerCase();
  const shown = all.filter(
    (i) =>
      (!kindF.length || kindF.includes(i.kind)) &&
      (!statusF.length || statusF.includes(i.status)) &&
      (!roleF.length || roleF.includes(i.role)) &&
      (!teamF.length || (i.teams.length ? i.teams.some((t) => teamF.includes(t.id)) : teamF.includes("none"))) &&
      (!s || nameOf(i).toLowerCase().includes(s) || (i.created_by ?? "").toLowerCase().includes(s)),
  );
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((i) => i.id));
  const picked = shown.filter((i) => selected.has(i.id));
  const filtered = !!(s || kindF.length || statusF.length || roleF.length || teamF.length);
  const resetFilters = () => {
    setQ("");
    clearUrl(["kind", "status", "role", "team"]);
  };

  // Bulk: resend email invites (links that couldn't be mailed open the share dialog), and revoke pending ones.
  const toResend = picked.filter(resendable);
  const toRevoke = picked.filter((i) => i.status === "pending");
  const resendAll = () => {
    const sent: InviteSent[] = [];
    void bulk
      .run(toResend, (i) => api<InviteSent>(wsPath(ws, `/invites/${i.id}/resend`), { method: "POST" }).then((r) => sent.push(r)), {
        done: (n) => `Made ${countOf(n, "new invite")}`,
        invalidate: [["org", "invites"]],
        name: nameOf,
      })
      .then(() => {
        clear();
        const unsent = sent.filter((r) => !r.mailed);
        if (unsent.length) setLinks(unsent);
      });
  };
  const revokeAll = () =>
    void bulk
      .run(toRevoke, (i) => api(wsPath(ws, `/invites/${i.id}`), { method: "DELETE" }), { done: (n) => `Revoked ${countOf(n, "invite")}`, invalidate: [["org", "invites"]], name: nameOf })
      .then(() => (clear(), setConfirmRevoke(false)));

  if (access && !manage) {
    return (
      <>
        <PageHeader title="Invites" />
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MailPlus />
            </EmptyMedia>
            <EmptyTitle>Only people who manage members can invite</EmptyTitle>
            <EmptyDescription>Ask an Admin or Owner of this organization to invite someone.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </>
    );
  }

  const kindCount = countBy(all, (i) => i.kind);
  const kindOpts: FilterOption[] = [
    { value: "email", label: "Email", icon: <Mail />, count: kindCount.get("email") ?? 0 },
    { value: "link", label: "Link", icon: <Link2 />, count: kindCount.get("link") ?? 0 },
  ];
  const statusCount = countBy(all, (i) => i.status);
  const statusOpts: FilterOption[] = STATUSES.map((st) => {
    const I = statusIcon[st];
    return { value: st, label: statusWord[st], icon: <I />, count: statusCount.get(st) ?? 0 };
  });
  const roleCount = countBy(all, (i) => i.role);
  const roleOpts: FilterOption[] = ROLES.filter((r) => roleCount.has(r)).map((r) => ({ value: r, label: roleLabel[r], icon: <RoleIcon role={r} />, count: roleCount.get(r) }));
  const teamCount = countBy(all, (i) => (i.teams.length ? i.teams.map((t) => t.id) : "none"));
  const teamOpts: FilterOption[] = [
    ...teams.map((t) => ({ value: t.id, label: t.name, icon: <UsersRound />, count: teamCount.get(t.id) ?? 0 })),
    { value: "none", label: "No team", icon: <CircleOff />, count: teamCount.get("none") ?? 0 },
  ];

  const actions = (i: OrgInvite) => {
    const busy = resend.isPending && resend.variables?.id === i.id;
    return (
      <div className="flex justify-end gap-1">
        {resendable(i) && (
          <Tip label="Send a new link">
            <Button variant="ghost" size="sm" aria-label={`Resend the invite to ${i.email}`} disabled={busy} onClick={() => resend.mutate(i)}>
              {busy ? <Spinner /> : <RotateCw />}
              <span className="hidden sm:inline">Resend</span>
            </Button>
          </Tip>
        )}
        {i.status === "pending" && (
          <Tip label={i.kind === "email" ? "Revoke" : "Disable link"}>
            <Button variant="ghost" size="sm" aria-label={i.kind === "email" ? `Revoke the invite for ${i.email}` : `Disable ${i.label}`} className="text-destructive hover:text-destructive" onClick={() => revoke.mutate(i)}>
              <X />
              <span className="hidden sm:inline">{i.kind === "email" ? "Revoke" : "Disable"}</span>
            </Button>
          </Tip>
        )}
      </div>
    );
  };
  const uses = (i: OrgInvite) => (i.kind === "link" ? `${i.uses} / ${i.max_uses || "∞"}` : "—");
  const expires = (i: OrgInvite) => (i.status !== "pending" ? "—" : i.expires_at ? relDays(i.expires_at) : "never");
  const kindIcon = (i: OrgInvite) => (i.kind === "email" ? <Mail className="size-4 shrink-0 text-muted-foreground" /> : <Link2 className="size-4 shrink-0 text-muted-foreground" />);

  const columns: Column<OrgInvite>[] = [
    {
      id: "name",
      header: "Invite",
      sortValue: nameOf,
      className: "w-full max-w-0",
      cell: (i) => (
        <div className="flex min-w-0 items-center gap-2.5">
          {kindIcon(i)}
          <div className="min-w-0">
            <div className="truncate font-medium">{nameOf(i)}</div>
            <div className="truncate text-xs text-muted-foreground">
              {i.kind === "email" ? "sent" : "made"} {ago(i.created_at)}
              {i.created_by ? ` by ${i.created_by}` : ""}
            </div>
          </div>
        </div>
      ),
    },
    { id: "role", header: "Role", sortValue: (i) => ROLES.indexOf(i.role), cell: (i) => <RoleText role={i.role} /> },
    { id: "teams", header: "Teams", hideBelow: "@3xl", sortValue: (i) => (i.teams.length ? teamText(i) : null), className: "text-muted-foreground", cell: teamText },
    { id: "uses", header: "Uses", hideBelow: "@4xl", sortValue: (i) => (i.kind === "link" ? i.uses : null), className: "tabular-nums", cell: uses },
    { id: "expires", header: "Expires", hideBelow: "@2xl", sortValue: (i) => (i.status === "pending" ? (i.expires_at ?? Number.MAX_SAFE_INTEGER) : null), className: "text-muted-foreground", cell: expires },
    { id: "status", header: "Status", hideBelow: "@xl", sortValue: (i) => STATUSES.indexOf(i.status), cell: (i) => <StatusBadge status={i.status} /> },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: actions },
  ];

  return (
    <>
      <PageHeader title="Invites" description="Invite people by email or share a link. Every invite carries a role and, if you like, teams." actions={<NewLink ws={ws} />} />

      <div className="flex flex-col gap-4">
        <div className="grid gap-4 lg:grid-cols-5">
          <InviteForm ws={ws} className="lg:col-span-3" onLinks={setLinks} />
          <JoinPolicy ws={ws} className="lg:col-span-2" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search email, label or sender" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search invites" />
          </InputGroup>
          <MultiSelectFilter label="Kind" icon={Send} options={kindOpts} value={kindF} onChange={setKindF} />
          <MultiSelectFilter label="Status" icon={Clock} options={statusOpts} value={statusF} onChange={setStatusF} />
          <MultiSelectFilter label="Role" icon={UserCog} options={roleOpts} value={roleF} onChange={setRoleF} />
          <MultiSelectFilter label="Team" icon={UsersRound} options={teamOpts} value={teamF} onChange={setTeamF} />
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
              Reset
            </Button>
          )}
          <div className="flex items-center gap-2 sm:ml-auto">
            {list.data && (
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {all.length}
              </span>
            )}
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>

        {list.error ? (
          <LoadError what="invites" error={list.error} onRetry={() => void list.refetch()} />
        ) : list.isPending ? (
          <RowsSkeleton rows={3} />
        ) : all.length === 0 ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <MailPlus />
                </EmptyMedia>
                <EmptyTitle>No invites yet</EmptyTitle>
                <EmptyDescription>Invite people by email above, or make a link to share in a channel or an onboarding doc.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </Card>
        ) : shown.length === 0 ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchX />
                </EmptyMedia>
                <EmptyTitle>No invites match</EmptyTitle>
                <EmptyDescription>Try another email, kind, status, role or team.</EmptyDescription>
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
            <DataTable label="Invites" rows={shown} columns={columns} rowId={(i) => i.id} rowLabel={nameOf} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
          </Card>
        ) : (
          <CardGrid>
            {sortRows(shown, columns, sort).map((i) => (
              <Card key={i.id} size="sm" className={cn("min-w-0", selected.has(i.id) && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    <CardCheck checked={selected.has(i.id)} onChange={(v) => toggle(i.id, v)} label={nameOf(i)} />
                    {kindIcon(i)}
                    <span className="truncate">{nameOf(i)}</span>
                  </CardTitle>
                  <CardDescription className="truncate">
                    {i.kind === "email" ? "Sent" : "Made"} {ago(i.created_at)}
                    {i.created_by ? ` by ${i.created_by}` : ""}
                  </CardDescription>
                  <CardAction>
                    <StatusBadge status={i.status} />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <RoleText role={i.role} />
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <UsersRound className="size-4" /> {teamText(i)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {i.kind === "link" ? `${uses(i)} uses · ` : ""}
                      {i.status === "pending" ? `Expires ${expires(i)}` : statusWord[i.status]}
                    </span>
                    {actions(i)}
                  </div>
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        )}
      </div>

      <BulkBar count={picked.length} onClear={clear}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toResend.length || bulk.pending} onClick={resendAll}>
          {bulk.pending ? <Spinner /> : <RotateCw />} Resend{toResend.length < picked.length ? ` (${toResend.length})` : ""}
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!toRevoke.length || bulk.pending} onClick={() => setConfirmRevoke(true)}>
          <Ban /> Revoke{toRevoke.length < picked.length ? ` (${toRevoke.length})` : ""}
        </Button>
      </BulkBar>
      <ConfirmBulk open={confirmRevoke} onOpenChange={setConfirmRevoke} title={`Revoke ${countOf(toRevoke.length, "invite")}?`} confirm="Revoke" onConfirm={revokeAll}>
        Their links stop working now. People who already joined stay. Only pending invites are revoked.
      </ConfirmBulk>

      <Dialog open={!!links} onOpenChange={(o) => !o && setLinks(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Share {links && links.length > 1 ? "these links" : "this link"}</DialogTitle>
            <DialogDescription>corev couldn't email {links && links.length > 1 ? "them" : "it"}. Send each person their own link. You won't see {links && links.length > 1 ? "them" : "it"} again.</DialogDescription>
          </DialogHeader>
          {links?.[0]?.error && (
            <Alert>
              <TriangleAlert />
              <AlertTitle>Email isn't working</AlertTitle>
              <AlertDescription>{links[0].error}</AlertDescription>
            </Alert>
          )}
          <div className="flex max-h-72 flex-col gap-3 overflow-y-auto">
            {links?.map((l) => (
              <Field key={l.id}>
                <FieldLabel htmlFor={`link-${l.id}`}>{l.email}</FieldLabel>
                <InputGroup>
                  <InputGroupInput id={`link-${l.id}`} readOnly value={l.url} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton onClick={() => copy(l.url, "Link")}>
                      <Copy /> Copy
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
              </Field>
            ))}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button>
                <Check /> Done
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function RolePick({ id, value, onChange, roles }: { id: string; value: OrgRole; onChange: (r: OrgRole) => void; roles: OrgRole[] }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as OrgRole)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {roles.map((r) => (
          <SelectItem key={r} value={r}>
            <RoleIcon role={r} /> {roleLabel[r]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TeamPick({ id, ws, value, onChange }: { id: string; ws: string; value: string; onChange: (t: string) => void }) {
  const teams = useTeams(ws).data ?? [];
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectItem value="none">
          <CircleOff /> No team
        </SelectItem>
        {teams.map((t) => (
          <SelectItem key={t.id} value={t.id}>
            <UsersRound /> {t.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function useAssignable(ws: string) {
  const access = useAccess(ws).data;
  const roles = useRoles(ws).data;
  return grantable(access, roles);
}

function InviteForm({ ws, className, onLinks }: { ws: string; className?: string; onLinks: (l: InviteSent[]) => void }) {
  const assignable = useAssignable(ws);
  const [emails, setEmails] = useState("");
  const [role, setRole] = useState<OrgRole>("reviewer");
  const [team, setTeam] = useState("none");
  const parsed = emails
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  const send = useWsMutation(ws, () => api<InviteSent[]>(wsPath(ws, "/invites"), { method: "POST", body: { emails: parsed, role, teams: team === "none" ? [] : [team] } }), {
    invalidate: [["org", "invites"]],
    success: (out) => {
      const mailed = out.filter((s) => s.mailed).length;
      return mailed === out.length ? `Sent ${mailed} ${mailed === 1 ? "invite" : "invites"}` : `Made ${out.length} ${out.length === 1 ? "invite" : "invites"}: copy the links to send them`;
    },
    onSuccess: (out) => {
      setEmails("");
      const unsent = out.filter((s) => !s.mailed);
      if (unsent.length) onLinks(unsent);
    },
  });

  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MailPlus className="size-4 text-muted-foreground" /> Invite by email
        </CardTitle>
        <CardDescription>They get a link to sign in and join. No password to set.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="inv-emails">Email addresses</FieldLabel>
            <Textarea id="inv-emails" rows={3} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder={"oliver@acme.dev, hana@acme.dev"} />
            <FieldDescription>Separate with commas or new lines. {parsed.length > 0 && `${parsed.length} ready to send.`}</FieldDescription>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="inv-role">Role</FieldLabel>
              <RolePick id="inv-role" value={role} onChange={setRole} roles={assignable} />
            </Field>
            <Field>
              <FieldLabel htmlFor="inv-team">Team</FieldLabel>
              <TeamPick id="inv-team" ws={ws} value={team} onChange={setTeam} />
            </Field>
          </div>
        </FieldGroup>
      </CardContent>
      <CardFooter className="mt-auto justify-end">
        <Button onClick={() => send.mutate()} disabled={send.isPending || !parsed.length}>
          {send.isPending ? <Spinner /> : <Send />} Send invites
        </Button>
      </CardFooter>
    </Card>
  );
}

/** Sign-in provider id → brand. */
const providerBrand = (brand: string): BrandId | undefined => (["github", "gitlab", "slack", "google", "okta", "microsoft", "keycloak", "authentik"].includes(brand) ? (brand as BrandId) : undefined);

function JoinPolicy({ ws, className }: { ws: string; className?: string }) {
  const settings = useOrgSettings(ws);
  const access = useAccess(ws).data;
  const owner = !!access?.perms.includes("org.manage");
  const assignable = useAssignable(ws).filter((r) => r !== "owner");
  const providers = useQuery({ queryKey: ["auth", "providers"], queryFn: () => api<SignInOptions>("/api/auth/providers"), staleTime: 60_000 }).data;
  const [domains, setDomains] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [autoRole, setAutoRole] = useState<OrgSettings["auto_join_role"]>(null);
  const [provider, setProvider] = useState("any");
  const [seen, setSeen] = useState<OrgSettings>();
  if (settings.data && settings.data !== seen) {
    setSeen(settings.data);
    setDomains(settings.data.allowed_domains);
    setAutoRole(settings.data.auto_join_role);
    setProvider(settings.data.required_provider ?? "any");
  }

  const save = useWsMutation(
    ws,
    () => {
      const body: Partial<OrgSettings> = { allowed_domains: domains, auto_join_role: autoRole };
      if (owner) body.required_provider = provider === "any" ? null : provider;
      return api<OrgSettings>(wsPath(ws, "/org/settings"), { method: "PUT", body });
    },
    { invalidate: [["org", "settings"]], success: "Join policy saved" },
  );

  const add = () => {
    const v = draft.trim().toLowerCase().replace(/^@/, "");
    if (!v || domains.includes(v)) return;
    setDomains((d) => [...d, v]);
    setDraft("");
  };
  const methods = [...(providers?.buttons ?? []).map((b) => ({ id: b.id, name: b.name, brand: providerBrand(b.brand) })), ...(providers?.email ? [{ id: "email", name: "Email link", brand: undefined }] : [])];
  if (provider !== "any" && !methods.some((m) => m.id === provider)) methods.push({ id: provider, name: provider, brand: undefined });

  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <DoorOpen className="size-4 text-muted-foreground" /> Who can join
        </CardTitle>
        <CardDescription>Applies to invites, links and first sign-ins.</CardDescription>
      </CardHeader>
      <CardContent>
        {settings.error ? (
          <LoadError what="the join policy" error={settings.error} />
        ) : (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="dom-add">Allowed email domains</FieldLabel>
              <div className="flex flex-wrap gap-1.5">
                {domains.map((d) => (
                  <Badge key={d} variant="outline" className="gap-1 pr-1 font-mono">
                    <Globe /> {d}
                    <Tip label="Remove domain">
                      <button type="button" className="rounded-sm text-muted-foreground hover:text-foreground" aria-label={`Remove ${d}`} onClick={() => setDomains((x) => x.filter((y) => y !== d))}>
                        <X />
                      </button>
                    </Tip>
                  </Badge>
                ))}
                {domains.length === 0 && <span className="text-xs text-muted-foreground">Any domain</span>}
              </div>
              <InputGroup>
                <InputGroupAddon>@</InputGroupAddon>
                <InputGroupInput id="dom-add" placeholder="example.com" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton onClick={add}>
                    <Plus /> Add
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="autojoin">Auto-join</FieldLabel>
                <FieldDescription>{domains.length ? "People from these domains join on first sign-in, without an invite." : "Add a domain first: auto-join only works for allowed domains."}</FieldDescription>
              </FieldContent>
              <Switch id="autojoin" checked={autoRole !== null} disabled={!domains.length && autoRole === null} onCheckedChange={(v) => setAutoRole(v ? "viewer" : null)} />
            </Field>
            {autoRole !== null && (
              <Field>
                <FieldLabel htmlFor="autojoin-role">Default role</FieldLabel>
                <RolePick id="autojoin-role" value={autoRole} onChange={(r) => setAutoRole(r as OrgSettings["auto_join_role"])} roles={assignable} />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="req-idp">Required sign-in method</FieldLabel>
              <Select value={provider} onValueChange={setProvider} disabled={!owner}>
                <SelectTrigger id="req-idp" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="any">
                    <KeyRound /> Any enabled method
                  </SelectItem>
                  {methods.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <BrandIcon brand={p.brand} fallback={p.id === "email" ? Mail : KeyRound} /> {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!owner && <FieldDescription>Only Owners change how members sign in.</FieldDescription>}
            </Field>
          </FieldGroup>
        )}
      </CardContent>
      <CardFooter className="mt-auto justify-end">
        <Button variant="outline" disabled={save.isPending || !settings.data} onClick={() => save.mutate()}>
          {save.isPending ? <Spinner /> : <Check />} Save policy
        </Button>
      </CardFooter>
    </Card>
  );
}

function NewLink({ ws }: { ws: string }) {
  const assignable = useAssignable(ws);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [role, setRole] = useState<OrgRole>("reviewer");
  const [team, setTeam] = useState("none");
  const [uses, setUses] = useState("25");
  const [expiry, setExpiry] = useState("7");
  const [created, setCreated] = useState<InviteLinkCreated | null>(null);
  const create = useWsMutation(
    ws,
    () =>
      api<InviteLinkCreated>(wsPath(ws, "/invites/links"), {
        method: "POST",
        body: { label, role, teams: team === "none" ? [] : [team], max_uses: Number(uses), expires_days: expiry === "never" ? null : Number(expiry) },
      }),
    { invalidate: [["org", "invites"]], success: "Invite link created", onSuccess: setCreated },
  );

  const reset = (o: boolean) => {
    setOpen(o);
    if (!o) {
      setCreated(null);
      setLabel("");
    }
  };

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Link2 /> New link
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{created ? "Link ready" : "New invite link"}</DialogTitle>
          <DialogDescription>{created ? "Share it in a channel or onboarding doc. Copy it now: corev keeps only a hash, so it can't show it again." : "People who open it join with this role."}</DialogDescription>
        </DialogHeader>
        {created ? (
          <InputGroup>
            <InputGroupInput readOnly value={created.url} className="font-mono text-xs" aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
            <InputGroupAddon align="inline-end">
              <InputGroupButton onClick={() => copy(created.url, "Link")}>
                <Copy /> Copy
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        ) : (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="link-label">Label</FieldLabel>
              <Input id="link-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Design contractors" />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field>
                <FieldLabel htmlFor="link-role">Role</FieldLabel>
                <RolePick id="link-role" value={role} onChange={setRole} roles={assignable} />
              </Field>
              <Field>
                <FieldLabel htmlFor="link-team">Team</FieldLabel>
                <TeamPick id="link-team" ws={ws} value={team} onChange={setTeam} />
              </Field>
              <Field>
                <FieldLabel htmlFor="link-uses">Max uses</FieldLabel>
                <Select value={uses} onValueChange={setUses}>
                  <SelectTrigger id="link-uses" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {["1", "5", "25", "100"].map((n) => (
                      <SelectItem key={n} value={n}>
                        {n}
                      </SelectItem>
                    ))}
                    <SelectItem value="0">No limit</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="link-exp">Expires</FieldLabel>
                <Select value={expiry} onValueChange={setExpiry}>
                  <SelectTrigger id="link-exp" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="1">In 1 day</SelectItem>
                    <SelectItem value="7">In 7 days</SelectItem>
                    <SelectItem value="30">In 30 days</SelectItem>
                    <SelectItem value="never">Never</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </FieldGroup>
        )}
        <DialogFooter>
          {created ? (
            <DialogClose asChild>
              <Button>
                <Check /> Done
              </Button>
            </DialogClose>
          ) : (
            <>
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button onClick={() => create.mutate()} disabled={create.isPending}>
                {create.isPending ? <Spinner /> : <Link2 />} Create link
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
