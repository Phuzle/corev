import { cn } from "cn";
import { Ban, CalendarX, Check, CheckCircle2, CircleOff, Clock, Copy, Crown, DoorOpen, Eye, FilterX, GitPullRequest, Globe, KeyRound, Link2, type LucideIcon, Mail, MailPlus, Plus, RotateCw, Search, SearchX, Send, UserCog, UsersRound, Wrench, X } from "lucide-react";
import { type ReactElement, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { currentUser, inviteLinks as seedLinks, invites as seedInvites, linkUrls, type Role, roles, signinProviders, teams } from "../../data";
import { PageHeader } from "../../kit";
import { useNav } from "../../lib/nav";

type Invite = (typeof seedInvites)[number];
type InviteLink = (typeof seedLinks)[number] & { url: string };

const statusClass: Record<Invite["status"], string> = {
  pending: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  expired: "bg-muted text-muted-foreground",
  accepted: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
};

const statusIcon: Record<Invite["status"], LucideIcon> = { pending: Clock, expired: CalendarX, accepted: CheckCircle2 };

function StatusIcon({ status }: { status: Invite["status"] }) {
  const Icon = statusIcon[status];
  return <Icon />;
}

const assignable = roles.filter((r) => r !== "Owner");

const roleIcon: Record<Role, LucideIcon> = { Owner: Crown, Admin: UserCog, Maintainer: Wrench, Reviewer: GitPullRequest, Viewer: Eye };

function RoleIcon({ role, className }: { role: Role; className?: string }) {
  const Icon = roleIcon[role];
  return <Icon className={className} />;
}

function RoleText({ role }: { role: Role }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <RoleIcon role={role} className="size-4 text-muted-foreground" /> {role}
    </span>
  );
}

/** Sign-in provider → brand. The email link isn't a product, so it gets Mail. */
const providerBrand: Partial<Record<string, BrandId>> = { github: "github", oidc: "okta", slack: "slack", gitlab: "gitlab" };

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function copy(text: string, what: string) {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
  toast.info(`${what} copied`);
}

/** Email invites and links in one list, as the real page shows them. */
type Row = { id: string; kind: "email" | "link"; name: string; role: Role; team: string; by: string; sent: string; expires: string; status: Invite["status"]; uses?: string; url?: string };
const STATUSES: Invite["status"][] = ["pending", "accepted", "expired"];
const fromInvite = (i: Invite): Row => ({ id: `e:${i.email}`, kind: "email", name: i.email, role: i.role, team: i.team, by: i.by, sent: i.sent, expires: i.expires, status: i.status });
const fromLink = (l: InviteLink): Row => ({ id: `l:${l.url}`, kind: "link", name: l.label, role: l.role, team: l.team, by: currentUser.name, sent: "earlier", expires: l.expires, status: "pending", uses: l.uses, url: l.url });

