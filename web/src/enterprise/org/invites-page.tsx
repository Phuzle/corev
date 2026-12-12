import type { InviteLinkCreated, InviteSent, InviteStatus, OrgInvite, OrgRole, OrgSettings } from "@shared/orgs";
import type { SignInOptions } from "@shared/signin";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Ban, CalendarX, Check, CheckCircle2, CircleOff, Clock, Copy, DoorOpen, Globe, KeyRound, Link2, type LucideIcon, Mail, MailPlus, Plus, RotateCw, Send, TriangleAlert, UsersRound, X } from "lucide-react";
import { useState } from "react";
import { BrandIcon, type BrandId } from "@/components/brand-icon";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { copy, grantable, relDays, RoleIcon, roleLabel, RoleText, Tip, useAccess, useOrgSettings, useRoles, useTeams, useWs } from "./lib";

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

const teamText = (i: OrgInvite) => (i.teams.length ? i.teams.map((t) => t.name).join(", ") : "—");

export default function InvitesPage() {
  const ws = useWs();
  const access = useAccess(ws).data;
  const manage = !!access?.perms.includes("members.manage");
  const list = useWsQuery<OrgInvite[]>(ws, "/invites", { key: ["org", "invites"], enabled: manage });
  const [links, setLinks] = useState<InviteSent[] | null>(null);
  const [showAll, setShowAll] = useState(false);

  const revoke = useWsMutation(ws, (i: OrgInvite) => api(wsPath(ws, `/invites/${i.id}`), { method: "DELETE" }), {
    invalidate: [["org", "invites"]],
    success: (_, i) => (i.kind === "email" ? `Revoked the invite for ${i.email}` : `Disabled "${i.label}"`),
  });
  const resend = useWsMutation(ws, (i: OrgInvite) => api<InviteSent>(wsPath(ws, `/invites/${i.id}/resend`), { method: "POST" }), {
    invalidate: [["org", "invites"]],
    onSuccess: (s) => (s.mailed ? undefined : setLinks([s])),
    success: (s) => (s.mailed ? `Sent a new invite to ${s.email}` : `New link for ${s.email}`),
  });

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

  const all = list.data ?? [];
  const emails = all.filter((i) => i.kind === "email" && (showAll || i.status === "pending" || i.status === "accepted"));
  const shareable = all.filter((i) => i.kind === "link" && (showAll || i.status === "pending"));

  return (
    <>
      <PageHeader title="Invites" description="Invite people by email or share a link. Every invite carries a role and, if you like, teams." />

      <div className="flex flex-col gap-4">
        <div className="grid gap-4 lg:grid-cols-5">
          <InviteForm ws={ws} className="lg:col-span-3" onLinks={setLinks} />
          <JoinPolicy ws={ws} className="lg:col-span-2" />
        </div>

        {list.error ? (
          <LoadError what="invites" error={list.error} onRetry={() => void list.refetch()} />
        ) : list.isPending ? (
          <RowsSkeleton rows={3} />
        ) : (
          <>
            <Card className="min-w-0 gap-0 pb-0">
              <CardHeader className="border-b">
                <CardTitle className="flex items-center gap-2">
                  <Mail className="size-4 text-muted-foreground" /> Email invites
                </CardTitle>
                <CardDescription>{all.filter((i) => i.kind === "email" && i.status === "pending").length} pending · invites expire after 7 days</CardDescription>
                <CardAction>
                  <Field orientation="horizontal" className="gap-2">
                    <Switch id="inv-all" checked={showAll} onCheckedChange={setShowAll} size="sm" />
                    <FieldLabel htmlFor="inv-all" className="text-xs font-normal text-muted-foreground">
                      Show expired and revoked
                    </FieldLabel>
                  </Field>
                </CardAction>
              </CardHeader>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="hidden md:table-cell">Teams</TableHead>
                    <TableHead className="hidden lg:table-cell">Invited by</TableHead>
                    <TableHead className="hidden md:table-cell">Expires</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-4 text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {emails.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell className="max-w-44 pl-4 sm:max-w-64">
                        <div className="truncate font-medium">{i.email}</div>
                        <div className="truncate text-xs text-muted-foreground">sent {ago(i.created_at)}</div>
                      </TableCell>
                      <TableCell>
                        <RoleText role={i.role} />
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">{teamText(i)}</TableCell>
                      <TableCell className="hidden text-muted-foreground lg:table-cell">{i.created_by ?? "—"}</TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">{i.status === "pending" ? relDays(i.expires_at) : "—"}</TableCell>
                      <TableCell>
                        <StatusBadge status={i.status} />
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        {i.status !== "accepted" && i.status !== "revoked" && (
                          <div className="flex justify-end gap-1">
                            <Tip label="Send a new link">
                              <Button variant="ghost" size="sm" aria-label={`Resend the invite to ${i.email}`} disabled={resend.isPending && resend.variables?.id === i.id} onClick={() => resend.mutate(i)}>
                                {resend.isPending && resend.variables?.id === i.id ? <Spinner /> : <RotateCw />}
                                <span className="hidden sm:inline">Resend</span>
                              </Button>
                            </Tip>
                            {i.status === "pending" && (
                              <Tip label="Revoke">
                                <Button variant="ghost" size="sm" aria-label={`Revoke the invite for ${i.email}`} className="text-destructive hover:text-destructive" onClick={() => revoke.mutate(i)}>
                                  <X />
                                  <span className="hidden sm:inline">Revoke</span>
                                </Button>
                              </Tip>
                            )}
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {emails.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                        No email invites yet.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Card>

            <Card className="min-w-0 gap-0 pb-0">
              <CardHeader className="border-b">
                <CardTitle className="flex items-center gap-2">
                  <Link2 className="size-4 text-muted-foreground" /> Invite links
                </CardTitle>
                <CardDescription>Anyone with a link can join with its role until it runs out of uses or expires. Allowed domains still apply.</CardDescription>
                <CardAction>
                  <NewLink ws={ws} />
                </CardAction>
              </CardHeader>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Link</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="hidden md:table-cell">Teams</TableHead>
                    <TableHead className="hidden sm:table-cell">Uses</TableHead>
                    <TableHead className="hidden md:table-cell">Expires</TableHead>
                    <TableHead className="pr-4 text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shareable.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="max-w-44 pl-4 sm:max-w-72">
                        <div className="truncate font-medium">{l.label}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          by {l.created_by ?? "—"} · {l.status === "pending" ? "active" : statusWord[l.status]}
                        </div>
                      </TableCell>
                      <TableCell>
                        <RoleText role={l.role} />
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">{teamText(l)}</TableCell>
                      <TableCell className="hidden tabular-nums sm:table-cell">
                        {l.uses} / {l.max_uses || "∞"}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">{l.expires_at ? relDays(l.expires_at) : "never"}</TableCell>
                      <TableCell className="pr-4 text-right">
                        {l.status === "pending" && (
                          <Tip label="Disable link">
                            <Button variant="ghost" size="icon-sm" aria-label={`Disable ${l.label}`} onClick={() => revoke.mutate(l)}>
                              <X />
                            </Button>
                          </Tip>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {shareable.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                        No active links. Make one to share in a channel or an onboarding doc.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Card>
          </>
        )}
      </div>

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
