// Check prices: which entry of the price list each model of a connector uses, and its four prices.
// Step 4 of adding a connector, and the same view later from its card or one of its models.
import { ArrowRight, Check, CheckCircle2, ChevronDown, CircleAlert, CircleDashed, CircleQuestionMark, Clock, Cpu, Lock, Pencil, RefreshCw, Replace, RotateCcw, RotateCw, Search, Sparkles, Star, TriangleAlert, Undo2, Unlink } from "lucide-react";
import type { ConnectorsResponse, ListPrice, TypedPrice } from "@shared/connections";
import { followedPrice, type PriceCheck, type PriceDraft, type PriceEntry, type PriceField, type PriceRow, priceView, type PriceView, toSave, typePrice } from "@shared/prices";
import { type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCan } from "@/lib/can";
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { listMissing, usePriceCheck, useRefreshPrices } from "./hooks";
import { Hint, IconTip, LoadError, Tip } from "./parts";

const plural = (n: number) => `${n} ${n === 1 ? "price" : "prices"} to check`;
const fields: { id: PriceField; label: string }[] = [
  { id: "input", label: "Input" },
  { id: "output", label: "Output" },
  { id: "cache_read", label: "Cache read" },
  { id: "cache_write", label: "Cache write" },
];

const uses = ["default", "agent", "connector"] as const;
const useLabel = { default: "Your default model", agent: "In use by an agent", connector: "This connector's default model" };
const rank = (r: PriceRow) => (r.use ? uses.indexOf(r.use) : uses.length);
const byUse = (a: PriceRow, b: PriceRow) => rank(a) - rank(b);

const groups: { id: PriceRow["group"]; title: string; icon: typeof Star; tone: string; hint: string }[] = [
  { id: "confirm", title: "Please confirm", icon: CircleQuestionMark, tone: "text-amber-600 dark:text-amber-400", hint: "corev isn't sure which price fits. These stay without a price until you answer." },
  { id: "changed", title: "Close matches", icon: Replace, tone: "text-sky-600 dark:text-sky-400", hint: "Found by changing the name, picked by hand, or sold by a reseller. Have a quick look." },
  { id: "none", title: "No match", icon: CircleDashed, tone: "text-muted-foreground", hint: "Type a price, or pick a model from the list. Without one, runs show no cost." },
];

interface Footer {
  /** Models still without a price, or whose entry is gone. */
  left: number;
  save: () => void;
  saving: boolean;
}

interface LineProps {
  ws: string;
  r: PriceRow;
  draft: PriceDraft | undefined;
  /** Who sells the models, when that isn't their maker. */
  seller: string | null;
  readOnly: boolean;
  canPick: boolean;
  onChange: (d: PriceDraft | undefined) => void;
}

