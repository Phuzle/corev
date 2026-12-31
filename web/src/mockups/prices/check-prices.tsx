// Check prices: which price list entry each model of a connector uses, and the four prices.
// Step 4 of adding a connector, and the same view later from its card.
import { ArrowRight, CheckCircle2, ChevronDown, CircleAlert, CircleDashed, CircleQuestionMark, Clock, Cpu, Pencil, RefreshCw, Replace, RotateCcw, Search, Sparkles, Star, TriangleAlert, Undo2, Unlink } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Hint, IconAction, IconTip } from "../lib/states";
import { listModel, type Price, type PriceField, priceList, type PriceRow } from "./data";

interface Row extends PriceRow {
  price: Price;
  /** Matches undone for this model, which aren't offered again. */
  refused: string[];
  answered?: boolean;
}

const noPrice: Price = { in: "", out: "", cacheRead: "", cacheWrite: "" };
const priceOf = (id?: string): Price => {
  const m = listModel(id);
  return m ? { in: m.in, out: m.out, cacheRead: m.cacheRead, cacheWrite: m.cacheWrite } : noPrice;
};
const fields: { id: PriceField; label: string }[] = [
  { id: "in", label: "Input" },
  { id: "out", label: "Output" },
  { id: "cacheRead", label: "Cache read" },
  { id: "cacheWrite", label: "Cache write" },
];

const hasPrice = (r: Row) => r.price.in !== "" && r.price.out !== "";
const isCustom = (r: Row) => {
  const list = priceOf(r.match);
  return fields.some((f) => r.price[f.id] !== list[f.id]);
};
const waiting = (r: Row) => r.group === "confirm" && !r.answered && !hasPrice(r);
const needsCheck = (r: Row) => waiting(r) || !!r.gone || (r.group !== "exact" && !hasPrice(r));
const byUse = (a: Row, b: Row) => Number(!!b.isDefault) - Number(!!a.isDefault) || Number(!!b.inUse) - Number(!!a.inUse);

const groups: { id: PriceRow["group"]; title: string; icon: typeof Star; tone: string; hint: string }[] = [
  { id: "confirm", title: "Please confirm", icon: CircleQuestionMark, tone: "text-amber-600 dark:text-amber-400", hint: "More than one price could fit. These stay without a price until you answer." },
  { id: "changed", title: "Close matches", icon: Replace, tone: "text-sky-600 dark:text-sky-400", hint: "Found by changing the name, or sold by a reseller. Have a quick look." },
  { id: "none", title: "No match", icon: CircleDashed, tone: "text-muted-foreground", hint: "Type a price, or pick a model from the list. Without one, runs show no cost." },
];

