import { cn } from "cn";
import { ArrowRight, Blocks, Building2, Check, CheckCircle2, CircleOff, Copy, Crown, Eye, FilterX, GitPullRequest, KeyRound, Layers, Link2, type LucideIcon, Mail, Plus, Power, PowerOff, RectangleEllipsis, Replace, SearchX, Settings2, Terminal, Trash2, UserCog, Users, UsersRound, Wrench, X } from "lucide-react";
import { type ReactElement, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldSeparator, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { groupMappings, oidcPresets, type Role, roles, signinProviders, teams } from "../../data";
import { Kv, PageHeader } from "../../kit";
import { useNav } from "../../lib/nav";

type Provider = (typeof signinProviders)[number];

const callback = (id: string) => `https://corev.acme.dev/auth/${id}/callback`;

/** Provider id → brand. "oidc" here is the Okta setup; the email link isn't a product, so it gets Mail. */
const providerBrand: Partial<Record<string, BrandId>> = { github: "github", oidc: "okta", slack: "slack", gitlab: "gitlab" };

function ProviderIcon({ id, className }: { id: string; className?: string }) {
  return <BrandIcon brand={providerBrand[id]} fallback={Mail} className={className} />;
}

function ProviderTile({ id }: { id: string }) {
  return (
    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
      <ProviderIcon id={id} className="size-5" />
    </span>
  );
}

const roleIcon: Record<Role, LucideIcon> = { Owner: Crown, Admin: UserCog, Maintainer: Wrench, Reviewer: GitPullRequest, Viewer: Eye };

function RoleIcon({ role }: { role: Role }) {
  const Icon = roleIcon[role];
  return <Icon />;
}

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
  const { go, screen, params } = useNav();
  const set = (k: string, v: string) => go(screen, { ...params, [k]: v });
  const [list, setList] = useState<Provider[]>(signinProviders);
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => Object.fromEntries(signinProviders.map((p) => [p.id, p.status === "enabled"])));
  const [configuring, setConfiguring] = useState<Provider | null>(null);
  const [removing, setRemoving] = useState<Provider[] | null>(null);
  const kindF = listParam(params, "kind");
  const statusF = listParam(params, "status");
  const [view, setView] = useViewMode("instance-signin-providers", "cards");
  const [sort, setSort] = useState<SortState | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const statusOf = (p: Provider) => (enabled[p.id] ? "on" : "off");

  const toggle = (p: Provider, on: boolean) => {
    setEnabled((e) => ({ ...e, [p.id]: on }));
    if (on) toast.success(`${p.name} sign-in turned on`);
    else toast.info(`${p.name} sign-in turned off`, { description: p.users ? `${p.users} people use it. They'll need another method next time.` : undefined });
  };

  const shown = list.filter((p) => (!kindF.length || kindF.includes(p.id)) && (!statusF.length || statusF.includes(statusOf(p))));
  const picked = shown.filter((p) => selected.has(p.id));
  const clear = () => setSelected(new Set());
  const toggleSel = (id: string, on: boolean) => setSelected((x) => (on ? new Set(x).add(id) : new Set([...x].filter((y) => y !== id))));
  const filtered = !!(kindF.length || statusF.length);
  const resetFilters = () => go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => k !== "kind" && k !== "status")));
  const toEnable = picked.filter((p) => !enabled[p.id]);
  const toDisable = picked.filter((p) => enabled[p.id]);
  const setAll = (ps: Provider[], on: boolean) => {
    setEnabled((e) => ({ ...e, ...Object.fromEntries(ps.map((p) => [p.id, on])) }));
    toast.success(`${countOf(ps.length, "provider")} turned ${on ? "on" : "off"}`);
    clear();
  };
  const removeAll = () => {
    if (!removing) return;
    setList((l) => l.filter((p) => !removing.some((r) => r.id === p.id)));
    toast.success(removing.length === 1 ? `${removing[0]!.name} removed` : `Removed ${countOf(removing.length, "provider")}`, { description: "Client secrets are erased." });
    clear();
    setRemoving(null);
  };

  const kindCount = countBy(list, (p) => p.id);
  const kindOpts: FilterOption[] = list.map((p) => ({ value: p.id, label: p.name, icon: <ProviderIcon id={p.id} />, count: kindCount.get(p.id) }));
  const statusCount = countBy(list, statusOf);
  const statusOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <CheckCircle2 />, count: statusCount.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <CircleOff />, count: statusCount.get("off") ?? 0 },
  ];

  const onSwitch = (p: Provider) => <Switch checked={!!enabled[p.id]} onCheckedChange={(v) => toggle(p, v)} aria-label={`Enable ${p.name}`} />;
  const badge = (p: Provider) => {
    const on = !!enabled[p.id];
    return (
      <Badge variant={on ? "secondary" : "outline"} className={on ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>
        {on ? <CheckCircle2 /> : <CircleOff />}
        {on ? "Enabled" : "Off"}
      </Badge>
    );
  };
  const actions = (p: Provider) => (
    <div className="flex justify-end gap-2">
      <Button variant="ghost" size="sm" aria-label={`Remove ${p.name}`} onClick={() => setRemoving([p])}>
        <Trash2 />
      </Button>
      <Button variant="outline" size="sm" onClick={() => setConfiguring(p)}>
        <Settings2 /> Configure
      </Button>
    </div>
  );
  const columns: Column<Provider>[] = [
    {
      id: "name",
      header: "Provider",
      sortValue: (p) => p.name,
      className: "w-full max-w-0",
      cell: (p) => (
        <div className="flex min-w-0 items-center gap-3">
          <ProviderTile id={p.id} />
          <div className="min-w-0">
            <div className="truncate font-medium">{p.name}</div>
            <div className="truncate text-xs text-muted-foreground">
              {p.kind} · {p.detail}
            </div>
          </div>
        </div>
      ),
    },
    { id: "status", header: "Status", hideBelow: "@2xl", sortValue: (p) => (enabled[p.id] ? 0 : 1), cell: badge },
    { id: "users", header: "People", align: "right", hideBelow: "@xl", sortValue: (p) => p.users, className: "tabular-nums", cell: (p) => p.users },
    { id: "on", header: "On", cell: onSwitch },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: actions },
  ];

  return (
    <>
      <PageHeader
        title="Sign-in providers"
        description="How people sign in to corev.acme.dev. The instance admin sets these up; each org can require one."
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <Plus /> Add OIDC provider
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel className="text-xs text-muted-foreground">OpenID Connect with PKCE</DropdownMenuLabel>
              {oidcPresets.map((p) => (
                <DropdownMenuItem key={p} onSelect={() => toast.info(`Mockup: set up ${p}`, { description: "Same form as Okta, with the issuer filled in." })}>
                  <BrandIcon brand={guessBrand(p)} fallback={KeyRound} /> {p}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      <div className="flex flex-col gap-4">
        <div className="grid gap-3 md:grid-cols-2">
          <Alert>
            <KeyRound />
            <AlertTitle>No passwords</AlertTitle>
            <AlertDescription>corev never stores a password. People sign in through a provider below or with a one-time email link or code.</AlertDescription>
          </Alert>
          <Alert>
            <Terminal />
            <AlertTitle>First run</AlertTitle>
            <AlertDescription>
              <p>
                On first start, corev prints a one-time setup URL to its log. Whoever signs in through it becomes instance admin. The URL stops working once used.
              </p>
            </AlertDescription>
          </Alert>
        </div>

        <section className="flex flex-col gap-3" aria-label="Providers">
          <div className="flex flex-wrap items-center gap-2">
            <MultiSelectFilter label="Kind" icon={Layers} options={kindOpts} value={kindF} onChange={(v) => set("kind", joinParam(v))} />
            <MultiSelectFilter label="Status" icon={CheckCircle2} options={statusOpts} value={statusF} onChange={(v) => set("status", joinParam(v))} />
            {filtered && (
              <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
                Reset
              </Button>
            )}
            <div className="flex items-center gap-2 sm:ml-auto">
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {list.length}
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
                  <EmptyTitle>No providers match</EmptyTitle>
                  <EmptyDescription>Try another kind or status.</EmptyDescription>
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
              <DataTable label="Sign-in providers" rows={shown} columns={columns} rowId={(p) => p.id} rowLabel={(p) => p.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
            </Card>
          ) : (
            <CardGrid className="2xl:grid-cols-2">
              {sortRows(shown, columns, sort).map((p) => (
                <Card key={p.id} className={cn("min-w-0", selected.has(p.id) && "border-primary ring-1 ring-primary/30")}>
                  <CardHeader>
                    <div className="flex min-w-0 items-center gap-3">
                      <CardCheck checked={selected.has(p.id)} onChange={(v) => toggleSel(p.id, v)} label={p.name} />
                      <ProviderTile id={p.id} />
                      <div className="min-w-0">
                        <CardTitle className="truncate">{p.name}</CardTitle>
                        <CardDescription className="truncate">{p.kind}</CardDescription>
                      </div>
                    </div>
                    <CardAction>{onSwitch(p)}</CardAction>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2 text-sm">
                    <p className="truncate text-muted-foreground">{p.detail}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      {badge(p)}
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Users className="size-3.5" />
                        {p.users} {p.users === 1 ? "person signs" : "people sign"} in with it
                      </span>
                    </div>
                  </CardContent>
                  <CardFooter className="mt-auto justify-end">{actions(p)}</CardFooter>
                </Card>
              ))}
            </CardGrid>
          )}
        </section>

        <OrgPolicy />
      </div>

      <BulkBar count={picked.length} onClear={clear}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toEnable.length} onClick={() => setAll(toEnable, true)}>
          <Power /> Turn on{toEnable.length < picked.length ? ` (${toEnable.length})` : ""}
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!toDisable.length} onClick={() => setAll(toDisable, false)}>
          <PowerOff /> Turn off{toDisable.length < picked.length ? ` (${toDisable.length})` : ""}
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" onClick={() => setRemoving(picked)}>
          <Trash2 /> Remove
        </Button>
      </BulkBar>
      <ConfirmBulk open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={removing?.length === 1 ? `Remove ${removing[0]!.name}?` : `Remove ${countOf(removing?.length ?? 0, "provider")}?`} confirm="Remove" onConfirm={removeAll}>
        People who signed in with {removing?.length === 1 ? "it" : "them"} need another method. Settings and client secrets are erased. Organizations that require one can't be opened until they pick another.
      </ConfirmBulk>

      <Dialog open={!!configuring} onOpenChange={(o) => !o && setConfiguring(null)}>
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-lg">{configuring && <Configure provider={configuring} onDone={() => setConfiguring(null)} />}</DialogContent>
      </Dialog>
    </>
  );
}

