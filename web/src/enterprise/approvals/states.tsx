// What the approval pages show instead of their content.
import { Lock, RotateCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

export function LoadFailed({ title, busy, onRetry, children }: { title: string; busy: boolean; onRetry: () => void; children: ReactNode }) {
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p className="break-words">{children}</p>
        <Button size="sm" variant="outline" className="mt-3 text-foreground" disabled={busy} onClick={onRetry}>
          <RotateCw className={cn(busy && "animate-spin")} /> Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function NoAccess({ title, need, children }: { title: string; need: string; children?: ReactNode }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Lock />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children ?? "Ask an admin of your organization for this permission."}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Badge variant="outline" className="font-mono">
          <Lock /> {need}
        </Badge>
      </EmptyContent>
    </Empty>
  );
}

export function RowsLoading({ label }: { label: string }) {
  return (
    <Card role="status" aria-label={label} className="gap-0 py-0">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3 border-b p-4 last:border-b-0">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="ml-auto h-5 w-24" />
        </div>
      ))}
    </Card>
  );
}