export function CheckPrices({ ws, connector, seller, data, only, readOnly = false, footer, onSaved }: { ws: string; connector: string; seller: string; data: PriceCheck; /** Just this model. */ only?: string; readOnly?: boolean; footer: (f: Footer) => ReactNode; onSaved: (left: number) => void }) {
  const [drafts, setDrafts] = useState<Record<string, PriceDraft | undefined>>({});
  const refresh = useRefreshPrices(ws);
  const rows = only ? data.rows.filter((r) => r.model === only) : data.rows;
  const left = rows.filter((r) => priceView(r, drafts[r.model]).needs_check).length;
  const save = useWsMutation(ws, () => api<{ to_check: number }>(wsPath(ws, `/connectors/${encodeURIComponent(connector)}/prices`), { method: "PUT", body: { rows: rows.map((r) => toSave(r, drafts[r.model])) } }), {
    invalidate: [["connectors"]],
    onSuccess: (r) => onSaved(r.to_check),
  });
  const { list } = data;
  // Without a list there are no matches to group by.
  const byHand = !list.on || listMissing(list);
  const exact = rows.filter((r) => r.group === "exact");
  const line = (r: PriceRow): LineProps => ({ ws, r, draft: drafts[r.model], seller: data.reseller ? seller : null, readOnly, canPick: !byHand, onChange: (d) => setDrafts((all) => ({ ...all, [r.model]: d })) });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {!list.on ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Unlink className="size-4" /> Price list is off
            <Hint about="the price list being off">This corev doesn't load prices from openrouter.ai. An instance admin can turn it on. Type prices by hand until then.</Hint>
          </span>
        ) : (
          <span className="inline-flex flex-wrap items-center gap-2 text-muted-foreground">
            <BrandIcon brand="openrouter" className="size-4" />
            {list.at ? `Updated ${ago(list.at)}` : "Couldn't load prices"}
            {list.error && (
              <IconTip label={`The last try failed: ${list.error}`} className="-mx-1 text-amber-600 dark:text-amber-400">
                <TriangleAlert className="size-4" />
              </IconTip>
            )}
            {!readOnly && (
              <Tip label="Refresh prices">
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Refresh prices" disabled={refresh.isPending} onClick={() => refresh.mutate(undefined)}>
                  {refresh.isPending ? <Spinner /> : <RefreshCw />}
                </Button>
              </Tip>
            )}
          </span>
        )}
        <span className="ml-auto inline-flex items-center text-xs text-muted-foreground">
          $ per 1M tokens
          <Hint about="how prices are used">corev uses these to show what a run cost and to keep budgets. Runs that are done keep their cost. Your provider's bill can differ.</Hint>
        </span>
      </div>

      {data.models_error && (
        <Alert>
          <TriangleAlert />
          <AlertTitle>Couldn't list this connector's models</AlertTitle>
          <AlertDescription>
            {data.models_error}
            {rows.length > 0 && " These are the ones corev knows."}
          </AlertDescription>
        </Alert>
      )}

      {rows.length === 0 && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Cpu />
            </EmptyMedia>
            <EmptyTitle>No models to price</EmptyTitle>
            <EmptyDescription>This connector didn't list any. You can check prices later.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      {groups.map((known) => {
        const g = byHand ? { ...known, title: "Your prices", hint: "Without a price, runs show no cost." } : known;
        const shown = rows.filter((r) => r.group === g.id).sort(byUse);
        if (!shown.length) return null;
        const done = !shown.some((r) => priceView(r, drafts[r.model]).needs_check);
        return (
          <section key={g.id} aria-label={g.title} className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <g.icon className={cn("size-4", g.tone)} />
              {g.title}
              <span className="font-normal text-muted-foreground tabular-nums">{shown.length}</span>
              <Hint about={g.title.toLowerCase()} className="-ml-1.5">
                {g.hint}
              </Hint>
              {done && g.id !== "changed" && <CheckCircle2 aria-label="All done" className="size-4 text-emerald-600 dark:text-emerald-400" />}
            </h3>
            <ul className="@container divide-y rounded-lg border">
              {shown.map((r) => (
                <PriceLine key={r.model} {...line(r)} />
              ))}
            </ul>
          </section>
        );
      })}

      {exact.length > 0 && <ExactGroup rows={exact} line={line} startOpen={!!only} />}
      {!readOnly && footer({ left, save: () => save.mutate(undefined), saving: save.isPending })}
    </div>
  );
}

/** One closed line. It can hold hundreds of models, so it opens to a search and never to the whole list. */
function ExactGroup({ rows, line, startOpen }: { rows: PriceRow[]; line: (r: PriceRow) => LineProps; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const found = rows.filter((r) => r.model.toLowerCase().includes(q)).sort(byUse);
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
            <PriceLine key={r.model} {...line(r)} />
          ))}
        </ul>
        {found.length === 0 && <p className="px-4 pb-4 text-sm text-muted-foreground">No model matches.</p>}
        {found.length > LIMIT && <p className="border-t px-4 py-2.5 text-xs text-muted-foreground tabular-nums">{found.length - LIMIT} more. Search to find one.</p>}
      </CollapsibleContent>
    </Collapsible>
  );
}

