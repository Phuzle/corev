// Building blocks for the System page (from the mockup's system/parts.tsx).
import { Minus, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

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

/** A number with − and + buttons, clamped to [min, max]. */
export function Stepper({ id, value, min, max, onChange, disabled, label }: { id: string; value: number; min: number; max: number; onChange: (n: number) => void; disabled?: boolean; label: string }) {
  return (
    <ButtonGroup aria-label={label} className="w-fit! shrink-0">
      <Button type="button" variant="outline" size="icon" aria-label={`Fewer ${label.toLowerCase()}`} disabled={disabled || value <= min} onClick={() => onChange(Math.min(max, Math.max(min, value - 1)))}>
        <Minus />
      </Button>
      <Input
        id={id}
        inputMode="numeric"
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const n = Number.parseInt(e.target.value, 10);
          if (!Number.isNaN(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
        className="h-8 w-16 text-center tabular-nums"
      />
      <Button type="button" variant="outline" size="icon" aria-label={`More ${label.toLowerCase()}`} disabled={disabled || value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Plus />
      </Button>
    </ButtonGroup>
  );
}

/** A labelled row with an action on the right (Maintenance, Database). */
export function ActionRow({ icon, title, detail, children }: { icon: ReactNode; title: ReactNode; detail: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{icon}</span>
        <div className="min-w-0">
          <p className="text-sm font-medium">{title}</p>
          <div className="text-xs text-muted-foreground">{detail}</div>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 pl-7 sm:pl-0">{children}</div>
    </div>
  );
}
