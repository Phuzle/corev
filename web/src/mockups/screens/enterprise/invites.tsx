import { cn } from "cn";
import { CalendarX, Check, CheckCircle2, CircleOff, Clock, Copy, Crown, DoorOpen, Eye, GitPullRequest, Globe, KeyRound, Link2, type LucideIcon, Mail, MailPlus, Plus, RotateCw, Send, UserCog, UsersRound, Wrench, X } from "lucide-react";
import { type ReactElement, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { currentUser, inviteLinks as seedLinks, invites as seedInvites, linkUrls, type Role, roles, signinProviders, teams } from "../../data";
import { PageHeader } from "../../kit";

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

export default function Screen() {
  const [list, setList] = useState<Invite[]>(seedInvites);
  const [links, setLinks] = useState<InviteLink[]>(() => seedLinks.map((l, i) => ({ ...l, url: linkUrls[i] ?? linkUrls[0] })));
  const [busy, setBusy] = useState<string | null>(null);

  const later = (key: string, fn: () => void) => {
    setBusy(key);
    setTimeout(() => {
      setBusy(null);
      fn();
    }, 700);
  };

  return (
    <>
      <PageHeader title="Invites" description="Invite people by email or share a link. Every invite carries a role and, if you like, a team." />

      <div className="flex flex-col gap-4">
        <div className="grid gap-4 lg:grid-cols-5">
          <InviteForm className="lg:col-span-3" onSent={(rows) => setList((l) => [...rows, ...l])} />
          <JoinPolicy className="lg:col-span-2" />
        </div>

        <Card className="min-w-0 gap-0 pb-0">
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <Mail className="size-4 text-muted-foreground" /> Email invites
            </CardTitle>
            <CardDescription>
              {list.filter((i) => i.status === "pending").length} pending · links in the email expire after 7 days
            </CardDescription>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="hidden md:table-cell">Team</TableHead>
                <TableHead className="hidden lg:table-cell">Invited by</TableHead>
                <TableHead className="hidden md:table-cell">Expires</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((i) => (
                <TableRow key={i.email}>
                  <TableCell className="max-w-44 pl-4 sm:max-w-64">
                    <div className="truncate font-medium">{i.email}</div>
                    <div className="truncate text-xs text-muted-foreground">sent {i.sent}</div>
                  </TableCell>
                  <TableCell>
                    <RoleText role={i.role} />
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{i.team}</TableCell>
                  <TableCell className="hidden text-muted-foreground lg:table-cell">{i.by}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{i.expires}</TableCell>
                  <TableCell>
                    <Badge className={cn("capitalize", statusClass[i.status])}>
                      <StatusIcon status={i.status} />
                      {i.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    {i.status !== "accepted" && (
                      <div className="flex justify-end gap-1">
                        <Tip label="Resend">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Resend the invite to ${i.email}`}
                            disabled={busy === `resend-${i.email}`}
                            onClick={() =>
                              later(`resend-${i.email}`, () => {
                                setList((l) => l.map((x) => (x.email === i.email ? { ...x, status: "pending", sent: "just now", expires: "in 7 days" } : x)));
                                toast.success(`Sent a new invite to ${i.email}`);
                              })
                            }
                          >
                            {busy === `resend-${i.email}` ? <Spinner /> : <RotateCw />}
                            <span className="hidden sm:inline">Resend</span>
                          </Button>
                        </Tip>
                        {i.status === "pending" && (
                          <Tip label="Revoke">
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Revoke the invite for ${i.email}`}
                              className="text-destructive hover:text-destructive"
                              onClick={() => {
                                setList((l) => l.filter((x) => x.email !== i.email));
                                toast.success(`Revoked the invite for ${i.email}`, { description: "The link in their email no longer works." });
                              }}
                            >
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
              <NewLink onCreate={(l) => setLinks((ls) => [l, ...ls])} />
            </CardAction>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Link</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="hidden md:table-cell">Team</TableHead>
                <TableHead className="hidden sm:table-cell">Uses</TableHead>
                <TableHead className="hidden md:table-cell">Expires</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {links.map((l) => (
                <TableRow key={l.url}>
                  <TableCell className="max-w-44 pl-4 sm:max-w-72">
                    <div className="truncate font-medium">{l.label}</div>
                    <div className="truncate font-mono text-xs text-muted-foreground">{l.url.replace("https://", "")}</div>
                  </TableCell>
                  <TableCell>
                    <RoleText role={l.role} />
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{l.team}</TableCell>
                  <TableCell className="hidden tabular-nums sm:table-cell">{l.uses}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{l.expires}</TableCell>
                  <TableCell className="pr-4 text-right">
                    <div className="flex justify-end gap-1">
                      <Tip label="Copy link">
                        <Button variant="outline" size="sm" aria-label={`Copy ${l.label}`} onClick={() => copy(l.url, "Link")}>
                          <Copy /> <span className="hidden sm:inline">Copy</span>
                        </Button>
                      </Tip>
                      <Tip label="Disable link">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Disable ${l.label}`}
                          onClick={() => {
                            setLinks((ls) => ls.filter((x) => x.url !== l.url));
                            toast.success(`Disabled "${l.label}"`);
                          }}
                        >
                          <X />
                        </Button>
                      </Tip>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </div>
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
