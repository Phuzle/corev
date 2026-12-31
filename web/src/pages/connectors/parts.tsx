// Bits shared by the Models, Git hosts and Settings pages.
import { CheckCircle2, CircleDashed, CircleX, X } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export { Hint, IconTip } from "@/components/tips";

export function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function StatusIcon({ status }: { status: "ok" | "error" | "untested" }) {
  if (status === "ok") return <CheckCircle2 aria-hidden className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  if (status === "error") return <CircleX aria-hidden className="size-4 shrink-0 text-destructive" />;
  return <CircleDashed aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

export function Yes({ value }: { value: boolean | undefined }) {
  return value ? <CheckCircle2 aria-label="Yes" className="size-4 text-emerald-600 dark:text-emerald-400" /> : <X aria-label="No" className="size-4 text-muted-foreground" />;
}

/** A settings card: title, optional icon and action, body, optional footer. */
export function Section({ title, icon, description, action, children, footer, className }: { title: ReactNode; icon?: ReactNode; description?: ReactNode; action?: ReactNode; children?: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 [&>svg]:size-4 [&>svg]:text-muted-foreground">
          {icon}
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      {children !== undefined && <CardContent>{children}</CardContent>}
      {footer && <CardFooter className="flex-wrap justify-end gap-2 border-t">{footer}</CardFooter>}
    </Card>
  );
}

export function LoadError({ what, error, retry }: { what: string; error: Error; retry?: () => void }) {
  return (
    <Alert variant="destructive" role="alert">
      <CircleX />
      <AlertTitle>Couldn't load {what}</AlertTitle>
      <AlertDescription>
        <p>{error.message}</p>
        {retry && (
          <Button variant="outline" size="sm" className="mt-2" onClick={retry}>
            Try again
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function CardsSkeleton({ count = 2, className = "h-48" }: { count?: number; className?: string }) {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className={`w-full rounded-xl ${className}`} />
      ))}
    </div>
  );
}