function PriceLine({ ws, r, draft, seller, readOnly, canPick, onChange }: LineProps) {
  const row = useRef<HTMLLIElement>(null);
  const v = priceView(r, draft);
  const { match, base, state } = v;
  // The button that was pressed goes away with the change: keep the keyboard in this row.
  const change = (d: PriceDraft | undefined) => {
    onChange(d);
    setTimeout(() => {
      if (!row.current?.contains(document.activeElement)) row.current?.querySelector<HTMLElement>("[data-pick], input")?.focus();
    });
  };
  const pick = (e: PriceEntry) => change({ refused: draft?.refused, picked: e });
  const undo = (id: string) => change({ picked: null, refused: [...(draft?.refused ?? []), id] });
  const how = draft?.picked || r.choice?.state === "chosen" ? [draft?.picked || r.choice?.by === "user" ? "You picked this match" : `Picked by ${r.choice!.by}`] : r.how;

  return (
    <li ref={row} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-3 px-4 py-4 @2xl:grid-cols-[minmax(0,1fr)_auto_auto] @2xl:items-center">
      <div className="min-w-0 space-y-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <BrandIcon brand={guessBrand(r.model)} tone="mono" fallback={Cpu} className="size-4" />
          <span className="min-w-0 truncate font-mono text-xs font-medium" title={r.model}>
            {r.model}
          </span>
          {r.use && (
            <IconTip label={useLabel[r.use]} className="-mx-1">
              <Star className={cn("size-3.5 text-primary", r.use === "default" && "fill-current")} />
            </IconTip>
          )}
          {r.is_new && (
            <Badge variant="secondary">
              <Sparkles /> New
            </Badge>
          )}
        </div>
        {match && <MatchLine match={match} how={how} seller={seller} />}
        {!match && base && <p className="text-xs text-muted-foreground">A price corev knows by itself.</p>}
        {state.kind === "none" && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CircleAlert className="size-3.5" /> No price
          </span>
        )}
        {draft?.picked === null && (
          // Not a toast: outside the dialog it can't be clicked.
          <p role="status" className="text-xs text-muted-foreground">
            corev won't suggest <span className="font-mono break-words">{draft.refused?.join(", ")}</span> for this model again.
            <Button type="button" size="xs" variant="link" className="h-6 px-1.5" aria-label={`Put back the suggestion for ${r.model}`} onClick={() => change(undefined)}>
              Put back
            </Button>
          </p>
        )}
        {state.kind === "half" && (
          <p role="status" className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
            <TriangleAlert className="mt-px size-3.5 shrink-0" /> Not a full price yet, so it won't be saved. Type input and output, each 0 or more.
          </p>
        )}
      </div>

      <div className="flex items-start @2xl:order-3 @2xl:w-15 @2xl:justify-end">
        {!readOnly && match && (
          <Tip label="Undo match">
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Undo the match of ${r.model}`} onClick={() => undo(match.id)}>
              <Undo2 />
            </Button>
          </Tip>
        )}
        {!readOnly && canPick && <PickModel ws={ws} model={r.model} matched={!!match} onPick={pick} />}
      </div>

      {state.kind === "asking" && (
        <div className="col-span-2 space-y-2 @2xl:order-4 @2xl:col-span-3">
          <p className="text-sm">Did you mean {r.candidates.length === 1 ? "this model?" : "one of these?"}</p>
          <div className="flex flex-wrap gap-2">
            {r.candidates.map((c) => (
              <Button key={c.id} type="button" size="sm" variant="outline" className="h-auto min-h-8 max-w-full py-1 whitespace-normal" disabled={readOnly} onClick={() => pick(c)}>
                <span className="font-mono text-xs break-all">{c.id}</span>
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  ${c.price.input} / ${c.price.output}
                </span>
              </Button>
            ))}
            <Button type="button" size="sm" variant="ghost" className="h-8" disabled={readOnly} onClick={() => change({ picked: null, refused: r.candidates.map((c) => c.id) })}>
              None of these
            </Button>
          </div>
        </div>
      )}

      <div className="col-span-2 grid grid-cols-2 gap-2 @sm:grid-cols-4 @2xl:order-2 @2xl:col-span-1">
        {fields.map((f) => (
          <PriceBox key={f.id} field={f.id} label={f.label} model={r.model} v={v} disabled={readOnly} onChange={(x) => onChange({ ...draft, text: typePrice(v, f.id, x) })} />
        ))}
      </div>

      {state.kind === "custom" && (
        <div className="col-span-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground @2xl:order-5 @2xl:col-span-3 @2xl:justify-end">
          <Badge variant="secondary">
            <Pencil /> Custom
          </Badge>
          {base && (
            <>
              <span className="tabular-nums">
                List ${base.input} / ${base.output}
              </span>
              {!readOnly && (
                <Button type="button" size="xs" variant="ghost" aria-label={`Reset ${r.model} to the list price`} onClick={() => change({ ...draft, text: "list" })}>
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
function MatchLine({ match, how, seller }: { match: NonNullable<PriceView["match"]>; how: string[]; seller: string | null }) {
  return (
    <div className="space-y-1 text-xs">
      <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <ArrowRight className="size-3.5 shrink-0" />
        <BrandIcon brand="openrouter" tone="mono" className="size-3.5 shrink-0" />
        <span className="sr-only">OpenRouter's price for</span>
        <span className="min-w-0 truncate font-mono" title={match.id}>
          {match.id}
        </span>
        {match.varies && (
          <IconTip label="It costs more for long prompts or at some hours. corev uses the base price." className="-my-1">
            <Clock className="size-3.5" />
          </IconTip>
        )}
      </div>
      {how.length > 0 && <p className="break-words text-muted-foreground">{how.join(" · ")}</p>}
      {seller && (
        <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-px size-3.5 shrink-0" /> OpenRouter's price. {seller}'s may differ.
        </p>
      )}
      {match.gone && (
        <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-px size-3.5 shrink-0" /> No longer on the list. The last price is kept.
        </p>
      )}
    </div>
  );
}

function PriceBox({ field, label, model, v, disabled, onChange }: { field: PriceField; label: string; model: string; v: PriceView; disabled: boolean; onChange: (v: string) => void }) {
  const value = v.text[field];
  const cache = field === "cache_read" || field === "cache_write";
  const follows = cache && value === "" ? followedPrice(v, field) : "";
  // Emptied boxes go back to the list price.
  const placeholder = follows || (v.state.kind === "listed" ? String(v.state.price[field]) : "–");
  const box = (
    <label className="block min-w-0 space-y-1">
      <span className="block truncate text-xs text-muted-foreground">{label}</span>
      <Input
        type="number"
        min={0}
        step="any"
        inputMode="decimal"
        aria-label={`${label} price of ${model}`}
        aria-invalid={(v.state.kind === "half" && (cache ? Number(value) < 0 : value.trim() === "" || Number(value) < 0)) || undefined}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 px-2 text-right tabular-nums @2xl:w-19"
      />
    </label>
  );
  if (!follows) return box;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{box}</TooltipTrigger>
      <TooltipContent>Left empty, it follows the input price.</TooltipContent>
    </Tooltip>
  );
}

function PickModel({ ws, model, matched, onPick }: { ws: string; model: string; matched: boolean; onPick: (e: PriceEntry) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" data-pick aria-label={`Pick a list price for ${model}`}>
              <Search />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{matched ? "Pick another model" : "Pick a model"}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] p-0">
        <EntrySearch
          ws={ws}
          onPick={(e) => {
            onPick(e);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function EntrySearch({ ws, onPick }: { ws: string; onPick: (e: PriceEntry) => void }) {
  const [query, setQuery] = useState("");
  const q = useWsQuery<PriceEntry[]>(ws, "/prices", { key: ["connectors", "price-entries"], staleTime: 5 * 60_000 });
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (q.data ?? []).filter((e) => words.every((w) => e.id.toLowerCase().includes(w)));
  const LIMIT = 50;
  return (
    <Command shouldFilter={false}>
      <CommandInput placeholder="Search the price list" value={query} onValueChange={setQuery} />
      <CommandList>
        <p role="status" className={cn("text-center text-sm text-muted-foreground", (!q.data || !found.length) && "py-6")}>
          {q.isPending ? "Loading the list…" : q.isError ? `Couldn't load the list: ${q.error.message}` : !found.length ? "No model matches." : ""}
        </p>
        <CommandGroup>
          {found.slice(0, LIMIT).map((e) => (
            <CommandItem key={e.id} value={e.id} onSelect={() => onPick(e)}>
              <BrandIcon brand={guessBrand(e.id)} tone="mono" fallback={Cpu} />
              <span className="min-w-0 flex-1 truncate font-mono text-xs" title={e.id}>
                {e.id}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                ${e.price.input} / ${e.price.output}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
        {found.length > LIMIT && <p className="px-3 py-2 text-xs text-muted-foreground tabular-nums">{found.length - LIMIT} more. Type to find one.</p>}
      </CommandList>
    </Command>
  );
}

export function PricesLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading prices">
      <Skeleton className="h-5 w-40" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-20 rounded-lg" />
      ))}
    </div>
  );
}

