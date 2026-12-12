import { EMAIL_PRESETS, type EmailPreset, type SmtpSecurity } from "@shared/governance";
import type { InstanceEmailView } from "@shared/signin";
import { Check, ExternalLink, Info, Lock, LockOpen, Send, Server, ShieldCheck, Trash2, TriangleAlert, Zap } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { call, type Target } from "./api";

// The instance's SMTP sender: the same provider presets as workspace email (Integrations →
// Email). The password or key is write-only.

const presetOf = (id: string) => EMAIL_PRESETS.find((p) => p.id === id) ?? EMAIL_PRESETS[EMAIL_PRESETS.length - 1]!;

export function PresetIcon({ preset, className }: { preset: EmailPreset; className?: string }) {
  return <BrandIcon brand={preset.id === "custom" ? undefined : guessBrand(preset.name)} fallback={Server} className={className} />;
}

interface Form {
  preset: string;
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string;
  from: string;
  pass: string;
}

const formFor = (p: EmailPreset, from = ""): Form => ({ preset: p.id, host: p.hosts?.[0]?.host ?? p.host, port: p.port, security: p.security, user: p.user ?? "", from, pass: "" });
const formFrom = (s: InstanceEmailView): Form => ({ preset: presetOf(s.preset).id, host: s.host, port: s.port, security: s.security, user: s.user, from: s.from, pass: "" });

