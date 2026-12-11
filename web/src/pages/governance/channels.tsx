import type { AlertChannelItem, AlertChannelType, AlertChannelWrite, EmailSettings } from "@shared/governance";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, Copy, Eye, EyeOff, KeyRound, Mail, Plus, RefreshCw, TriangleAlert, Webhook } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Code } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api, useWsMutation, wsPath } from "@/lib/client";
import { TYPE_LABEL } from "./hooks";
import { Tip } from "./lib";

// Alert channels: the add/edit dialog and icons, shared by Alerts and Integrations.

const TYPE_ORDER: AlertChannelType[] = ["webhook", "email", "slack", "teams", "discord", "googlechat", "mattermost"];
const URL_HELP: Partial<Record<AlertChannelType, string>> = {
  slack: "An incoming webhook URL (hooks.slack.com/services/…). Create one in a Slack app under Incoming Webhooks.",
  teams: "A Workflows URL from “Post to a channel when a webhook request is received”.",
  discord: "Channel settings → Integrations → Webhooks → Copy webhook URL.",
  googlechat: "Space → Apps & integrations → Webhooks → Add webhook.",
  mattermost: "Integrations → Incoming webhooks → Add incoming webhook.",
  webhook: "corev POSTs signed JSON here. Use https unless the receiver is on this machine or your network.",
};
export function ChannelIcon({ type, tone = "color", className }: { type: AlertChannelType; tone?: "color" | "mono"; className?: string }) {
  if (type === "email") return <Mail className={className ?? "size-4"} aria-hidden />;
  if (type === "webhook") return <Webhook className={className ?? "size-4"} aria-hidden />;
  return <BrandIcon brand={guessBrand(type === "teams" ? "microsoft teams" : type)} tone={tone} fallback={Webhook} className={className} />;
}

export function ChannelTile({ type }: { type: AlertChannelType }) {
  return (
    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
      <ChannelIcon type={type} className="size-5" />
    </span>
  );
}

/** A random signing key, shown once when a webhook is created or its key rotated. */
function newSecret() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return `whsec_${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

function copy(text: string, what: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`Copied the ${what}`),
    () => toast.error(`Couldn't copy the ${what}`),
  );
}

// ───────────────────────── channel dialog ─────────────────────────

interface ChannelForm {
  type: AlertChannelType;
  name: string;
  url: string;
  to: string;
  cc: string;
  secret: string;
  headers: string;
  extra: Record<string, string>;
}

const EXTRA_FIELDS: Partial<Record<AlertChannelType, { key: string; label: string; placeholder: string }[]>> = {
  discord: [
    { key: "username", label: "Post as", placeholder: "corev" },
    { key: "thread_id", label: "Thread ID", placeholder: "Optional" },
  ],
  googlechat: [{ key: "thread_key", label: "Thread key", placeholder: "corev-alerts" }],
  mattermost: [
    { key: "channel", label: "Channel override", placeholder: "town-square" },
    { key: "username", label: "Post as", placeholder: "corev" },
  ],
};

