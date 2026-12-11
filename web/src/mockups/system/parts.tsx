// Small building blocks shared by the System screen's tabs.
import { Check, Copy, Minus, Plus } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function Section({ title, icon, description, action, children, footer, className }: { title: ReactNode; icon?: ReactNode; description?: ReactNode; action?: ReactNode; children?: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <Card className={className ?? "min-w-0"}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          {icon && <span className="flex shrink-0 text-muted-foreground [&_svg:not([class*='size-'])]:size-4">{icon}</span>}
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      {children && <CardContent className="min-w-0">{children}</CardContent>}
      {footer && <CardFooter className="flex-wrap gap-2 border-t">{footer}</CardFooter>}
    </Card>
  );
}

export function BusyButton({ children, icon, onDone, ms = 900, ...props }: Omit<ComponentProps<typeof Button>, "onClick"> & { icon?: ReactNode; onDone: () => void; ms?: number }) {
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

export function Tip({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function copy(text: string) {
  void navigator.clipboard?.writeText(text);
  toast.success("Copied");
}

export function CodeBlock({ code, label }: { code: string; label?: string }) {
  return (
    <div className="relative min-w-0">
      <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 pr-10 font-mono text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
      <Tip label="Copy">
        <Button variant="ghost" size="icon-xs" className="absolute top-2 right-2" aria-label={`Copy ${label ?? "code"}`} onClick={() => copy(code)}>
          <Copy />
        </Button>
      </Tip>
    </div>
  );
}

/** A number with − and + buttons, clamped to [min, max]. */
export function Stepper({ id, value, min, max, onChange, disabled, label }: { id: string; value: number; min: number; max: number; onChange: (n: number) => void; disabled?: boolean; label: string }) {
  return (
    <ButtonGroup aria-label={label} className="w-fit! shrink-0">
      <Button variant="outline" size="icon" aria-label={`Fewer ${label}`} disabled={disabled || value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <Minus />
      </Button>
      <Input
        id={id}
        inputMode="numeric"
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => {
          const n = Number.parseInt(e.target.value, 10);
          if (!Number.isNaN(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
        className="h-8 w-14 text-center tabular-nums"
      />
      <Button variant="outline" size="icon" aria-label={`More ${label}`} disabled={disabled || value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Plus />
      </Button>
    </ButtonGroup>
  );
}

export interface ConfirmSpec {
  title: string;
  body: ReactNode;
  action: string;
  icon: ReactNode;
  destructive?: boolean;
  done: string;
  doneDetail?: string;
  onConfirm?: () => void;
}

/** One confirm dialog driven by state, so table row menus can open it. */
export function ConfirmDialog({ spec, onClose }: { spec: ConfirmSpec | null; onClose: () => void }) {
  return (
    <AlertDialog open={!!spec} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        {spec && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{spec.title}</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2">{spec.body}</div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant={spec.destructive ? "destructive" : "default"}
                onClick={() => {
                  spec.onConfirm?.();
                  toast.success(spec.done, spec.doneDetail ? { description: spec.doneDetail } : undefined);
                }}
              >
                {spec.icon} {spec.action}
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function AuditNote({ enterprise }: { enterprise: boolean }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Check className="size-3.5 shrink-0" />
      {enterprise ? "Every change here goes in the instance audit log and raises a System alert." : "Changes apply right away."}
    </p>
  );
}