/** The view in a dialog: from a connector's card, or for one of its models. */
export function CheckPricesDialog({ ws, connector, name, seller, only, onClose }: { ws: string; connector: string; name: string; seller: string; only?: string; onClose: () => void }) {
  const can = useCan(ws)("connectors.manage");
  const q = usePriceCheck(ws, connector);
  // It opens from several places, so there is no one trigger for Radix to give the focus back to.
  const [opener] = useState(() => document.activeElement);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* A click beside it would drop what was typed: Cancel, Close and Escape are there for that. */}
      <DialogContent className="block max-h-[90svh] space-y-5 overflow-y-auto sm:max-w-3xl" onInteractOutside={(e) => e.preventDefault()} onCloseAutoFocus={() => opener instanceof HTMLElement && opener.focus()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Check prices
            {!can && (
              <IconTip label="View only. Changing prices needs connectors.manage.">
                <Lock className="size-4 text-muted-foreground" />
              </IconTip>
            )}
          </DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        {q.isPending ? (
          <PricesLoading />
        ) : q.isError ? (
          <LoadError what="prices" error={q.error} retry={() => void q.refetch()} />
        ) : (
          <CheckPrices
            ws={ws}
            connector={connector}
            seller={seller}
            data={q.data}
            only={only}
            readOnly={!can}
            onSaved={(left) => {
              onClose();
              toast.success(only ? `Price saved for ${only}` : "Prices saved", { description: left && !only ? `${left} still to check` : undefined });
            }}
            footer={({ save, saving }) => (
              <DialogFooter>
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="button" disabled={saving} onClick={save}>
                  {saving ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} {only ? "Save price" : "Save prices"}
                </Button>
              </DialogFooter>
            )}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** On a connector's card: prices somebody should look at, or that they couldn't be loaded. Nothing when all is well. */
export function PricesNote({ ws, data, connector, name, onOpen }: { ws: string; data: Pick<ConnectorsResponse, "price_list" | "prices_to_check">; connector: string; name: string; onOpen: () => void }) {
  const refresh = useRefreshPrices(ws);
  const can = useCan(ws)("connectors.manage");
  const count = data.prices_to_check[connector];
  // Not counted: its models are free.
  if (count === undefined) return null;
  if (listMissing(data.price_list))
    return (
      <span className="relative inline-flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
          <CircleAlert className="size-4" /> Couldn't load prices
          <Hint about="prices that couldn't load">Checking prices is skipped until they load. Runs work, and models without a price show no cost.</Hint>
        </span>
        {can && (
          <Button type="button" size="xs" variant="outline" disabled={refresh.isPending} aria-label={`Try again to load prices for ${name}`} onClick={() => refresh.mutate(undefined)}>
            {refresh.isPending ? <Spinner data-icon="inline-start" /> : <RotateCw data-icon="inline-start" />} Try again
          </Button>
        )}
      </span>
    );
  if (!count) return null;
  return (
    <Button type="button" size="xs" variant="outline" className="relative border-amber-500/40 text-amber-700 dark:text-amber-400" onClick={onOpen}>
      <CircleAlert data-icon="inline-start" /> {plural(count)}
      <span className="sr-only"> on {name}</span>
    </Button>
  );
}

/** A model's price in a table. It opens Check prices for that model, the one place prices change. */
export function PriceCell({ model, typed, listed, onOpen }: { model: string; typed?: TypedPrice; listed?: ListPrice | null; onOpen: () => void }) {
  const price = typed ?? listed?.price;
  const from = typed ? "Custom" : listed?.match ? (listed.match.gone ? "No longer on OpenRouter's list" : listed.match.reseller ? "OpenRouter's price; the provider's may differ" : "OpenRouter's price") : listed ? "A price corev knows by itself" : "No price: runs show no cost";
  return (
    <Tip label={from}>
      <Button type="button" variant="ghost" size="xs" className="font-normal tabular-nums" onClick={onOpen}>
        <span className="sr-only">Price of {model}: </span>
        {price ? `$${price.input} / $${price.output}` : "No price"}
        {typed ? <Pencil className="text-muted-foreground" /> : listed?.match?.gone || !listed ? <CircleAlert className="text-amber-600 dark:text-amber-400" /> : listed.match ? <BrandIcon brand="openrouter" tone="mono" className="size-3 text-muted-foreground" /> : null}
        <span className="sr-only">. {from}</span>
      </Button>
    </Tip>
  );
}