export function InstanceEmailForm({ target, settings, onSaved, compact }: { target: Target; settings: InstanceEmailView; onSaved: (s: InstanceEmailView) => void; compact?: boolean }) {
  const [form, setForm] = useState<Form>(() => (settings.configured ? formFrom(settings) : formFor(presetOf("resend"))));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"save" | "verify" | "test" | "remove" | null>(null);
  const [to, setTo] = useState("");
  const preset = presetOf(form.preset);
  const locked = preset.id !== "custom";
  const userFixed = locked && preset.user !== null;
  const readOnly = "bg-muted/50 text-muted-foreground";
  const set = (p: Partial<Form>) => (setForm((f) => ({ ...f, ...p })), setError(""));

  const run = async <T,>(what: typeof busy, fn: () => Promise<T>) => {
    setBusy(what);
    try {
      return await fn();
    } finally {
      setBusy(null);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run("save", async () => {
      try {
        const { pass, ...rest } = form;
        const s = await call<InstanceEmailView>(target, "/email", { method: "PUT", body: { ...rest, ...(pass ? { pass } : {}) } });
        set({ pass: "" });
        toast.success("Email settings saved", { description: `${preset.name} · ${s.host}:${s.port}. Test the connection next.` });
        onSaved(s);
      } catch (err) {
        setError((err as Error).message);
      }
    });
  };
  const verify = () =>
    run("verify", async () => {
      try {
        const r = await call<{ ok: boolean; secure?: boolean; error?: string }>(target, "/email/verify", { body: {} });
        if (r.ok) toast.success(`Connected to ${settings.host}:${settings.port}`, { description: `${r.secure ? "Encrypted" : "Not encrypted"} · nothing was sent` });
        else toast.error("Couldn't connect", { description: r.error });
      } catch (err) {
        toast.error("Couldn't connect", { description: (err as Error).message });
      }
    });
  const sendTest = () =>
    run("test", async () => {
      try {
        const r = await call<{ ok: boolean; error?: string }>(target, "/email/test", { body: to ? { to } : {} });
        if (r.ok) toast.success("Test email sent", { description: to || "to your address" });
        else toast.error("Couldn't send the test email", { description: r.error });
      } catch (err) {
        toast.error("Couldn't send the test email", { description: (err as Error).message });
      }
    });
  const remove = () =>
    run("remove", async () => {
      try {
        const s = await call<InstanceEmailView>(target, "/email", { method: "DELETE" });
        setForm(formFor(presetOf("resend")));
        toast.success("Email setup removed");
        onSaved(s);
      } catch (err) {
        toast.error("Couldn't remove the email setup", { description: (err as Error).message });
      }
    });

  const dirty = !settings.configured || !!form.pass || JSON.stringify({ ...formFrom(settings), pass: "" }) !== JSON.stringify({ ...form, pass: "" });

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={save}>
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor="ie-preset">Provider</FieldLabel>
            <Select value={form.preset} onValueChange={(v) => setForm(formFor(presetOf(v), form.from))}>
              <SelectTrigger id="ie-preset" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {EMAIL_PRESETS.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    <PresetIcon preset={p} /> {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {locked && (
              <FieldDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <Lock className="size-3.5" aria-hidden /> Host, port and TLS from the {preset.name} docs.
                </span>
                {preset.source && (
                  <a href={preset.source} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 underline underline-offset-2">
                    Source <ExternalLink className="size-3" aria-hidden />
                  </a>
                )}
                <Button type="button" variant="link" size="xs" className="h-auto px-0" onClick={() => set({ preset: "custom" })}>
                  <LockOpen data-icon="inline-start" /> Edit as custom SMTP
                </Button>
              </FieldDescription>
            )}
          </Field>

          {preset.hosts && (
            <Field>
              <FieldLabel htmlFor="ie-region">Region</FieldLabel>
              <Select value={preset.hosts.find((h) => h.host === form.host)?.id} onValueChange={(v) => set({ host: preset.hosts!.find((h) => h.id === v)!.host })}>
                <SelectTrigger id="ie-region" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {preset.hosts.map((h) => (
                    <SelectItem key={h.id} value={h.id}>
                      {h.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}

          <div className={cn("grid gap-4", compact ? "grid-cols-[1fr_5.5rem]" : "sm:grid-cols-[1fr_6rem_10rem]")}>
            <Field>
              <FieldLabel htmlFor="ie-host">Host</FieldLabel>
              <Input id="ie-host" required spellCheck={false} readOnly={locked} className={cn("font-mono text-xs", locked && readOnly)} placeholder="smtp.example.com" value={form.host} onChange={(e) => set({ host: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="ie-port">Port</FieldLabel>
              <Input id="ie-port" type="number" min={1} max={65535} required readOnly={locked} className={cn("tabular-nums", locked && readOnly)} value={form.port} onChange={(e) => set({ port: Number(e.target.value) })} />
            </Field>
            <Field className={compact ? "col-span-2" : undefined}>
              <FieldLabel htmlFor="ie-tls">TLS</FieldLabel>
              <Select disabled={locked} value={form.security} onValueChange={(v) => set({ security: v as SmtpSecurity, port: v === "tls" ? 465 : v === "starttls" ? 587 : 25 })}>
                <SelectTrigger id="ie-tls" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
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
            </Field>
          </div>
          {form.security === "none" && (
            <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400">
              <TriangleAlert className="size-4 shrink-0" aria-hidden /> Mail and the password go over the network in plain text. Only for a relay on this machine or network.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="ie-user">{preset.userLabel ?? "Username"}</FieldLabel>
              <Input id="ie-user" autoComplete="off" spellCheck={false} readOnly={userFixed} className={cn("font-mono text-xs", userFixed && readOnly)} placeholder={preset.userPlaceholder ?? "Empty if there's no sign-in"} value={form.user} onChange={(e) => set({ user: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="ie-pass">{preset.secretLabel}</FieldLabel>
              <Input id="ie-pass" type="password" autoComplete="new-password" placeholder={settings.has_pass ? "Stored · leave empty to keep" : "Paste it here"} value={form.pass} onChange={(e) => set({ pass: e.target.value })} />
            </Field>
          </div>
          <FieldDescription className="-mt-2">{preset.secretHint} Stored encrypted; corev never shows it again.</FieldDescription>

          <Field>
            <FieldLabel htmlFor="ie-from">From</FieldLabel>
            <Input id="ie-from" required autoComplete="off" placeholder="corev <signin@example.com>" value={form.from} onChange={(e) => set({ from: e.target.value })} />
            <FieldDescription>Sign-in links, codes and invites come from this address.</FieldDescription>
          </Field>
          {preset.note && (
            <Alert>
              <Info />
              <AlertDescription>{preset.note}</AlertDescription>
            </Alert>
          )}
          {error && <FieldError>{error}</FieldError>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy !== null || !dirty}>
              {busy === "save" ? <Spinner /> : <Check />} Save
            </Button>
            <Button type="button" variant="outline" disabled={busy !== null || !settings.configured || dirty} onClick={verify}>
              {busy === "verify" ? <Spinner /> : <Zap />} Test connection
            </Button>
            {settings.configured && !compact && (
              <Button type="button" variant="ghost" className="sm:ml-auto" disabled={busy !== null} onClick={remove}>
                {busy === "remove" ? <Spinner /> : <Trash2 />} Remove
              </Button>
            )}
          </div>
        </FieldGroup>
      </form>

      {settings.configured && (
        <div className="flex flex-col gap-2 border-t pt-4">
          <FieldLabel htmlFor="ie-to">Send a test email</FieldLabel>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input id="ie-to" type="email" placeholder={compact ? "you@example.com" : "Empty sends it to you"} value={to} onChange={(e) => setTo(e.target.value)} />
            <Button type="button" variant="outline" disabled={busy !== null || dirty || (compact && !to.includes("@"))} onClick={sendTest}>
              {busy === "test" ? <Spinner /> : <Send />} Send test
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
