import { type AlertDelivery, EMAIL_PRESETS, type EmailPreset, type EmailSettings, type EmailWrite, type SenderCheck, type SmtpSecurity } from "@shared/governance";
import { Link, useParams } from "@tanstack/react-router";
import { AtSign, Check, CircleCheck, CircleX, Copy, ExternalLink, Globe, Info, KeyRound, Lock, LockOpen, Mail, Plug, RefreshCw, ScrollText, Send, Server, ShieldCheck, Trash2, TriangleAlert, Zap } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, useBulk, useSelection } from "@/components/data/use-collection";
import { BulkBar } from "@/components/data/view-toggle";
import { Code, PageHeader } from "@/components/kit";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";

// Integrations → Email: the workspace's SMTP sender, used for alert emails.
// Presets fill in each provider's documented host, port, TLS mode and username;
// the password or API key is write-only.

const SECURITY_LABEL: Record<SmtpSecurity, string> = { starttls: "STARTTLS", tls: "TLS (implicit)", none: "None" };
const presetOf = (id: string) => EMAIL_PRESETS.find((p) => p.id === id) ?? EMAIL_PRESETS[EMAIL_PRESETS.length - 1];
const domainOf = (from: string) => from.match(/@([^>\s]+)/)?.[1] ?? "";

function PresetIcon({ preset, className }: { preset: EmailPreset; className?: string }) {
  return <BrandIcon brand={preset.id === "custom" ? undefined : guessBrand(preset.name)} fallback={Server} className={className} />;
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

function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Copy ${label}`}
          onClick={() =>
            navigator.clipboard.writeText(text).then(
              () => toast.success("Copied", { description: label }),
              () => toast.error("Couldn't copy"),
            )
          }
        >
          <Copy />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Copy</TooltipContent>
    </Tooltip>
  );
}

interface Form {
  preset: string;
  hostId?: string;
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string;
  from: string;
  pass: string;
}

function formFor(p: EmailPreset, keep?: Partial<Form>): Form {
  const h = p.hosts?.[0];
  return { preset: p.id, hostId: h?.id, host: h?.host ?? p.host, port: p.port, security: p.security, user: p.user ?? "", from: keep?.from ?? "", pass: "" };
}

function formFrom(s: EmailSettings): Form {
  const p = presetOf(s.preset);
  return { preset: p.id, hostId: p.hosts?.find((h) => h.host === s.host)?.id, host: s.host, port: s.port, security: s.security, user: s.user, from: s.from, pass: "" };
}

export default function Page() {
  const ws = useParams({ from: "/w/$ws" }).ws;
  const settings = useWsQuery<EmailSettings>(ws, "/email", { key: ["email"] });
  const [form, setForm] = useState<Form | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null | undefined>(undefined);
  // Fill the form from the server once, and again after each save.
  if (settings.data && loadedAt !== settings.data.updated_at) {
    setLoadedAt(settings.data.updated_at);
    setForm(settings.data.configured ? formFrom(settings.data) : formFor(presetOf("resend")));
  }

  const s = settings.data;
  const saved = s?.configured ? presetOf(s.preset) : null;
  return (
    <>
      <PageHeader
        title="Email"
        description="Alert emails from this workspace go through an SMTP server. Every provider below sends over SMTP: pick one and paste its key."
        actions={
          saved ? (
            <Badge variant="outline" className="h-7 gap-1.5 px-2.5">
              <CircleCheck className="text-emerald-600 dark:text-emerald-400" />
              Sending through <PresetIcon preset={saved} /> {saved.name}
            </Badge>
          ) : s ? (
            <Badge variant="outline" className="h-7 gap-1.5 px-2.5 text-muted-foreground">
              <Plug /> Not set up
            </Badge>
          ) : null
        }
      />

      {settings.error ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>
            Couldn't load the email settings: {settings.error.message}{" "}
            <Button variant="link" size="xs" className="h-auto px-0" onClick={() => settings.refetch()}>
              <RefreshCw data-icon="inline-start" /> Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : !s || !form ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-48 rounded-xl lg:col-span-2" />
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <ProviderCard value={form.preset} onPick={(id) => setForm(formFor(presetOf(id), form))} />
          <ConnectionCard ws={ws} form={form} setForm={setForm} settings={s} />
          <div className="flex min-w-0 flex-col gap-4">
            <SenderCard ws={ws} from={form.from} preset={form.preset} />
            <TestCard ws={ws} settings={s} />
          </div>
          <DeliveryLog ws={ws} />
        </div>
      )}
    </>
  );
}

function ProviderCard({ value, onPick }: { value: string; onPick: (id: string) => void }) {
  return (
    <Section className="lg:col-span-2" title="Provider" icon={<Plug />} description="A preset fills in the SMTP host, port, TLS mode and username from the provider's docs. You paste the key or password.">
      <RadioGroup value={value} onValueChange={onPick} aria-label="Email provider" className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:grid-cols-3 xl:grid-cols-4">
        {EMAIL_PRESETS.map((p) => (
          <FieldLabel key={p.id} htmlFor={`preset-${p.id}`} className="min-w-0">
            <Field orientation="horizontal" className="min-w-0 gap-2.5">
              <PresetIcon preset={p} className="size-5" />
              <FieldContent className="min-w-0">
                <FieldTitle className="block truncate">{p.name}</FieldTitle>
                <FieldDescription className="truncate font-mono text-xs">{p.id === "custom" ? "Any server" : p.host}</FieldDescription>
              </FieldContent>
              <RadioGroupItem value={p.id} id={`preset-${p.id}`} />
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
    </Section>
  );
}

function ConnectionCard({ ws, form, setForm, settings }: { ws: string; form: Form; setForm: (f: Form) => void; settings: EmailSettings }) {
  const preset = presetOf(form.preset);
  const locked = preset.id !== "custom";
  const userFixed = locked && preset.user !== null;
  const readOnly = "bg-muted/50 text-muted-foreground";
  const [error, setError] = useState("");
  const keepPass = settings.has_pass && !form.pass;
  const set = (patch: Partial<Form>) => (setForm({ ...form, ...patch }), setError(""));

  const save = useWsMutation(ws, (w: EmailWrite) => api<EmailSettings>(wsPath(ws, "/email"), { method: "PUT", body: w }), {
    invalidate: [["email"]],
    silentError: true,
    onSuccess: (r) => toast.success("Email settings saved", { description: `${preset.name} · ${r.host}:${r.port}. Test the connection next.` }),
    onError: (e) => setError(e.message),
  });
  const clearPass = useWsMutation(ws, () => api<EmailSettings>(wsPath(ws, "/email"), { method: "PUT", body: { ...toWrite(form), pass: null } }), {
    invalidate: [["email"]],
    success: `${preset.secretLabel} removed`,
  });
  const verify = useWsMutation(ws, () => api<{ ok: boolean; secure?: boolean; auth?: string[]; error?: string }>(wsPath(ws, "/email/verify"), { body: {} }), {
    onSuccess: (r) =>
      r.ok
        ? toast.success(`Connected to ${settings.host}:${settings.port}`, { description: [r.secure ? "Encrypted" : "Not encrypted", settings.user ? `signed in as ${settings.user}` : "no sign-in", "nothing was sent"].join(" · ") })
        : toast.error("Couldn't connect", { description: r.error }),
  });
  const [removing, setRemoving] = useState(false);
  const remove = useWsMutation(ws, () => api<EmailSettings>(wsPath(ws, "/email"), { method: "DELETE" }), {
    invalidate: [["email"]],
    success: "Email setup removed",
  });
  const dirty = !settings.configured || JSON.stringify(toWrite(form)) !== JSON.stringify(toWrite(formFrom(settings))) || !!form.pass;

  return (
    <Section
      title="Connection"
      icon={<KeyRound />}
      description={
        <span className="flex flex-wrap items-center gap-1.5">
          <PresetIcon preset={preset} /> {preset.name}
          {settings.configured && settings.updated_at && <span>· saved {ago(settings.updated_at)}</span>}
        </span>
      }
      footer={
        <>
          <Button variant="outline" size="sm" disabled={!settings.configured || dirty || verify.isPending} onClick={() => verify.mutate()}>
            {verify.isPending ? <Spinner data-icon="inline-start" /> : <Zap data-icon="inline-start" />} Test connection
          </Button>
          {settings.configured && (
            <Button variant="ghost" size="sm" disabled={remove.isPending} onClick={() => setRemoving(true)}>
              {remove.isPending ? <Spinner data-icon="inline-start" /> : <Trash2 data-icon="inline-start" />} Remove
            </Button>
          )}
          <Need ws={ws} perm="integrations.manage">
            <Button size="sm" className="ml-auto" type="submit" form="email-form" disabled={save.isPending || !dirty}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} Save
            </Button>
          </Need>
        </>
      }
    >
      <form
        id="email-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ ...toWrite(form), ...(form.pass ? { pass: form.pass } : {}) });
          set({ pass: "" });
        }}
      >
        <FieldGroup className="gap-4">
          {locked && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Lock className="size-3.5 shrink-0" aria-hidden /> From the {preset.name} docs.
                {preset.source && (
                  <a href={preset.source} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 underline underline-offset-2">
                    Source <ExternalLink className="size-3" aria-hidden />
                  </a>
                )}
              </span>
              <Button type="button" variant="link" size="xs" className="h-auto px-0" onClick={() => set({ preset: "custom" })}>
                <LockOpen data-icon="inline-start" /> Edit as custom SMTP
              </Button>
            </div>
          )}

          {preset.hosts && (
            <Field>
              <FieldLabel htmlFor="mail-region">Region or service</FieldLabel>
              <Select value={form.hostId} onValueChange={(v) => set({ hostId: v, host: preset.hosts?.find((h) => h.id === v)?.host ?? form.host })}>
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
              <Input id="mail-host" required spellCheck={false} className={cn("font-mono text-xs", locked && readOnly)} readOnly={locked} placeholder="smtp.example.com" value={form.host} onChange={(e) => set({ host: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="mail-port">Port</FieldLabel>
              <Input id="mail-port" type="number" min={1} max={65535} required className={cn("tabular-nums", locked && readOnly)} readOnly={locked} value={form.port} onChange={(e) => set({ port: Number(e.target.value) })} />
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="mail-tls">TLS</FieldLabel>
            {locked ? (
              <Input id="mail-tls" readOnly className={cn("sm:w-48", readOnly)} value={SECURITY_LABEL[form.security]} />
            ) : (
              <Select value={form.security} onValueChange={(v) => set({ security: v as SmtpSecurity, port: v === "tls" ? 465 : v === "starttls" ? 587 : 25 })}>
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
            {form.security === "none" && (
              <FieldDescription className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                <TriangleAlert className="size-4 shrink-0" aria-hidden /> Mail and the password go over the network in plain text. Only for a relay on this machine or network.
              </FieldDescription>
            )}
          </Field>

          <Field>
            <FieldLabel htmlFor="mail-user">{preset.userLabel ?? "Username"}</FieldLabel>
            <Input id="mail-user" autoComplete="off" spellCheck={false} className={cn("font-mono text-xs", userFixed && readOnly)} readOnly={userFixed} placeholder={preset.userPlaceholder ?? "Empty if there's no sign-in"} value={form.user} onChange={(e) => set({ user: e.target.value })} />
          </Field>

          <Field>
            <FieldLabel htmlFor="mail-secret">{preset.secretLabel}</FieldLabel>
            <div className="flex gap-2">
              <Input id="mail-secret" type="password" autoComplete="new-password" placeholder={keepPass ? "Stored · leave empty to keep" : `Paste the ${preset.secretLabel.toLowerCase()}`} value={form.pass} onChange={(e) => set({ pass: e.target.value })} />
              {settings.has_pass && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button type="button" variant="outline" size="icon" aria-label={`Remove the stored ${preset.secretLabel.toLowerCase()}`} disabled={clearPass.isPending} onClick={() => clearPass.mutate()}>
                      {clearPass.isPending ? <Spinner /> : <Trash2 />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Remove the stored value</TooltipContent>
                </Tooltip>
              )}
            </div>
            <FieldDescription>{preset.secretHint} Stored encrypted; corev never shows it again.</FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="mail-from">From</FieldLabel>
            <Input id="mail-from" required autoComplete="off" placeholder="corev <alerts@example.com>" value={form.from} onChange={(e) => set({ from: e.target.value })} />
            <FieldDescription>An address on a domain the provider is allowed to send for.</FieldDescription>
          </Field>

          {preset.note && (
            <Alert>
              <Info />
              <AlertDescription>{preset.note}</AlertDescription>
            </Alert>
          )}
          {error && <FieldError>{error}</FieldError>}
        </FieldGroup>
      </form>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the email setup?</AlertDialogTitle>
            <AlertDialogDescription>The stored {preset.secretLabel.toLowerCase()} is erased. Email alert channels stay, but nothing is sent until email is set up again.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              <Trash2 data-icon="inline-start" /> Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}

function toWrite(f: Form): EmailWrite {
  return { preset: f.preset, host: f.host.trim(), port: f.port, security: f.security, user: f.user.trim(), from: f.from.trim() };
}

function CheckRow({ name, check, summary, children }: { name: string; check: { found: boolean; problem: string }; summary: ReactNode; children?: ReactNode }) {
  const ok = check.found && !check.problem;
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        {ok ? <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : check.found ? <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" /> : <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="text-sm font-medium">{name}</div>
          <div className="text-xs break-words text-muted-foreground">{summary}</div>
        </div>
        <Badge variant={ok ? "outline" : check.found ? "secondary" : "destructive"} className="shrink-0">
          {ok ? "Found" : check.found ? "Check" : "Missing"}
        </Badge>
      </div>
      {children && <div className="pl-7">{children}</div>}
    </li>
  );
}

function SenderCard({ ws, from, preset }: { ws: string; from: string; preset: string }) {
  const domain = domainOf(from);
  const p = presetOf(preset);
  const [selector, setSelector] = useState("");
  const check = useWsMutation(ws, () => api<SenderCheck>(wsPath(ws, "/email/sender-check"), { body: { from, preset, ...(selector.trim() ? { selector: selector.trim() } : {}) } }), { silentError: true });
  const r = check.data && check.data.domain === domain ? check.data : null;
  return (
    <Section
      title="Sender check"
      icon={<AtSign />}
      description={domain ? <>Whether <Code>{domain}</Code> lets {p.id === "custom" ? "this server" : p.name} send for it: SPF, DKIM and DMARC.</> : "Enter a From address to check its domain."}
      action={
        <Button variant="outline" size="sm" disabled={!domain || check.isPending} onClick={() => check.mutate()}>
          {check.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} {r ? "Check again" : "Check DNS"}
        </Button>
      }
      footer={r && <p role="status" className="text-xs text-muted-foreground">Checked {ago(r.checked_at)}. DNS changes can take an hour to show.</p>}
    >
      <Field className="mb-4">
        <FieldLabel htmlFor="dkim-selector">DKIM selector</FieldLabel>
        <Input id="dkim-selector" className="font-mono text-xs sm:w-56" placeholder={p.dkim ?? "From your provider's DNS page"} value={selector} onChange={(e) => setSelector(e.target.value)} />
        <FieldDescription>{p.dkim ? `${p.name} uses “${p.dkim}”; change it if your account shows another.` : "The part before ._domainkey in the record your provider gave you."}</FieldDescription>
      </Field>
      {check.error ? (
        <p role="alert" className="text-sm text-destructive">
          {check.error.message}
        </p>
      ) : !r ? (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-px size-3.5 shrink-0" aria-hidden /> Looks up the records in public DNS. Nothing is sent.
        </p>
      ) : (
        <ul className="divide-y">
          <CheckRow name="SPF" check={r.spf} summary={r.spf.problem || <>Found on <span className="font-mono">{r.spf.name}</span></>}>
            {r.spf.records.map((x) => (
              <p key={x} className="font-mono text-xs break-all text-muted-foreground">{x}</p>
            ))}
            {!r.spf.found && p.spf && <Record type="TXT" name={p.spf.at ? `${p.spf.at}.${domain}` : domain} value={`v=spf1 include:${p.spf.include} ~all`} />}
          </CheckRow>
          <CheckRow name="DKIM" check={r.dkim} summary={r.dkim.problem || <>Found on <span className="font-mono">{r.dkim.name}</span></>}>
            {r.dkim.records.map((x) => (
              <p key={x} className="font-mono text-xs break-all text-muted-foreground">{x.length > 120 ? `${x.slice(0, 117)}…` : x}</p>
            ))}
          </CheckRow>
          <CheckRow name="DMARC" check={r.dmarc} summary={r.dmarc.problem || <>Found on <span className="font-mono">{r.dmarc.name}</span>{r.dmarc.policy && <>, policy {r.dmarc.policy}</>}</>}>
            {r.dmarc.records.map((x) => (
              <p key={x} className="font-mono text-xs break-all text-muted-foreground">{x}</p>
            ))}
            {!r.dmarc.found && <Record type="TXT" name={`_dmarc.${domain}`} value={`v=DMARC1; p=none; rua=mailto:dmarc@${domain}`} />}
          </CheckRow>
        </ul>
      )}
    </Section>
  );
}

function Record({ type, name, value }: { type: string; name: string; value: string }) {
  return (
    <div className="space-y-1.5 rounded-lg border bg-background p-2.5">
      <p className="text-xs text-muted-foreground">Add at your DNS host:</p>
      <div className="flex items-start gap-2">
        <Badge variant="outline" className="shrink-0 font-mono">
          {type}
        </Badge>
        <span className="min-w-0 flex-1 font-mono text-xs break-all">{name}</span>
        <CopyButton text={name} label={`${type} name`} />
      </div>
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 font-mono text-xs break-all text-muted-foreground">{value}</span>
        <CopyButton text={value} label={`${type} value`} />
      </div>
    </div>
  );
}

function TestCard({ ws, settings }: { ws: string; settings: EmailSettings }) {
  const [to, setTo] = useState("");
  const test = useWsMutation(ws, (addr: string) => api<{ ok: boolean; response?: string; error?: string }>(wsPath(ws, "/email/test"), { body: { to: addr } }), {
    invalidate: [["email", "log"]],
    silentError: true,
    onSuccess: (r, addr) => (r.ok ? toast.success(`Test email accepted for ${addr}`, { description: r.response }) : toast.error("The server refused the test email", { description: r.error })),
  });
  const last = test.data;
  return (
    <Section title="Send a test email" icon={<Send />} description={settings.configured ? `From ${settings.from}, through ${settings.host}.` : "Save the connection first."}>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          test.mutate(to.trim());
        }}
      >
        <Input aria-label="Send the test to" type="email" required placeholder="you@example.com" value={to} onChange={(e) => setTo(e.target.value)} disabled={!settings.configured} />
        <Button type="submit" variant="outline" className="shrink-0" disabled={!settings.configured || test.isPending}>
          {test.isPending ? <Spinner data-icon="inline-start" /> : <Send data-icon="inline-start" />} Send test email
        </Button>
      </form>
      <p role="status" className="mt-3 flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground">
        {test.error ? (
          <>
            <CircleX className="mt-px size-3.5 shrink-0 text-destructive" aria-hidden />
            <span className="min-w-0 break-words text-destructive">{test.error.message}</span>
          </>
        ) : last ? (
          last.ok ? (
            <>
              <CircleCheck className="mt-px size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
              <span className="min-w-0 break-all">
                Accepted: <span className="font-mono">{last.response}</span>
              </span>
            </>
          ) : (
            <>
              <CircleX className="mt-px size-3.5 shrink-0 text-destructive" aria-hidden />
              <span className="min-w-0 break-words">{last.error}</span>
            </>
          )
        ) : (
          <>
            <Info className="mt-px size-3.5 shrink-0" aria-hidden /> The server's reply shows here and in the delivery log.
          </>
        )}
      </p>
    </Section>
  );
}

type LogStatus = AlertDelivery["status"];
const logStatus: Record<LogStatus, { label: string; icon: typeof CircleCheck; tone: string }> = {
  sent: { label: "Accepted", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" },
  retrying: { label: "Retrying", icon: RefreshCw, tone: "text-amber-600 dark:text-amber-400" },
  failed: { label: "Failed", icon: CircleX, tone: "text-destructive" },
};
const whatOf = (d: AlertDelivery) => (d.event_type === "test" ? "Test email" : d.event_type);

function LogBadge({ status }: { status: LogStatus }) {
  if (status === "sent")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        <CircleCheck /> Accepted
      </Badge>
    );
  if (status === "retrying")
    return (
      <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
        <RefreshCw /> Retrying
      </Badge>
    );
  return (
    <Badge variant="destructive">
      <CircleX /> Failed
    </Badge>
  );
}

// A time-ordered log: a table only (cards would repeat the same three fields with less room for the reply).
function DeliveryLog({ ws }: { ws: string }) {
  const log = useWsQuery<AlertDelivery[]>(ws, "/email/log", { key: ["email", "log"] });
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [whats, setWhats] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState | null>({ id: "at", dir: "desc" });
  const rows = log.data ?? [];
  const shown = rows.filter((d) => (!statuses.length || statuses.includes(d.status)) && (!whats.length || whats.includes(whatOf(d))));
  const { selected, setSelected, clear } = useSelection(shown.map((d) => d.id));
  const picked = shown.filter((d) => selected.has(d.id));
  // Test sends aren't queued, so only alert emails that failed can be sent again.
  const retryable = picked.filter((d) => d.status === "failed" && d.event_type !== "test");
  const statusCount = countBy(rows, (d) => d.status);
  const statusOpts: FilterOption[] = (Object.keys(logStatus) as LogStatus[]).map((k) => {
    const M = logStatus[k].icon;
    return { value: k, label: logStatus[k].label, icon: <M className={logStatus[k].tone} />, count: statusCount.get(k) ?? 0 };
  });
  const whatOpts: FilterOption[] = [...countBy(rows, whatOf)].map(([w, n]) => ({ value: w, label: w, icon: w === "Test email" ? <Send /> : <Mail />, count: n }));
  const retryAll = () =>
    void bulk
      .run(
        retryable,
        async (d) => {
          const r = await api<{ status: string; last_error?: string | null }>(wsPath(ws, `/alerts/log/${encodeURIComponent(d.delivery_id)}/retry`), { body: {} });
          if (r.status !== "sent") throw new Error(r.last_error ?? "still failing");
        },
        { done: (n) => `Delivered ${countOf(n, "email")}`, invalidate: [["email", "log"]], name: whatOf },
      )
      .then(clear);

  const columns: Column<AlertDelivery>[] = [
    { id: "at", header: "When", sortValue: (d) => new Date(d.at).getTime(), className: "text-xs whitespace-nowrap text-muted-foreground", cell: (d) => ago(d.at) },
    { id: "what", header: "What", sortValue: whatOf, className: "text-sm", cell: whatOf },
    { id: "status", header: "Status", sortValue: (d) => ["failed", "retrying", "sent"].indexOf(d.status), cell: (d) => <LogBadge status={d.status} /> },
    { id: "attempts", header: "Tries", hideBelow: "@2xl", align: "right", sortValue: (d) => d.attempts, className: "text-muted-foreground tabular-nums", cell: (d) => d.attempts },
    { id: "reply", header: "Server reply", hideBelow: "@3xl", className: "w-full max-w-0 truncate font-mono text-xs text-muted-foreground", cell: (d) => (d.status === "sent" ? d.response : d.last_error) },
  ];

  return (
    <Section
      className="lg:col-span-2"
      title="Delivery log"
      icon={<ScrollText />}
      description="Test emails and alert emails, newest first, with the server's reply."
      action={
        <Button variant="outline" size="sm" asChild>
          <Link to="/w/$ws/alerts" params={{ ws }}>
            Alert settings
          </Link>
        </Button>
      }
    >
      {log.error ? (
        <p className="text-sm text-destructive">Couldn't load the log: {log.error.message}</p>
      ) : !log.data ? (
        <Skeleton className="h-24" />
      ) : log.data.length === 0 ? (
        <Empty className="p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ScrollText />
            </EmptyMedia>
            <EmptyTitle>No email sent yet</EmptyTitle>
            <EmptyDescription>Send a test email to see the server's reply here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={statuses} onChange={setStatuses} />
            <MultiSelectFilter label="What" icon={Mail} options={whatOpts} value={whats} onChange={setWhats} />
            {(statuses.length > 0 || whats.length > 0) && (
              <Button size="sm" variant="ghost" className="h-8" onClick={() => (setStatuses([]), setWhats([]))}>
                Reset
              </Button>
            )}
            <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
              {shown.length} of {rows.length}
            </span>
          </div>
          <div className="overflow-hidden rounded-lg border">
            <DataTable
              label="Email delivery log"
              rows={shown}
              columns={columns}
              rowId={(d) => d.id}
              rowLabel={(d) => `${whatOf(d)}, ${ago(d.at)}`}
              selected={can("integrations.manage") ? selected : undefined}
              onSelectedChange={setSelected}
              sort={sort}
              onSortChange={setSort}
              empty="No email matches."
            />
          </div>
          <BulkBar count={picked.length} onClear={clear}>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!retryable.length || bulk.pending} onClick={retryAll}>
              {bulk.pending ? <Spinner /> : <RefreshCw />} Retry{retryable.length < picked.length ? ` (${retryable.length})` : ""}
            </Button>
          </BulkBar>
        </div>
      )}
    </Section>
  );
}
