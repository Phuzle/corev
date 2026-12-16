// Integrations → Email (plan §7): provider presets over SMTP, sender check,
// test email, delivery log and the branded template. Used for sign-in links too.
import { cn } from "cn";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, useSelection } from "@/components/data/use-collection";
import { BulkBar } from "@/components/data/view-toggle";
import {
  AtSign,
  Bell,
  Building2,
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  Clock,
  Copy,
  FileText,
  Gauge,
  Globe,
  History,
  Inbox,
  Info,
  KeyRound,
  Lock,
  LockOpen,
  LogIn,
  Moon,
  Newspaper,
  Palette,
  Pencil,
  PencilLine,
  Plug,
  Plus,
  RefreshCw,
  ScrollText,
  Send,
  Server,
  ShieldCheck,
  Sun,
  TriangleAlert,
  UserPlus,
  Zap,
} from "lucide-react";
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ember, Lockup } from "../brand/logos";
import { currentUser, serverUrl } from "../data";
import {
  type Delivery,
  type DeliveryStatus,
  deliveries,
  dmarcRecord,
  dnsRecords,
  type DnsRecord,
  type EmailPreset,
  type MailKind,
  orgEmail,
  presets,
  retrySchedule,
  saved,
  type TlsMode,
  tlsLabel,
} from "../email/data";
import { Code, Monogram, PageHeader } from "../kit";
import { accents, useAccent } from "../lib/appearance";
import { useNav } from "../lib/nav";

// ───────────────────────── helpers ─────────────────────────

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function BusyButton({ children, icon, onDone, ms = 900, ...props }: Omit<ComponentProps<typeof Button>, "onClick"> & { icon?: ReactNode; onDone: () => void; ms?: number }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      {...props}
      disabled={busy || props.disabled}
      onClick={() => {
        setBusy(true);
        setTimeout(() => {
          setBusy(false);
          onDone();
        }, ms);
      }}
    >
      {busy ? <Spinner data-icon="inline-start" /> : icon}
      {children}
    </Button>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <Tip label="Copy">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`Copy ${label}`}
        onClick={() => {
          void navigator.clipboard?.writeText(text);
          toast.success("Copied", { description: label });
        }}
      >
        <Copy />
      </Button>
    </Tip>
  );
}

function Section({ title, icon, description, action, children, footer, className }: { title: string; icon: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <span className="flex shrink-0 text-muted-foreground [&_svg:not([class*='size-'])]:size-4">{icon}</span>
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="min-w-0">{children}</CardContent>
      {footer && <CardFooter className="flex-wrap gap-2">{footer}</CardFooter>}
    </Card>
  );
}

function PresetIcon({ preset, className }: { preset: EmailPreset; className?: string }) {
  return <BrandIcon brand={preset.brand} fallback={Server} className={className} />;
}

const domainOf = (from: string) => from.match(/@([^>\s]+)/)?.[1] ?? "";

interface Fields {
  hostId?: string;
  host: string;
  port: number;
  tls: TlsMode;
  user: string | null;
}

function fieldsFor(p: EmailPreset, hostId = p.hosts?.[0].id): Fields {
  const h = p.hosts?.find((x) => x.id === hostId);
  return { hostId, host: h?.host ?? p.host, port: h?.port ?? p.port, tls: h?.tls ?? p.tls, user: p.user };
}

const kindMeta: Record<MailKind, { label: string; icon: typeof Bell }> = {
  "sign-in": { label: "Sign-in link", icon: LogIn },
  invite: { label: "Invite", icon: UserPlus },
  alert: { label: "Alert", icon: Bell },
  digest: { label: "Digest", icon: Newspaper },
};

const statusMeta: Record<DeliveryStatus, { label: string; icon: typeof Bell; className: string }> = {
  accepted: { label: "Accepted", icon: CircleCheck, className: "text-emerald-600 dark:text-emerald-400" },
  deferred: { label: "Deferred", icon: Clock, className: "text-amber-600 dark:text-amber-400" },
  failed: { label: "Failed", icon: CircleX, className: "text-destructive" },
};

// ───────────────────────── page ─────────────────────────

