// Small parts shared by the agents and groups pages.
import type { Task } from "@shared/api";
import { cn } from "cn";
import { Server } from "lucide-react";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { taskMeta } from "./lib";

export function TaskBadge({ task }: { task: Task }) {
  const m = taskMeta[task];
  return (
    <Badge className={m.className}>
      <m.icon /> {m.label}
    </Badge>
  );
}

/** "connector/model" with its brand mark; empty means the workspace default. */
export function ModelText({ value, className }: { value: string; className?: string }) {
  if (!value)
    return (
      <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
        <Server className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">Workspace default</span>
      </span>
    );
  const model = value.slice(value.indexOf("/") + 1);
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)} title={value}>
      <BrandIcon brand={guessBrand(value)} fallback={Server} tone="mono" />
      <span className="truncate">{model}</span>
    </span>
  );
}

export function LoadError({ what, error }: { what: string; error: Error }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Couldn't load {what}</AlertTitle>
      <AlertDescription>{error.message}</AlertDescription>
    </Alert>
  );
}

export function CardsSkeleton({ n = 6 }: { n?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => (
        <Card key={i}>
          <CardHeader>
            <Skeleton className="h-5 w-40" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-5 w-32" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

