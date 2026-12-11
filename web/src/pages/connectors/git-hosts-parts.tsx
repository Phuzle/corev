import type { HostIdentity } from "@shared/connections";
import { Link } from "@tanstack/react-router";
import { Check, Copy, RefreshCw, Terminal } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { StatusIcon } from "./parts";

// ───────────────────────── shared bits ─────────────────────────

/** A write-only secret: shows whether one is saved; a new value replaces it; a box removes it. */
export function SecretField({ id, label, has, placeholder, value, onChange, clear, onClear, description }: { id: string; label: string; has: boolean; placeholder: string; value: string; onChange: (v: string) => void; clear: boolean; onClear: (v: boolean) => void; description?: ReactNode }) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>
        {label} {has && !clear && <Badge variant="secondary">saved</Badge>}
      </FieldLabel>
      <Input id={id} type="password" autoComplete="off" disabled={clear} placeholder={has ? "Saved. Paste a new one to replace it" : placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      {description && <FieldDescription>{description}</FieldDescription>}
      {has && (
        <Field orientation="horizontal">
          <Checkbox id={`${id}-clear`} checked={clear} onCheckedChange={(v) => onClear(v === true)} />
          <FieldLabel htmlFor={`${id}-clear`} className="font-normal">
            Remove the saved {label.toLowerCase()}
          </FieldLabel>
        </Field>
      )}
    </Field>
  );
}

export function ActorChoice<T extends string>({ name, value, options, onChange, disabled }: { name: string; value: T; options: { id: T; title: string; body: ReactNode; icon: ReactNode; disabled?: boolean }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as T)} className="sm:grid-cols-2" disabled={disabled} aria-label={name}>
      {options.map((o) => (
        <FieldLabel key={o.id} htmlFor={`${name}-${o.id}`} className={o.disabled ? "opacity-60" : undefined}>
          <Field orientation="horizontal">
            <RadioGroupItem value={o.id} id={`${name}-${o.id}`} disabled={o.disabled} />
            <FieldContent>
              <FieldTitle>
                {o.icon} {o.title}
              </FieldTitle>
              <FieldDescription>{o.body}</FieldDescription>
            </FieldContent>
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}

export function IdentityLine({ who, loading, off, onRetest, testing }: { who: HostIdentity | null | undefined; loading: boolean; off: boolean; onRetest: () => void; testing: boolean }) {
  const status = off ? "untested" : who ? "ok" : "error";
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs" aria-live="polite">
      {loading ? <Spinner className="size-4" /> : <StatusIcon status={status} />}
      <span className="font-medium">{loading ? "Checking…" : off ? "Off" : who ? `Signed in as ${who.login}` : "Not signed in"}</span>
      {who && <span className="truncate text-muted-foreground">via {who.via}</span>}
      {!off && (
        <Button variant="ghost" size="xs" className="ml-auto" disabled={testing} onClick={onRetest}>
          {testing ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Test
        </Button>
      )}
    </div>
  );
}

export function SandboxHint({ ws, cli }: { ws: string; cli: "gh" | "glab" }) {
  return (
    <Alert>
      <Terminal />
      <AlertTitle>This workspace doesn't see your {cli} login</AlertTitle>
      <AlertDescription>
        <p>
          Workspaces are sandboxed: {cli} runs here with its own home folder. Use a token, or turn on “Use this computer's logins” in{" "}
          <Link to="/w/$ws/settings" params={{ ws }} className="underline underline-offset-2">
            Settings
          </Link>
          .
        </p>
      </AlertDescription>
    </Alert>
  );
}

/** Copies `text`; the icon turns into a tick for a moment. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={done ? "Copied" : label}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          })
          .catch(() => undefined);
      }}
    >
      {done ? <Check /> : <Copy />}
    </Button>
  );
}