export function CheckPrices({ rows: initial, readOnly, listOff, footer }: { rows: PriceRow[]; readOnly?: boolean; /** The instance doesn't load the price list. */ listOff?: boolean; footer?: (left: number) => ReactNode }) {
  const [rows, setRows] = useState<Row[]>(() =>
    initial.map((r) => {
      const row: Row = listOff ? { ...r, group: "none", match: undefined, candidates: undefined, steps: undefined, gone: false, price: noPrice, refused: [] } : { ...r, price: r.group === "confirm" ? noPrice : priceOf(r.match), refused: [] };
      return row;
    }),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [updated, setUpdated] = useState("3 hours ago");
  const patch = (id: string, change: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const left = rows.filter(needsCheck).length;
  const exact = rows.filter((r) => r.group === "exact");

  const refresh = () => {
    setRefreshing(true);
    setTimeout(() => {
      setRefreshing(false);
      setUpdated("just now");
      toast.success("Prices are up to date");
    }, 900);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {listOff ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Unlink className="size-4" /> Price list is off
            <Hint about="the price list being off">This server doesn't load prices from openrouter.ai. An instance admin can turn it on. Type prices by hand until then.</Hint>
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <BrandIcon brand="openrouter" className="size-4" />
            Updated {updated}
            {!readOnly && <IconAction label="Refresh prices" icon={refreshing ? <Spinner /> : <RefreshCw />} onClick={refresh} />}
          </span>
        )}
        <span className="ml-auto inline-flex items-center text-xs text-muted-foreground">
          $ per 1M tokens
          <Hint about="how prices are used">corev uses these to show what a run cost and to keep budgets. Your provider's bill can differ.</Hint>
        </span>
      </div>

      {groups.map((known) => {
        const g = listOff ? { ...known, title: "Your prices", hint: "Without a price, runs show no cost." } : known;
        const list = rows.filter((r) => r.group === g.id).sort(byUse);
        if (!list.length) return null;
        const todo = list.filter(needsCheck).length;
        return (
          <section key={g.id} aria-label={g.title} className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <g.icon className={cn("size-4", g.tone)} />
              {g.title}
              <span className="font-normal text-muted-foreground tabular-nums">{list.length}</span>
              <Hint about={g.title.toLowerCase()} className="-ml-1.5">
                {g.hint}
              </Hint>
              {todo === 0 && g.id !== "changed" && <CheckCircle2 aria-label="All done" className="size-4 text-emerald-600 dark:text-emerald-400" />}
            </h3>
            <ul className="@container divide-y rounded-lg border">
              {list.map((r) => (
                <PriceLine key={r.id} r={r} readOnly={readOnly} listOff={listOff} onChange={(c) => patch(r.id, c)} />
              ))}
            </ul>
          </section>
        );
      })}

      {exact.length > 0 && <ExactGroup rows={exact} readOnly={readOnly} onChange={patch} />}
      {footer?.(left)}
    </div>
  );
}

/** One closed line. It can hold hundreds of models, so it opens to a search and never to the whole list. */
function ExactGroup({ rows, readOnly, onChange }: { rows: Row[]; readOnly?: boolean; onChange: (id: string, c: Partial<Row>) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const found = rows.filter((r) => r.id.toLowerCase().includes(q)).sort(byUse);
  const LIMIT = 6;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border">
      <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-lg px-4 py-3 text-left text-sm font-medium outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50">
        <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
        Exact matches
        <span className="font-normal text-muted-foreground tabular-nums">{rows.length}</span>
        <ChevronDown className={cn("ml-auto size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        {rows.length > LIMIT && (
          <div className="border-t p-3">
            <InputGroup className="h-8">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${rows.length} models`} aria-label="Search exact matches" />
            </InputGroup>
          </div>
        )}
        <ul className="@container divide-y border-t">
          {found.slice(0, LIMIT).map((r) => (
            <PriceLine key={r.id} r={r} readOnly={readOnly} onChange={(c) => onChange(r.id, c)} />
          ))}
        </ul>
        {found.length === 0 && <p className="px-4 pb-4 text-sm text-muted-foreground">No model matches.</p>}
        {found.length > LIMIT && <p className="border-t px-4 py-2.5 text-xs text-muted-foreground tabular-nums">{found.length - LIMIT} more. Search to find one.</p>}
      </CollapsibleContent>
    </Collapsible>
  );
}

function PriceLine({ r, readOnly, listOff, onChange }: { r: Row; readOnly?: boolean; listOff?: boolean; onChange: (c: Partial<Row>) => void }) {
  const list = listModel(r.match);
  const candidates = (r.candidates ?? []).filter((c) => !r.refused.includes(c));
  const use = (id: string) => onChange({ match: id, steps: ["You picked this match"], price: priceOf(id), answered: true, gone: false });
  const undo = () => {
    const before = { match: r.match, steps: r.steps, price: r.price, refused: r.refused, gone: r.gone, answered: r.answered };
    onChange({ match: undefined, steps: undefined, price: noPrice, refused: [...r.refused, r.match!], gone: false, answered: true });
    toast.success("Match undone", { description: `corev won't suggest ${r.match} for this model again.`, action: { label: "Undo", onClick: () => onChange(before) } });
  };

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-3 px-4 py-4 @2xl:grid-cols-[minmax(0,1fr)_auto_auto] @2xl:items-center">
      <div className="min-w-0 space-y-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <BrandIcon brand={guessBrand(r.id)} tone="mono" fallback={Cpu} className="size-4" />
          <span className="min-w-0 truncate font-mono text-xs font-medium" title={r.id}>
            {r.id}
          </span>
          {r.isDefault && (
            <IconTip label="Your default model" className="-mx-1">
              <Star className="size-3.5 fill-current text-primary" />
            </IconTip>
          )}
          {!r.isDefault && r.inUse && (
            <IconTip label="In use by an agent" className="-mx-1">
              <Star className="size-3.5 text-primary" />
            </IconTip>
          )}
          {r.isNew && (
            <Badge variant="secondary">
              <Sparkles /> New
            </Badge>
          )}
        </div>
        {list && <MatchLine r={r} higher={list.higher} />}
        {!r.match && !waiting(r) && !hasPrice(r) && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CircleAlert className="size-3.5" /> No price
          </span>
        )}
      </div>

      <div className="flex items-start @2xl:order-3 @2xl:w-15 @2xl:justify-end">
        {!readOnly && r.match && <IconAction label="Undo match" icon={<Undo2 />} onClick={undo} />}
        {!readOnly && !listOff && <PickModel r={r} onPick={use} />}
      </div>

      {waiting(r) && candidates.length > 0 && (
        <div className="col-span-2 space-y-2 @2xl:order-4 @2xl:col-span-3">
          <p className="text-sm">Did you mean {candidates.length === 1 ? "this model?" : "one of these?"}</p>
          <div className="flex flex-wrap gap-2">
            {candidates.map((c) => (
              <Button key={c} size="sm" variant="outline" className="h-auto min-h-8 max-w-full py-1 whitespace-normal" disabled={readOnly} onClick={() => use(c)}>
                <span className="font-mono text-xs break-all">{c}</span>
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  ${listModel(c)?.in} / ${listModel(c)?.out}
                </span>
              </Button>
            ))}
            <Button size="sm" variant="ghost" className="h-8" disabled={readOnly} onClick={() => onChange({ answered: true, refused: [...r.refused, ...candidates] })}>
              None of these
            </Button>
          </div>
        </div>
      )}

      <div className="col-span-2 grid grid-cols-2 gap-2 @sm:grid-cols-4 @2xl:order-2 @2xl:col-span-1">
        {fields.map((f) => (
          <PriceBox key={f.id} label={f.label} model={r.id} value={r.price[f.id]} standIn={f.id.startsWith("cache") ? r.price.in : ""} disabled={readOnly} onChange={(v) => onChange({ price: { ...r.price, [f.id]: v }, answered: true })} />
        ))}
      </div>

      {hasPrice(r) && isCustom(r) && (
        <div className="col-span-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground @2xl:order-5 @2xl:col-span-3 @2xl:justify-end">
          <Badge variant="secondary">
            <Pencil /> Custom
          </Badge>
          {list && (
            <>
              <span className="tabular-nums">
                List ${list.in} / ${list.out}
              </span>
              {!readOnly && (
                <Button size="xs" variant="ghost" onClick={() => onChange({ price: priceOf(r.match) })}>
                  <RotateCcw /> Reset
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

/** The list entry a model uses, and how corev got there. */
function MatchLine({ r, higher }: { r: Row; higher?: string }) {
  return (
    <div className="space-y-1 text-xs">
      <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <ArrowRight className="size-3.5 shrink-0" />
        <BrandIcon brand="openrouter" tone="mono" className="size-3.5 shrink-0" />
        <span className="sr-only">OpenRouter's price for</span>
        <span className="min-w-0 truncate font-mono" title={r.match}>
          {r.match}
        </span>
        {higher && (
          <IconTip label={`${higher} corev uses the base price.`} className="-my-1">
            <Clock className="size-3.5" />
          </IconTip>
        )}
      </div>
      {r.steps && <p className="text-muted-foreground">{r.steps.join(" · ")}</p>}
      {r.reseller && (
        <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-px size-3.5 shrink-0" /> OpenRouter's price. {r.reseller}'s may differ.
        </p>
      )}
      {r.gone && (
        <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-px size-3.5 shrink-0" /> No longer on the list. The last price is kept.
        </p>
      )}
    </div>
  );
}

function PriceBox({ label, model, value, standIn, disabled, onChange }: { label: string; model: string; value: string; /** Used instead when a cache price is missing. */ standIn: string; disabled?: boolean; onChange: (v: string) => void }) {
  const missing = value === "" && standIn !== "";
  const box = (
    <label className="block min-w-0 space-y-1">
      <span className="block truncate text-xs text-muted-foreground">{label}</span>
      <Input type="number" min={0} step="any" inputMode="decimal" aria-label={`${label} price of ${model}`} value={value} placeholder={missing ? standIn : "–"} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="h-8 px-2 text-right tabular-nums @2xl:w-19" />
    </label>
  );
  if (!missing) return box;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{box}</TooltipTrigger>
      <TooltipContent>No price listed. corev uses the input price.</TooltipContent>
    </Tooltip>
  );
}

function PickModel({ r, onPick }: { r: Row; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Pick a list price for ${r.id}`}>
              <Search />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{r.match ? "Pick another model" : "Pick a model"}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] p-0">
        <Command>
          <CommandInput placeholder="Search the price list" />
          <CommandList>
            <CommandEmpty>No model matches.</CommandEmpty>
            <CommandGroup>
              {priceList.map((m) => (
                <CommandItem
                  key={m.id}
                  value={m.id}
                  onSelect={() => {
                    onPick(m.id);
                    setOpen(false);
                  }}
                >
                  <BrandIcon brand={guessBrand(m.id)} tone="mono" fallback={Cpu} />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{m.id}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    ${m.in} / ${m.out}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** On a connector's card: prices somebody should look at. Nothing when there are none. */
export function PricesBadge({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (!count) return null;
  return (
    <Button size="xs" variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-400" onClick={onOpen}>
      <CircleAlert /> {count} {count === 1 ? "price" : "prices"} to check
    </Button>
  );
}