function Secret({ id, last4 }: { id: string; last4: string }) {
  return (
    <InputGroup>
      <InputGroupInput id={id} readOnly value={`••••••••••••••••${last4}`} className="font-mono" />
      <InputGroupAddon align="inline-end">
        <InputGroupButton onClick={() => toast.info("Paste the new secret, then save", { description: "Saved secrets can be replaced or removed, never shown." })}>
          <Replace /> Replace
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

function CallbackUrl({ id }: { id: string }) {
  const url = callback(id);
  return (
    <Field>
      <FieldLabel htmlFor={`cb-${id}`}>Callback URL</FieldLabel>
      <InputGroup>
        <InputGroupInput id={`cb-${id}`} readOnly value={url} className="font-mono text-xs" />
        <InputGroupAddon align="inline-end">
          <Tip label="Copy callback URL">
            <InputGroupButton size="icon-xs" aria-label="Copy callback URL" onClick={() => copy(url, "Callback URL")}>
              <Copy />
            </InputGroupButton>
          </Tip>
        </InputGroupAddon>
      </InputGroup>
      <FieldDescription>Register this with the provider.</FieldDescription>
    </Field>
  );
}

function Configure({ provider: p, onDone }: { provider: Provider; onDone: () => void }) {
  const { href } = useNav();
  const [saving, setSaving] = useState(false);
  const [mappings, setMappings] = useState(groupMappings);
  const [method, setMethod] = useState("link");

  const save = () => {
    setSaving(true);
    setTimeout(() => {
      setSaving(false);
      onDone();
      toast.success(`${p.name} settings saved`, { description: "New sign-ins use them straight away." });
    }, 800);
  };

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-3">
          <ProviderTile id={p.id} />
          <div className="min-w-0">
            <DialogTitle>{p.name}</DialogTitle>
            <DialogDescription>{p.kind}</DialogDescription>
          </div>
        </div>
      </DialogHeader>

      {p.id === "oidc" && (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="oidc-issuer">Issuer URL</FieldLabel>
            <Input id="oidc-issuer" defaultValue="https://acme.okta.com" className="font-mono" />
            <FieldDescription>corev reads the rest from /.well-known/openid-configuration.</FieldDescription>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="oidc-client">Client ID</FieldLabel>
              <Input id="oidc-client" defaultValue="0oa8f2kq1xYv7Hc4d697" className="font-mono" />
            </Field>
            <Field>
              <FieldLabel htmlFor="oidc-secret">Client secret</FieldLabel>
              <Secret id="oidc-secret" last4="3f9a" />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="oidc-scopes">Scopes</FieldLabel>
            <Input id="oidc-scopes" defaultValue="openid email profile groups" className="font-mono" />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="oidc-pkce">PKCE</FieldLabel>
              <FieldDescription>Always on for OIDC.</FieldDescription>
            </FieldContent>
            <Switch id="oidc-pkce" checked disabled />
          </Field>
          <CallbackUrl id="oidc" />
          <FieldSeparator />
          <Field>
            <FieldLabel htmlFor="oidc-claim">Groups claim</FieldLabel>
            <Input id="oidc-claim" defaultValue="groups" className="font-mono sm:w-48" />
            <FieldDescription>Each sign-in syncs team membership from this claim.</FieldDescription>
          </Field>
          <div className="flex flex-col gap-2">
            <FieldTitle>Group to team</FieldTitle>
            <ul className="flex flex-col divide-y rounded-lg border">
              {mappings.map((m, i) => (
                <li key={`${m.claim}-${i}`} className="flex min-w-0 items-center gap-2 px-2.5 py-1.5">
                  <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
                    <BrandIcon brand="okta" tone="mono" className="size-3.5 text-muted-foreground" />
                    <span className="truncate font-mono text-xs">{m.claim}</span>
                  </span>
                  <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                  <Select value={m.team} onValueChange={(v) => setMappings((ms) => ms.map((x, j) => (j === i ? { ...x, team: v } : x)))}>
                    <SelectTrigger size="sm" className="w-32" aria-label={`Team for ${m.claim}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      {teams.map((t) => (
                        <SelectItem key={t.id} value={t.name}>
                          <UsersRound /> {t.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Tip label="Remove mapping">
                    <Button variant="ghost" size="icon-xs" aria-label={`Remove ${m.claim}`} onClick={() => setMappings((ms) => ms.filter((_, j) => j !== i))}>
                      <X />
                    </Button>
                  </Tip>
                </li>
              ))}
            </ul>
            <Button variant="outline" size="sm" className="self-start" onClick={() => setMappings((ms) => [...ms, { claim: "new-group", team: teams[0].name }])}>
              <Plus /> Add mapping
            </Button>
          </div>
        </FieldGroup>
      )}

      {p.id === "github" && (
        <FieldGroup>
          <p className="text-sm text-muted-foreground">Sign-in uses the OAuth client of the GitHub App you already installed for reviews. Nothing else to set up.</p>
          <div className="divide-y">
            <Kv k="GitHub App">
              <span className="inline-flex items-center gap-1.5">
                <BrandIcon brand="github" tone="mono" /> corev-acme
              </span>
            </Kv>
            <Kv k="Installation">acme · 51882011</Kv>
            <Kv k="Client ID">
              <span className="font-mono text-xs">Iv23liQ8aZ1kP0fW</span>
            </Kv>
          </div>
          <CallbackUrl id="github" />
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="gh-org">Only members of the acme GitHub org</FieldLabel>
              <FieldDescription>Others are refused before they reach the join policy.</FieldDescription>
            </FieldContent>
            <Switch id="gh-org" defaultChecked />
          </Field>
        </FieldGroup>
      )}

      {p.id === "slack" && (
        <FieldGroup>
          <p className="text-sm text-muted-foreground">Sign in with Slack is Slack's OpenID Connect. It can share the app you set up for the Slack bot.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="sl-client">Client ID</FieldLabel>
              <Input id="sl-client" defaultValue="2210384471.6620019348" className="font-mono" />
            </Field>
            <Field>
              <FieldLabel htmlFor="sl-secret">Client secret</FieldLabel>
              <Secret id="sl-secret" last4="b81c" />
            </Field>
          </div>
          <CallbackUrl id="slack" />
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="sl-ws">Only the acme.slack.com workspace</FieldLabel>
              <FieldDescription>Checks the team ID in the ID token.</FieldDescription>
            </FieldContent>
            <Switch id="sl-ws" defaultChecked />
          </Field>
        </FieldGroup>
      )}

      {p.id === "gitlab" && (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="gl-url">GitLab URL</FieldLabel>
            <Input id="gl-url" defaultValue="https://gitlab.acme.dev" className="font-mono" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="gl-app">Application ID</FieldLabel>
              <Input id="gl-app" defaultValue="a1f4…9c20" className="font-mono" />
            </Field>
            <Field>
              <FieldLabel htmlFor="gl-secret">Secret</FieldLabel>
              <Secret id="gl-secret" last4="07de" />
            </Field>
          </div>
          <CallbackUrl id="gitlab" />
        </FieldGroup>
      )}

      {p.id === "email" && (
        <FieldGroup>
          <Alert>
            <Mail />
            <AlertTitle>Sent with SMTP from Integrations</AlertTitle>
            <AlertDescription>
              <p>
                smtp.acme.dev:587 · STARTTLS.{" "}
                <a href={href("integrations")} className="inline-flex items-center gap-1 underline underline-offset-4">
                  <Blocks className="size-3.5" /> Change in Integrations
                </a>
              </p>
            </AlertDescription>
          </Alert>
          <Field>
            <FieldLabel>What people get</FieldLabel>
            <RadioGroup value={method} onValueChange={setMethod} className="grid gap-2 sm:grid-cols-2">
              {[
                { v: "link", t: "Magic link", d: "One click from the email", icon: Link2 },
                { v: "code", t: "6-digit code", d: "Works when the email opens on another device", icon: RectangleEllipsis },
              ].map((o) => (
                <FieldLabel key={o.v} htmlFor={`em-${o.v}`}>
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldTitle>
                        <o.icon className="size-4 text-muted-foreground" /> {o.t}
                      </FieldTitle>
                      <FieldDescription>{o.d}</FieldDescription>
                    </FieldContent>
                    <RadioGroupItem value={o.v} id={`em-${o.v}`} />
                  </Field>
                </FieldLabel>
              ))}
            </RadioGroup>
          </Field>
          <Field>
            <FieldLabel htmlFor="em-exp">Expires after</FieldLabel>
            <Select defaultValue="15">
              <SelectTrigger id="em-exp" className="w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="10">10 minutes</SelectItem>
                <SelectItem value="15">15 minutes</SelectItem>
                <SelectItem value="60">1 hour</SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>Each link or code works once. Requests are rate-limited per address and IP.</FieldDescription>
          </Field>
        </FieldGroup>
      )}

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Cancel</Button>
        </DialogClose>
        <Button onClick={save} disabled={saving}>
          {saving ? <Spinner /> : <Check />} Save
        </Button>
      </DialogFooter>
    </>
  );
}

function OrgPolicy() {
  const [autoJoin, setAutoJoin] = useState(true);
  const [saving, setSaving] = useState(false);
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Building2 className="size-4 text-muted-foreground" /> Org policy · Acme Inc.
        </CardTitle>
        <CardDescription>
          Narrows the instance's providers for this org. Members who signed in another way are asked to sign in again with the required one.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <div className="grid gap-5 md:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="pol-req">Required provider</FieldLabel>
              <Select defaultValue="oidc">
                <SelectTrigger id="pol-req" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="any">
                    <KeyRound /> None, any enabled provider
                  </SelectItem>
                  {signinProviders.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <ProviderIcon id={p.id} /> {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>Okta: 17 of 42 members already use it.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="pol-domains">Allowed email domains</FieldLabel>
              <Input id="pol-domains" defaultValue="acme.dev, contractor.io" className="font-mono" />
              <FieldDescription>Checked against the verified email from the provider.</FieldDescription>
            </Field>
          </div>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="pol-auto">Auto-join</FieldLabel>
              <FieldDescription>
                People from allowed domains join on first sign-in with the default role. Otherwise they need an invite.
              </FieldDescription>
            </FieldContent>
            <Switch id="pol-auto" checked={autoJoin} onCheckedChange={setAutoJoin} />
          </Field>
          {autoJoin && (
            <Field>
              <FieldLabel htmlFor="pol-role">Default role</FieldLabel>
              <Select defaultValue="Viewer">
                <SelectTrigger id="pol-role" className="w-full sm:w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {roles
                    .filter((r) => r !== "Owner")
                    .map((r) => (
                      <SelectItem key={r} value={r}>
                        <RoleIcon role={r} /> {r}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        </FieldGroup>
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          disabled={saving}
          onClick={() => {
            setSaving(true);
            setTimeout(() => {
              setSaving(false);
              toast.success("Org sign-in policy saved");
            }, 700);
          }}
        >
          {saving ? <Spinner /> : <Check />} Save policy
        </Button>
      </CardFooter>
    </Card>
  );
}