function parseHeaders(text: string): Record<string, string> | string {
  const out: Record<string, string> = {};
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(":");
    if (at < 1) return `line ${i + 1}: write headers as Name: value`;
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

export function ChannelDialog({ ws, open, onOpenChange, editing, email, type: initialType = "webhook" }: { ws: string; open: boolean; onOpenChange: (o: boolean) => void; editing: AlertChannelItem | null; email?: EmailSettings; type?: AlertChannelType }) {
  const blank = (): ChannelForm => ({ type: initialType, name: "", url: "", to: "", cc: "", secret: newSecret(), headers: "", extra: {} });
  const fromItem = (c: AlertChannelItem): ChannelForm => ({
    type: c.type,
    name: c.name,
    url: "",
    to: ((c.config.to as string[] | undefined) ?? []).join(", "),
    cc: ((c.config.cc as string[] | undefined) ?? []).join(", "),
    secret: "",
    headers: "",
    extra: Object.fromEntries((EXTRA_FIELDS[c.type] ?? []).map((f) => [f.key, String(c.config[f.key] ?? "")])),
  });
  const [form, setForm] = useState<ChannelForm>(blank);
  const [shown, setShown] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const key = editing?.id ?? `new:${initialType}`;
  if (open && shown !== key) {
    setShown(key);
    setForm(editing ? fromItem(editing) : blank());
    setError("");
    setShowSecret(false);
  }
  if (!open && shown !== null) setShown(null);

  const set = (patch: Partial<ChannelForm>) => (setForm((f) => ({ ...f, ...patch })), setError(""));
  const save = useWsMutation(ws, (w: AlertChannelWrite) => (editing ? api<AlertChannelItem>(wsPath(ws, `/alerts/channels/${editing.id}`), { method: "PUT", body: w }) : api<AlertChannelItem>(wsPath(ws, "/alerts/channels"), { body: w })), {
    invalidate: [["alerts"]],
    silentError: true,
    onSuccess: (c) => {
      toast.success(editing ? `Saved ${c.name}` : `Added ${c.name}`, { description: editing ? undefined : "Send a test to check it, then subscribe it to events." });
      onOpenChange(false);
    },
    onError: (e) => setError(e.message),
  });

  const submit = () => {
    const t = form.type;
    const config: Record<string, unknown> = {};
    if (t === "email") {
      config.to = form.to;
      config.cc = form.cc;
    } else {
      if (form.url.trim()) config.url = form.url.trim();
      else if (!editing) return setError("Enter the URL");
      for (const f of EXTRA_FIELDS[t] ?? []) {
        const v = form.extra[f.key]?.trim();
        if (v) config[f.key] = v;
      }
    }
    if (t === "webhook") {
      if (form.secret) config.secret = form.secret;
      if (form.headers.trim()) {
        const h = parseHeaders(form.headers);
        if (typeof h === "string") return setError(`Headers, ${h}`);
        config.headers = h;
      }
    }
    save.mutate({ ...(editing ? {} : { type: t }), name: form.name.trim() || TYPE_LABEL[t], config });
  };

  const stored = (field: string) => !!editing?.secrets[field];
  const t = form.type;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.name}` : "Add a channel"}</DialogTitle>
          <DialogDescription>{editing ? "Leave a stored secret empty to keep it." : "Where alerts are sent. Secrets are encrypted and never shown again."}</DialogDescription>
        </DialogHeader>
        <form
          id="channel-form"
          className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4 pb-1"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <FieldGroup>
            {!editing && (
              <Field>
                <FieldLabel htmlFor="ch-type">Type</FieldLabel>
                <Select value={t} onValueChange={(v) => set({ type: v as AlertChannelType, url: "" })}>
                  <SelectTrigger id="ch-type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TYPE_ORDER.map((x) => (
                      <SelectItem key={x} value={x}>
                        <ChannelIcon type={x} /> {TYPE_LABEL[x]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="ch-name">Name</FieldLabel>
              <Input id="ch-name" value={form.name} maxLength={80} placeholder={t === "email" ? "Team inbox" : t === "webhook" ? "Incident bot" : `#code-review on ${TYPE_LABEL[t]}`} onChange={(e) => set({ name: e.target.value })} />
            </Field>

            {t === "email" ? (
              <>
                {email && !email.configured && (
                  <Alert>
                    <TriangleAlert aria-hidden />
                    <AlertTitle>Email isn't set up</AlertTitle>
                    <AlertDescription>
                      <p>
                        Alerts are sent through the workspace's SMTP server.{" "}
                        <Link to="/w/$ws/integrations/email" params={{ ws }}>
                          Set it up in Integrations
                        </Link>
                        .
                      </p>
                    </AlertDescription>
                  </Alert>
                )}
                <Field>
                  <FieldLabel htmlFor="ch-to">To</FieldLabel>
                  <Input id="ch-to" type="text" inputMode="email" autoComplete="off" placeholder="dev@example.com, lead@example.com" value={form.to} onChange={(e) => set({ to: e.target.value })} />
                  <FieldDescription>{email?.configured ? <>Sent from {email.from}.</> : "Separate addresses with commas."}</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="ch-cc">Cc</FieldLabel>
                  <Input id="ch-cc" type="text" inputMode="email" autoComplete="off" placeholder="Optional" value={form.cc} onChange={(e) => set({ cc: e.target.value })} />
                </Field>
              </>
            ) : (
              <Field>
                <FieldLabel htmlFor="ch-url">{t === "webhook" ? "Endpoint URL" : "Webhook URL"}</FieldLabel>
                <Input id="ch-url" type="url" autoComplete="off" spellCheck={false} className="font-mono text-xs" placeholder={stored("url") ? "Stored · leave empty to keep" : t === "webhook" ? "https://example.com/hooks/corev" : "https://…"} value={form.url} onChange={(e) => set({ url: e.target.value })} />
                <FieldDescription>{URL_HELP[t]} The URL is stored as a secret.</FieldDescription>
              </Field>
            )}

            {(EXTRA_FIELDS[t] ?? []).map((f) => (
              <Field key={f.key}>
                <FieldLabel htmlFor={`ch-${f.key}`}>{f.label}</FieldLabel>
                <Input id={`ch-${f.key}`} placeholder={f.placeholder} value={form.extra[f.key] ?? ""} onChange={(e) => set({ extra: { ...form.extra, [f.key]: e.target.value } })} />
              </Field>
            ))}

            {t === "webhook" && (
              <>
                <Field>
                  <FieldLabel htmlFor="ch-secret">Signing secret</FieldLabel>
                  {form.secret ? (
                    <div className="flex gap-2">
                      <Input id="ch-secret" readOnly type={showSecret ? "text" : "password"} className="font-mono text-xs" value={form.secret} />
                      <Tip label={showSecret ? "Hide" : "Show"}>
                        <Button type="button" variant="outline" size="icon" aria-label={showSecret ? "Hide secret" : "Show secret"} onClick={() => setShowSecret(!showSecret)}>
                          {showSecret ? <EyeOff /> : <Eye />}
                        </Button>
                      </Tip>
                      <Tip label="Copy">
                        <Button type="button" variant="outline" size="icon" aria-label="Copy secret" onClick={() => copy(form.secret, "signing secret")}>
                          <Copy />
                        </Button>
                      </Tip>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">
                        <KeyRound /> {stored("secret") ? "Stored" : "Not set"}
                      </Badge>
                      <Button type="button" variant="outline" size="sm" onClick={() => (set({ secret: newSecret() }), setShowSecret(true))}>
                        <RefreshCw data-icon="inline-start" /> Rotate
                      </Button>
                    </div>
                  )}
                  <FieldDescription>
                    {form.secret ? "Copy it now: it isn't shown again. " : ""}Receivers check <Code>X-Corev-Signature</Code>, an HMAC-SHA256 of <Code>timestamp.body</Code>.
                  </FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="ch-headers">Extra headers</FieldLabel>
                  <Textarea id="ch-headers" rows={2} spellCheck={false} className="font-mono text-xs" placeholder={stored("headers") ? "Stored · leave empty to keep" : "Authorization: Bearer …"} value={form.headers} onChange={(e) => set({ headers: e.target.value })} />
                  <FieldDescription>One per line. Values are stored as secrets.</FieldDescription>
                </Field>
              </>
            )}
            {error && <FieldError>{error}</FieldError>}
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="channel-form" disabled={save.isPending}>
            {save.isPending ? <Spinner data-icon="inline-start" /> : editing ? <CheckCircle2 data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
            {editing ? "Save" : "Add channel"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

