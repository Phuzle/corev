import { Check, ChevronRight, Crown, Eye, FolderGit2, GitPullRequest, Lock, type LucideIcon, Plug, Plus, Server, SlidersHorizontal, Star, UserCog, UserPlus, Users, UsersRound, Wallet, Workflow, Wrench, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agentGroups, allowedGroupsByTeam, members, repos, type Role, type Team, teamOverrides, teams as allTeams } from "../../data";
import { HostIcon, PageHeader, PersonAvatar } from "../../kit";

const roleIcon: Record<Role, LucideIcon> = { Owner: Crown, Admin: UserCog, Maintainer: Wrench, Reviewer: GitPullRequest, Viewer: Eye };

function RoleIcon({ role }: { role: Role }) {
  const Icon = roleIcon[role];
  return <Icon />;
}

/** Tiny glob for the mockup: a trailing * matches any suffix. */
const matches = (pattern: string, name: string) => (pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern);

export default function Screen() {
  const [teams, setTeams] = useState<Team[]>(allTeams);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = teams.find((t) => t.id === openId) ?? null;

  const onKey = (e: KeyboardEvent, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpenId(id);
    }
  };

  return (
    <>
      <PageHeader
        title="Teams"
        description="Teams sit on top of roles. Each one narrows which repos its members can review, which agent groups and connectors they can use, and what they can spend."
        actions={<NewTeam onCreate={(t) => setTeams((ts) => [...ts, t])} />}
      />

      <div className="grid gap-4 md:grid-cols-2">
        {teams.map((t) => (
          <Card
            key={t.id}
            role="button"
            tabIndex={0}
            onClick={() => setOpenId(t.id)}
            onKeyDown={(e) => onKey(e, t.id)}
            className="min-w-0 cursor-pointer transition-shadow outline-none hover:ring-foreground/25 focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Open team ${t.name}`}
          >
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UsersRound className="size-4 text-muted-foreground" /> {t.name}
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
                {t.repoScopes.map((s) => (
                  <Badge key={s} variant="outline" className="max-w-full font-mono">
                    <span className="truncate">{s}</span>
                  </Badge>
                ))}
              </Row>
              <Row label="Allowed groups" icon={Workflow}>
                {t.groups.map((g) => (
                  <Badge key={g} variant="secondary">
                    <Workflow /> {g}
                  </Badge>
                ))}
              </Row>
              <Row label="Connectors" icon={Plug}>
                {t.connectors.map((c) => (
                  <Badge key={c} variant="outline">
                    <BrandIcon brand={guessBrand(c)} tone="mono" fallback={Server} className="size-3" /> {c}
                  </Badge>
                ))}
              </Row>
              <Row label="Budget" icon={Wallet}>
                <span className="text-sm">{t.budget}</span>
              </Row>
            </CardContent>
          </Card>
        ))}
      </div>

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
