import { CheckCircle2, CircleDashed, Clock, type LucideIcon, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { BrandIcon, type BrandId } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";

// The pieces every section of the Integrations page uses: a card with a brand tile and a
// status, and a titled grid section. Each section file builds catalogue items (CatalogueItem)
// that the page shows as cards or as table rows.

export type CardStatus = "on" | "off" | "warn" | "later";

export type Category = "email" | "chat" | "issues" | "ci";

/** One integration in the catalogue, the same in the cards and the table. */
export interface CatalogueItem {
  id: string;
  title: string;
  category: Category;
  brand?: BrandId;
  icon?: LucideIcon;
  detail: ReactNode;
  /** The detail as text, for search and sorting. */
  detailText: string;
  status: CardStatus;
  /** The card body: what it does, or why it's failing. */
  blurb: ReactNode;
  /** Buttons: set up, manage, alert settings. */
  actions: ReactNode;
  /** What clicking the row or card opens. */
  open: () => void;
}

export function Tile({ brand, icon }: { brand?: BrandId; icon?: LucideIcon }) {
  return (
    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
      <BrandIcon brand={brand} fallback={icon} className="size-5" />
    </span>
  );
}

export function Status({ kind }: { kind: CardStatus }) {
  if (kind === "on")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 /> Set up
      </Badge>
    );
  if (kind === "warn")
    return (
      <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
        <TriangleAlert /> Failing
      </Badge>
    );
  if (kind === "later")
    return (
      <Badge variant="outline" className="text-muted-foreground">
        <Clock /> Coming in M7
      </Badge>
    );
  return (
    <Badge variant="outline" className="text-muted-foreground">
      <CircleDashed /> Not set up
    </Badge>
  );
}

export function IntegrationCard({ title, detail, brand, icon, status, children, footer }: { title: ReactNode; detail: ReactNode; brand?: BrandId; icon?: LucideIcon; status: CardStatus; children: ReactNode; footer?: ReactNode }) {
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <Tile brand={brand} icon={icon} />
          <div className="min-w-0 space-y-0.5">
            <CardTitle className="truncate">{title}</CardTitle>
            <CardDescription className="truncate text-xs">{detail}</CardDescription>
          </div>
        </div>
        <CardAction>
          <Status kind={status} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex-1 text-muted-foreground">{children}</CardContent>
      {footer && <CardFooter className="flex-wrap gap-2">{footer}</CardFooter>}
    </Card>
  );
}

export function Section({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3" aria-label={title}>
      <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground [&_svg]:size-4">
        {icon}
        {title}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