export default function Screen() {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const current = saved[edition];
  const [presetId, setPresetId] = useState(current.preset);
  const [fields, setFields] = useState(() => fieldsFor(presets.find((p) => p.id === current.preset)!));
  const [from, setFrom] = useState(current.from);
  const preset = presets.find((p) => p.id === presetId)!;
  const savedPreset = presets.find((p) => p.id === current.preset)!;

  const pick = (id: string) => {
    const p = presets.find((x) => x.id === id)!;
    setPresetId(id);
    setFields(fieldsFor(p));
  };

  return (
    <>
      <PageHeader
        title="Email"
        description={
          enterprise
            ? "One email setup for this instance: sign-in links and codes, invites, alerts and digests. An org can override it for its own invites, alerts and digests."
            : "Alert emails and digests from this install. Every provider below sends over SMTP; pick one and paste its key."
        }
        actions={
          <Badge variant="outline" className="h-7 gap-1.5 px-2.5">
            <CircleCheck className="text-emerald-600 dark:text-emerald-400" />
            Sending through <PresetIcon preset={savedPreset} /> {savedPreset.name}
          </Badge>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {enterprise && <ScopeCard />}
        <ProviderCard presetId={presetId} onPick={pick} />
        <ConnectionCard preset={preset} fields={fields} setFields={setFields} isSaved={presetId === current.preset} savedSecret={current.secret} savedAt={current.savedAt} onCustom={() => setPresetId("custom")} />
        <SenderCard presetId={presetId} from={from} setFrom={setFrom} />
        <TestCard host={fields.host} from={from} />
        <DeliverySettings />
        <DeliveryLog />
        <TemplateCard from={from} />
      </div>
    </>
  );
}

// ───────────────────────── scope (enterprise) ─────────────────────────

function ScopeCard() {
  const { edition } = useNav();
  const host = serverUrl(edition).replace(/^https?:\/\//, "");
  return (
    <Section
      className="lg:col-span-2"
      title="Where this setup applies"
      icon={<Building2 />}
      description="Sign-in links and codes always use the instance setup: nobody has picked an org when they sign in."
      footer={
        <Button variant="outline" size="sm" onClick={() => toast.info("Pick an org, then a provider", { description: "Its invites, alerts and digests switch to the override. Sign-in links stay on the instance setup." })}>
          <Plus data-icon="inline-start" /> Add an org override
        </Button>
      }
    >
      <ItemGroup className="gap-2">
        <Item variant="outline" size="sm">
          <ItemMedia>
            <Server className="size-5 text-muted-foreground" />
          </ItemMedia>
          <ItemContent className="min-w-0">
            <ItemTitle>
              Instance <span className="font-mono text-xs font-normal text-muted-foreground">{host}</span>
            </ItemTitle>
            <ItemDescription>Sign-in links for everyone, plus invites, alerts and digests for orgs without their own setup.</ItemDescription>
          </ItemContent>
          <ItemActions>
            <Badge variant="secondary">
              <PencilLine /> Editing
            </Badge>
          </ItemActions>
        </Item>
        {orgEmail.map((o) => (
          <Item key={o.org} variant="outline" size="sm">
            <ItemMedia>
              <Monogram text={o.initials} />
            </ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle>{o.org}</ItemTitle>
              <ItemDescription>{o.detail}</ItemDescription>
            </ItemContent>
            <ItemActions>
              {o.setup === "own" ? (
                <Button variant="outline" size="sm" onClick={() => toast.info(`Opens ${o.org}'s email override`)}>
                  <Pencil data-icon="inline-start" /> Edit override
                </Button>
              ) : (
                <Badge variant="outline" className="text-muted-foreground">
                  <Server /> Instance setup
                </Badge>
              )}
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
    </Section>
  );
}

// ───────────────────────── provider ─────────────────────────

function ProviderCard({ presetId, onPick }: { presetId: string; onPick: (id: string) => void }) {
  return (
    <Section
      className="lg:col-span-2"
      title="Provider"
      icon={<Plug />}
      description="A preset fills in the SMTP host, port, TLS mode and username. You paste the API key or password."
    >
      <RadioGroup value={presetId} onValueChange={onPick} aria-label="Email provider" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
        {presets.map((p) => (
          <FieldLabel key={p.id} htmlFor={`preset-${p.id}`} className="min-w-0">
            <Field orientation="horizontal" className="min-w-0 gap-2.5">
              <PresetIcon preset={p} className="size-5" />
              <FieldContent className="min-w-0">
                <FieldTitle className="block truncate">{p.name}</FieldTitle>
                <FieldDescription className="hidden truncate font-mono text-xs sm:block">{p.id === "custom" ? "Any server" : p.host}</FieldDescription>
              </FieldContent>
              <RadioGroupItem value={p.id} id={`preset-${p.id}`} />
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
      <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" />
        Later, a preset can switch to the provider's HTTP API if SMTP limits get in the way. These settings stay the same.
      </p>
    </Section>
  );
}

// ───────────────────────── connection ─────────────────────────

function ConnectionCard({
  preset,
  fields,
  setFields,
  isSaved,
  savedSecret,
  savedAt,
  onCustom,
}: {
  preset: EmailPreset;
  fields: Fields;
  setFields: (f: Fields) => void;
  isSaved: boolean;
  savedSecret: string;
  savedAt: string;
  onCustom: () => void;
}) {
  const locked = preset.id !== "custom";
  const userLocked = locked && !preset.userEditable;
  const [replace, setReplace] = useState(false);
  const readOnly = "bg-muted/50 text-muted-foreground";

  return (
    <Section
      title="Connection"
      icon={<KeyRound />}
      description={
        <span className="flex flex-wrap items-center gap-1.5">
          <PresetIcon preset={preset} /> {preset.name}
          {isSaved && <span>· saved {savedAt}</span>}
        </span>
      }
      footer={
        <>
          <BusyButton
            variant="outline"
            size="sm"
            ms={1100}
            icon={<Zap data-icon="inline-start" />}
            onDone={() => toast.success(`Connected to ${fields.host}:${fields.port}`, { description: `${fields.tls === "none" ? "No TLS" : "TLS 1.3"} · login accepted` })}
          >
            Test connection
          </BusyButton>
          <Button size="sm" className="ml-auto" onClick={() => toast.success("Email settings saved", { description: `${preset.name} · ${fields.host}` })}>
            <Check data-icon="inline-start" /> Save
          </Button>
        </>
      }
    >
      <FieldGroup className="gap-4">
        {locked && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Lock className="size-3.5 shrink-0" /> Filled in by the {preset.name} preset.
            </span>
            <Button variant="link" size="xs" className="h-auto px-0" onClick={onCustom}>
              <LockOpen data-icon="inline-start" /> Edit as custom SMTP
            </Button>
          </div>
        )}

        {preset.hosts && (
          <Field>
            <FieldLabel htmlFor="mail-region">{preset.id === "gmail" ? "Service" : "Region"}</FieldLabel>
            <Select value={fields.hostId} onValueChange={(v) => setFields(fieldsFor(preset, v))}>
              <SelectTrigger id="mail-region" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {preset.hosts.map((h) => (
                  <SelectItem key={h.id} value={h.id}>
                    <Globe /> {h.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}

        <div className="grid gap-4 sm:grid-cols-[1fr_6rem]">
          <Field>
            <FieldLabel htmlFor="mail-host">Host</FieldLabel>
            <Input id="mail-host" className={cn("font-mono text-xs", locked && readOnly)} readOnly={locked} value={fields.host} onChange={(e) => setFields({ ...fields, host: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="mail-port">Port</FieldLabel>
            <Input id="mail-port" type="number" className={cn("tabular-nums", locked && readOnly)} readOnly={locked} value={fields.port} onChange={(e) => setFields({ ...fields, port: Number(e.target.value) })} />
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor="mail-tls">TLS</FieldLabel>
          {locked ? (
            <Input id="mail-tls" readOnly className={cn("sm:w-48", readOnly)} value={tlsLabel[fields.tls]} />
          ) : (
            <Select value={fields.tls} onValueChange={(v) => setFields({ ...fields, tls: v as TlsMode })}>
              <SelectTrigger id="mail-tls" className="w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="starttls">
                  <Lock /> STARTTLS
                </SelectItem>
                <SelectItem value="tls">
                  <ShieldCheck /> TLS (implicit)
                </SelectItem>
                <SelectItem value="none">
                  <LockOpen /> None
                </SelectItem>
              </SelectContent>
            </Select>
          )}
          {fields.tls === "none" && (
            <FieldDescription className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
              <TriangleAlert className="size-4 shrink-0" /> Mail and the password go over the network in plain text.
            </FieldDescription>
          )}
        </Field>

        {fields.user === null ? (
          <Field>
            <FieldLabel htmlFor="mail-user">Username</FieldLabel>
            <Input id="mail-user" readOnly className={readOnly} value={`Same as the ${preset.secretLabel.toLowerCase()}`} />
          </Field>
        ) : (
          <Field>
            <FieldLabel htmlFor="mail-user">{preset.userLabel ?? "Username"}</FieldLabel>
            <Input id="mail-user" className={cn("font-mono text-xs", userLocked && readOnly)} readOnly={userLocked} value={fields.user} onChange={(e) => setFields({ ...fields, user: e.target.value })} />
          </Field>
        )}

        {isSaved ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
            <div className="min-w-0">
              <div className="text-sm">{preset.secretLabel}</div>
              <div className="text-xs text-muted-foreground">Stored encrypted. corev never shows it again.</div>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-mono text-xs">{savedSecret}</span>
              <Button variant="outline" size="xs" onClick={() => setReplace(true)}>
                <KeyRound data-icon="inline-start" /> Replace
              </Button>
            </div>
          </div>
        ) : (
          <Field>
            <FieldLabel htmlFor="mail-secret">{preset.secretLabel}</FieldLabel>
            <Input id="mail-secret" type="password" autoComplete="off" placeholder={`Paste the ${preset.secretLabel.toLowerCase()}`} />
            <FieldDescription>{preset.secretHint} Stored encrypted.</FieldDescription>
          </Field>
        )}

        {preset.note && (
          <Alert>
            <Info />
            <AlertDescription>{preset.note}</AlertDescription>
          </Alert>
        )}
      </FieldGroup>

      <Dialog open={replace} onOpenChange={setReplace}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Replace {preset.secretLabel.toLowerCase()}</DialogTitle>
            <DialogDescription>The saved value is deleted when you save. {preset.secretHint}</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="mail-secret-new">New {preset.secretLabel.toLowerCase()}</FieldLabel>
            <Input id="mail-secret-new" type="password" autoComplete="off" placeholder="Paste the new value" />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReplace(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setReplace(false);
                toast.success(`${preset.name} ${preset.secretLabel.toLowerCase()} replaced`);
              }}
            >
              <Check data-icon="inline-start" /> Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

// ───────────────────────── sender check ─────────────────────────

function RecordBlock({ r }: { r: DnsRecord }) {
  return (
    <li className="space-y-1.5 rounded-lg border bg-background p-2.5">
      <div className="flex items-start gap-2">
        <Badge variant="outline" className="shrink-0 font-mono">
          {r.type}
        </Badge>
        <span className="min-w-0 flex-1 font-mono text-xs break-all">{r.name}</span>
        <CopyButton text={r.name} label={`${r.type} name ${r.name}`} />
      </div>
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 font-mono text-xs break-all text-muted-foreground">{r.value}</span>
        <CopyButton text={r.value} label={`${r.type} value for ${r.name}`} />
      </div>
    </li>
  );
}

function CheckRow({ name, ok, summary, children }: { name: string; ok: boolean; summary: ReactNode; children?: ReactNode }) {
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        {ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" />}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="text-sm font-medium">{name}</div>
          <div className="text-xs break-words text-muted-foreground">{summary}</div>
        </div>
        <Badge variant={ok ? "outline" : "destructive"} className="shrink-0">
          {ok ? "Found" : "Missing"}
        </Badge>
      </div>
      {children && <div className="pl-7">{children}</div>}
    </li>
  );
}

function SenderCard({ presetId, from, setFrom }: { presetId: string; from: string; setFrom: (v: string) => void }) {
  const domain = domainOf(from) || "acme.dev";
  const { spf, dkim } = dnsRecords(presetId, domain);
  const dmarc = dmarcRecord(domain);
  const [checked, setChecked] = useState("4 min ago");

  return (
    <Section
      title="Sender"
      icon={<AtSign />}
      description="The From address, and whether its domain lets this provider send for it."
      action={
        <BusyButton
          variant="outline"
          size="sm"
          ms={1300}
          icon={<RefreshCw data-icon="inline-start" />}
          onDone={() => {
            setChecked("just now");
            toast.warning(`DKIM: nothing at ${dkim[0].name} yet`, { description: "DNS changes can take up to an hour. corev checks again every 15 minutes." });
          }}
        >
          Check again
        </BusyButton>
      }
      footer={
        <p role="status" className="text-xs text-muted-foreground">
          Checked {checked}. Alerts warn admins until all three pass.
        </p>
      }
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="mail-from">From</FieldLabel>
          <Input id="mail-from" value={from} onChange={(e) => setFrom(e.target.value)} />
          <FieldDescription>
            Domain <Code>{domain}</Code>
          </FieldDescription>
        </Field>
        <ul className="divide-y">
          <CheckRow name="SPF" ok summary={<>Found on <span className="font-mono">{spf[0].name}</span></>}>
            <p className="font-mono text-xs break-all text-muted-foreground">{spf[spf.length - 1].value}</p>
          </CheckRow>
          <CheckRow
            name="DKIM"
            ok={false}
            summary={
              <>
                No record at <span className="font-mono">{dkim[0].name}</span>. Add {dkim.length === 1 ? "this record" : `these ${dkim.length} records`} at your DNS host:
              </>
            }
          >
            <ul className="space-y-2">
              {dkim.map((r) => (
                <RecordBlock key={r.name} r={r} />
              ))}
            </ul>
          </CheckRow>
          <CheckRow name="DMARC" ok summary={<>Found on <span className="font-mono">{dmarc.name}</span>, policy quarantine</>}>
            <p className="font-mono text-xs break-all text-muted-foreground">{dmarc.value}</p>
          </CheckRow>
        </ul>
      </FieldGroup>
    </Section>
  );
}

// ───────────────────────── test ─────────────────────────

function TestCard({ host, from }: { host: string; from: string }) {
  const { edition } = useNav();
  const [to, setTo] = useState(edition === "enterprise" ? currentUser.email : "you@example.dev");
  const [last, setLast] = useState<{ to: string; reply: string } | null>(null);
  return (
    <Section title="Send a test email" icon={<Send />} description={`From ${from}, through ${host}.`}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input aria-label="Test recipient" type="email" value={to} onChange={(e) => setTo(e.target.value)} />
        <BusyButton
          variant="outline"
          className="shrink-0"
          icon={<Send data-icon="inline-start" />}
          ms={1200}
          onDone={() => {
            const reply = "250 OK 4bd1c2e0-6a3f-4e9b-8d17-c0f5a2e9b631";
            setLast({ to, reply });
            toast.success(`Test email accepted for ${to}`, { description: `${host}: ${reply}` });
          }}
        >
          Send test email
        </BusyButton>
      </div>
      <p role="status" className="mt-3 flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground">
        {last ? (
          <>
            <CircleCheck className="mt-px size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="min-w-0 break-all">
              Accepted for {last.to}: <span className="font-mono">{last.reply}</span>
            </span>
          </>
        ) : (
          <>
            <Info className="mt-px size-3.5 shrink-0" /> The server's reply shows here and in the delivery log.
          </>
        )}
      </p>
    </Section>
  );
}

// ───────────────────────── delivery ─────────────────────────

function DeliverySettings() {
  const { edition } = useNav();
  return (
    <Section title="Retries and rate limit" icon={<Gauge />} description={edition === "enterprise" ? "For the whole instance." : "For this install."}>
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="mail-rate">Rate limit</FieldLabel>
          <InputGroup className="sm:w-64">
            <InputGroupInput id="mail-rate" inputMode="numeric" defaultValue={120} className="tabular-nums" />
            <InputGroupAddon align="inline-end">
              <InputGroupText>emails a minute</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          <FieldDescription>Mail over the limit waits in the queue. Sign-in links go first.</FieldDescription>
        </Field>
        <div className="flex items-start gap-2 text-sm">
          <History className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="text-muted-foreground">
            A <span className="text-foreground">4xx</span> reply is retried {retrySchedule.length} times, after {retrySchedule.join(", ")}. A <span className="text-foreground">5xx</span> reply fails at once.
          </p>
        </div>
      </FieldGroup>
    </Section>
  );
}

// A time-ordered log, as on the page: a table only, with filters and bulk Retry for failed mail.
function DeliveryLog() {
  const { edition } = useNav();
  const rows = deliveries[edition];
  const [statuses, setStatuses] = useState<string[]>([]);
  const [kinds, setKinds] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState | null>(null);
  const shown = rows.filter((r) => (!statuses.length || statuses.includes(r.status)) && (!kinds.length || kinds.includes(r.kind)));
  const { selected, setSelected, clear } = useSelection(shown.map((r) => r.id));
  const picked = shown.filter((r) => selected.has(r.id));
  const retryable = picked.filter((r) => r.status === "failed");
  const statusCount = countBy(rows, (r) => r.status);
  const statusOpts: FilterOption[] = (["accepted", "deferred", "failed"] as const).map((k) => {
    const M = statusMeta[k].icon;
    return { value: k, label: statusMeta[k].label, icon: <M className={statusMeta[k].className} />, count: statusCount.get(k) ?? 0 };
  });
  const kindCount = countBy(rows, (r) => r.kind);
  const kindOpts: FilterOption[] = (Object.keys(kindMeta) as MailKind[]).map((k) => {
    const M = kindMeta[k].icon;
    return { value: k, label: kindMeta[k].label, icon: <M />, count: kindCount.get(k) ?? 0 };
  });
  const columns: Column<Delivery>[] = [
    { id: "time", header: "Time", sortValue: (r) => r.time, className: "align-top text-xs text-muted-foreground tabular-nums", cell: (r) => r.time },
    {
      id: "to",
      header: "Email",
      sortValue: (r) => r.to,
      className: "w-full max-w-0 align-top",
      cell: (r) => (
        <>
          <div className="truncate font-medium">{r.to}</div>
          <div className="truncate text-xs text-muted-foreground">{r.subject}</div>
        </>
      ),
    },
    {
      id: "kind",
      header: "Kind",
      hideBelow: "@2xl",
      sortValue: (r) => kindMeta[r.kind].label,
      className: "align-top",
      cell: (r) => {
        const K = kindMeta[r.kind].icon;
        return (
          <span className="flex items-center gap-1.5 text-xs">
            <K className="size-3.5 shrink-0 text-muted-foreground" /> {kindMeta[r.kind].label}
          </span>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      sortValue: (r) => ["failed", "deferred", "accepted"].indexOf(r.status),
      className: "align-top",
      cell: (r) => {
        const st = statusMeta[r.status];
        return (
          <>
            <span className={cn("flex items-center gap-1.5 text-xs font-medium", st.className)}>
              <st.icon className="size-3.5 shrink-0" /> {st.label}
            </span>
            {r.retry && <div className="mt-0.5 text-xs text-muted-foreground">{r.retry}</div>}
          </>
        );
      },
    },
    { id: "reply", header: "Server reply", hideBelow: "@4xl", className: "max-w-72 truncate align-top font-mono text-xs text-muted-foreground", cell: (r) => r.reply },
  ];

  return (
    <Section className="lg:col-span-2" title="Delivery log" icon={<ScrollText />} description="Every email from the last 7 days, with the server's reply.">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={statuses} onChange={setStatuses} />
        <MultiSelectFilter label="Kind" icon={Inbox} options={kindOpts} value={kinds} onChange={setKinds} />
        {(statuses.length > 0 || kinds.length > 0) && (
          <Button size="sm" variant="ghost" className="h-8" onClick={() => (setStatuses([]), setKinds([]))}>
            Reset
          </Button>
        )}
        <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
          {shown.length} of {rows.length}
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border">
        <DataTable label="Email delivery log" rows={shown} columns={columns} rowId={(r) => r.id} rowLabel={(r) => `${r.to}, ${r.time}`} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} empty="No email matches." />
      </div>
      <BulkBar count={picked.length} onClear={clear}>
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-full"
          disabled={!retryable.length}
          onClick={() => {
            toast.success(`Delivered ${retryable.length} ${retryable.length === 1 ? "email" : "emails"}`);
            clear();
          }}
        >
          <RefreshCw /> Retry{retryable.length < picked.length ? ` (${retryable.length})` : ""}
        </Button>
      </BulkBar>
    </Section>
  );
}

// ───────────────────────── template ─────────────────────────

type SampleId = "sign-in" | "alert" | "digest";

interface Sample {
  id: SampleId;
  tab: string;
  icon: typeof Bell;
  subject: string;
  to: string;
  heading: string;
  body: ReactNode;
  button: string;
  footer: string;
  unsubscribe: boolean;
  text: string;
}

function samples(edition: "personal" | "enterprise", host: string): Sample[] {
  const to = edition === "enterprise" ? currentUser.email : "you@example.dev";
  const signIn: Sample = {
    id: "sign-in",
    tab: "Sign-in link",
    icon: LogIn,
    subject: "Your corev sign-in link",
    to,
    heading: `Sign in to ${host}`,
    body: <>Use this link to sign in as {to}. It works once and expires in 15 minutes.</>,
    button: "Sign in",
    footer: `Someone asked to sign in to ${host} with this address. If it wasn't you, ignore this email.`,
    unsubscribe: false,
    text: `Sign in to ${host}\n\nUse this link to sign in as ${to}. It works once and expires in 15 minutes.\n\nhttps://${host}/auth/email/7f3c1e9a42d0\n\nOr enter this code: 482 913\n\nSomeone asked to sign in to ${host} with this address. If it wasn't you, ignore this email.`,
  };
  const alert: Sample = {
    id: "alert",
    tab: "Alert",
    icon: Bell,
    subject: "Critical finding in acme/payments#482",
    to,
    heading: "Critical finding in acme/payments#482",
    body: <>The review finished at 10:31 with 1 critical and 2 major findings. Nothing was posted to the pull request.</>,
    button: "Open review",
    footer: "You get this because you subscribed to critical findings in acme/payments.",
    unsubscribe: true,
    text: `Critical finding in acme/payments#482\n\n[critical] Webhook signature compared with ==\nsrc/webhooks/verify.ts:41 · Security agent\n\nThe review finished at 10:31 with 1 critical and 2 major findings. Nothing was posted to the pull request.\n\nOpen review: https://${host}/reviews/r_482\n\nYou get this because you subscribed to critical findings in acme/payments.\nUnsubscribe: https://${host}/alerts/unsubscribe/9c2e\nManage alerts: https://${host}/alerts`,
  };
  const digest: Sample = {
    id: "digest",
    tab: "Digest",
    icon: Newspaper,
    subject: "Weekly digest: 9 reviews, 17 findings",
    to,
    heading: "Your week in corev",
    body: <>9 reviews, 17 findings (2 critical), $3.84 in model costs.</>,
    button: "Open usage",
    footer: "You get this because weekly digests are on for this workspace.",
    unsubscribe: true,
    text: `Your week in corev\n\n9 reviews, 17 findings (2 critical), $3.84 in model costs.\n\nOpen usage: https://${host}/usage\n\nYou get this because weekly digests are on for this workspace.\nUnsubscribe: https://${host}/alerts/unsubscribe/4b7a`,
  };
  return edition === "enterprise" ? [signIn, alert] : [alert, digest];
}

// An email isn't themed by the app: mail clients pick light or dark from the
// reader's OS. So the previews use fixed surfaces, like the brand page does.
const surfaces = {
  light: { page: "bg-neutral-100 text-neutral-950", card: "bg-white ring-1 ring-neutral-200", muted: "text-neutral-600", rule: "border-neutral-200", chip: "bg-red-50 text-red-700", onAccent: "text-white", logo: ember.light },
  dark: { page: "bg-neutral-950 text-neutral-50", card: "bg-neutral-900 ring-1 ring-neutral-800", muted: "text-neutral-400", rule: "border-neutral-800", chip: "bg-red-950 text-red-300", onAccent: "text-neutral-950", logo: ember.dark },
} as const;

function MailPreview({ sample, mode, from }: { sample: Sample; mode: "light" | "dark"; from: string }) {
  const s = surfaces[mode];
  const accentId = useAccent();
  const accent = accents.find((a) => a.id === accentId)!;
  return (
    <figure className="min-w-0 space-y-2">
      <figcaption className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {mode === "light" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
        {mode === "light" ? "Light" : "Dark"}
      </figcaption>
      <div className={cn("overflow-hidden rounded-lg", s.page)}>
        <dl className={cn("grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 border-b px-4 py-2.5 text-xs", s.rule)}>
          <dt className={s.muted}>From</dt>
          <dd className="truncate">{from}</dd>
          <dt className={s.muted}>To</dt>
          <dd className="truncate">{sample.to}</dd>
          <dt className={s.muted}>Subject</dt>
          <dd className="truncate font-medium">{sample.subject}</dd>
        </dl>
        <div className="space-y-4 p-4 sm:p-6">
          <Lockup size={18} color={s.logo.ink} accent={s.logo.fork} />
          <div className={cn("space-y-3 rounded-lg p-4", s.card)}>
            <p className="text-base font-semibold">{sample.heading}</p>
            {sample.id === "alert" && (
              <div className="space-y-1">
                <span className={cn("inline-block rounded px-1.5 py-0.5 text-xs font-medium", s.chip)}>critical</span>
                <p className="text-sm font-medium">Webhook signature compared with ==</p>
                <p className={cn("font-mono text-xs", s.muted)}>src/webhooks/verify.ts:41 · Security agent</p>
              </div>
            )}
            <p className={cn("text-sm", s.muted)}>{sample.body}</p>
            <span className={cn("inline-flex h-9 items-center rounded-md px-4 text-sm font-medium", s.onAccent)} style={{ background: accent[mode] }}>
              {sample.button}
            </span>
            {sample.id === "sign-in" && (
              <p className={cn("text-xs", s.muted)}>
                Or enter this code: <span className="font-mono font-medium tracking-widest">482 913</span>
              </p>
            )}
          </div>
          <div className={cn("space-y-1 text-xs", s.muted)}>
            <p>{sample.footer}</p>
            {sample.unsubscribe && (
              <p>
                <span className="underline">Unsubscribe</span> · <span className="underline">Manage alerts</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </figure>
  );
}

function TemplateCard({ from }: { from: string }) {
  const { edition } = useNav();
  const host = serverUrl(edition).replace(/^https?:\/\//, "");
  const list = samples(edition, host);
  const accentId = useAccent();
  const accentName = accents.find((a) => a.id === accentId)!.name;

  return (
    <Section
      className="lg:col-span-2"
      title="Template"
      icon={<Palette />}
      description={`Every email uses one template: the corev logo, the ${accentName} accent, and a plain-text part. Mail clients pick light or dark from the reader's settings.`}
    >
      <Tabs defaultValue={list[0].id} className="gap-4">
        <TabsList>
          {list.map((x) => (
            <TabsTrigger key={x.id} value={x.id}>
              <x.icon /> {x.tab}
            </TabsTrigger>
          ))}
        </TabsList>
        {list.map((x) => (
          <TabsContent key={x.id} value={x.id} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <MailPreview sample={x} mode="light" from={from} />
              <MailPreview sample={x} mode="dark" from={from} />
            </div>
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              {x.unsubscribe ? <Bell className="mt-px size-3.5 shrink-0" /> : <ShieldCheck className="mt-px size-3.5 shrink-0" />}
              {x.unsubscribe ? "Alerts and digests carry an unsubscribe link and a List-Unsubscribe header." : "Sign-in links have no unsubscribe link: they only go out when someone asks for one."}
            </p>
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="outline" size="sm" className="group">
                  <FileText data-icon="inline-start" /> Plain-text part
                  <ChevronDown data-icon="inline-end" className="transition-transform group-data-[state=open]:rotate-180" />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <pre className="mt-2 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">{x.text}</pre>
              </CollapsibleContent>
            </Collapsible>
          </TabsContent>
        ))}
      </Tabs>
    </Section>
  );
}
