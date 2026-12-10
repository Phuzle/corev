// Settings → Cori: on/off, name, avatar, model, and what Cori can see and do.
// Enterprise adds the org policy (allow Cori, limit its connectors), which
// shows as a lock on the member's own settings where it applies.
import { cn } from "cn";
import {
  AppWindow,
  Ban,
  BookOpen,
  CircleAlert,
  CircleCheck,
  Cpu,
  GitPullRequest,
  Inbox,
  KeyRound,
  Lock,
  Play,
  Plug,
  PowerOff,
  RotateCcw,
  Send,
  Server,
  Settings,
  SlidersHorizontal,
  UserCog,
} from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { currentUser, modelConnectors, orgs, workspaces } from "../data";
import { Locked } from "../kit";
import { useNav } from "../lib/nav";
import { avatarIcons } from "./avatars";
import { CoriAvatar, ModelLine } from "./parts";
import { avatarIds, type CoriAvatarId, type CoriStatus, coriStatus, DEFAULT_NAME, orgLock, setConfig, setOrgPolicy, useCoriSaved } from "./store";

export function CoriSettings() {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const { config, org } = useCoriSaved();
  const name = config.name.trim() || DEFAULT_NAME;
  const status = coriStatus(config, org, edition);
  const orgOff = enterprise && !org.allowed;
  const admin = enterprise && (currentUser.role === "Owner" || currentUser.role === "Admin");
  const scope = enterprise ? "Saved to your account. Your org decides whether Cori is allowed and which models it may use." : `Saved for workspace ${workspaces[0].name}. Each workspace has its own.`;

  const toggle = (on: boolean) => {
    setConfig({ enabled: on });
    toast.success(on ? `${name} is on` : `${name} is off`, { description: on ? "Press ⌘J on any page." : "The ⌘J panel now says how to turn it back on." });
  };

  const onSwitch = (
    <Switch id="cori-enabled" checked={!orgOff && config.enabled} disabled={orgOff} onCheckedChange={toggle} aria-label={`Turn ${name} on`} />
  );

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex min-w-0 items-center gap-2.5">
            <CoriAvatar avatar={config.avatar} muted={status.kind !== "ready"} />
            <span className="truncate">{name}</span>
          </CardTitle>
          <CardDescription>
            An in-app helper. Ask about reviews, the queue and skills; it opens runs and drafts for you to confirm. {scope}
          </CardDescription>
          <CardAction>
            {orgOff ? (
              <Locked layer={orgLock.layer} by={orgLock.by}>
                {onSwitch}
              </Locked>
            ) : (
              onSwitch
            )}
          </CardAction>
        </CardHeader>
        <CardContent>
          <StatusLine status={status} name={name} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Name and avatar</CardTitle>
          <CardDescription>Shown on the header button, in the panel and next to every reply.</CardDescription>
          {(config.name !== DEFAULT_NAME || config.avatar !== "sparkles") && (
            <CardAction>
              <Button variant="ghost" size="sm" onClick={() => setConfig({ name: DEFAULT_NAME, avatar: "sparkles" })}>
                <RotateCcw /> Reset
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="cori-name">Name</FieldLabel>
              <Input id="cori-name" value={config.name} maxLength={20} placeholder={DEFAULT_NAME} onChange={(e) => setConfig({ name: e.target.value })} className="sm:max-w-64" />
              <FieldDescription>Up to 20 characters. Leave it empty to use {DEFAULT_NAME}.</FieldDescription>
            </Field>
            <FieldSet>
              <FieldLegend variant="label">Avatar</FieldLegend>
              <ToggleGroup type="single" variant="outline" value={config.avatar} onValueChange={(v) => v && setConfig({ avatar: v as CoriAvatarId })} aria-label="Avatar" className="flex-wrap">
                {avatarIds.map((id) => {
                  const a = avatarIcons[id];
                  return (
                    <Tooltip key={id}>
                      <TooltipTrigger asChild>
                        <ToggleGroupItem value={id} aria-label={a.label} className="size-9 data-[state=on]:text-primary">
                          <a.icon />
                        </ToggleGroupItem>
                      </TooltipTrigger>
                      <TooltipContent>{a.label}</TooltipContent>
                    </Tooltip>
                  );
                })}
              </ToggleGroup>
            </FieldSet>
          </FieldGroup>
        </CardContent>
      </Card>

      <ModelCard name={name} />

      <Abilities name={name} enterprise={enterprise} />

      {admin && <OrgPolicy />}
    </div>
  );
}

function StatusLine({ status, name }: { status: CoriStatus; name: string }) {
  const row = (icon: ReactNode, children: ReactNode) => (
    <p className="flex items-start gap-2 text-sm">
      {icon}
      <span className="min-w-0">{children}</span>
    </p>
  );
  switch (status.kind) {
    case "ready":
      return row(
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />,
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span className="font-medium">On.</span> Answers with <ModelLine model={status} className="inline-flex" />
          <span>
            · press <Kbd>⌘J</Kbd> on any page.
          </span>
        </span>,
      );
    case "off":
      return row(<PowerOff className="mt-0.5 size-4 shrink-0 text-muted-foreground" />, <><span className="font-medium">Off.</span> The header button stays, and its panel says how to turn {name} back on.</>);
    case "org-off":
      return row(<Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />, <><span className="font-medium">Off for everyone in {orgs[0].name}.</span> Turned off by {orgLock.by}.</>);
    case "no-model":
      return row(<CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />, <><span className="font-medium">No model.</span> {name} can't answer until you pick one below.</>);
    case "blocked":
      return row(<Lock className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />, <><span className="font-medium">Model not allowed.</span> {orgs[0].name} doesn't allow {status.connector.name} for Cori. Pick another model below.</>);
    case "unreachable":
      return row(<CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />, <><span className="font-medium">Can't reach the model.</span> {status.connector.name}: {status.connector.error}.</>);
  }
}

function ModelCard({ name }: { name: string }) {
  const { edition, href } = useNav();
  const enterprise = edition === "enterprise";
  const { config, org } = useCoriSaved();
  const limited = enterprise && modelConnectors.some((c) => !org.connectors.includes(c.id));
  const allowedNames = modelConnectors.filter((c) => org.connectors.includes(c.id)).map((c) => c.name);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Model</CardTitle>
        <CardDescription>{name} answers with one of your model connectors. A small, fast model is enough: a question costs about $0.01 with claude-haiku-5-5.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Field>
          <FieldLabel htmlFor="cori-model" className="sr-only">
            Model
          </FieldLabel>
          <Select
            value={config.model ?? "none"}
            onValueChange={(v) => {
              setConfig({ model: v === "none" ? null : v });
              toast.success(v === "none" ? `${name} has no model` : `${name} now uses ${v.slice(v.indexOf("/") + 1)}`);
            }}
          >
            <SelectTrigger id="cori-model" className="w-full sm:w-96">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">
                <Ban className="text-muted-foreground" /> None: {name} can't answer
              </SelectItem>
              {modelConnectors.map((c) => {
                const blocked = enterprise && !org.connectors.includes(c.id);
                return (
                  <SelectGroup key={c.id}>
                    <SelectLabel className="flex items-center gap-1.5">
                      <BrandIcon brand={guessBrand(c.preset)} fallback={Server} className="size-3.5" />
                      <span className="truncate">{c.name}</span>
                      {blocked && (
                        <span className="flex items-center gap-1">
                          · <Lock className="size-3" /> not allowed by {orgLock.layer}
                        </span>
                      )}
                      {!blocked && c.status === "error" && <span className="text-destructive">· {c.error}</span>}
                    </SelectLabel>
                    {c.models.map((m) => (
                      <SelectItem key={m.id} value={`${c.id}/${m.id}`} disabled={blocked}>
                        <BrandIcon brand={guessBrand(m.id)} fallback={Cpu} />
                        <span className="font-mono">{m.id}</span>
                        {c.kind === "local" && <span className="text-muted-foreground">· local</span>}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                );
              })}
            </SelectContent>
          </Select>
        </Field>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {limited && (
            <Locked layer={orgLock.layer} by={orgLock.by}>
              <Badge variant="outline" className="h-auto gap-1 text-left whitespace-normal text-muted-foreground">
                <Lock /> {orgs[0].name} allows {allowedNames.length ? allowedNames.join(", ") : "no connectors"}
              </Badge>
            </Locked>
          )}
          <Button variant="link" size="xs" className="h-auto px-0" asChild>
            <a href={href("connectors")}>
              <Plug /> Manage connectors
            </a>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Abilities({ name, enterprise }: { name: string; enterprise: boolean }) {
  const can = [
    { icon: GitPullRequest, text: "Read reviews, findings and run history" },
    { icon: Inbox, text: "Read the queue and what's running" },
    { icon: BookOpen, text: "Read skills and agents" },
    { icon: Settings, text: "Read settings and policies" },
    { icon: AppWindow, text: "Open dialogs and editors prefilled, for you to confirm" },
  ];
  const cant = [
    { icon: Play, text: "Start a run" },
    { icon: Send, text: "Post to PRs, approve or merge" },
    { icon: SlidersHorizontal, text: "Change settings or policies" },
    { icon: KeyRound, text: "See secrets, API keys or tokens" },
  ];
  const list = (items: typeof can, ok: boolean) => (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.text} className="flex items-start gap-2 text-sm">
          <i.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">{i.text}</span>
          {ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Can" /> : <Ban className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Can't" />}
        </li>
      ))}
    </ul>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>What {name} can see and do</CardTitle>
        <CardDescription>
          {enterprise ? `It works with your permissions: what your role can't see, ${name} can't see either.` : `It only sees workspace ${workspaces[0].name}.`} Not configurable.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 sm:grid-cols-2">
        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <CircleCheck className="size-3.5" /> Can
          </h3>
          {list(can, true)}
        </section>
        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-xs font-medium text-destructive">
            <Ban className="size-3.5" /> Can't
          </h3>
          {list(cant, false)}
        </section>
      </CardContent>
    </Card>
  );
}

function OrgPolicy() {
  const { org } = useCoriSaved();
  const save = (patch: Parameters<typeof setOrgPolicy>[0], message: string) => {
    setOrgPolicy(patch);
    toast.success(message, { description: `Applies to all members of ${orgs[0].name} now. Recorded in the audit log.` });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserCog className="size-4 text-muted-foreground" /> For everyone in {orgs[0].name}
        </CardTitle>
        <CardDescription>Org policy, shown because you're an {currentUser.role === "Owner" ? "owner" : "admin"}. Members see it as a lock on their own Cori settings.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <FieldLabel htmlFor="cori-org-allowed">
            <Field orientation="horizontal">
              <FieldContent>
                <FieldTitle>Allow Cori</FieldTitle>
                <FieldDescription>When off, nobody in the org can use it, whatever their own setting says.</FieldDescription>
              </FieldContent>
              <Switch id="cori-org-allowed" checked={org.allowed} onCheckedChange={(v) => save({ allowed: v }, v ? "Cori allowed for everyone" : "Cori turned off for everyone")} />
            </Field>
          </FieldLabel>
          <FieldSet className={cn(!org.allowed && "opacity-60")}>
            <FieldLegend variant="label">Connectors Cori may use</FieldLegend>
            <FieldDescription>Members can only pick models from these. Code is never sent to the others.</FieldDescription>
            <div className="grid gap-2 sm:grid-cols-2">
              {modelConnectors.map((c) => {
                const checked = org.connectors.includes(c.id);
                return (
                  <FieldLabel key={c.id} htmlFor={`cori-conn-${c.id}`}>
                    <Field orientation="horizontal" data-disabled={!org.allowed || undefined}>
                      <Checkbox
                        id={`cori-conn-${c.id}`}
                        checked={checked}
                        disabled={!org.allowed}
                        onCheckedChange={(v) => save({ connectors: v ? [...org.connectors, c.id] : org.connectors.filter((x) => x !== c.id) }, `${c.name} ${v ? "allowed" : "no longer allowed"} for Cori`)}
                      />
                      <FieldContent className="min-w-0">
                        <FieldTitle className="min-w-0">
                          <BrandIcon brand={guessBrand(c.preset)} fallback={Server} />
                          <span className="truncate">{c.name}</span>
                        </FieldTitle>
                        <FieldDescription className="text-xs">
                          {c.models.length} {c.models.length === 1 ? "model" : "models"} · {c.kind}
                        </FieldDescription>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                );
              })}
            </div>
          </FieldSet>
        </FieldGroup>
      </CardContent>
      {!org.allowed && (
        <CardFooter>
          <Alert>
            <Lock />
            <AlertTitle>Cori is off for {orgs[0].name}</AlertTitle>
            <AlertDescription>Members see a locked switch, and the ⌘J panel tells them an admin turned it off.</AlertDescription>
          </Alert>
        </CardFooter>
      )}
    </Card>
  );
}