export default function Screen() {
  const { go, screen, params } = useNav();
  const set = (k: string, v: string) => go(screen, { ...params, [k]: v });
  const [rows, setRows] = useState<Row[]>(() => [...seedInvites.map(fromInvite), ...seedLinks.map((l, i) => fromLink({ ...l, url: linkUrls[i] ?? linkUrls[0] }))]);
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const kindF = listParam(params, "kind");
  const statusF = listParam(params, "status");
  const roleF = listParam(params, "role");
  const teamF = listParam(params, "team");
  const [view, setView] = useViewMode("org-invites", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "status", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const later = (key: string, fn: () => void) => {
    setBusy(key);
    setTimeout(() => {
      setBusy(null);
      fn();
    }, 700);
  };

  const s = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (!kindF.length || kindF.includes(r.kind)) &&
      (!statusF.length || statusF.includes(r.status)) &&
      (!roleF.length || roleF.includes(r.role)) &&
      (!teamF.length || teamF.includes(r.team === "—" ? "none" : r.team)) &&
      (!s || r.name.toLowerCase().includes(s) || r.by.toLowerCase().includes(s)),
  );
  const picked = shown.filter((r) => selected.has(r.id));
  const clear = () => setSelected(new Set());
  const toggle = (id: string, on: boolean) => setSelected((x) => (on ? new Set(x).add(id) : new Set([...x].filter((y) => y !== id))));
  const filtered = !!(s || kindF.length || statusF.length || roleF.length || teamF.length);
  const resetFilters = () => {
    setQ("");
    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => !["kind", "status", "role", "team"].includes(k))));
  };

  const resend = (ids: string[]) => setRows((l) => l.map((x) => (ids.includes(x.id) ? { ...x, status: "pending", sent: "just now", expires: "in 7 days" } : x)));
  const revoke = (ids: string[]) => setRows((l) => l.filter((x) => !ids.includes(x.id)));
  const toResend = picked.filter((r) => r.kind === "email" && r.status !== "accepted");
  const toRevoke = picked.filter((r) => r.status === "pending");

  const kindCount = countBy(rows, (r) => r.kind);
  const kindOpts: FilterOption[] = [
    { value: "email", label: "Email", icon: <Mail />, count: kindCount.get("email") ?? 0 },
    { value: "link", label: "Link", icon: <Link2 />, count: kindCount.get("link") ?? 0 },
  ];
  const statusCount = countBy(rows, (r) => r.status);
  const statusOpts: FilterOption[] = STATUSES.map((st) => ({ value: st, label: st[0]!.toUpperCase() + st.slice(1), icon: <StatusIcon status={st} />, count: statusCount.get(st) ?? 0 }));
  const roleCount = countBy(rows, (r) => r.role);
  const roleOpts: FilterOption[] = roles.filter((r) => roleCount.has(r)).map((r) => ({ value: r, label: r, icon: <RoleIcon role={r} />, count: roleCount.get(r) }));
  const teamCount = countBy(rows, (r) => (r.team === "—" ? "none" : r.team));
  const teamOpts: FilterOption[] = [...teams.map((t) => ({ value: t.name, label: t.name, icon: <UsersRound />, count: teamCount.get(t.name) ?? 0 })), { value: "none", label: "No team", icon: <CircleOff />, count: teamCount.get("none") ?? 0 }];

  const statusBadge = (r: Row) => (
    <Badge className={cn("capitalize", statusClass[r.status])}>
      <StatusIcon status={r.status} />
      {r.status}
    </Badge>
  );
  const kindIcon = (r: Row) => (r.kind === "email" ? <Mail className="size-4 shrink-0 text-muted-foreground" /> : <Link2 className="size-4 shrink-0 text-muted-foreground" />);
  const actions = (r: Row) => (
    <div className="flex justify-end gap-1">
      {r.kind === "link" && r.url && (
        <Tip label="Copy link">
          <Button variant="outline" size="sm" aria-label={`Copy ${r.name}`} onClick={() => copy(r.url!, "Link")}>
            <Copy /> <span className="hidden sm:inline">Copy</span>
          </Button>
        </Tip>
      )}
      {r.kind === "email" && r.status !== "accepted" && (
        <Tip label="Resend">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Resend the invite to ${r.name}`}
            disabled={busy === `resend-${r.id}`}
            onClick={() =>
              later(`resend-${r.id}`, () => {
                resend([r.id]);
                toast.success(`Sent a new invite to ${r.name}`);
              })
            }
          >
            {busy === `resend-${r.id}` ? <Spinner /> : <RotateCw />}
            <span className="hidden sm:inline">Resend</span>
          </Button>
        </Tip>
      )}
      {r.status === "pending" && (
        <Tip label={r.kind === "email" ? "Revoke" : "Disable link"}>
          <Button
            variant="ghost"
            size="sm"
            aria-label={r.kind === "email" ? `Revoke the invite for ${r.name}` : `Disable ${r.name}`}
            className="text-destructive hover:text-destructive"
            onClick={() => {
              revoke([r.id]);
              toast.success(r.kind === "email" ? `Revoked the invite for ${r.name}` : `Disabled "${r.name}"`, { description: r.kind === "email" ? "The link in their email no longer works." : undefined });
            }}
          >
            <X />
            <span className="hidden sm:inline">{r.kind === "email" ? "Revoke" : "Disable"}</span>
          </Button>
        </Tip>
      )}
    </div>
  );

  const columns: Column<Row>[] = [
    {
      id: "name",
      header: "Invite",
      sortValue: (r) => r.name,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          {kindIcon(r)}
          <div className="min-w-0">
            <div className="truncate font-medium">{r.name}</div>
            <div className="truncate text-xs text-muted-foreground">{r.kind === "email" ? `sent ${r.sent} by ${r.by}` : r.url?.replace("https://", "")}</div>
          </div>
        </div>
      ),
    },
    { id: "role", header: "Role", sortValue: (r) => roles.indexOf(r.role), cell: (r) => <RoleText role={r.role} /> },
    { id: "teams", header: "Team", hideBelow: "@3xl", sortValue: (r) => (r.team === "—" ? null : r.team), className: "text-muted-foreground", cell: (r) => r.team },
    { id: "uses", header: "Uses", hideBelow: "@4xl", sortValue: (r) => r.uses ?? null, className: "tabular-nums", cell: (r) => r.uses ?? "—" },
    { id: "expires", header: "Expires", hideBelow: "@2xl", className: "text-muted-foreground", cell: (r) => r.expires },
    { id: "status", header: "Status", hideBelow: "@xl", sortValue: (r) => STATUSES.indexOf(r.status), cell: statusBadge },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: actions },
  ];

  return (
    <>
      <PageHeader title="Invites" description="Invite people by email or share a link. Every invite carries a role and, if you like, a team." actions={<NewLink onCreate={(l) => setRows((ls) => [fromLink(l), ...ls])} />} />

      <div className="flex flex-col gap-4">
        <div className="grid gap-4 lg:grid-cols-5">
          <InviteForm className="lg:col-span-3" onSent={(sent) => setRows((l) => [...sent.map(fromInvite), ...l])} />
          <JoinPolicy className="lg:col-span-2" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search email, label or sender" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search invites" />
          </InputGroup>
          <MultiSelectFilter label="Kind" icon={Send} options={kindOpts} value={kindF} onChange={(v) => set("kind", joinParam(v))} />
          <MultiSelectFilter label="Status" icon={Clock} options={statusOpts} value={statusF} onChange={(v) => set("status", joinParam(v))} />
          <MultiSelectFilter label="Role" icon={UserCog} options={roleOpts} value={roleF} onChange={(v) => set("role", joinParam(v))} />
          <MultiSelectFilter label="Team" icon={UsersRound} options={teamOpts} value={teamF} onChange={(v) => set("team", joinParam(v))} />
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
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
            <DataTable label="Invites" rows={shown} columns={columns} rowId={(r) => r.id} rowLabel={(r) => r.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
          </Card>
        ) : (
          <CardGrid>
            {sortRows(shown, columns, sort).map((r) => (
              <Card key={r.id} size="sm" className={cn("min-w-0", selected.has(r.id) && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    <CardCheck checked={selected.has(r.id)} onChange={(v) => toggle(r.id, v)} label={r.name} />
                    {kindIcon(r)}
                    <span className="truncate">{r.name}</span>
                  </CardTitle>
                  <CardDescription className="truncate">{r.kind === "email" ? `Sent ${r.sent} by ${r.by}` : r.url?.replace("https://", "")}</CardDescription>
                  <CardAction>{statusBadge(r)}</CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <RoleText role={r.role} />
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <UsersRound className="size-4" /> {r.team}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {r.uses ? `${r.uses} uses · ` : ""}Expires {r.expires}
                    </span>
                    {actions(r)}
                  </div>
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        )}
      </div>

      <BulkBar count={picked.length} onClear={clear}>
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-full"
          disabled={!toResend.length}
          onClick={() => {
            resend(toResend.map((r) => r.id));
            toast.success(`Made ${countOf(toResend.length, "new invite")}`);
            clear();
          }}
        >
          <RotateCw /> Resend{toResend.length < picked.length ? ` (${toResend.length})` : ""}
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!toRevoke.length} onClick={() => setConfirmRevoke(true)}>
          <Ban /> Revoke{toRevoke.length < picked.length ? ` (${toRevoke.length})` : ""}
        </Button>
      </BulkBar>
      <ConfirmBulk
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        title={`Revoke ${countOf(toRevoke.length, "invite")}?`}
        confirm="Revoke"
        onConfirm={() => {
          revoke(toRevoke.map((r) => r.id));
          toast.success(`Revoked ${countOf(toRevoke.length, "invite")}`);
          clear();
          setConfirmRevoke(false);
        }}
      >
        Their links stop working now. People who already joined stay. Only pending invites are revoked.
      </ConfirmBulk>
    </>
  );
}

function InviteForm({ className, onSent }: { className?: string; onSent: (rows: Invite[]) => void }) {
  const [emails, setEmails] = useState("");
  const [role, setRole] = useState<Role>("Reviewer");
  const [team, setTeam] = useState("none");
  const [sending, setSending] = useState(false);
  const parsed = emails
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter((e) => /.+@.+\..+/.test(e));

  const send = () => {
    if (!parsed.length) {
      toast.error("Add at least one email address");
      return;
    }
    setSending(true);
    setTimeout(() => {
      setSending(false);
      onSent(parsed.map((email) => ({ email, role, team: team === "none" ? "—" : team, by: currentUser.name, sent: "just now", expires: "in 7 days", status: "pending" as const })));
      toast.success(`Sent ${parsed.length} ${parsed.length === 1 ? "invite" : "invites"}`, { description: `As ${role}${team === "none" ? "" : ` in ${team}`} · from smtp.acme.dev` });
      setEmails("");
    }, 900);
  };

  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MailPlus className="size-4 text-muted-foreground" /> Invite by email
        </CardTitle>
        <CardDescription>They get a sign-in link. No password to set.</CardDescription>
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
              <Select value={role} onValueChange={(v) => setRole(v as Role)}>
                <SelectTrigger id="inv-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {assignable.map((r) => (
                    <SelectItem key={r} value={r}>
                      <RoleIcon role={r} /> {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="inv-team">Team</FieldLabel>
              <Select value={team} onValueChange={setTeam}>
                <SelectTrigger id="inv-team" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="none">
                    <CircleOff /> No team
                  </SelectItem>
                  {teams.map((t) => (
                    <SelectItem key={t.id} value={t.name}>
                      <UsersRound /> {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </FieldGroup>
      </CardContent>
      <CardFooter className="mt-auto justify-end">
        <Button onClick={send} disabled={sending}>
          {sending ? <Spinner /> : <Send />} Send invites
        </Button>
      </CardFooter>
    </Card>
  );
}

function JoinPolicy({ className }: { className?: string }) {
  const [domains, setDomains] = useState(["acme.dev", "contractor.io"]);
  const [draft, setDraft] = useState("");
  const [autoJoin, setAutoJoin] = useState(true);
  const [saving, setSaving] = useState(false);

  const add = () => {
    const v = draft.trim().replace(/^@/, "");
    if (!v || domains.includes(v)) return;
    setDomains((d) => [...d, v]);
    setDraft("");
  };

  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <DoorOpen className="size-4 text-muted-foreground" /> Who can join
        </CardTitle>
        <CardDescription>Applies to invites, links and first sign-ins.</CardDescription>
      </CardHeader>
      <CardContent>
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
              <FieldDescription>People from these domains join on first sign-in, without an invite.</FieldDescription>
            </FieldContent>
            <Switch id="autojoin" checked={autoJoin} onCheckedChange={setAutoJoin} />
          </Field>
          {autoJoin && (
            <Field>
              <FieldLabel htmlFor="autojoin-role">Default role</FieldLabel>
              <Select defaultValue="Viewer">
                <SelectTrigger id="autojoin-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {assignable.map((r) => (
                    <SelectItem key={r} value={r}>
                      <RoleIcon role={r} /> {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="req-idp">Required sign-in method</FieldLabel>
            <Select defaultValue="any">
              <SelectTrigger id="req-idp" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="any">
                  <KeyRound /> Any enabled method
                </SelectItem>
                {signinProviders
                  .filter((p) => p.status === "enabled")
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <BrandIcon brand={providerBrand[p.id]} fallback={Mail} /> {p.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
        </FieldGroup>
      </CardContent>
      <CardFooter className="mt-auto justify-end">
        <Button
          variant="outline"
          disabled={saving}
          onClick={() => {
            setSaving(true);
            setTimeout(() => {
              setSaving(false);
              toast.success("Join policy saved");
            }, 700);
          }}
        >
          {saving ? <Spinner /> : <Check />} Save policy
        </Button>
      </CardFooter>
    </Card>
  );
}

function NewLink({ onCreate }: { onCreate: (l: InviteLink) => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [label, setLabel] = useState("");
  const [role, setRole] = useState<Role>("Reviewer");
  const [team, setTeam] = useState("none");
  const [uses, setUses] = useState("25");
  const [expiry, setExpiry] = useState("7");
  const [created, setCreated] = useState<InviteLink | null>(null);

  const reset = (o: boolean) => {
    setOpen(o);
    if (!o) {
      setCreated(null);
      setLabel("");
    }
  };

  const create = () => {
    setSaving(true);
    setTimeout(() => {
      const l: InviteLink = {
        label: label.trim() || "New link",
        role,
        team: team === "none" ? "—" : team,
        uses: `0 / ${uses === "0" ? "∞" : uses}`,
        expires: expiry === "never" ? "never" : `in ${expiry} days`,
        url: `https://corev.acme.dev/join/${Math.random().toString(36).slice(2, 10)}`,
      };
      onCreate(l);
      setCreated(l);
      setSaving(false);
      toast.success("Invite link created");
    }, 700);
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
          <DialogDescription>{created ? "Share it in a channel or onboarding doc. You can copy it again from the list." : "People who open it join Acme Inc. with this role."}</DialogDescription>
        </DialogHeader>
        {created ? (
          <InputGroup>
            <InputGroupInput readOnly value={created.url} className="font-mono text-xs" aria-label="Invite link" />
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
                <Select value={role} onValueChange={(v) => setRole(v as Role)}>
                  <SelectTrigger id="link-role" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {assignable.map((r) => (
                      <SelectItem key={r} value={r}>
                        <RoleIcon role={r} /> {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="link-team">Team</FieldLabel>
                <Select value={team} onValueChange={setTeam}>
                  <SelectTrigger id="link-team" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="none">
                      <CircleOff /> No team
                    </SelectItem>
                    {teams.map((t) => (
                      <SelectItem key={t.id} value={t.name}>
                        <UsersRound /> {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="link-uses">Max uses</FieldLabel>
                <Select value={uses} onValueChange={setUses}>
                  <SelectTrigger id="link-uses" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="1">1</SelectItem>
                    <SelectItem value="5">5</SelectItem>
                    <SelectItem value="25">25</SelectItem>
                    <SelectItem value="100">100</SelectItem>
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
              <Button onClick={create} disabled={saving}>
                {saving ? <Spinner /> : <Link2 />} Create link
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
