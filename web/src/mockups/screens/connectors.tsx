import { ArrowRight, Ban, Braces, Building2, Check, CheckCircle2, ChevronLeft, CircleDashed, CircleDollarSign, CircleX, Cloud, Copy, Cpu, ExternalLink, FilterX, FolderGit2, GitBranch, Globe, HardDrive, KeyRound, Layers, List, ListChecks, Lock, LogIn, MoreHorizontal, Pencil, Plug, Plus, RefreshCw, Replace, ScanSearch, Search, SearchX, Server, Settings2, ShieldCheck, SlidersHorizontal, Star, Trash2, User, Wrench, X, Zap } from "lucide-react";
import { type ComponentProps, type ReactElement, type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows, useSelection } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { allowedByPolicy, appInstallations, type GitConnector, gitConnectors, gitErrors, type HostOption, hostOptions, installationRepos, type HostId, hostMeta, type MethodKind, type ModelConnector, type ModelInfo, modelConnectors, modelPresets, policies, presetUrls, probeFor, runLocks } from "../data";
import { Code, HostIcon, HostTile, Kv, LockBadge, Monogram, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { CheckPrices, PricesBadge } from "../prices/check-prices";
import { rowsForPreset, toCheck } from "../prices/data";
import { CheckPricesDialog } from "../prices/dialog";

// ───────────────────────── small helpers ─────────────────────────

function BusyButton({ children, icon, onDone, ms = 900, ...props }: Omit<ComponentProps<typeof Button>, "onClick"> & { icon?: ReactNode; onDone: () => void; ms?: number }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      {...props}
      disabled={busy || props.disabled}
      onClick={(e) => {
        e.stopPropagation();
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

function Yes({ value }: { value: boolean }) {
  return value ? <CheckCircle2 aria-label="Yes" className="size-4 text-emerald-600 dark:text-emerald-400" /> : <X aria-label="No" className="size-4 text-muted-foreground" />;
}

function KindBadge({ kind }: { kind: "hosted" | "local" }) {
  return kind === "local" ? (
    <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
      <HardDrive /> Local
    </Badge>
  ) : (
    <Badge variant="outline">
      <Cloud /> Hosted
    </Badge>
  );
}

/** Model preset → brand. Self-hosted servers without a brand get Server; a custom URL gets Globe. */
const presetBrand: Record<string, BrandId> = {
  Anthropic: "anthropic",
  OpenAI: "openai",
  "Azure OpenAI": "azure",
  "Google Gemini": "googlegemini",
  "AWS Bedrock": "bedrock",
  "Google Vertex": "vertexai",
  OpenRouter: "openrouter",
  Groq: "groq",
  Together: "togetherai",
  Fireworks: "fireworks",
  DeepSeek: "deepseek",
  Mistral: "mistralai",
  xAI: "xai",
  Cerebras: "cerebras",
  Ollama: "ollama",
  "LM Studio": "lmstudio",
  "llama.cpp server": "llamacpp",
  vLLM: "vllm",
  LocalAI: "localai",
  Jan: "jan",
  TGI: "huggingface",
};

function PresetIcon({ preset, tone, className }: { preset: string; tone?: "color" | "mono"; className?: string }) {
  return <BrandIcon brand={presetBrand[preset]} tone={tone} fallback={preset === "Any OpenAI-compatible URL" ? Globe : Server} className={className} />;
}

/** The preset's mark in a tile, for card leads. */
function PresetTile({ preset }: { preset: string }) {
  return (
    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
      <PresetIcon preset={preset} className="size-5" />
    </span>
  );
}

/** A model id with its maker's mark (mono, for table rows). Unknown makers get Cpu. */
function ModelId({ id }: { id: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <BrandIcon brand={guessBrand(id)} tone="mono" fallback={Cpu} />
      <span className="truncate">{id}</span>
    </span>
  );
}

function StatusIcon({ status }: { status: "ok" | "error" | "untested" }) {
  if (status === "ok") return <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  if (status === "error") return <CircleX className="size-4 shrink-0 text-destructive" />;
  return <CircleDashed className="size-4 shrink-0 text-muted-foreground" />;
}

function Tip({ label, children }: { label: string; children: ReactElement }) {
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

function ReplaceSecretDialog({ label, target, open, onOpenChange }: { label: string; target: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Replace {label.toLowerCase()}</DialogTitle>
          <DialogDescription>The saved value for {target} is deleted when you save. corev never shows a saved secret.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="new-secret">New {label.toLowerCase()}</FieldLabel>
          <Input id="new-secret" type="password" placeholder="Paste the new value" autoComplete="off" />
          <FieldDescription>Stored encrypted for this tenant.</FieldDescription>
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            onClick={() => {
              onOpenChange(false);
              toast.success(`${label} replaced for ${target}`, { description: "Test the connection to check it." });
            }}
          >
            <Check data-icon="inline-start" /> Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── models ─────────────────────────

interface LiveStatus {
  status: ModelConnector["status"];
  latency?: string;
  lastTested: string;
}

// The models list matches the Models page: cards or table, filters in the address
// (?provider=…&kind=…&status=…), bulk Test / Remove, and a sheet per connector with its models.

interface ConnRow {
  c: ModelConnector;
  live: LiveStatus;
  isDefault: boolean;
  allowed: boolean;
  /** Prices somebody should look at. */
  prices: number;
}

const connStatus: Record<LiveStatus["status"], { label: string; icon: typeof CheckCircle2; tone: string }> = {
  ok: { label: "Connected", icon: CheckCircle2, tone: "text-emerald-600 dark:text-emerald-400" },
  error: { label: "Error", icon: CircleX, tone: "text-destructive" },
  untested: { label: "Not tested yet", icon: CircleDashed, tone: "text-muted-foreground" },
};

function StatusLine({ live }: { live: LiveStatus }) {
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs">
      <StatusIcon status={live.status} />
      <span className="truncate font-medium">{live.status === "ok" ? `Connected · ${live.latency}` : connStatus[live.status].label}</span>
    </span>
  );
}

function ConnBadges({ r }: { r: ConnRow }) {
  return (
    <>
      <KindBadge kind={r.c.kind} />
      {r.isDefault && (
        <Badge>
          <Star /> Default
        </Badge>
      )}
      {!r.allowed && (
        <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
          <Ban /> Not allowed by policy
        </Badge>
      )}
    </>
  );
}

interface ConnActions {
  test: (r: ConnRow) => void;
  setDefault: (r: ConnRow) => void;
  remove: (r: ConnRow) => void;
  checkPrices: (r: ConnRow) => void;
}

function ConnMenu({ r, a }: { r: ConnRow; a: ConnActions }) {
  return (
    <DropdownMenu>
      <Tip label="More actions">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${r.c.name}`} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem disabled={r.isDefault} onSelect={() => a.setDefault(r)}>
          <Star /> Set as default
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => toast.info("Editing opens the connector form", { description: r.c.name })}>
          <Pencil /> Edit
        </DropdownMenuItem>
        {r.c.kind === "hosted" && (
          <DropdownMenuItem onSelect={() => a.checkPrices(r)}>
            <CircleDollarSign /> Check prices
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={r.isDefault} onSelect={() => a.remove(r)}>
          <Trash2 /> Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ConnectorCard({ r, a, selected, onSelect, onOpen }: { r: ConnRow; a: ConnActions; selected: boolean; onSelect: (v: boolean) => void; onOpen: () => void }) {
  return (
    <Card size="sm" className={cn("relative transition-colors hover:border-primary/40", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <CardCheck checked={selected} onChange={onSelect} label={r.c.name} className="relative mt-2.5" />
          <PresetTile preset={r.c.preset} />
          <div className="min-w-0 space-y-1">
            <CardTitle className="truncate">
              <button type="button" onClick={onOpen} className="min-w-0 truncate text-left after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                {r.c.name}
              </button>
            </CardTitle>
            <CardDescription className="truncate">
              {r.c.preset} · <Code>{r.c.id}</Code>
            </CardDescription>
          </div>
        </div>
        <CardAction className="relative">
          <ConnMenu r={r} a={a} />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <ConnBadges r={r} />
          <span className="relative">
            <PricesBadge count={r.prices} onOpen={() => a.checkPrices(r)} />
          </span>
        </div>
        <dl className="grid gap-1 text-xs">
          <div className="flex min-w-0 gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">Base URL</dt>
            <dd className="min-w-0 truncate font-mono">{r.c.baseUrl}</dd>
          </div>
          <div className="flex min-w-0 gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">Auth</dt>
            <dd className="min-w-0 truncate font-mono">{r.c.auth}</dd>
          </div>
        </dl>
      </CardContent>
      <CardFooter className="relative flex-wrap justify-between gap-2">
        <StatusLine live={r.live} />
        <Button variant="outline" size="xs" onClick={() => a.test(r)} aria-label={`Test ${r.c.name}`}>
          <Zap data-icon="inline-start" /> Test
        </Button>
      </CardFooter>
    </Card>
  );
}

type ModelCap = "tools" | "json";
const capMeta: Record<ModelCap, { label: string; icon: typeof Zap; has: (m: ModelInfo) => boolean }> = {
  tools: { label: "Tools", icon: Wrench, has: (m) => m.tools },
  json: { label: "JSON schema", icon: Braces, has: (m) => m.json },
};

function ConnectorDetail({ r, a }: { r: ConnRow; a: ConnActions }) {
  const { c } = r;
  const [replacing, setReplacing] = useState(false);
  const [query, setQuery] = useState("");
  const [caps, setCaps] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState | null>({ id: "model", dir: "asc" });
  const hasKey = c.auth.includes("••••");
  const q = query.trim().toLowerCase();
  const shown = c.models.filter((m) => m.id.toLowerCase().includes(q) && caps.every((k) => capMeta[k as ModelCap].has(m)));
  const { selected, setSelected, clear } = useSelection(shown.map((m) => m.id));
  const capOpts: FilterOption[] = (Object.keys(capMeta) as ModelCap[]).map((k) => {
    const M = capMeta[k].icon;
    return { value: k, label: capMeta[k].label, icon: <M />, count: c.models.filter(capMeta[k].has).length };
  });
  const columns: Column<ModelInfo>[] = [
    { id: "model", header: "Model", sortValue: (m) => m.id, className: "w-full max-w-0 font-mono text-xs", cell: (m) => <ModelId id={m.id} /> },
    { id: "context", header: "Context", hideBelow: "@2xl", sortValue: (m) => m.context, className: "text-muted-foreground", cell: (m) => m.context },
    { id: "tools", header: "Tools", sortValue: (m) => (m.tools ? 0 : 1), cell: (m) => <Yes value={m.tools} /> },
    { id: "json", header: "JSON schema", hideBelow: "@2xl", sortValue: (m) => (m.json ? 0 : 1), cell: (m) => <Yes value={m.json} /> },
    {
      id: "price",
      header: "$ in / out per 1M",
      align: "right",
      sortValue: (m) => m.priceIn ?? null,
      cell: (m) =>
        c.kind === "hosted" ? (
          <div className="inline-flex items-center gap-1">
            <Input aria-label={`${m.id} input price`} type="number" step="0.01" defaultValue={m.priceIn} className="h-7 w-16 px-1.5 text-right text-xs" />
            <span className="text-muted-foreground">/</span>
            <Input aria-label={`${m.id} output price`} type="number" step="0.01" defaultValue={m.priceOut} className="h-7 w-16 px-1.5 text-right text-xs" />
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">free · local</span>
        ),
    },
    {
      id: "probe",
      header: <span className="sr-only">Probe</span>,
      className: "w-0",
      cell: (m) => (
        <Tip label="Probe tools and JSON schema support">
          <Button variant="ghost" size="icon-sm" aria-label={`Probe ${m.id}`} onClick={() => toast.success(`Probed ${m.id}`, { description: "Checked live in 380 ms" })}>
            <ScanSearch />
          </Button>
        </Tip>
      ),
    },
  ];
  return (
    <>
      <SheetHeader className="border-b">
        <div className="flex min-w-0 items-start gap-3 pr-8">
          <PresetTile preset={c.preset} />
          <div className="min-w-0 space-y-1">
            <SheetTitle className="truncate">{c.name}</SheetTitle>
            <SheetDescription>
              {c.preset} · <Code>{c.id}</Code>
            </SheetDescription>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <ConnBadges r={r} />
            </div>
          </div>
        </div>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Base URL</dt>
            <dd className="truncate font-mono text-xs">{c.baseUrl}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Auth</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <span className="truncate font-mono text-xs">{c.auth}</span>
              {hasKey && (
                <Button variant="outline" size="xs" onClick={() => setReplacing(true)}>
                  <KeyRound data-icon="inline-start" /> Replace
                </Button>
              )}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Status</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <StatusLine live={r.live} />
              <span className="truncate text-xs text-muted-foreground">tested {r.live.lastTested}</span>
            </dd>
          </div>
        </dl>
        {r.live.status === "error" && c.error && (
          <Alert variant="destructive">
            <CircleX />
            <AlertTitle>{c.error}</AlertTitle>
            <AlertDescription>Runs that use this connector fail. Replace the key, then test again.</AlertDescription>
          </Alert>
        )}
        <section className="space-y-2" aria-labelledby="conn-models">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="conn-models" className="mr-auto text-sm font-medium">
              Models
            </h3>
            <PricesBadge count={r.prices} onOpen={() => a.checkPrices(r)} />
            <BusyButton variant="ghost" size="sm" icon={<List data-icon="inline-start" />} onDone={() => (c.status === "error" ? toast.error(`Couldn't list models on ${c.name}`, { description: c.error }) : toast.success(`${c.models.length} models on ${c.name}`))}>
              List models
            </BusyButton>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="h-8 w-full sm:w-56">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput placeholder="Search models" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search models" />
            </InputGroup>
            <MultiSelectFilter label="Supports" icon={SlidersHorizontal} options={capOpts} value={caps} onChange={setCaps} />
            {(q || caps.length > 0) && (
              <Button size="sm" variant="ghost" className="h-8" onClick={() => (setQuery(""), setCaps([]))}>
                Reset
              </Button>
            )}
            <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
              {shown.length} of {c.models.length}
            </span>
          </div>
          <div className="overflow-hidden rounded-lg border">
            <DataTable label={`${c.name} models`} rows={shown} columns={columns} rowId={(m) => m.id} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} empty="No model matches." />
          </div>
          <BulkBar count={selected.size} onClear={clear}>
            <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => (toast.success(`Probed ${selected.size} ${selected.size === 1 ? "model" : "models"}`), clear())}>
              <ScanSearch /> Probe
            </Button>
          </BulkBar>
        </section>
      </div>
      <SheetFooter className="flex-row flex-wrap justify-between border-t">
        <ConnMenu r={r} a={a} />
        <Button variant="outline" size="sm" onClick={() => a.test(r)}>
          <Zap data-icon="inline-start" /> Test
        </Button>
      </SheetFooter>
      <ReplaceSecretDialog label="API key" target={c.name} open={replacing} onOpenChange={setReplacing} />
    </>
  );
}

function AddConnectorDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { edition } = useNav();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [preset, setPreset] = useState(modelPresets[0]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [antAuth, setAntAuth] = useState<"key" | "profile">("key");

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) setTimeout(() => setStep(1), 200);
  };

  const pick = (p: (typeof modelPresets)[number]) => {
    setPreset(p);
    setName(p.name === "Any OpenAI-compatible URL" ? "" : p.name);
    setUrl(presetUrls[p.name] ?? "");
    setAntAuth("key");
    setStep(2);
  };

  const onLocalhost = /localhost|127\.0\.0\.1/.test(url);
  const probed = probeFor(preset.name, preset.kind);
  // Models on your own hardware are free, so they have no prices step.
  const priced = preset.kind === "hosted";
  const save = (left = 0) => {
    close(false);
    toast.success(`Added ${name || preset.name}`, { description: left ? `${left} ${left === 1 ? "price" : "prices"} to check on its card` : undefined });
  };
  const showKey = !(preset.name === "Anthropic" && edition === "personal" && antAuth === "profile");

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex min-w-0 items-center gap-2">
            {step > 1 && <PresetIcon preset={preset.name} />}
            <span className="min-w-0 truncate">{step === 1 ? "Add a model connector" : step === 2 ? `Connect ${preset.name}` : step === 4 ? "Check prices" : `${name || preset.name}: probe result`}</span>
          </DialogTitle>
          <DialogDescription>
            {step === 1 ? "Pick a preset. It sets the base URL, auth style, how models are listed and the capability probe." : step === 2 ? preset.note : step === 4 ? name || preset.name : "Capabilities are probed once. You can edit them later."}
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4">
          {step === 1 && (
            <div className="space-y-5 pb-1">
              {(["hosted", "local"] as const).map((kind) => (
                <section key={kind} className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    {kind === "hosted" ? <Cloud className="size-3.5" /> : <HardDrive className="size-3.5" />}
                    {kind === "hosted" ? "Hosted" : "Local & self-hosted"}
                  </h3>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {modelPresets
                      .filter((p) => p.kind === kind)
                      .map((p) => (
                        <Item key={p.name} variant="outline" size="sm" asChild className="cursor-pointer flex-nowrap hover:bg-muted/50">
                          <button type="button" onClick={() => pick(p)}>
                            <ItemMedia>
                              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border bg-background">
                                <PresetIcon preset={p.name} className="size-5" />
                              </span>
                            </ItemMedia>
                            <ItemContent className="min-w-0">
                              <ItemTitle>{p.name}</ItemTitle>
                              <ItemDescription className="line-clamp-1 text-xs">{p.note}</ItemDescription>
                            </ItemContent>
                          </button>
                        </Item>
                      ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {step === 2 && (
            <FieldGroup className="pb-1">
              <Field>
                <FieldLabel htmlFor="cn-name">Name</FieldLabel>
                <Input id="cn-name" value={name} placeholder="e.g. vLLM (gpu-02)" onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="cn-url">Base URL</FieldLabel>
                <Input id="cn-url" className="font-mono text-xs" value={url} placeholder="https://…" onChange={(e) => setUrl(e.target.value)} />
                {onLocalhost && (
                  <Alert>
                    <BrandIcon brand="docker" />
                    <AlertTitle>Running corev in Docker?</AlertTitle>
                    <AlertDescription>
                      <p>
                        Inside the container, <Code>localhost</Code> is the container itself. Use <Code>host.docker.internal</Code> to reach {preset.name} on your machine.
                      </p>
                      <Button variant="link" size="xs" className="h-auto px-0" onClick={() => setUrl(url.replace(/localhost|127\.0\.0\.1/, "host.docker.internal"))}>
                        <Replace data-icon="inline-start" /> Use host.docker.internal
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
              </Field>
              {preset.name === "Anthropic" && edition === "personal" && (
                <Field>
                  <FieldLabel>Auth</FieldLabel>
                  <RadioGroup value={antAuth} onValueChange={(v) => setAntAuth(v as "key" | "profile")} className="sm:grid-cols-2">
                    <FieldLabel htmlFor="ant-key">
                      <Field orientation="horizontal">
                        <RadioGroupItem value="key" id="ant-key" />
                        <FieldContent>
                          <FieldTitle>
                            <KeyRound className="size-4 text-muted-foreground" /> API key
                          </FieldTitle>
                          <FieldDescription>Paste a key from the Anthropic Console.</FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                    <FieldLabel htmlFor="ant-profile">
                      <Field orientation="horizontal">
                        <RadioGroupItem value="profile" id="ant-profile" />
                        <FieldContent>
                          <FieldTitle>
                            <BrandIcon brand="anthropic" tone="mono" /> ant auth login profile
                          </FieldTitle>
                          <FieldDescription>Uses the profile on this machine.</FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                  </RadioGroup>
                </Field>
              )}
              {showKey && (
                <Field>
                  <FieldLabel htmlFor="cn-key">
                    API key {preset.kind === "local" && <span className="font-normal text-muted-foreground">(optional)</span>}
                  </FieldLabel>
                  <Input id="cn-key" type="password" autoComplete="off" placeholder={preset.kind === "local" ? "Only if the server asks for one" : "Paste the key"} />
                  <FieldDescription>Stored encrypted. You can replace it later, but never view it.</FieldDescription>
                </Field>
              )}
            </FieldGroup>
          )}

          {step === 3 && (
            <div className="space-y-4 pb-1">
              <Alert>
                <CheckCircle2 className="text-emerald-600 dark:text-emerald-400" />
                <AlertTitle>Connected · {preset.kind === "local" ? "41 ms" : "388 ms"}</AlertTitle>
                <AlertDescription>
                  Found {probed.length} models at <span className="break-all font-mono text-xs">{url || "the base URL"}</span>.
                </AlertDescription>
              </Alert>
              <div className="overflow-hidden rounded-lg border">
                <DataTable
                  label="Models found"
                  rows={probed}
                  rowId={(m) => m.id}
                  columns={[
                    { id: "model", header: "Model", sortValue: (m) => m.id, className: "w-full max-w-0 font-mono text-xs", cell: (m) => <ModelId id={m.id} /> },
                    { id: "context", header: "Context", sortValue: (m) => m.context, className: "text-muted-foreground", cell: (m) => m.context },
                    { id: "tools", header: "Tools", sortValue: (m) => (m.tools ? 0 : 1), cell: (m) => <Yes value={m.tools} /> },
                    { id: "json", header: "JSON schema", hideBelow: "@xl", sortValue: (m) => (m.json ? 0 : 1), cell: (m) => <Yes value={m.json} /> },
                    { id: "local", header: "Local", hideBelow: "@xl", cell: () => <Yes value={preset.kind === "local"} /> },
                  ]}
                />
              </div>
              <p className="text-xs text-muted-foreground">Agents explore with tools when a model supports tool calling. Without it, they get the files packed into the prompt.</p>
            </div>
          )}

          {step === 4 && (
            <CheckPrices
              rows={rowsForPreset(preset.name, probed.map((m) => m.id))}
              footer={(left) => (
                <div className="flex flex-col-reverse gap-2 border-t py-4 sm:flex-row sm:justify-end">
                  <Button variant="outline" className="sm:mr-auto" onClick={() => setStep(3)}>
                    <ChevronLeft data-icon="inline-start" /> Back
                  </Button>
                  {left > 0 ? (
                    <Button variant="outline" onClick={() => save(left)}>
                      Skip the rest and save <ArrowRight data-icon="inline-end" />
                    </Button>
                  ) : (
                    <Button onClick={() => save()}>
                      <Check data-icon="inline-start" /> Save connector
                    </Button>
                  )}
                </div>
              )}
            />
          )}
        </div>

        {(step === 2 || step === 3) && (
          <DialogFooter>
            <Button variant="outline" onClick={() => setStep(step === 3 ? 2 : 1)}>
              <ChevronLeft data-icon="inline-start" /> Back
            </Button>
            {step === 2 ? (
              <BusyButton ms={1200} icon={<Zap data-icon="inline-start" />} disabled={!url && preset.name !== "Anthropic"} onDone={() => setStep(3)}>
                Test & probe
              </BusyButton>
            ) : priced ? (
              <Button onClick={() => setStep(4)}>
                Check prices <ArrowRight data-icon="inline-end" />
              </Button>
            ) : (
              <Button onClick={() => save()}>
                <Check data-icon="inline-start" /> Save connector
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── git hosts ─────────────────────────

function DeviceFlow() {
  const [state, setState] = useState<"idle" | "waiting" | "done">("idle");
  useEffect(() => {
    if (state !== "waiting") return;
    const t = setTimeout(() => setState("done"), 4000);
    return () => clearTimeout(t);
  }, [state]);

  if (state === "idle") {
    return (
      <div className="space-y-3 rounded-lg border p-3">
        <p className="text-sm text-muted-foreground">
          corev runs <Code>gh auth login --web</Code> in this workspace's sandbox. The token stays in this workspace and doesn't touch the machine login.
        </p>
        <Button size="sm" onClick={() => setState("waiting")}>
          <LogIn data-icon="inline-start" /> Start login
        </Button>
      </div>
    );
  }
  if (state === "waiting") {
    return (
      <div className="space-y-3 rounded-lg border bg-muted/30 p-4 text-center">
        <p className="text-sm text-muted-foreground">Enter code</p>
        <div className="flex items-center justify-center gap-2">
          <span className="font-mono text-2xl font-semibold tracking-widest">4F2C-9A1B</span>
          <Tip label="Copy code">
            <Button variant="ghost" size="icon-sm" aria-label="Copy code" onClick={() => copy("4F2C-9A1B")}>
              <Copy />
            </Button>
          </Tip>
        </div>
        <p className="text-sm">
          at <span className="font-mono">github.com/login/device</span>
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="outline" size="sm" onClick={() => toast.info("Opens github.com/login/device in a new tab")}>
            <BrandIcon brand="github" tone="mono" /> Open GitHub <ExternalLink data-icon="inline-end" />
          </Button>
        </div>
        <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-3" /> Waiting for GitHub · code expires in 15 min
        </p>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 rounded-lg border p-3 text-sm">
      <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
      Logged in as <span className="font-medium">@you</span> for this workspace.
    </div>
  );
}

function MethodFields({ kind, host, defaultUrl }: { kind: MethodKind; host: HostOption; defaultUrl?: string }) {
  const { edition } = useNav();
  const [folders, setFolders] = useState(["~/code", "~/work"]);
  const [folder, setFolder] = useState("");
  const [created, setCreated] = useState(false);
  const [ghSource, setGhSource] = useState<"machine" | "workspace">("machine");
  const tenant = edition === "personal" ? "workspace" : "organization";

  const tokenField = (
    <Field>
      <FieldLabel htmlFor="gh-token">Token</FieldLabel>
      <Input id="gh-token" type="password" autoComplete="off" placeholder="Paste the token" />
      <FieldDescription>Stored encrypted. You can replace it later, but never view it.</FieldDescription>
    </Field>
  );

  switch (kind) {
    case "manifest":
      return (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="gh-org">GitHub organization (optional)</FieldLabel>
            <Input id="gh-org" placeholder="acme" />
            <FieldDescription>Leave empty to create the app on your personal account.</FieldDescription>
          </Field>
          <div className="space-y-2 rounded-lg border p-3 text-sm">
            <p className="text-muted-foreground">
              corev opens GitHub with a prefilled app manifest. You confirm there, GitHub sends the app's keys back, and corev stores them encrypted for this {tenant}. Then you pick the repos to install it on.
            </p>
            {created ? (
              <p className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" /> App <span className="font-mono text-xs">corev-acme-2</span> created. Install it on the repos you want reviewed.
              </p>
            ) : (
              <BusyButton size="sm" ms={1400} icon={<BrandIcon brand="github" tone="mono" />} onDone={() => setCreated(true)}>
                Create app on github.com <ExternalLink data-icon="inline-end" />
              </BusyButton>
            )}
          </div>
        </FieldGroup>
      );
    case "device":
      return (
        <FieldGroup>
          <RadioGroup value={ghSource} onValueChange={(v) => setGhSource(v as "machine" | "workspace")}>
            <FieldLabel htmlFor="gh-machine">
              <Field orientation="horizontal">
                <RadioGroupItem value="machine" id="gh-machine" />
                <FieldContent>
                  <FieldTitle>
                    <BrandIcon brand="github" tone="mono" /> Use this machine's gh login
                  </FieldTitle>
                  <FieldDescription>Logged in to github.com as @you.</FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
            <FieldLabel htmlFor="gh-ws">
              <Field orientation="horizontal">
                <RadioGroupItem value="workspace" id="gh-ws" />
                <FieldContent>
                  <FieldTitle>
                    <LogIn className="size-4 text-muted-foreground" /> Log in for this workspace
                  </FieldTitle>
                  <FieldDescription>A separate GitHub account, for example a client's.</FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
          </RadioGroup>
          {ghSource === "workspace" && <DeviceFlow />}
        </FieldGroup>
      );
    case "cli":
      return (
        <div className="flex items-start gap-2 rounded-lg border p-3 text-sm">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="flex min-w-0 flex-wrap items-center gap-x-1">
            <BrandIcon brand="gitlab" tone="mono" /> Found <Code>glab</Code> 1.48, logged in to gitlab.com as <span className="font-medium">@you</span>.
          </span>
        </div>
      );
    case "token":
      return <FieldGroup>{tokenField}</FieldGroup>;
    case "server":
      return (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="gh-url">{host.id === "azure" ? "Organization URL" : "Server URL"}</FieldLabel>
            <Input id="gh-url" className="font-mono text-xs" defaultValue={host.id === "github" ? "https://github.acme.dev" : host.id === "gitlab" ? "https://gitlab.acme.dev" : defaultUrl} />
          </Field>
          {tokenField}
        </FieldGroup>
      );
    case "oauth":
      return <GitLabOAuth />;
    case "folders":
      return (
        <div className="space-y-2">
          {folders.map((f) => (
            <div key={f} className="flex items-center gap-2 rounded-lg border px-3 py-2">
              <FolderGit2 className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{f}</span>
              <Tip label="Remove folder">
                <Button variant="ghost" size="icon-xs" aria-label={`Remove ${f}`} onClick={() => setFolders(folders.filter((x) => x !== f))}>
                  <X />
                </Button>
              </Tip>
            </div>
          ))}
          <div className="flex gap-2">
            <Input className="font-mono text-xs" placeholder="~/projects" value={folder} onChange={(e) => setFolder(e.target.value)} />
            <Button
              variant="outline"
              disabled={!folder.trim()}
              onClick={() => {
                setFolders([...folders, folder.trim()]);
                setFolder("");
              }}
            >
              <Plus data-icon="inline-start" /> Add
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">corev opens repos under these folders only, read-only. It finds 9 repos under the two above.</p>
        </div>
      );
  }
}

const glScopes = [
  { id: "api", why: "read merge requests and post comments as the member" },
  { id: "read_user", why: "match the member to their corev account" },
  { id: "openid", why: "sign-in" },
  { id: "profile", why: "name and avatar" },
  { id: "email", why: "verified email for org policies" },
];

/** GitLab OAuth application: members sign in with GitLab and post as themselves. Tokens stay for the bot. */
function GitLabOAuth() {
  const [authorized, setAuthorized] = useState(false);
  const callback = "https://corev.acme.dev/api/auth/gitlab/callback";
  return (
    <ol className="space-y-6">
      <li className="space-y-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums">1</span> Create the application in GitLab
        </p>
        <p className="text-sm text-muted-foreground">
          Instance-wide: Admin area → Applications. For one group: the group's Settings → Applications. Tick Confidential; tick Trusted (admins only) to skip the consent screen.
        </p>
        <Field>
          <FieldLabel htmlFor="gl-cb">Redirect URI</FieldLabel>
          <InputGroup>
            <InputGroupInput id="gl-cb" readOnly className="font-mono text-xs" value={callback} />
            <InputGroupAddon align="inline-end">
              <Tip label="Copy redirect URI">
                <Button variant="ghost" size="icon-xs" aria-label="Copy redirect URI" onClick={() => copy(callback)}>
                  <Copy />
                </Button>
              </Tip>
            </InputGroupAddon>
          </InputGroup>
        </Field>
        <div className="space-y-1.5">
          <p className="text-sm">Scopes</p>
          <ul className="divide-y rounded-lg border">
            {glScopes.map((sc) => (
              <li key={sc.id} className="flex flex-wrap items-baseline gap-x-2 px-3 py-1.5">
                <Code>{sc.id}</Code>
                <span className="text-xs text-muted-foreground">{sc.why}</span>
              </li>
            ))}
          </ul>
        </div>
        <Button variant="outline" size="sm" onClick={() => toast.info("Opens Admin area → Applications on gitlab.acme.dev")}>
          <BrandIcon brand="gitlab" /> Open GitLab applications <ExternalLink data-icon="inline-end" />
        </Button>
      </li>
      <li className="space-y-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums">2</span> Paste what GitLab shows
        </p>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="gl-url">GitLab URL</FieldLabel>
            <Input id="gl-url" className="font-mono text-xs" defaultValue="https://gitlab.acme.dev" />
          </Field>
          <Field>
            <FieldLabel htmlFor="gl-app">Application ID</FieldLabel>
            <Input id="gl-app" className="font-mono text-xs" placeholder="Paste the application ID" />
          </Field>
          <Field>
            <FieldLabel htmlFor="gl-secret">Secret</FieldLabel>
            <Input id="gl-secret" type="password" autoComplete="off" placeholder="Paste the secret" />
            <FieldDescription>Stored encrypted. You can replace it later, but never view it.</FieldDescription>
          </Field>
        </FieldGroup>
      </li>
      <li className="space-y-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums">3</span> Try it with your account
        </p>
        {authorized ? (
          <p className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              Signed in as <span className="font-mono text-xs">@maya.chen</span> on gitlab.acme.dev. Members can now sign in with GitLab and post reviews as themselves.
            </span>
          </p>
        ) : (
          <BusyButton size="sm" ms={1400} icon={<BrandIcon brand="gitlab" />} onDone={() => setAuthorized(true)}>
            Authorize with GitLab <ExternalLink data-icon="inline-end" />
          </BusyButton>
        )}
        <p className="text-xs text-muted-foreground">A group or project token can stay next to it for the corev bot, polling and members who haven't signed in.</p>
      </li>
    </ol>
  );
}

export function AddGitHostDialog({ open, onOpenChange, initialHost, initialMethod }: { open: boolean; onOpenChange: (o: boolean) => void; initialHost?: string; initialMethod?: string }) {
  const { edition } = useNav();
  const options = hostOptions.filter((h) => h.editions.includes(edition));
  const [host, setHost] = useState<HostOption | null>(() => options.find((h) => h.id === initialHost) ?? null);
  const [method, setMethod] = useState(initialMethod ?? "");
  const methods = host ? host.methods.filter((m) => m.editions.includes(edition)) : [];
  const current = methods.find((m) => m.id === method) ?? methods[0];

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) setTimeout(() => setHost(null), 200);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex min-w-0 items-center gap-2">
            {host && <HostIcon host={host.host} tone="color" />}
            <span className="min-w-0 truncate">{host ? `Connect ${host.name}` : "Add a git host"}</span>
          </DialogTitle>
          <DialogDescription>{host ? "Choose how corev signs in. You can add more than one connector per host." : "Where your pull requests live. corev reads diffs and posts comments there."}</DialogDescription>
        </DialogHeader>
        <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4">
          {!host ? (
            <div className="grid gap-2 pb-1 sm:grid-cols-2">
              {options.map((h) => (
                <Item key={h.id} variant="outline" size="sm" asChild className="cursor-pointer flex-nowrap hover:bg-muted/50">
                  <button
                    type="button"
                    onClick={() => {
                      setHost(h);
                      setMethod(h.methods.filter((m) => m.editions.includes(edition))[0]?.id ?? "");
                    }}
                  >
                    <ItemMedia>
                      <HostTile host={h.host} />
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle>{h.name}</ItemTitle>
                      <ItemDescription className="line-clamp-1 text-xs">{h.note}</ItemDescription>
                    </ItemContent>
                  </button>
                </Item>
              ))}
            </div>
          ) : (
            <div className="space-y-5 pb-1">
              {methods.length > 1 && (
                <RadioGroup value={current?.id} onValueChange={setMethod}>
                  {methods.map((m) => (
                    <FieldLabel key={m.id} htmlFor={`m-${m.id}`}>
                      <Field orientation="horizontal">
                        <RadioGroupItem value={m.id} id={`m-${m.id}`} />
                        <FieldContent>
                          <FieldTitle>{m.label}</FieldTitle>
                          <FieldDescription>{m.description}</FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                  ))}
                </RadioGroup>
              )}
              {methods.length === 1 && current && <p className="text-sm text-muted-foreground">{current.description}</p>}
              {current && <MethodFields key={`${host.id}-${current.id}`} kind={current.kind} host={host} defaultUrl={host.defaultUrl} />}
            </div>
          )}
        </div>
        {host && (
          <DialogFooter>
            <Button variant="outline" onClick={() => setHost(null)}>
              <ChevronLeft data-icon="inline-start" /> Back
            </Button>
            <BusyButton
              ms={1100}
              onDone={() => {
                close(false);
                toast.success(`Connected ${host.name}`, { description: `${current?.label ?? ""} · test it, then add repositories` });
              }}
              icon={<Plug data-icon="inline-start" />}
            >
              Connect
            </BusyButton>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ManageReposDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [installation, setInstallation] = useState(appInstallations[0].id);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set(installationRepos.filter((r) => r.selected).map((r) => r.name)));
  const shown = installationRepos.filter((r) => r.name.includes(query.trim().toLowerCase()));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BrandIcon brand="github" /> Manage repos · corev-acme
          </DialogTitle>
          <DialogDescription>Repos the installation can see. Pick the ones corev lists and reviews.</DialogDescription>
        </DialogHeader>
        <div className="-mx-4 min-h-0 flex-1 space-y-4 overflow-y-auto px-4">
          <Field>
            <FieldLabel>Installation</FieldLabel>
            <Select value={installation} onValueChange={setInstallation}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {appInstallations.map((i) => (
                  <SelectItem key={i.id} value={i.id}>{i.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Input placeholder="Filter repos" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter repos" />
          <div className="divide-y rounded-lg border">
            {shown.map((r) => (
              <Label key={r.name} className="cursor-pointer gap-3 px-3 py-2.5 font-normal hover:bg-muted/50">
                <Checkbox
                  checked={selected.has(r.name)}
                  onCheckedChange={(v) => {
                    const next = new Set(selected);
                    if (v) next.add(r.name);
                    else next.delete(r.name);
                    setSelected(next);
                  }}
                />
                <FolderGit2 className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{r.name}</span>
                <Badge variant="outline" className="text-muted-foreground">
                  {r.private ? <Lock /> : <Globe />}
                  {r.private ? "Private" : "Public"}
                </Badge>
              </Label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            To give the app access to more repos, change the installation on GitHub.{" "}
            <Button variant="link" size="xs" className="h-auto px-0" onClick={() => toast.info("Opens the installation settings on github.com")}>
              <BrandIcon brand="github" tone="mono" className="size-3" /> Open on GitHub <ExternalLink data-icon="inline-end" />
            </Button>
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            onClick={() => {
              onOpenChange(false);
              toast.success(`${selected.size} repos selected`, { description: "New repos appear in Repositories with default settings." });
            }}
          >
            <Check data-icon="inline-start" /> Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface AppInstall {
  account: string;
  kind: "Organization" | "User";
  repos: string;
}

const appInstalls: Record<string, AppInstall[]> = {
  g1: [
    { account: "acme", kind: "Organization", repos: "12 selected repos" },
    { account: "acme-labs", kind: "Organization", repos: "All repos (31)" },
    { account: "maya-chen", kind: "User", repos: "2 selected repos" },
  ],
};

/** Where a GitHub App is installed, and installing it on one more user or org account. */
function AppInstalls({ g }: { g: GitConnector }) {
  const { edition } = useNav();
  const [list, setList] = useState(appInstalls[g.id] ?? []);
  const [open, setOpen] = useState(false);
  const app = g.name.split(" · ")[1] ?? "corev";
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">Installed on</p>
      <ul className="divide-y rounded-lg border">
        {list.map((a) => (
          <li key={a.account} className="flex items-center gap-2 px-2.5 py-2">
            <Monogram text={a.account.slice(0, 2).toUpperCase()} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 truncate text-sm">
                {a.account}
                {a.kind === "Organization" ? <Building2 className="size-3.5 shrink-0 text-muted-foreground" aria-label="Organization" /> : <User className="size-3.5 shrink-0 text-muted-foreground" aria-label="User account" />}
              </p>
              <p className="truncate text-xs text-muted-foreground">{a.repos}</p>
            </div>
            <Tip label={`Change ${a.account}'s installation on GitHub`}>
              <Button variant="ghost" size="icon-sm" aria-label={`Configure the installation on ${a.account}`} onClick={() => toast.info(`Opens github.com/${a.kind === "User" ? "settings" : `organizations/${a.account}/settings`}/installations`)}>
                <Settings2 />
              </Button>
            </Tip>
          </li>
        ))}
      </ul>
      <Button variant="outline" size="sm" className="w-full" onClick={() => setOpen(true)}>
        <Plus data-icon="inline-start" /> Install on another account
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BrandIcon brand="github" /> Install {app} on another account
            </DialogTitle>
            <DialogDescription>GitHub opens the app's install page. Pick a user or organization, then its repos. GitHub sends you back here and the account shows up in the list.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1.5 text-sm text-muted-foreground">
            <li className="flex gap-2">
              <Building2 className="mt-0.5 size-4 shrink-0" /> Only an owner can install it on an organization. Members can ask; GitHub sends the owner a request.
            </li>
            <li className="flex gap-2">
              <Lock className="mt-0.5 size-4 shrink-0" /> The app is private to this {edition === "personal" ? "workspace" : "organization"}. Other people's accounts need their own corev.
            </li>
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <BusyButton
              ms={1500}
              icon={<BrandIcon brand="github" tone="mono" />}
              onDone={() => {
                setOpen(false);
                setList([...list, { account: "globex", kind: "Organization", repos: "3 selected repos" }]);
                toast.success(`Installed ${app} on globex`, { description: "3 repos. They appear in Repositories with default settings." });
              }}
            >
              Continue on github.com <ExternalLink data-icon="inline-end" />
            </BusyButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function GitHostCard({ g }: { g: GitConnector }) {
  const { edition } = useNav();
  const [manage, setManage] = useState(false);
  const [oauth, setOauth] = useState(false);
  const glOauth = g.host === "gitlab" && edition === "enterprise";
  const [login, setLogin] = useState(false);
  const [status, setStatus] = useState(g.status);
  const [tested, setTested] = useState(g.lastTested);
  const error = gitErrors[g.id];

  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <HostTile host={g.host} size="lg" />
          <div className="min-w-0 space-y-1">
            <CardTitle className="truncate">{g.name}</CardTitle>
            <CardDescription className="truncate font-mono text-xs">{g.url}</CardDescription>
          </div>
        </div>
        <CardAction>
          <DropdownMenu>
            <Tip label="More actions">
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${g.name}`}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => toast.info("Editing opens the connector form", { description: g.name })}>
                <Pencil /> Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => toast.info(`${g.name} would be removed`, { description: `${g.repos} repos stop being reviewed.` })}>
                <Trash2 /> Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="divide-y">
          <Kv k="Auth">{g.auth}</Kv>
          {!appInstalls[g.id] && <Kv k="Account">{g.account}</Kv>}
          <Kv k="Repos">{g.repos}</Kv>
        </div>
        {appInstalls[g.id] && <AppInstalls g={g} />}
        {glOauth && (
          <div className="flex items-start justify-between gap-3 rounded-lg border p-2.5">
            <div className="min-w-0">
              <p className="text-sm">OAuth application</p>
              <p className="text-xs text-muted-foreground">Not set up. Lets members sign in with GitLab and post reviews as themselves.</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => setOauth(true)}>
              <Plus data-icon="inline-start" /> Set up
            </Button>
          </div>
        )}
        <div className="flex flex-wrap gap-1">
          {g.capabilities.map((c) => (
            <Badge key={c} variant="secondary">{c}</Badge>
          ))}
        </div>
        <div className="mt-auto flex min-w-0 items-center gap-2 text-xs">
          <StatusIcon status={status} />
          <span className="font-medium">{status === "ok" ? "Connected" : status === "error" ? "Error" : "Not tested"}</span>
          <span className="truncate text-muted-foreground">tested {tested}</span>
        </div>
        {status === "error" && error && <p className="text-xs text-destructive">{error}. Replace the token, then test again.</p>}
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <BusyButton
          variant="outline"
          size="sm"
          icon={<Zap data-icon="inline-start" />}
          onDone={() => {
            setTested("just now");
            if (error) {
              setStatus("error");
              toast.error(`${g.name}: ${error}`);
            } else {
              setStatus("ok");
              toast.success(`${g.name} is reachable`, { description: `${g.account} · ${g.repos} repos` });
            }
          }}
        >
          Test
        </BusyButton>
        {g.auth === "GitHub App" && (
          <Button variant="ghost" size="sm" onClick={() => setManage(true)}>
            <ListChecks data-icon="inline-start" /> Manage repos
          </Button>
        )}
        {g.id === "g2" && edition === "personal" && (
          <Button variant="ghost" size="sm" onClick={() => setLogin(true)}>
            <LogIn data-icon="inline-start" /> Log in for this workspace
          </Button>
        )}
        {error && (
          <Button variant="ghost" size="sm" onClick={() => toast.info("Opens the replace token dialog", { description: g.name })}>
            <KeyRound data-icon="inline-start" /> Replace token
          </Button>
        )}
      </CardFooter>
      {g.auth === "GitHub App" && <ManageReposDialog open={manage} onOpenChange={setManage} />}
      {glOauth && <AddGitHostDialog open={oauth} onOpenChange={setOauth} initialHost="gitlab" initialMethod="oauth" />}
      {g.id === "g2" && (
        <Dialog open={login} onOpenChange={setLogin}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <BrandIcon brand="github" /> Log in to GitHub for this workspace
              </DialogTitle>
              <DialogDescription>Use a different GitHub account here than the one on this machine.</DialogDescription>
            </DialogHeader>
            <DeviceFlow />
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

/** No git host yet: one button per host, each opening the connect dialog on that host. */
export function ConnectHostEmpty({ onPick }: { onPick: (id: string) => void }) {
  const { edition } = useNav();
  const options = hostOptions.filter((h) => h.editions.includes(edition));
  return (
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <GitBranch />
        </EmptyMedia>
        <EmptyTitle>Connect a git host</EmptyTitle>
        <EmptyDescription>corev needs one to read pull requests and post its comments. You can add more later.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="max-w-xl">
        <div className="grid w-full gap-2 sm:grid-cols-2">
          {options.map((h) => (
            <Button key={h.id} variant="outline" className="h-auto justify-start py-2" onClick={() => onPick(h.id)}>
              <HostIcon host={h.host} tone="color" />
              <span className="truncate">{h.name}</span>
            </Button>
          ))}
        </div>
      </EmptyContent>
    </Empty>
  );
}

// ───────────────────────── page ─────────────────────────

// Git hosts → More hosts, as on the page: a tile per host to add an account, then the
// accounts as cards or table with filters (?host=…&check=…) and bulk Test / Remove.
const MORE_HOSTS: { host: HostId; name: string; blurb: string }[] = [
  { host: "gitea", name: "Gitea / Forgejo", blurb: "Codeberg, Forgejo and Gitea servers. Posts one comment-only review." },
  { host: "bitbucket", name: "Bitbucket", blurb: "Cloud and Data Center. Posts inline comments and a summary." },
  { host: "azure", name: "Azure DevOps", blurb: "Services and Server. Posts threads; never votes." },
];
const checkMeta: Record<GitConnector["status"], { label: string; icon: typeof CheckCircle2; tone: string }> = {
  ok: { label: "Works", icon: CheckCircle2, tone: "text-emerald-600 dark:text-emerald-400" },
  error: { label: "Test failed", icon: CircleX, tone: "text-destructive" },
  untested: { label: "Not tested yet", icon: CircleDashed, tone: "text-muted-foreground" },
};

function HostAccounts({ accounts, onAdd }: { accounts: GitConnector[]; onAdd: (id?: string) => void }) {
  const { go, screen, params } = useNav();
  const [list, setList] = useState(accounts);
  const [query, setQuery] = useState("");
  const [view, setView] = useViewMode("host-accounts", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const setParam = (k: string, v: string[]) => go(screen, { ...params, [k]: joinParam(v) });
  const hosts = listParam(params, "host");
  const checks = listParam(params, "check");
  const accts = list.filter((g) => g.host !== "local");
  const local = list.find((g) => g.host === "local");
  const text = query.trim().toLowerCase();
  const shown = accts.filter((g) => (!hosts.length || hosts.includes(g.host)) && (!checks.length || checks.includes(g.status)) && [g.name, g.url, g.account].some((x) => x.toLowerCase().includes(text)));
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((g) => g.id));
  const picked = shown.filter((g) => selected.has(g.id));
  const filtered = !!(text || hosts.length || checks.length);
  const resetFilters = () => {
    setQuery("");
    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => !["host", "check"].includes(k))));
  };
  const hostOpts: FilterOption[] = [...countBy(accts, (g) => g.host)].map(([h, n]) => ({ value: h, label: hostMeta[h as HostId].name, icon: <HostIcon host={h as HostId} />, count: n }));
  const checkCount = countBy(accts, (g) => g.status);
  const checkOpts: FilterOption[] = (Object.keys(checkMeta) as GitConnector["status"][]).map((k) => {
    const M = checkMeta[k].icon;
    return { value: k, label: checkMeta[k].label, icon: <M className={checkMeta[k].tone} />, count: checkCount.get(k) ?? 0 };
  });
  const test = (g: GitConnector) => (g.status === "error" ? toast.error(`${g.name}: the test failed`, { description: gitErrors[g.id] }) : toast.success(`${g.name}: acts as ${g.account}`));
  const removeOne = (g: GitConnector) => {
    setList((l) => l.filter((x) => x.id !== g.id));
    toast.success(`Removed ${g.name}`);
  };
  const actionsCell = (g: GitConnector) => (
    <div className="flex items-center justify-end gap-1">
      <Tip label="Test: ask the host who this account is">
        <Button variant="ghost" size="icon-sm" aria-label={`Test ${g.name}`} onClick={() => test(g)}>
          <RefreshCw />
        </Button>
      </Tip>
      <DropdownMenu>
        <Tip label="More actions">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${g.name}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => toast.info("Editing opens the account form", { description: g.name })}>
            <Pencil /> Edit
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => removeOne(g)}>
            <Trash2 /> Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
  const checkLine = (g: GitConnector) => (
    <span className="flex min-w-0 items-center gap-2 text-xs">
      <StatusIcon status={g.status} />
      <span className="truncate">{g.status === "ok" ? <span className="font-medium">Acts as {g.account}</span> : g.status === "error" ? <span className="font-medium">Test failed</span> : "Not tested yet"}</span>
      <span className="shrink-0 text-muted-foreground">· {g.lastTested}</span>
    </span>
  );
  const columns: Column<GitConnector>[] = [
    {
      id: "name",
      header: "Account",
      sortValue: (g) => g.name,
      className: "w-full max-w-0",
      cell: (g) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <HostTile host={g.host} size="sm" />
          <div className="min-w-0">
            <div className="truncate font-medium">{g.name}</div>
            <div className="truncate font-mono text-xs text-muted-foreground">{g.url}</div>
          </div>
        </div>
      ),
    },
    { id: "host", header: "Host", hideBelow: "@3xl", sortValue: (g) => hostMeta[g.host].name, className: "text-muted-foreground", cell: (g) => hostMeta[g.host].name },
    { id: "auth", header: "Auth", hideBelow: "@4xl", sortValue: (g) => g.auth, className: "text-muted-foreground", cell: (g) => g.auth },
    { id: "check", header: "Last test", hideBelow: "@xl", sortValue: (g) => ["error", "untested", "ok"].indexOf(g.status), className: "max-w-64", cell: checkLine },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: actionsCell },
  ];
  return (
    <section className="space-y-3" aria-labelledby="more-hosts">
      <h2 id="more-hosts" className="text-sm font-medium text-muted-foreground">
        More hosts
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {MORE_HOSTS.map((k) => {
          const n = accts.filter((g) => g.host === k.host).length;
          return (
            <Card key={k.host} size="sm">
              <CardHeader>
                <div className="flex min-w-0 items-center gap-3">
                  <HostTile host={k.host} />
                  <div className="min-w-0">
                    <CardTitle className="truncate">{k.name}</CardTitle>
                    <CardDescription>{n ? `${n} ${n === 1 ? "account" : "accounts"}` : "No account yet"}</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-3">
                <p className="text-sm text-muted-foreground">{k.blurb}</p>
                <Button variant="outline" size="sm" className="mt-auto w-fit" onClick={() => onAdd(k.host)}>
                  <Plus data-icon="inline-start" /> {n ? "Add another" : "Add account"}
                </Button>
              </CardContent>
            </Card>
          );
        })}
        <Card size="sm">
          <CardHeader>
            <div className="flex min-w-0 items-center gap-3">
              <HostTile host="local" />
              <div className="min-w-0">
                <CardTitle className="truncate">Local git</CardTitle>
                {local && <CardDescription className="truncate font-mono text-xs">{local.url}</CardDescription>}
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3">
            <p className="text-sm text-muted-foreground">Uncommitted work or a branch in any repo on this machine, from any host. Copy the review as Markdown.</p>
            <Button variant="outline" size="sm" className="mt-auto w-fit" onClick={() => go("repos")}>
              <FolderGit2 data-icon="inline-start" /> Manage folders
            </Button>
          </CardContent>
        </Card>
      </div>
      {accts.length > 0 && (
        <div className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="h-8 w-full sm:w-64">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput placeholder="Search accounts" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search accounts" />
            </InputGroup>
            <MultiSelectFilter label="Host" icon={Layers} options={hostOpts} value={hosts} onChange={(v) => setParam("host", v)} />
            <MultiSelectFilter label="Last test" icon={CheckCircle2} options={checkOpts} value={checks} onChange={(v) => setParam("check", v)} />
            {filtered && (
              <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
                Reset
              </Button>
            )}
            <div className="flex items-center gap-2 sm:ml-auto">
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {accts.length}
              </span>
              {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
              <ViewToggle value={view} onChange={setView} />
            </div>
          </div>
          {shown.length === 0 ? (
            <Card>
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <SearchX />
                  </EmptyMedia>
                  <EmptyTitle>No accounts match</EmptyTitle>
                  <EmptyDescription>Try another name, host or test result.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="outline" size="sm" onClick={resetFilters}>
                    <FilterX data-icon="inline-start" /> Clear filters
                  </Button>
                </EmptyContent>
              </Empty>
            </Card>
          ) : view === "table" ? (
            <Card className="gap-0 py-0">
              <DataTable label="Git host accounts" rows={shown} columns={columns} rowId={(g) => g.id} rowLabel={(g) => g.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
            </Card>
          ) : (
            <CardGrid>
              {sortRows(shown, columns, sort).map((g) => (
                <Card key={g.id} size="sm" className={cn("transition-colors", selected.has(g.id) && "border-primary ring-1 ring-primary/30")}>
                  <CardHeader>
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CardCheck checked={selected.has(g.id)} onChange={(v) => toggle(g.id, v)} label={g.name} />
                      <HostTile host={g.host} size="sm" />
                      <div className="min-w-0">
                        <CardTitle className="truncate">{g.name}</CardTitle>
                        <CardDescription className="truncate font-mono text-xs">{g.url}</CardDescription>
                      </div>
                    </div>
                    <CardAction>{actionsCell(g)}</CardAction>
                  </CardHeader>
                  <CardContent>{checkLine(g)}</CardContent>
                  <CardFooter className="text-xs text-muted-foreground">
                    {hostMeta[g.host].name} · {g.auth}
                  </CardFooter>
                </Card>
              ))}
            </CardGrid>
          )}
        </div>
      )}
      <BulkBar count={picked.length} onClear={clear}>
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-full"
          onClick={() => {
            const bad = picked.filter((g) => g.status === "error");
            if (picked.length > bad.length) toast.success(`${picked.length - bad.length} ${picked.length - bad.length === 1 ? "account works" : "accounts work"}`);
            if (bad.length) toast.error(`${bad.length} failed: ${bad.map((g) => g.name).join(", ")}`);
          }}
        >
          <RefreshCw /> Test
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" onClick={() => setConfirmRemove(true)}>
          <Trash2 /> Remove
        </Button>
      </BulkBar>
      <ConfirmBulk
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove ${picked.length} ${picked.length === 1 ? "account" : "accounts"}?`}
        confirm="Remove"
        onConfirm={() => {
          const ids = new Set(picked.map((g) => g.id));
          setList((l) => l.filter((g) => !ids.has(g.id)));
          toast.success(`Removed ${ids.size} ${ids.size === 1 ? "account" : "accounts"}`);
          clear();
          setConfirmRemove(false);
        }}
      >
        corev erases their saved tokens and stops using them. Links to those hosts need another account to be reviewed. Comments already posted stay on the host.
      </ConfirmBulk>
    </section>
  );
}

export default function Screen() {
  const { edition, go, screen, params } = useNav();
  // Models and Git hosts are separate sidebar entries; the tab follows the screen.
  const tab = screen === "git-hosts" || screen === "git-hosts-empty" ? "git" : "models";
  const setTab = (v: string) => go(v === "git" ? "git-hosts" : "connectors");
  const [addModel, setAddModel] = useState(false);
  const [addHost, setAddHost] = useState(false);
  const [pickHost, setPickHost] = useState<string | undefined>();
  const [list, setList] = useState(modelConnectors);
  const [defaultId, setDefaultId] = useState(modelConnectors.find((c) => c.isDefault)?.id ?? "anthropic");
  const [live, setLive] = useState<Record<string, LiveStatus>>(() => Object.fromEntries(modelConnectors.map((c) => [c.id, { status: c.status, latency: c.latency, lastTested: c.lastTested }])));

  const layer = edition === "personal" ? "workspace" : "org";
  const allowedEntry = policies.find((p) => p.id === "models")?.entries.find((e) => e.layer === layer);
  const localEntry = policies.find((p) => p.id === "local-only")?.entries.find((e) => e.layer === layer);
  const lock = runLocks[edition].models;
  const allowed = allowedByPolicy[edition];
  const hosts = screen === "git-hosts-empty" ? [] : gitConnectors.filter((g) => g.editions.includes(edition));
  const openHost = (id?: string) => {
    setPickHost(id);
    setAddHost(true);
  };

  const remove = (c: ModelConnector) => {
    const before = list;
    setList(list.filter((x) => x.id !== c.id));
    toast.success(`Removed ${c.name}`, { description: "Agents that used it fall back to the default model.", action: { label: "Undo", onClick: () => setList(before) } });
  };

  // Models: filters in the address, several values each.
  const setParam = (k: string, v: string[]) => go(screen, { ...params, [k]: joinParam(v) });
  const providers = listParam(params, "provider");
  const kinds = listParam(params, "kind");
  const statuses = listParam(params, "status");
  const [query, setQuery] = useState("");
  const [view, setView] = useViewMode("connectors", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [openId, setOpenId] = useState<string | null>(null);
  const [pricing, setPricing] = useState<ConnRow | null>(null);
  const [priceCount, setPriceCount] = useState<Record<string, number>>({ bedrock: toCheck(rowsForPreset("AWS Bedrock")) });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const rows: ConnRow[] = list.map((c) => ({ c, live: live[c.id], isDefault: defaultId === c.id, allowed: !allowed || allowed.includes(c.id), prices: priceCount[c.id] ?? 0 }));
  const text = query.trim().toLowerCase();
  const shown = rows.filter((r) => (!providers.length || providers.includes(r.c.preset)) && (!kinds.length || kinds.includes(r.c.kind)) && (!statuses.length || statuses.includes(r.live.status)) && [r.c.name, r.c.id, r.c.preset, r.c.baseUrl].some((x) => x.toLowerCase().includes(text)));
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((r) => r.c.id));
  const picked = shown.filter((r) => selected.has(r.c.id));
  const filtered = !!(text || providers.length || kinds.length || statuses.length);
  const resetFilters = () => {
    setQuery("");
    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => !["provider", "kind", "status"].includes(k))));
  };
  const providerOpts: FilterOption[] = [...countBy(rows, (r) => r.c.preset)].map(([p, n]) => ({ value: p, label: p, icon: <PresetIcon preset={p} tone="mono" />, count: n }));
  const kindCount = countBy(rows, (r) => r.c.kind);
  const kindOpts: FilterOption[] = [
    { value: "hosted", label: "Hosted", icon: <Cloud />, count: kindCount.get("hosted") ?? 0 },
    { value: "local", label: "Local", icon: <HardDrive />, count: kindCount.get("local") ?? 0 },
  ];
  const statusCount = countBy(rows, (r) => r.live.status);
  const statusOpts: FilterOption[] = (Object.keys(connStatus) as LiveStatus["status"][]).map((k) => {
    const M = connStatus[k].icon;
    return { value: k, label: connStatus[k].label, icon: <M className={connStatus[k].tone} />, count: statusCount.get(k) ?? 0 };
  });
  const testOne = (r: ConnRow) => {
    if (r.c.status === "error") {
      setLive((l) => ({ ...l, [r.c.id]: { status: "error", lastTested: "just now" } }));
      toast.error(`${r.c.name}: ${r.c.error}`, { description: "Replace the API key, then test again." });
    } else {
      const latency = r.live.latency ?? "52 ms";
      setLive((l) => ({ ...l, [r.c.id]: { status: "ok", latency, lastTested: "just now" } }));
      toast.success(`${r.c.name} is reachable`, { description: `${latency} · ${r.c.models.length} models` });
    }
  };
  const actions: ConnActions = {
    test: testOne,
    setDefault: (r) => {
      setDefaultId(r.c.id);
      toast.success(`${r.c.name} is now the default`, { description: "Agents set to “default” use it from the next run." });
    },
    remove: (r) => remove(r.c),
    checkPrices: setPricing,
  };
  const testAll = () => {
    const bad = picked.filter((r) => r.c.status === "error");
    setLive((l) => ({ ...l, ...Object.fromEntries(picked.map((r) => [r.c.id, r.c.status === "error" ? { status: "error" as const, lastTested: "just now" } : { status: "ok" as const, latency: r.live.latency ?? "52 ms", lastTested: "just now" }])) }));
    if (picked.length > bad.length) toast.success(`${picked.length - bad.length} ${picked.length - bad.length === 1 ? "connector" : "connectors"} reachable`);
    if (bad.length) toast.error(`${bad.length} failed: ${bad.map((r) => r.c.name).join(", ")}`, { description: bad[0]!.c.error });
  };
  const removeAll = () => {
    const ids = new Set(picked.filter((r) => !r.isDefault).map((r) => r.c.id));
    setList(list.filter((c) => !ids.has(c.id)));
    toast.success(`Removed ${ids.size} ${ids.size === 1 ? "connector" : "connectors"}`);
    clear();
    setConfirmRemove(false);
  };
  const columns: Column<ConnRow>[] = [
    {
      id: "name",
      header: "Connector",
      sortValue: (r) => r.c.name,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border bg-background">
            <PresetIcon preset={r.c.preset} className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium">{r.c.name}</span>
              {r.isDefault && (
                <Tip label="Workspace default">
                  <Star aria-label="Workspace default" className="size-3.5 shrink-0 fill-current text-primary" />
                </Tip>
              )}
              {!r.allowed && (
                <Tip label="Not allowed by policy">
                  <Ban aria-label="Not allowed by policy" className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                </Tip>
              )}
            </div>
            <div className="truncate font-mono text-xs text-muted-foreground">{r.c.id}</div>
          </div>
        </div>
      ),
    },
    {
      id: "provider",
      header: "Provider",
      hideBelow: "@3xl",
      sortValue: (r) => r.c.preset,
      cell: (r) => (
        <span className="flex items-center gap-2 text-muted-foreground">
          <PresetIcon preset={r.c.preset} tone="mono" /> {r.c.preset}
        </span>
      ),
    },
    { id: "kind", header: "Kind", hideBelow: "@2xl", sortValue: (r) => (r.c.kind === "local" ? 1 : 0), cell: (r) => <KindBadge kind={r.c.kind} /> },
    { id: "url", header: "Base URL", hideBelow: "@5xl", sortValue: (r) => r.c.baseUrl, className: "max-w-56 truncate font-mono text-xs text-muted-foreground", cell: (r) => r.c.baseUrl },
    { id: "auth", header: "Auth", hideBelow: "@4xl", sortValue: (r) => r.c.auth, className: "font-mono text-xs text-muted-foreground", cell: (r) => r.c.auth },
    { id: "status", header: "Status", hideBelow: "@xl", sortValue: (r) => ["error", "untested", "ok"].indexOf(r.live.status), cell: (r) => <StatusLine live={r.live} /> },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (r) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <Button variant="outline" size="xs" onClick={() => testOne(r)} aria-label={`Test ${r.c.name}`}>
            <Zap data-icon="inline-start" /> Test
          </Button>
          <ConnMenu r={r} a={actions} />
        </div>
      ),
    },
  ];
  const current = rows.find((r) => r.c.id === openId) ?? null;

  return (
    <>
      <PageHeader
        title={tab === "git" ? "Git hosts" : "Models"}
        description={tab === "git" ? "Where your pull requests live: GitHub, GitLab, Gitea and Forgejo, Bitbucket, Azure DevOps and local folders. corev reads diffs there and posts comments." : "Model providers that run the agents. Git hosts are on their own tab."}
        actions={
          tab === "models" ? (
            <Button onClick={() => setAddModel(true)}>
              <Plus data-icon="inline-start" /> Add connector
            </Button>
          ) : (
            <Button onClick={() => openHost()}>
              <Plus data-icon="inline-start" /> Add git host
            </Button>
          )
        }
      />

      <Card size="sm" className={tab === "git" ? "hidden" : "mb-6"}>
        <CardContent className="flex flex-col gap-3 text-sm lg:flex-row lg:flex-wrap lg:items-center lg:gap-x-6">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-muted-foreground" />
            <span className="text-muted-foreground">Allowed connectors</span>
            <span className="min-w-0 font-medium">{allowedEntry?.value ?? "Any"}</span>
            {allowedEntry && <LockBadge layer={lock.layer} by={lock.by} />}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <HardDrive className="size-4 shrink-0 text-muted-foreground" />
            <span className="text-muted-foreground">Local models only</span>
            <Badge variant="outline">{localEntry?.value ?? "Off"}</Badge>
          </div>
          <Button variant="link" size="sm" className="h-auto w-fit px-0 lg:ml-auto" onClick={() => go("policies")}>
            <SlidersHorizontal data-icon="inline-start" /> Change in Policies
          </Button>
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <TabsList>
          <TabsTrigger value="models">
            <Cpu /> Models <Badge variant="secondary" className="ml-1">{list.length}</Badge>
          </TabsTrigger>
          <TabsTrigger value="git">
            <GitBranch /> Git hosts <Badge variant="secondary" className="ml-1">{hosts.length}</Badge>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="models" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="h-8 w-full sm:w-64">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput placeholder="Search connectors" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search connectors" />
            </InputGroup>
            <MultiSelectFilter label="Provider" icon={Layers} options={providerOpts} value={providers} onChange={(v) => setParam("provider", v)} />
            <MultiSelectFilter label="Kind" icon={Cloud} options={kindOpts} value={kinds} onChange={(v) => setParam("kind", v)} />
            <MultiSelectFilter label="Status" icon={CheckCircle2} options={statusOpts} value={statuses} onChange={(v) => setParam("status", v)} />
            {filtered && (
              <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
                Reset
              </Button>
            )}
            <div className="flex items-center gap-2 sm:ml-auto">
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {rows.length}
              </span>
              {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
              <ViewToggle value={view} onChange={setView} />
            </div>
          </div>
          {shown.length === 0 ? (
            <Card>
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <SearchX />
                  </EmptyMedia>
                  <EmptyTitle>No connectors match</EmptyTitle>
                  <EmptyDescription>Try another name, provider, kind or status.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="outline" size="sm" onClick={resetFilters}>
                    <FilterX data-icon="inline-start" /> Clear filters
                  </Button>
                </EmptyContent>
              </Empty>
            </Card>
          ) : view === "table" ? (
            <Card className="gap-0 py-0">
              <DataTable label="Connectors" rows={shown} columns={columns} rowId={(r) => r.c.id} rowLabel={(r) => r.c.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} onRowClick={(r) => setOpenId(r.c.id)} />
            </Card>
          ) : (
            <CardGrid>
              {sortRows(shown, columns, sort).map((r) => (
                <ConnectorCard key={r.c.id} r={r} a={actions} selected={selected.has(r.c.id)} onSelect={(v) => toggle(r.c.id, v)} onOpen={() => setOpenId(r.c.id)} />
              ))}
            </CardGrid>
          )}
          {edition === "personal" && (
            <p className="text-xs text-muted-foreground">
              Dev builds also have a mock connector (<Code>COREV_DEV=1</Code>) that returns fixed findings, so you can try the whole pipeline without a key.
            </p>
          )}
          <BulkBar count={picked.length} onClear={clear}>
            <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={testAll}>
              <Zap /> Test
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" onClick={() => setConfirmRemove(true)}>
              <Trash2 /> Remove
            </Button>
          </BulkBar>
          <ConfirmBulk open={confirmRemove} onOpenChange={setConfirmRemove} title={`Remove ${picked.length} ${picked.length === 1 ? "connector" : "connectors"}?`} confirm="Remove" onConfirm={removeAll}>
            Their saved keys are deleted too. Agents that name them fail until you point them at another model. The default connector is kept.
          </ConfirmBulk>
          <Sheet open={!!current} onOpenChange={(o) => !o && setOpenId(null)}>
            <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">{current && <ConnectorDetail key={current.c.id} r={current} a={actions} />}</SheetContent>
          </Sheet>
        </TabsContent>

        <TabsContent value="git" className="space-y-6">
          {hosts.length === 0 ? (
            <ConnectHostEmpty onPick={openHost} />
          ) : (
            <>
              <div className="grid gap-4 xl:grid-cols-2">
                {hosts
                  .filter((g) => g.host === "github" || g.host === "gitlab")
                  .map((g) => (
                    <GitHostCard key={g.id} g={g} />
                  ))}
              </div>
              <HostAccounts accounts={hosts.filter((g) => g.host !== "github" && g.host !== "gitlab")} onAdd={openHost} />
            </>
          )}
          <Card size="sm" className="bg-muted/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-muted-foreground" /> What corev posts, on every host
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
                <li>Only comments. It never approves, requests changes or votes.</li>
                <li>The first line says AI agents wrote it, and lists the agents that ran.</li>
                <li>No double posts: a review is posted to a pull request once.</li>
                <li>Findings it can't anchor to a changed line go into the summary.</li>
              </ul>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {pricing && (
        <CheckPricesDialog
          key={pricing.c.id}
          open
          name={pricing.c.name}
          preset={pricing.c.preset}
          models={pricing.c.models.map((m) => m.id)}
          onOpenChange={(o) => !o && setPricing(null)}
          onSaved={(left) => setPriceCount((n) => ({ ...n, [pricing.c.id]: left }))}
        />
      )}
      <AddConnectorDialog open={addModel} onOpenChange={setAddModel} />
      <AddGitHostDialog key={pickHost ?? "any"} open={addHost} onOpenChange={setAddHost} initialHost={pickHost} />
    </>
  );
}
