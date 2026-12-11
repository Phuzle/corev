// Shared by the governance pages: one control per setting type, and small parts.
import type { SettingMeta } from "@shared/governance";
import { CircleAlert, Info, OctagonAlert, Plus, RotateCw, TriangleAlert, X } from "lucide-react";
import { type ReactElement, type ReactNode, useId, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
// ───────────────────────── controls ─────────────────────────

/** The control for one setting: switch, number, select, text or a list of chips. */
export function SettingControl({ def, value, disabled, onChange, id, compact }: { def: SettingMeta; value: unknown; disabled?: boolean; onChange: (v: unknown) => void; id?: string; compact?: boolean }) {
  switch (def.type) {
    case "boolean":
      return (
        <div className="flex items-center gap-2">
          <Switch id={id} checked={value === true} disabled={disabled} onCheckedChange={(v) => onChange(v)} aria-label={id ? undefined : def.label} />
          <span className="text-sm text-muted-foreground">{value === true ? "On" : "Off"}</span>
        </div>
      );
    case "enum":
      return (
        <Select value={String(value ?? "")} onValueChange={onChange} disabled={disabled}>
          <SelectTrigger id={id} size="sm" className="w-full min-w-0 sm:w-52" aria-label={id ? undefined : def.label}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {def.options!.map((o) => (
              <SelectItem key={o} value={o}>
                <OptionIcon setting={def.key} option={o} /> {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case "number":
      return <NumberInput def={def} id={id} value={value as number | null} disabled={disabled} onChange={onChange} />;
    case "string":
      return def.key.endsWith("instructions") && !compact ? (
        <Textarea id={id} rows={3} className="w-full sm:w-80" value={String(value ?? "")} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label={id ? undefined : def.label} />
      ) : (
        <Input id={id} className="h-8 w-full sm:w-52" value={String(value ?? "")} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label={id ? undefined : def.label} />
      );
    case "string[]":
      return <ListInput label={def.label} value={(value as string[] | undefined) ?? []} disabled={disabled} onChange={onChange} mono />;
  }
}

/** A number field that commits on blur or Enter. Empty means "no limit" where the setting allows it. */
function NumberInput({ def, value, disabled, onChange, id }: { def: SettingMeta; value: number | null; disabled?: boolean; onChange: (v: unknown) => void; id?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null || value === undefined ? "" : String(value));
  const commit = () => {
    if (text === null) return;
    const t = text.trim();
    setText(null);
    if (t === "" && def.nullable) return value !== null && onChange(null);
    const n = Number(t);
    if (t !== "" && Number.isFinite(n) && n !== value) onChange(def.integer ? Math.round(n) : n);
  };
  return (
    <Input
      id={id}
      type="number"
      inputMode="numeric"
      min={def.min}
      max={def.max}
      step={def.integer ? 1 : "any"}
      placeholder={def.nullable ? "No limit" : undefined}
      className="h-8 w-full tabular-nums sm:w-36"
      value={shown}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      aria-label={id ? undefined : def.label}
    />
  );
}

/** Chips with remove buttons and an inline add field. */
export function ListInput({ label, value, onChange, disabled, mono, placeholder, icon }: { label: string; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; mono?: boolean; placeholder?: string; icon?: (x: string) => ReactNode }) {
  const [draft, setDraft] = useState("");
  const inputId = useId();
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    if (!value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  return (
    <div className="flex w-full min-w-0 flex-col gap-2 sm:w-80">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {value.map((x) => (
            <li key={x}>
              <Badge variant="outline" className={mono ? "max-w-full gap-1 pr-0.5 font-mono" : "max-w-full gap-1 pr-0.5"}>
                {icon?.(x)}
                <span className="truncate">{x}</span>
                {!disabled && (
                  <Button type="button" variant="ghost" size="icon-xs" className="size-5" aria-label={`Remove ${x}`} onClick={() => onChange(value.filter((y) => y !== x))}>
                    <X />
                  </Button>
                )}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <div className="flex gap-2">
          <label htmlFor={inputId} className="sr-only">
            Add to {label}
          </label>
          <Input
            id={inputId}
            className={mono ? "h-8 font-mono text-xs" : "h-8"}
            placeholder={placeholder ?? "Add…"}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <Button type="button" variant="outline" size="sm" disabled={!draft.trim()} onClick={add}>
            <Plus data-icon="inline-start" /> Add
          </Button>
        </div>
      )}
    </div>
  );
}

export function SeverityIcon({ severity }: { severity: string }) {
  if (severity === "critical") return <OctagonAlert className="text-destructive" />;
  if (severity === "major" || severity === "warning") return <TriangleAlert className="text-amber-600 dark:text-amber-400" />;
  if (severity === "minor") return <CircleAlert className="text-sky-600 dark:text-sky-400" />;
  return <Info className="text-muted-foreground" />;
}

function OptionIcon({ setting, option }: { setting: string; option: string }) {
  if (setting === "posting.min_severity") return <SeverityIcon severity={option} />;
  return null;
}

// ───────────────────────── parts ─────────────────────────

export function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function LoadError({ what, error, onRetry }: { what: string; error: Error; onRetry?: () => void }) {
  return (
    <Alert variant="destructive">
      <CircleAlert />
      <AlertTitle>Couldn't load {what}</AlertTitle>
      <AlertDescription>
        <p>{error.message}</p>
        {onRetry && (
          <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
            <RotateCw data-icon="inline-start" /> Try again
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="divide-y rounded-xl border" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3.5">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="ml-auto h-7 w-48" />
        </div>
      ))}
    </div>
  );
}

