// Check prices on its own, with every state. The same view is step 4 of Add connector
// and opens from a connector's card on the Models page.
import { ArrowRight, Check, CheckCircle2, ChevronLeft, CircleAlert, Cpu, Lock, RotateCw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useNav } from "../lib/nav";
import { Hint, IconTip, StateBar, useMockParam } from "../lib/states";
import { CheckPrices, PricesBadge } from "../prices/check-prices";
import { bedrockRows, groqRows, laterRows, openrouterRows, type PriceRow, toCheck } from "../prices/data";

const states = [
  { value: "normal", label: "Normal" },
  { value: "reseller", label: "Reseller" },
  { value: "openrouter", label: "470+ models" },
  { value: "later", label: "Weeks later" },
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "error", label: "List unavailable" },
  { value: "off", label: "List off" },
  { value: "viewonly", label: "No permission" },
] as const;
const places = [
  { value: "add", label: "Adding a connector" },
  { value: "card", label: "Its card, later" },
] as const;

type State = (typeof states)[number]["value"];
const setup: Partial<Record<State, { name: string; brand: BrandId; rows: PriceRow[] }>> = {
  reseller: { name: "Groq", brand: "groq", rows: groqRows },
  openrouter: { name: "OpenRouter", brand: "openrouter", rows: openrouterRows },
  later: { name: "Bedrock (eu-central-1)", brand: "bedrock", rows: laterRows },
};
const bedrock = { name: "Bedrock (eu-central-1)", brand: "bedrock" as BrandId, rows: bedrockRows };

export default function ConnectorPricesScreen() {
  const { go, params } = useNav();
  const state = useMockParam(states);
  const place = useMockParam(places, "from");
  const [saved, setSaved] = useState<{ key: string; left: number } | null>(null);
  const c = setup[state] ?? bedrock;
  const key = `${state}|${place}`;
  // "Weeks later" and "No permission" only happen from the card.
  const adding = place === "add" && state !== "later" && state !== "viewonly";
  const left = saved?.key === key ? saved.left : null;

  const finish = (n: number) => {
    setSaved({ key, left: n });
    toast.success(adding ? `Added ${c.name}` : "Prices saved", { description: n ? `${n} still to check` : undefined });
  };

  const footer = (n: number) => (
    <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
      {adding && (
        <Button variant="ghost" className="sm:mr-auto" onClick={() => go("connectors")}>
          <ChevronLeft /> Back
        </Button>
      )}
      {adding && n > 0 ? (
        <Button variant="outline" onClick={() => finish(n)}>
          Skip the rest and save <ArrowRight />
        </Button>
      ) : (
        <Button onClick={() => finish(n)}>
          <Check /> {adding ? "Save connector" : "Save prices"}
        </Button>
      )}
    </div>
  );

  let body: ReactNode;
  if (left !== null)
    body = (
      <OnCard name={c.name} brand={c.brand}>
        {left ? (
          <PricesBadge count={left} onOpen={() => (setSaved(null), go("connector-prices", { ...params, from: "card" }))} />
        ) : (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" /> Prices checked
          </span>
        )}
      </OnCard>
    );
  else if (state === "error")
    body = (
      <OnCard name={c.name} brand={c.brand}>
        <span className="inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <CircleAlert className="size-4" /> Couldn't load prices
          <Hint about="prices that couldn't load">The connector was saved without the prices step. Runs work, and show no cost until the prices load.</Hint>
        </span>
        <Button size="xs" variant="outline" onClick={() => go("connector-prices", { ...params, state: "" })}>
          <RotateCw /> Try again
        </Button>
      </OnCard>
    );
  else
    body = (
      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle className="flex min-w-0 items-center gap-2.5">
            <BrandIcon brand={c.brand} className="size-5" />
            <span className="min-w-0">
              Check prices
              <span className="block truncate text-sm font-normal text-muted-foreground">{c.name}</span>
            </span>
            {adding && <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground tabular-nums">Step 4 of 4</span>}
            {state === "viewonly" && (
              <IconTip label="View only. Changing prices needs prices.set." className="ml-auto">
                <Lock className="size-4 text-muted-foreground" />
              </IconTip>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {state === "loading" ? (
            <div className="space-y-4" role="status" aria-label="Loading prices">
              <Skeleton className="h-5 w-40" />
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-20 rounded-lg" />
              ))}
            </div>
          ) : state === "empty" ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Cpu />
                </EmptyMedia>
                <EmptyTitle>No models to price</EmptyTitle>
                <EmptyDescription>This connector didn't list any. You can save it now and check prices later.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <CheckPrices key={key} rows={c.rows} readOnly={state === "viewonly"} listOff={state === "off"} footer={state === "viewonly" ? undefined : footer} />
          )}
          {state === "empty" && <div className="mt-6">{footer(0)}</div>}
        </CardContent>
      </Card>
    );

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <StateBar options={states} />
        <StateBar options={places} param="from" label="Opened from" />
      </div>
      {body}
      {left === null && state === "later" && (
        <OnCard name={c.name} brand={c.brand}>
          <PricesBadge count={toCheck(c.rows)} onOpen={() => window.scrollTo({ top: 0 })} />
        </OnCard>
      )}
    </div>
  );
}

/** The part of a connector's card that talks about prices. */
function OnCard({ name, brand, children }: { name: string; brand: BrandId; children: ReactNode }) {
  return (
    <section className="max-w-sm space-y-2">
      <h2 className="text-sm font-medium">On the connector's card</h2>
      <Card size="sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-3">
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
              <BrandIcon brand={brand} className="size-5" />
            </span>
            <span className="min-w-0 truncate">{name}</span>
          </CardTitle>
        </CardHeader>
        <CardFooter className="flex-wrap justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-xs font-medium">
            <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" /> Connected
          </span>
          <span className="inline-flex flex-wrap items-center gap-2">{children}</span>
        </CardFooter>
      </Card>
    </section>
  );
}
