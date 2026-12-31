import type { ConnectorInput, ConnectorModel, ConnectorPreset, ConnectorProbe, ConnectorsResponse, ConnectorTest, ListPrice, ModelPrice, PriceListInfo, SavedConnector, TypedPrice } from "@shared/connections";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Ban,
  Braces,
  Check,
  ChevronLeft,
  CircleCheck,
  Cloud,
  CloudOff,
  Cpu,
  DatabaseZap,
  Download,
  ExternalLink,
  FilterX,
  FlaskConical,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  List,
  MoreHorizontal,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Replace,
  RotateCcw,
  Save,
  ScanSearch,
  Search,
  SearchX,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Trash2,
  TriangleAlert,
  Upload,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Code, LockBadge, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";
import { ago, api, fmtTokens, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { usePolicy, useSetPolicy, useWs } from "./hooks";
import { CardsSkeleton, LoadError, Section, StatusIcon, Tip, Yes } from "./parts";

// ───────────────────────── helpers ─────────────────────────

function PresetIcon({ preset, tone, className }: { preset: ConnectorPreset | undefined; tone?: "color" | "mono"; className?: string }) {
  if (!preset || preset.id === "openai-compatible") return <Globe aria-hidden className={className ?? "size-4"} />;
  if (preset.id === "mock") return <FlaskConical aria-hidden className={className ?? "size-4"} />;
  return <BrandIcon brand={guessBrand(preset.id) ?? guessBrand(preset.label)} tone={tone} fallback={Server} className={className} />;
}

function PresetTile({ preset, size = "lg" }: { preset: ConnectorPreset | undefined; size?: "default" | "lg" }) {
  return (
    <span className={size === "lg" ? "inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background" : "inline-flex size-8 shrink-0 items-center justify-center rounded-md border bg-background"}>
      <PresetIcon preset={preset} className="size-5" />
    </span>
  );
}

function ModelId({ id }: { id: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <BrandIcon brand={guessBrand(id)} tone="mono" fallback={Cpu} />
      <span className="truncate">{id}</span>
    </span>
  );
}

function KindBadge({ local }: { local: boolean }) {
  return local ? (
    <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
      <HardDrive /> Local
    </Badge>
  ) : (
    <Badge variant="outline">
      <Cloud /> Hosted
    </Badge>
  );
}

const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0)$/i;
const PRIVATE_HOST = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)|\.local$|\.internal$|\.localhost$/i;

function hostOf(url: string | undefined) {
  try {
    return url ? new URL(url).hostname.replace(/^\[|\]$/g, "") : "";
  } catch {
    return "";
  }
}

/** Mirrors isLocalConnector on the server: explicit flag, else local presets on a local URL. */
function isLocal(c: SavedConnector, p: ConnectorPreset | undefined) {
  if (typeof c.extra?.local === "boolean") return c.extra.local;
  if (!p) return false;
  if (p.adapter === "mock") return true;
  if (p.group !== "local") return false;
  const h = hostOf(c.base_url || p.base_url);
  return LOCAL_HOST.test(h) || PRIVATE_HOST.test(h);
}

/** The model a connector uses when none is named. */
function connectorModel(c: SavedConnector, p: ConnectorPreset | undefined) {
  return (c.extra?.test_model as string | undefined) || (c.extra?.deployment as string | undefined) || p?.default_model || "";
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

const GROUPS: { id: ConnectorPreset["group"]; label: string; icon: typeof Cloud }[] = [
  { id: "hosted", label: "Hosted", icon: Cloud },
  { id: "claude-cloud", label: "Claude on your cloud", icon: Server },
  { id: "local", label: "Local & self-hosted", icon: HardDrive },
];

const fmtCtx = (n?: number) => (n ? fmtTokens(n) : "—");

// ───────────────────────── connector form ─────────────────────────

interface FormState {
  id: string;
  idTouched: boolean;
  name: string;
  base_url: string;
  key: string;
  clearKey: boolean;
  machine: boolean;
  test_model: string;
  extra: Record<string, string>;
}

function initialForm(p: ConnectorPreset, c?: SavedConnector, taken: string[] = []): FormState {
  if (c) {
    const extra: Record<string, string> = {};
    for (const f of p.fields ?? []) extra[f.key] = String(c.extra?.[f.key] ?? "");
    return { id: c.id, idTouched: true, name: c.name, base_url: c.base_url ?? "", key: "", clearKey: false, machine: !!c.extra?.machine_login, test_model: String(c.extra?.test_model ?? ""), extra };
  }
  const name = p.id === "openai-compatible" ? "" : p.label.replace(/\s*\(.*\)$/, "");
  let id = slug(p.id === "openai-compatible" ? "custom" : p.id);
  for (let n = 2; taken.includes(id); n++) id = `${slug(p.id)}-${n}`;
  return { id, idTouched: false, name, base_url: p.needs_base_url ? (p.base_url ?? "") : "", key: "", clearKey: false, machine: false, test_model: "", extra: {} };
}

function ConnectorForm({ preset: p, form, setForm, existing, personal, taken }: { preset: ConnectorPreset; form: FormState; setForm: (f: FormState) => void; existing?: SavedConnector; personal: boolean; taken: string[] }) {
  const set = (patch: Partial<FormState>) => setForm({ ...form, ...patch });
  const showUrl = p.needs_base_url || !!p.base_url;
  const url = form.base_url || p.base_url || "";
  const onLocalhost = LOCAL_HOST.test(hostOf(url));
  const canMachine = personal && p.adapter === "anthropic" && p.id === "anthropic";
  const showKey = p.key !== "none" && !(canMachine && form.machine);
  const idError = !existing && form.id && (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(form.id) || form.id === "workspace" ? "Lowercase letters, digits and dashes." : taken.includes(form.id) ? "Another connector already uses this ID." : "");

  return (
    <FieldGroup className="pb-1">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="cn-name">Name</FieldLabel>
          <Input id="cn-name" value={form.name} placeholder="e.g. vLLM (gpu-02)" required onChange={(e) => set({ name: e.target.value, ...(existing || form.idTouched ? {} : { id: slug(e.target.value) || form.id }) })} />
        </Field>
        <Field data-invalid={!!idError || undefined}>
          <FieldLabel htmlFor="cn-id">ID</FieldLabel>
          <Input id="cn-id" className="font-mono text-xs" value={form.id} disabled={!!existing} aria-invalid={!!idError} onChange={(e) => set({ id: e.target.value.toLowerCase(), idTouched: true })} />
          {idError ? <FieldError>{idError}</FieldError> : <FieldDescription>Models are named <Code>{form.id || "id"}/model</Code>.</FieldDescription>}
        </Field>
      </div>

      {showUrl && (
        <Field>
          <FieldLabel htmlFor="cn-url">
            Base URL {!p.needs_base_url && <span className="font-normal text-muted-foreground">(optional)</span>}
          </FieldLabel>
          <Input id="cn-url" type="url" className="font-mono text-xs" value={form.base_url} required={p.needs_base_url} placeholder={p.base_url ?? "https://…"} onChange={(e) => set({ base_url: e.target.value })} />
          {!p.needs_base_url && <FieldDescription>Leave empty for {p.base_url}. Set it to go through a proxy or gateway.</FieldDescription>}
          {onLocalhost && (
            <Alert>
              <BrandIcon brand="docker" />
              <AlertTitle>Running corev in Docker?</AlertTitle>
              <AlertDescription>
                <p>
                  Inside the container, <Code>localhost</Code> is the container itself. Use <Code>host.docker.internal</Code> to reach {p.label} on your machine.
                </p>
                <Button type="button" variant="link" size="xs" className="h-auto px-0" onClick={() => set({ base_url: url.replace(/\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i, "//host.docker.internal") })}>
                  <Replace data-icon="inline-start" /> Use host.docker.internal
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </Field>
      )}

      {(p.fields ?? []).map((f) => (
        <Field key={f.key}>
          <FieldLabel htmlFor={`cn-${f.key}`}>
            {f.label} {!f.required && <span className="font-normal text-muted-foreground">(optional)</span>}
          </FieldLabel>
          <Input id={`cn-${f.key}`} className="font-mono text-xs" required={f.required} placeholder={f.placeholder} value={form.extra[f.key] ?? ""} onChange={(e) => set({ extra: { ...form.extra, [f.key]: e.target.value } })} />
        </Field>
      ))}

      {canMachine && (
        <Field>
          <FieldLabel>Sign in with</FieldLabel>
          <RadioGroup value={form.machine ? "profile" : "key"} onValueChange={(v) => set({ machine: v === "profile" })} className="sm:grid-cols-2">
            <FieldLabel htmlFor="ant-key">
              <Field orientation="horizontal">
                <RadioGroupItem value="key" id="ant-key" />
                <FieldContent>
                  <FieldTitle>
                    <KeyRound className="size-4 text-muted-foreground" /> API key
                  </FieldTitle>
                  <FieldDescription>Paste a key from the Claude Console.</FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
            <FieldLabel htmlFor="ant-profile">
              <Field orientation="horizontal">
                <RadioGroupItem value="profile" id="ant-profile" />
                <FieldContent>
                  <FieldTitle>
                    <BrandIcon brand="anthropic" tone="mono" /> This computer's login
                  </FieldTitle>
                  <FieldDescription>
                    <Code>ant auth login</Code> or <Code>ANTHROPIC_API_KEY</Code>. Needs “Use this computer's logins” in Settings.
                  </FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
          </RadioGroup>
        </Field>
      )}

      {showKey && (
        <Field>
          <FieldLabel htmlFor="cn-key">
            {p.key_label ?? "API key"} {p.key === "optional" && <span className="font-normal text-muted-foreground">(optional)</span>}
            {existing?.has_key && !form.clearKey && <Badge variant="secondary">saved</Badge>}
          </FieldLabel>
          <Input
            id="cn-key"
            type="password"
            autoComplete="off"
            disabled={form.clearKey}
            required={p.key === "required" && !existing?.has_key}
            value={form.key}
            placeholder={existing?.has_key ? "Saved. Paste a new one to replace it" : p.key === "optional" ? "Only if the server asks for one" : "Paste the key"}
            onChange={(e) => set({ key: e.target.value })}
          />
          <FieldDescription>Stored encrypted for this workspace. You can replace or remove it, but corev never shows it again.</FieldDescription>
          {existing?.has_key && (
            <Field orientation="horizontal">
              <Checkbox id="cn-clear" checked={form.clearKey} onCheckedChange={(v) => set({ clearKey: v === true, key: "" })} />
              <FieldLabel htmlFor="cn-clear" className="font-normal">
                Remove the saved key
              </FieldLabel>
            </Field>
          )}
        </Field>
      )}

      {p.models !== "deployment" && (
        <Field>
          <FieldLabel htmlFor="cn-model">
            Default model <span className="font-normal text-muted-foreground">(optional)</span>
          </FieldLabel>
          <Input id="cn-model" className="font-mono text-xs" value={form.test_model} placeholder={p.default_model ?? "model id"} list={p.static_models ? "cn-model-list" : undefined} onChange={(e) => set({ test_model: e.target.value })} />
          {p.static_models && (
            <datalist id="cn-model-list">
              {p.static_models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          )}
          <FieldDescription>Used to test the connection, and by agents that pick this connector without naming a model.</FieldDescription>
        </Field>
      )}

      <p className="text-xs text-muted-foreground">
        <a href={p.docs} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground">
          {p.label} docs <ExternalLink className="size-3" />
        </a>
      </p>
    </FieldGroup>
  );
}

function formToInput(p: ConnectorPreset, f: FormState, existing?: SavedConnector): ConnectorInput {
  // Keep extras the form doesn't edit (local, fallback_model, headers…).
  const extra: Record<string, unknown> = { ...(existing?.extra ?? {}) };
  for (const fl of p.fields ?? []) {
    const v = f.extra[fl.key]?.trim();
    if (v) extra[fl.key] = v;
    else delete extra[fl.key];
  }
  if (f.test_model.trim()) extra.test_model = f.test_model.trim();
  else delete extra.test_model;
  const machine = p.id === "anthropic" && f.machine;
  if (machine) extra.machine_login = true;
  else delete extra.machine_login;
  const out: ConnectorInput = { type: p.id, name: f.name.trim() || p.label, extra };
  if (f.base_url.trim()) out.base_url = f.base_url.trim();
  if (f.clearKey || machine) out.api_key = existing?.has_key ? null : undefined;
  else if (f.key.trim()) out.api_key = f.key.trim();
  return out;
}

// ───────────────────────── add / edit dialogs ─────────────────────────

function TestResultView({ test, models, url }: { test: ConnectorTest; models?: ConnectorModel[]; url?: string }) {
  if (!test.ok) {
    return (
      <Alert variant="destructive" role="alert">
        <X />
        <AlertTitle>{test.error?.message ?? "The connection failed"}</AlertTitle>
        <AlertDescription>{test.hint ? <p>{test.hint}</p> : <p>Check the key and base URL, then test again.</p>}</AlertDescription>
      </Alert>
    );
  }
  return (
    <div className="space-y-4">
      <Alert>
        <Check className="text-emerald-600 dark:text-emerald-400" />
        <AlertTitle>Connected · {test.latency_ms} ms</AlertTitle>
        <AlertDescription>
          {test.models !== undefined ? (
            <>
              Found {test.models} model{test.models === 1 ? "" : "s"}
              {url && (
                <>
                  {" "}
                  at <span className="break-all font-mono text-xs">{url}</span>
                </>
              )}
              .
            </>
          ) : (
            <>Sent a short request to {test.model ?? "the model"}.</>
          )}
        </AlertDescription>
      </Alert>
      {models && models.length > 0 && (
        <div className="overflow-hidden rounded-lg border">
          <DataTable label="Models found" rows={models.slice(0, 12)} columns={foundColumns} rowId={(m) => m.id} defaultSort={null} />
        </div>
      )}
      {models && models.length > 12 && <p className="text-xs text-muted-foreground">…and {models.length - 12} more. All of them are listed on the connector.</p>}
    </div>
  );
}

const capSort = (v: boolean | undefined) => (v ? 0 : 1);

/** The models a test found, before prices and probes: the add dialog's preview. */
const foundColumns: Column<ConnectorModel>[] = [
  { id: "model", header: "Model", sortValue: (m) => m.id, className: "max-w-0 w-full font-mono text-xs", cell: (m) => <ModelId id={m.id} /> },
  { id: "context", header: "Context", sortValue: (m) => m.context_window ?? null, className: "text-muted-foreground", cell: (m) => fmtCtx(m.context_window) },
  { id: "tools", header: "Tools", sortValue: (m) => capSort(m.capabilities.tools), cell: (m) => <Yes value={m.capabilities.tools} /> },
  { id: "json", header: "JSON schema", hideBelow: "@xl", sortValue: (m) => capSort(m.capabilities.json_schema), cell: (m) => <Yes value={m.capabilities.json_schema} /> },
  { id: "local", header: "Local", hideBelow: "@xl", sortValue: (m) => capSort(m.capabilities.local), cell: (m) => <Yes value={m.capabilities.local} /> },
];

function AddConnectorDialog({ ws, open, onOpenChange, presets, taken, personal }: { ws: string; open: boolean; onOpenChange: (o: boolean) => void; presets: ConnectorPreset[]; taken: string[]; personal: boolean }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [preset, setPreset] = useState<ConnectorPreset | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [result, setResult] = useState<{ test: ConnectorTest; models?: ConnectorModel[] } | null>(null);

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o)
      setTimeout(() => {
        setStep(1);
        setResult(null);
      }, 200);
  };

  const save = useWsMutation(
    ws,
    async ({ p, f }: { p: ConnectorPreset; f: FormState }) => {
      await api(wsPath(ws, `/connectors/${encodeURIComponent(f.id)}`), { method: "PUT", body: formToInput(p, f) });
      const test = await api<ConnectorTest>(wsPath(ws, `/connectors/${encodeURIComponent(f.id)}/test`), { body: {} });
      const models = test.ok ? await api<ConnectorModel[]>(wsPath(ws, `/connectors/${encodeURIComponent(f.id)}/models`)).catch(() => undefined) : undefined;
      return { test, models };
    },
    {
      invalidate: [["connectors"]],
      onSuccess: (r) => {
        setResult(r);
        setStep(3);
      },
    },
  );

  const pick = (p: ConnectorPreset) => {
    setPreset(p);
    setForm(initialForm(p, undefined, taken));
    setStep(2);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (preset && form) save.mutate({ p: preset, f: form });
  };

  const idOk = !!form && /^[a-z0-9][a-z0-9-]{0,47}$/.test(form.id) && form.id !== "workspace" && !taken.includes(form.id);

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-3xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle className="flex min-w-0 items-center gap-2">
              {step > 1 && <PresetIcon preset={preset ?? undefined} />}
              <span className="min-w-0 truncate">{step === 1 ? "Add a model connector" : step === 2 ? `Connect ${preset?.label}` : `${form?.name || preset?.label}: test result`}</span>
            </DialogTitle>
            <DialogDescription>{step === 1 ? "Pick a provider. It sets the base URL, how corev signs in and how models are listed." : step === 2 ? "corev saves the connector, then tests it and lists its models." : "Saved. Probe a model's capabilities and set prices on the connector."}</DialogDescription>
          </DialogHeader>

          <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4">
            {step === 1 && (
              <div className="space-y-5 pb-1">
                {GROUPS.map((g) => {
                  const list = presets.filter((p) => p.group === g.id);
                  if (!list.length) return null;
                  return (
                    <section key={g.id} className="space-y-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <g.icon className="size-3.5" /> {g.label}
                      </h3>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {list.map((p) => (
                          <Item key={p.id} variant="outline" size="sm" asChild className="cursor-pointer flex-nowrap hover:bg-muted/50">
                            <button type="button" onClick={() => pick(p)}>
                              <ItemMedia>
                                <PresetTile preset={p} size="default" />
                              </ItemMedia>
                              <ItemContent className="min-w-0">
                                <ItemTitle>{p.label}</ItemTitle>
                                <ItemDescription className="line-clamp-1 text-xs">
                                  {p.dev_only ? "Dev builds only: fixed findings, no key" : p.key === "none" ? "No key needed" : p.needs_base_url ? "Your server's URL" : (p.base_url?.replace(/^https?:\/\//, "") ?? "Your cloud account")}
                                </ItemDescription>
                              </ItemContent>
                            </button>
                          </Item>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
            {step === 2 && preset && form && <ConnectorForm preset={preset} form={form} setForm={setForm} personal={personal} taken={taken} />}
            {step === 3 && result && <TestResultView test={result.test} models={result.models} url={form?.base_url || preset?.base_url} />}
          </div>

          {step > 1 && (
            <DialogFooter>
              {step === 2 ? (
                <>
                  <Button type="button" variant="outline" onClick={() => setStep(1)}>
                    <ChevronLeft data-icon="inline-start" /> Back
                  </Button>
                  <Need ws={ws} perm="connectors.manage">
                    <Button type="submit" disabled={save.isPending || !idOk || !form?.name.trim()}>
                      {save.isPending ? <Spinner data-icon="inline-start" /> : <Zap data-icon="inline-start" />} Save & test
                    </Button>
                  </Need>
                </>
              ) : (
                <>
                  {!result?.test.ok && (
                    <Button type="button" variant="outline" onClick={() => close(false)}>
                      Keep it anyway
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={() => {
                      close(false);
                      toast.success(`Added ${form?.name || preset?.label}`);
                    }}
                  >
                    <Check data-icon="inline-start" /> Done
                  </Button>
                </>
              )}
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditConnectorDialog({ ws, c, preset, open, onOpenChange, personal }: { ws: string; c: SavedConnector; preset: ConnectorPreset; open: boolean; onOpenChange: (o: boolean) => void; personal: boolean }) {
  const [form, setForm] = useState(() => initialForm(preset, c));
  const save = useWsMutation(ws, (f: FormState) => api(wsPath(ws, `/connectors/${encodeURIComponent(c.id)}`), { method: "PUT", body: formToInput(preset, f, c) }), {
    invalidate: [["connectors"]],
    success: `Saved ${c.name}. Test it to check the change.`,
    onSuccess: () => onOpenChange(false),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-2xl">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(form);
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex min-w-0 items-center gap-2">
              <PresetIcon preset={preset} /> <span className="truncate">Edit {c.name}</span>
            </DialogTitle>
            <DialogDescription>{preset.label}. Leave the key empty to keep the saved one.</DialogDescription>
          </DialogHeader>
          <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4">
            <ConnectorForm preset={preset} form={form} setForm={setForm} existing={c} personal={personal} taken={[]} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Need ws={ws} perm="connectors.manage">
              <Button type="submit" disabled={save.isPending || !form.name.trim()}>
                {save.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} Save
              </Button>
            </Need>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── one connector: row data, card, detail sheet ─────────────────────────

type TestState = ConnectorTest & { at: number };
type ConnStatus = "ok" | "error" | "untested";

const statusMeta: Record<ConnStatus, { label: string; icon: typeof CircleCheck; tone: string }> = {
  ok: { label: "Connected", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" },
  error: { label: "Error", icon: X, tone: "text-destructive" },
  untested: { label: "Not tested yet", icon: Zap, tone: "text-muted-foreground" },
};

/** One connector as the page lists it. */
interface ConnRow {
  c: SavedConnector;
  preset: ConnectorPreset | undefined;
  local: boolean;
  isDefault: boolean;
  allowed: boolean;
  test: TestState | undefined;
  status: ConnStatus;
}

const providerOf = (r: ConnRow) => r.preset?.id ?? r.c.type;
const keyText = (r: ConnRow) => (r.c.extra?.machine_login ? "This computer's login" : r.preset?.key === "none" ? "No key" : r.c.has_key ? "Key saved ••••" : r.preset?.key === "optional" ? "No key" : "No key yet");
const baseUrl = (r: ConnRow) => r.c.base_url || r.preset?.base_url || (r.preset?.group === "claude-cloud" ? "From the region" : "");

function StatusLine({ r }: { r: ConnRow }) {
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs" aria-live="polite">
      <StatusIcon status={r.status} />
      <span className="truncate font-medium">{r.status === "ok" ? `Connected · ${r.test!.latency_ms} ms` : statusMeta[r.status].label}</span>
    </span>
  );
}

function ConnBadges({ r }: { r: ConnRow }) {
  return (
    <>
      <KindBadge local={r.local} />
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

/** The per-connector actions, the same in the card, the table row and the sheet. */
interface ConnActions {
  onTest: (r: ConnRow) => void;
  testing: (r: ConnRow) => boolean;
  onSetDefault: (r: ConnRow) => void;
  onEdit: (r: ConnRow) => void;
  onRemove: (r: ConnRow) => void;
  defaultLocked: boolean;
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
        <DropdownMenuItem disabled={r.isDefault || a.defaultLocked || !connectorModel(r.c, r.preset)} onSelect={() => a.onSetDefault(r)}>
          <Star /> Set as default
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!r.preset} onSelect={() => a.onEdit(r)}>
          <Pencil /> Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => a.onRemove(r)}>
          <Trash2 /> Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TestButton({ r, a, size = "sm" }: { r: ConnRow; a: ConnActions; size?: "sm" | "xs" }) {
  const busy = a.testing(r);
  return (
    <Button
      variant="outline"
      size={size}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        a.onTest(r);
      }}
      aria-label={`Test ${r.c.name}`}
    >
      {busy ? <Spinner data-icon="inline-start" /> : <Zap data-icon="inline-start" />} Test
    </Button>
  );
}

function ConnectorCard({ r, a, selected, onSelect, onOpen }: { r: ConnRow; a: ConnActions; selected: boolean; onSelect: (v: boolean) => void; onOpen: () => void }) {
  const url = baseUrl(r);
  return (
    <Card size="sm" className={cn("relative transition-colors hover:border-primary/40", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <CardCheck checked={selected} onChange={onSelect} label={r.c.name} className="relative mt-2.5" />
          <PresetTile preset={r.preset} />
          <div className="min-w-0 space-y-1">
            <CardTitle className="truncate">
              <button type="button" onClick={onOpen} className="min-w-0 truncate text-left after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                {r.c.name}
              </button>
            </CardTitle>
            <CardDescription className="truncate">
              {r.preset?.label ?? r.c.type} · <Code>{r.c.id}</Code>
            </CardDescription>
          </div>
        </div>
        <CardAction className="relative">
          <ConnMenu r={r} a={a} />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          <ConnBadges r={r} />
        </div>
        <dl className="grid gap-1 text-xs">
          <div className="flex min-w-0 gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">Base URL</dt>
            <dd className="min-w-0 truncate font-mono" title={url}>
              {url || "—"}
            </dd>
          </div>
          <div className="flex min-w-0 gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">Auth</dt>
            <dd className="min-w-0 truncate">{keyText(r)}</dd>
          </div>
        </dl>
      </CardContent>
      <CardFooter className="relative flex-wrap justify-between gap-2">
        <StatusLine r={r} />
        <TestButton r={r} a={a} size="xs" />
      </CardFooter>
    </Card>
  );
}

type PriceKey = keyof ModelPrice;
const priceText = (n: number | undefined) => (n === undefined ? "" : String(n));

/** A model's price: OpenRouter's (or corev's own) until someone types one. Only what they typed is saved. */
function PriceInputs({ ws, refId, typed, listed, disabled }: { ws: string; refId: string; typed?: TypedPrice; listed?: ListPrice | null; disabled?: boolean }) {
  const list = listed?.price;
  const [v, setV] = useState<Record<PriceKey, string>>({
    input: priceText(typed?.input ?? list?.input),
    output: priceText(typed?.output ?? list?.output),
    cache_read: priceText(typed ? typed.cache_read : list?.cache_read),
    cache_write: priceText(typed ? typed.cache_write : list?.cache_write),
  });
  const save = useWsMutation(ws, (price: TypedPrice | null) => api(wsPath(ws, "/prices"), { method: "PUT", body: { model: refId, price } }), {
    invalidate: [["connectors"]],
    onSuccess: (_, price) => void toast.success(price ? `Price saved for ${refId}` : list ? `${refId} uses the list price again` : `Price removed from ${refId}`),
  });
  const commit = () => {
    const [i, o, cr, cw] = [v.input, v.output, v.cache_read, v.cache_write].map((x) => x.trim());
    if (!i && !o) {
      if (typed) save.mutate(null);
      else if (list) setV({ input: priceText(list.input), output: priceText(list.output), cache_read: priceText(list.cache_read), cache_write: priceText(list.cache_write) });
      return;
    }
    // Half a price isn't one: wait for the other box.
    if (!i || !o) return;
    const n = { input: Number(i), output: Number(o) };
    // Cache prices follow the input price unless someone set them.
    const cache = (key: "cache_read" | "cache_write", text: string) => (text && (typed || text !== priceText(list?.[key])) ? { [key]: Number(text) } : {});
    const next: TypedPrice = { ...n, ...cache("cache_read", cr), ...cache("cache_write", cw) };
    if (Object.values(next).some((x) => !Number.isFinite(x) || x < 0)) return void toast.error("A price is a number, 0 or more");
    const same = (p: TypedPrice | undefined) => !!p && (["input", "output", "cache_read", "cache_write"] as const).every((k) => p[k] === next[k]);
    if (typed ? same(typed) : list && list.input === n.input && list.output === n.output && next.cache_read === undefined && next.cache_write === undefined) return;
    save.mutate(next);
  };
  // What an empty cache box costs: as the server works it out (src/prices/lookup.ts).
  const followed = (key: "cache_read" | "cache_write") => {
    const input = Number(v.input);
    if (!v.input.trim() || !Number.isFinite(input)) return "";
    return String(list && list.input > 0 ? Number(((list[key] * input) / list.input).toPrecision(4)) : input);
  };
  const box = (key: PriceKey, label: string, placeholder: string, className: string) => (
    <Input aria-label={`${refId} ${label} price per 1M tokens`} type="number" min={0} step="any" placeholder={placeholder} value={v[key]} disabled={disabled || save.isPending} onChange={(e) => setV({ ...v, [key]: e.target.value })} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} className={cn("text-right tabular-nums [appearance:textfield]", className)} />
  );
  const match = listed?.match;
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="inline-flex items-center gap-1">
        {box("input", "input", "in", "h-7 w-16 px-1.5 text-xs")}
        <span className="text-muted-foreground">/</span>
        {box("output", "output", "out", "h-7 w-16 px-1.5 text-xs")}
        <Popover>
          <Tip label="Cache prices, and where this price is from">
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Cache prices of ${refId}`}>
                <DatabaseZap />
              </Button>
            </PopoverTrigger>
          </Tip>
          <PopoverContent align="end" className="w-72 space-y-3 text-left">
            <div className="space-y-1">
              <p className="text-sm font-medium">Cached tokens, $ per 1M</p>
              <p className="text-xs text-muted-foreground">Left empty, they follow the input price.</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Download className="size-3" /> Read
                </span>
                {box("cache_read", "cache read", followed("cache_read"), "h-8")}
              </label>
              <label className="space-y-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Upload className="size-3" /> Write
                </span>
                {box("cache_write", "cache write", followed("cache_write"), "h-8")}
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              {match ? (
                <>
                  OpenRouter lists it as <Code>{match.id}</Code>.{match.reseller && " This provider's own price may differ."}
                  {match.varies && " It costs more for long prompts or at some hours; corev counts the base price."}
                </>
              ) : list ? (
                "A price corev knows by itself."
              ) : (
                "No list has a price for this model."
              )}
            </p>
          </PopoverContent>
        </Popover>
      </div>
      {typed ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <Pencil className="size-3" /> Custom
          {list && (
            <>
              {" "}
              · list {list.input} / {list.output}
              {!disabled && (
                <Tip label="Use the list price again">
                  <Button variant="ghost" size="icon-xs" aria-label={`Use the list price of ${refId}`} disabled={save.isPending} onClick={() => save.mutate(null)}>
                    <RotateCcw />
                  </Button>
                </Tip>
              )}
            </>
          )}
        </span>
      ) : match ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <BrandIcon brand="openrouter" className="size-3" /> OpenRouter{match.reseller && " · may differ"}
          {match.varies && " · base price"}
        </span>
      ) : null}
    </div>
  );
}

/** How old OpenRouter's list is, and a way to ask for it now. */
function PriceListLine({ ws, info }: { ws: string; info: PriceListInfo }) {
  const can = useCan(ws);
  const refresh = useWsMutation(ws, () => api<PriceListInfo>(wsPath(ws, "/prices/refresh"), { method: "POST" }), {
    invalidate: [["connectors"]],
    onSuccess: (r) => void (r.error ? toast.error("Couldn't get OpenRouter's prices", { description: r.error }) : toast.success(`Prices of ${r.models} models updated`)),
  });
  if (!info.on)
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <CloudOff className="size-3.5" /> Prices from OpenRouter are off here: type the ones you need.
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <BrandIcon brand="openrouter" className="size-3.5" />
      <span>{info.at ? `Prices from OpenRouter, updated ${ago(info.at)}` : "No prices from OpenRouter yet"}</span>
      {info.error && (
        <Tip label={info.error}>
          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
            <TriangleAlert className="size-3.5" /> the last try failed
          </span>
        </Tip>
      )}
      {can("connectors.manage") && (
        <Button variant="ghost" size="xs" disabled={refresh.isPending} onClick={() => refresh.mutate(undefined)}>
          {refresh.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Refresh
        </Button>
      )}
    </div>
  );
}

type ModelRow = ConnectorModel & { probed: boolean };
type ModelCap = "tools" | "json" | "probed";
const capMeta: Record<ModelCap, { label: string; icon: typeof Wrench; has: (m: ModelRow) => boolean }> = {
  tools: { label: "Tools", icon: Wrench, has: (m) => !!m.capabilities.tools },
  json: { label: "JSON schema", icon: Braces, has: (m) => !!m.capabilities.json_schema },
  probed: { label: "Probed", icon: ScanSearch, has: (m) => m.probed },
};

/** The detail of one connector, in the sheet: where it points, how it signs in, its status and its models. */
function ConnectorDetail({ ws, r, data, a }: { ws: string; r: ConnRow; data: ConnectorsResponse; a: ConnActions }) {
  const { prices, list_prices } = data;
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const { c, preset, local, test } = r;
  const [listed, setListed] = useState(false);
  const [probes, setProbes] = useState<Record<string, ConnectorProbe>>({});
  const [query, setQuery] = useState("");
  const [caps, setCaps] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState | null>({ id: "model", dir: "asc" });
  const enc = encodeURIComponent(c.id);

  const models = useWsQuery<ConnectorModel[]>(ws, `/connectors/${enc}/models`, { key: ["connectors", c.id, "models"], enabled: listed, staleTime: 5 * 60_000, retry: false });
  const probe = useWsMutation(ws, (model: string) => api<ConnectorProbe>(wsPath(ws, `/connectors/${enc}/probe`), { body: { model } }), {
    onSuccess: (p) => {
      setProbes((x) => ({ ...x, [p.model]: p }));
      toast.success(`Probed ${p.model}`, { description: `${p.checked === "live" ? `Checked live in ${p.latency_ms} ms` : "Known from the provider"}${p.notes.length ? ` · ${p.notes.join(" ")}` : ""}` });
    },
  });

  // Rows: listed models, else the ones corev knows about (its default and priced models).
  const rows = useMemo<ModelRow[]>(() => {
    const base: ConnectorModel[] = models.data ?? [];
    const known = new Set(base.map((m) => m.id));
    const extra = [connectorModel(c, preset), ...Object.keys(prices).filter((k) => k.startsWith(`${c.id}/`)).map((k) => k.slice(c.id.length + 1)), ...Object.keys(probes)].filter((m) => m && !known.has(m));
    const cp = { ...(preset?.capabilities ?? { tools: false, json_schema: false }), local };
    const all = [...base, ...[...new Set(extra)].map((id) => ({ id, capabilities: cp }) as ConnectorModel)];
    return all.map((m) => {
      const p = probes[m.id];
      return p ? { ...m, capabilities: { ...p.capabilities, local }, context_window: p.context_window ?? m.context_window, probed: true } : { ...m, probed: false };
    });
  }, [models.data, c, preset, prices, probes, local]);

  const q = query.trim().toLowerCase();
  const shown = rows.filter((m) => m.id.toLowerCase().includes(q) && caps.every((k) => capMeta[k as ModelCap].has(m)));
  const { selected, setSelected, clear } = useSelection(shown.map((m) => m.id));
  const picked = shown.filter((m) => selected.has(m.id));
  const capOpts: FilterOption[] = (Object.keys(capMeta) as ModelCap[]).map((k) => {
    const M = capMeta[k].icon;
    return { value: k, label: capMeta[k].label, icon: <M />, count: rows.filter(capMeta[k].has).length };
  });

  const probeAll = () =>
    void bulk
      .run(picked, (m) => api<ConnectorProbe>(wsPath(ws, `/connectors/${enc}/probe`), { body: { model: m.id } }).then((p) => setProbes((x) => ({ ...x, [p.model]: p }))), {
        done: (n) => `Probed ${countOf(n, "model")}`,
        name: (m) => m.id,
      })
      .then(clear);

  /** The price without what someone typed. */
  const listOf = (m: ModelRow) => m.list_price ?? list_prices[`${c.id}/${m.id}`];

  const columns: Column<ModelRow>[] = [
    { id: "model", header: "Model", sortValue: (m) => m.id, className: "w-full max-w-0 font-mono text-xs", cell: (m) => <ModelId id={m.id} /> },
    { id: "context", header: "Context", hideBelow: "@2xl", sortValue: (m) => m.context_window ?? null, className: "text-muted-foreground", cell: (m) => fmtCtx(m.context_window) },
    { id: "tools", header: "Tools", sortValue: (m) => capSort(m.capabilities.tools), cell: (m) => <Yes value={m.capabilities.tools} /> },
    { id: "json", header: "JSON schema", hideBelow: "@2xl", sortValue: (m) => capSort(m.capabilities.json_schema), cell: (m) => <Yes value={m.capabilities.json_schema} /> },
    {
      id: "price",
      header: "$ in / out per 1M",
      align: "right",
      sortValue: (m) => (prices[`${c.id}/${m.id}`] ?? listOf(m)?.price)?.input ?? null,
      cell: (m) => {
        const ref = `${c.id}/${m.id}`;
        const [typed, listed] = [prices[ref], listOf(m)];
        return local ? <span className="text-xs text-muted-foreground">free · local</span> : <PriceInputs key={JSON.stringify([typed ?? null, listed ?? null])} ws={ws} refId={ref} typed={typed} listed={listed} disabled={!can("connectors.manage")} />;
      },
    },
    {
      id: "probe",
      header: <span className="sr-only">Probe</span>,
      className: "w-0",
      cell: (m) => (
        <Tip label={m.probed ? "Probed. Probe again" : "Probe tools and JSON schema support"}>
          <Button variant="ghost" size="icon-sm" aria-label={`Probe ${m.id}`} disabled={probe.isPending} onClick={() => probe.mutate(m.id)}>
            {probe.isPending && probe.variables === m.id ? <Spinner /> : <ScanSearch className={m.probed ? "text-emerald-600 dark:text-emerald-400" : undefined} />}
          </Button>
        </Tip>
      ),
    },
  ];

  const url = baseUrl(r);
  return (
    <>
      <SheetHeader className="border-b">
        <div className="flex min-w-0 items-start gap-3 pr-8">
          <PresetTile preset={preset} />
          <div className="min-w-0 space-y-1">
            <SheetTitle className="truncate">{c.name}</SheetTitle>
            <SheetDescription>
              {preset?.label ?? c.type} · <Code>{c.id}</Code>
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
            <dd className="truncate font-mono text-xs" title={url}>
              {url || "—"}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Auth</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <span className="truncate text-xs">{keyText(r)}</span>
              {preset && preset.key !== "none" && !c.extra?.machine_login && (
                <Button variant="outline" size="xs" onClick={() => a.onEdit(r)}>
                  <KeyRound data-icon="inline-start" /> {c.has_key ? "Replace" : "Add key"}
                </Button>
              )}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Status</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <StatusLine r={r} />
              {test && <span className="truncate text-xs text-muted-foreground">tested just now</span>}
            </dd>
          </div>
        </dl>
        {test && !test.ok && (
          <Alert variant="destructive">
            <X />
            <AlertTitle>{test.error?.message ?? "The connection failed"}</AlertTitle>
            <AlertDescription>{test.hint ?? "Runs that use this connector fail. Check the key and URL, then test again."}</AlertDescription>
          </Alert>
        )}
        {models.isError && (
          <Alert variant="destructive">
            <X />
            <AlertTitle>Couldn't list models</AlertTitle>
            <AlertDescription>{models.error.message}</AlertDescription>
          </Alert>
        )}

        <section className="space-y-2" aria-labelledby="conn-models">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="conn-models" className="mr-auto text-sm font-medium">
              Models
            </h3>
            <Button variant="ghost" size="sm" disabled={models.isFetching} onClick={() => (listed ? void models.refetch() : setListed(true))}>
              {models.isFetching ? <Spinner data-icon="inline-start" /> : <List data-icon="inline-start" />} {listed && models.data ? `${models.data.length} models · refresh` : "List models"}
            </Button>
          </div>
          {!local && <PriceListLine ws={ws} info={data.price_list} />}
          {rows.length > 0 ? (
            <>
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
                  {shown.length} of {rows.length}
                </span>
              </div>
              <div className="overflow-hidden rounded-lg border">
                <DataTable
                  label={`${c.name} models`}
                  rows={shown}
                  columns={columns}
                  rowId={(m) => m.id}
                  selected={can("connectors.manage") ? selected : undefined}
                  onSelectedChange={setSelected}
                  sort={sort}
                  onSortChange={setSort}
                  empty="No model matches."
                />
              </div>
              <BulkBar count={picked.length} onClear={clear}>
                <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={bulk.pending} onClick={probeAll}>
                  {bulk.pending ? <Spinner /> : <ScanSearch />} Probe
                </Button>
              </BulkBar>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">List the models to set prices and probe capabilities.</p>
          )}
        </section>
      </div>
      <SheetFooter className="flex-row flex-wrap justify-between border-t">
        <ConnMenu r={r} a={a} />
        <TestButton r={r} a={a} />
      </SheetFooter>
    </>
  );
}

// ───────────────────────── default model ─────────────────────────

function DefaultModelCard({ ws, data, efforts }: { ws: string; data: ConnectorsResponse; efforts: string[] }) {
  const policy = usePolicy(ws);
  const setPolicy = useSetPolicy(ws);
  const def = policy.data?.["models.default"];
  const eff = policy.data?.["review.effort"];
  const current = (def?.value as string) || "";
  const slash = current.indexOf("/");
  const [conn, setConn] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const connId = conn ?? (slash > 0 ? current.slice(0, slash) : "");
  const modelId = model ?? (slash > 0 ? current.slice(slash + 1) : "");
  const presetOf = (id: string) => data.presets.find((p) => p.id === data.connectors.find((c) => c.id === id)?.type);
  const listed = useWsQuery<ConnectorModel[]>(ws, `/connectors/${encodeURIComponent(connId)}/models`, { key: ["connectors", connId, "models"], enabled: false });
  const suggestions = [...new Set([...(listed.data?.map((m) => m.id) ?? []), ...(presetOf(connId)?.static_models ?? []), ...(presetOf(connId)?.default_model ? [presetOf(connId)!.default_model!] : [])])];
  const dirty = (connId && modelId ? `${connId}/${modelId}` : "") !== current;
  const lockedModel = def?.locked_by && def.locked_by.layer !== "tenant";
  const lockedEffort = eff?.locked_by && eff.locked_by.layer !== "tenant";
  const first = data.connectors[0];

  if (policy.isPending) return <CardsSkeleton count={1} className="h-32" />;
  if (policy.isError) return <LoadError what="the default model" error={policy.error} retry={() => void policy.refetch()} />;

  return (
    <Section
      title="Workspace default"
      icon={<Star />}
      description="Agents that don't name a model use this one. A run can still pick another."
      footer={
        <>
          {current && def?.source === "tenant" && (
            <Button
              variant="ghost"
              disabled={setPolicy.isPending || !!lockedModel}
              onClick={() =>
                setPolicy.mutate(
                  { key: "models.default", value: null },
                  {
                    onSuccess: () => {
                      setConn(null);
                      setModel(null);
                      toast.success("Default model cleared");
                    },
                  },
                )
              }
            >
              <X data-icon="inline-start" /> Clear
            </Button>
          )}
          <Button
            disabled={!dirty || !connId || !modelId.trim() || setPolicy.isPending || !!lockedModel}
            onClick={() =>
              setPolicy.mutate(
                { key: "models.default", value: `${connId}/${modelId.trim()}` },
                {
                  onSuccess: () => {
                    setConn(null);
                    setModel(null);
                    toast.success(`Default model is now ${connId}/${modelId.trim()}`, { description: "It applies from the next run." });
                  },
                },
              )
            }
          >
            {setPolicy.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} Save default
          </Button>
        </>
      }
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,0.8fr)]">
          <Field>
            <FieldLabel htmlFor="def-conn">Connector {lockedModel && <LockBadge layer={def!.locked_by!.layer} by={def!.locked_by!.by} />}</FieldLabel>
            <Select
              value={connId}
              disabled={!!lockedModel || !data.connectors.length}
              onValueChange={(v) => {
                setConn(v);
                setModel(connectorModel(data.connectors.find((c) => c.id === v)!, presetOf(v)));
              }}
            >
              <SelectTrigger id="def-conn" className="w-full">
                <SelectValue placeholder={data.connectors.length ? "Pick a connector" : "Add a connector first"} />
              </SelectTrigger>
              <SelectContent>
                {data.connectors.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    <PresetIcon preset={presetOf(c.id)} /> {c.name}
                  </SelectItem>
                ))}
                {connId && !data.connectors.some((c) => c.id === connId) && <SelectItem value={connId}>{connId} (missing)</SelectItem>}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="def-model">Model</FieldLabel>
            <Input id="def-model" className="font-mono text-xs" list="def-model-list" value={modelId} disabled={!!lockedModel || !connId} placeholder="model id" onChange={(e) => setModel(e.target.value)} onFocus={() => connId && !listed.data && !listed.isFetching && void listed.refetch()} />
            <datalist id="def-model-list">
              {suggestions.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </Field>
          <Field>
            <FieldLabel htmlFor="def-effort">Effort {lockedEffort && <LockBadge layer={eff!.locked_by!.layer} by={eff!.locked_by!.by} />}</FieldLabel>
            <Select
              value={String(eff?.value ?? "high")}
              disabled={!!lockedEffort || setPolicy.isPending}
              onValueChange={(v) => setPolicy.mutate({ key: "review.effort", value: v }, { onSuccess: () => toast.success(`Default effort is now ${v}`) })}
            >
              <SelectTrigger id="def-effort" className="w-full capitalize">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {efforts.map((e) => (
                  <SelectItem key={e} value={e} className="capitalize">
                    <Gauge /> {e}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <FieldDescription>
          {current ? (
            <>
              Now: <Code>{current}</Code>
              {def?.source && def.source !== "tenant" && <> · set by the {def.source} layer</>}.
            </>
          ) : first ? (
            <>
              Not set: runs use the first connector, <Code>{`${first.id}/${connectorModel(first, presetOf(first.id)) || "?"}`}</Code>.
            </>
          ) : (
            "Not set. Add a connector to run reviews."
          )}{" "}
          Higher effort reads more carefully and takes longer.
        </FieldDescription>
      </FieldGroup>
    </Section>
  );
}

// ───────────────────────── page ─────────────────────────

const kindMeta = {
  hosted: { label: "Hosted", icon: Cloud },
  local: { label: "Local", icon: HardDrive },
} as const;

export default function ConnectorsPage() {
  const ws = useWs();
  const meta = useMeta();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { connector?: string };
  const can = useCan(ws);
  const personal = meta?.edition !== "enterprise";
  const q = useWsQuery<ConnectorsResponse>(ws, "/connectors", { key: ["connectors"] });
  const policy = usePolicy(ws);
  const setPolicy = useSetPolicy(ws);
  const bulk = useBulk(ws);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ConnRow | null>(null);
  const [removing, setRemoving] = useState<ConnRow | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [query, setQuery] = useState("");
  const [providers, setProviders] = useUrlList("provider");
  const [kinds, setKinds] = useUrlList("kind");
  const [statuses, setStatuses] = useUrlList("status");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("connectors", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });

  const allowedList = (policy.data?.["models.allowed_connectors"]?.value as string[] | undefined) ?? [];
  const allowedEntry = policy.data?.["models.allowed_connectors"];
  const localOnly = !!policy.data?.["models.local_only"]?.value;
  const def = (policy.data?.["models.default"]?.value as string) || "";
  const defLocked = !!policy.data?.["models.default"]?.locked_by && policy.data["models.default"].locked_by!.layer !== "tenant";
  const presets = q.data?.presets ?? [];
  const presetById = (id: string) => presets.find((p) => p.id === id);

  const all: ConnRow[] = (q.data?.connectors ?? []).map((c) => {
    const preset = presetById(c.type);
    const local = isLocal(c, preset);
    const test = tests[c.id];
    return {
      c,
      preset,
      local,
      isDefault: def.startsWith(`${c.id}/`),
      allowed: (!allowedList.length || allowedList.includes(c.id)) && (!localOnly || local),
      test,
      status: test ? (test.ok ? "ok" : "error") : "untested",
    };
  });
  const text = query.trim().toLowerCase();
  const shown = all.filter(
    (r) =>
      (!providers.length || providers.includes(providerOf(r))) &&
      (!kinds.length || kinds.includes(r.local ? "local" : "hosted")) &&
      (!statuses.length || statuses.includes(r.status)) &&
      [r.c.name, r.c.id, r.preset?.label ?? r.c.type, baseUrl(r)].some((s) => s.toLowerCase().includes(text)),
  );
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((r) => r.c.id));
  const picked = shown.filter((r) => selected.has(r.c.id));
  const filtered = !!(text || providers.length || kinds.length || statuses.length);
  const resetFilters = () => {
    setQuery("");
    clearUrl(["provider", "kind", "status"]);
  };

  const providerOpts: FilterOption[] = [...countBy(all, providerOf)].map(([id, n]) => ({ value: id, label: presetById(id)?.label ?? id, icon: <PresetIcon preset={presetById(id)} tone="mono" />, count: n }));
  const kindCount = countBy(all, (r) => (r.local ? "local" : "hosted"));
  const kindOpts: FilterOption[] = (["hosted", "local"] as const).map((k) => {
    const M = kindMeta[k].icon;
    return { value: k, label: kindMeta[k].label, icon: <M />, count: kindCount.get(k) ?? 0 };
  });
  const statusCount = countBy(all, (r) => r.status);
  const statusOpts: FilterOption[] = (Object.keys(statusMeta) as ConnStatus[]).map((s) => {
    const M = statusMeta[s].icon;
    return { value: s, label: statusMeta[s].label, icon: <M className={statusMeta[s].tone} />, count: statusCount.get(s) ?? 0 };
  });

  // ?connector=<id> opens its sheet, so a link can point at one connector.
  const current = all.find((r) => r.c.id === search.connector) ?? null;
  const open = (r: ConnRow | null) => void navigate({ to: ".", search: (s: Record<string, unknown>) => ({ ...s, connector: r?.c.id }), replace: !r } as never);

  const testPath = (r: ConnRow) => wsPath(ws, `/connectors/${encodeURIComponent(r.c.id)}/test`);
  const keep = (r: ConnRow, t: ConnectorTest) => setTests((x) => ({ ...x, [r.c.id]: { ...t, at: Date.now() } }));
  const testOne = useWsMutation(ws, (r: ConnRow) => api<ConnectorTest>(testPath(r), { body: {} }), {
    onSuccess: (t, r) => {
      keep(r, t);
      if (t.ok) toast.success(`${r.c.name} is reachable`, { description: `${t.latency_ms} ms${t.models !== undefined ? ` · ${t.models} models` : ""}` });
      else toast.error(`${r.c.name}: ${t.error?.message ?? "connection failed"}`, { description: t.hint });
    },
  });
  const removeOne = useWsMutation(ws, (r: ConnRow) => api(wsPath(ws, `/connectors/${encodeURIComponent(r.c.id)}`), { method: "DELETE" }), {
    invalidate: [["connectors"]],
    success: (_, r) => `Removed ${r.c.name}`,
    onSuccess: (_, r) => r.c.id === search.connector && open(null),
  });

  const actions: ConnActions = {
    onTest: (r) => testOne.mutate(r),
    testing: (r) => (testOne.isPending && testOne.variables?.c.id === r.c.id) || (bulk.pending && selected.has(r.c.id)),
    onSetDefault: (r) => {
      const ref = `${r.c.id}/${connectorModel(r.c, r.preset)}`;
      setPolicy.mutate({ key: "models.default", value: ref }, { onSuccess: () => toast.success(`${r.c.name} is now the default`, { description: `${ref} · from the next run` }) });
    },
    onEdit: setEditing,
    onRemove: setRemoving,
    defaultLocked: defLocked,
  };

  // Bulk: one test or one delete per connector (connectors.test / connectors.delete).
  const testAll = () =>
    void bulk.run(
      picked,
      async (r) => {
        const t = await api<ConnectorTest>(testPath(r), { body: {} });
        keep(r, t);
        if (!t.ok) throw new Error(t.error?.message ?? "connection failed");
      },
      { done: (n) => `${countOf(n, "connector")} reachable`, name: (r) => r.c.name },
    );
  const removeAll = () =>
    void bulk
      .run(picked, (r) => api(wsPath(ws, `/connectors/${encodeURIComponent(r.c.id)}`), { method: "DELETE" }), { done: (n) => `Removed ${countOf(n, "connector")}`, invalidate: [["connectors"]], name: (r) => r.c.name })
      .then(() => (clear(), setConfirmRemove(false)));
  const removingDefault = picked.some((r) => r.isDefault);

  const columns: Column<ConnRow>[] = [
    {
      id: "name",
      header: "Connector",
      sortValue: (r) => r.c.name,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <PresetTile preset={r.preset} size="default" />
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
      sortValue: (r) => r.preset?.label ?? r.c.type,
      cell: (r) => (
        <span className="flex items-center gap-2 text-muted-foreground">
          <PresetIcon preset={r.preset} tone="mono" /> {r.preset?.label ?? r.c.type}
        </span>
      ),
    },
    { id: "kind", header: "Kind", hideBelow: "@2xl", sortValue: (r) => (r.local ? 1 : 0), cell: (r) => <KindBadge local={r.local} /> },
    { id: "url", header: "Base URL", hideBelow: "@5xl", sortValue: (r) => baseUrl(r) || null, className: "max-w-56 truncate font-mono text-xs text-muted-foreground", cell: (r) => baseUrl(r) || "—" },
    { id: "auth", header: "Auth", hideBelow: "@4xl", sortValue: keyText, className: "text-xs text-muted-foreground", cell: keyText },
    { id: "status", header: "Status", hideBelow: "@xl", sortValue: (r) => ["error", "untested", "ok"].indexOf(r.status), cell: (r) => <StatusLine r={r} /> },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (r) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <TestButton r={r} a={actions} size="xs" />
          <ConnMenu r={r} a={actions} />
        </div>
      ),
    },
  ];

  const count = q.data?.connectors.length ?? 0;
  return (
    <>
      <PageHeader
        title="Models"
        description="Model providers that run the agents. Keys stay in this workspace, encrypted, and go only to the provider."
        actions={
          <Button onClick={() => setAdding(true)} disabled={!q.data}>
            <Plus data-icon="inline-start" /> Add connector
          </Button>
        }
      />

      {policy.data && (
        <Card size="sm" className="mb-6">
          <CardContent className="flex flex-col gap-3 text-sm lg:flex-row lg:flex-wrap lg:items-center lg:gap-x-6">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <ShieldCheck className="size-4 shrink-0 text-muted-foreground" />
              <span className="text-muted-foreground">Allowed connectors</span>
              <span className="min-w-0 font-medium">{allowedList.length ? allowedList.join(", ") : "Any"}</span>
              {allowedEntry?.locked_by && <LockBadge layer={allowedEntry.locked_by.layer} by={allowedEntry.locked_by.by} />}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <HardDrive className="size-4 shrink-0 text-muted-foreground" />
              <span className="text-muted-foreground">Local models only</span>
              <Badge variant="outline">{localOnly ? "On" : "Off"}</Badge>
            </div>
            <Button variant="link" size="sm" className="h-auto w-fit px-0 lg:ml-auto" asChild>
              <Link to="/w/$ws/policies" params={{ ws }}>
                <SlidersHorizontal data-icon="inline-start" /> Change in Policies
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {q.isPending ? (
        <CardsSkeleton />
      ) : q.isError ? (
        <LoadError what="connectors" error={q.error} retry={() => void q.refetch()} />
      ) : (
        <div className="space-y-4">
          <DefaultModelCard key={def} ws={ws} data={q.data} efforts={meta?.efforts ?? ["low", "medium", "high", "xhigh", "max"]} />

          {count === 0 ? (
            <Empty className="border border-dashed">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Plug />
                </EmptyMedia>
                <EmptyTitle>No model connectors yet</EmptyTitle>
                <EmptyDescription>Add Anthropic, OpenAI, a cloud account or a model running on your machine. corev needs one to run reviews.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button onClick={() => setAdding(true)}>
                  <Plus data-icon="inline-start" /> Add connector
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <section className="space-y-3" aria-label="Connectors">
              <div className="flex flex-wrap items-center gap-2">
                <InputGroup className="h-8 w-full sm:w-64">
                  <InputGroupAddon>
                    <Search />
                  </InputGroupAddon>
                  <InputGroupInput placeholder="Search connectors" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search connectors" />
                </InputGroup>
                <MultiSelectFilter label="Provider" icon={Layers} options={providerOpts} value={providers} onChange={setProviders} />
                <MultiSelectFilter label="Kind" icon={Cloud} options={kindOpts} value={kinds} onChange={setKinds} />
                <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={statuses} onChange={setStatuses} />
                {filtered && (
                  <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
                    Reset
                  </Button>
                )}
                <div className="flex items-center gap-2 sm:ml-auto">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {shown.length} of {all.length}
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
                  <DataTable label="Connectors" rows={shown} columns={columns} rowId={(r) => r.c.id} rowLabel={(r) => r.c.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} onRowClick={open} />
                </Card>
              ) : (
                <CardGrid>
                  {sortRows(shown, columns, sort).map((r) => (
                    <ConnectorCard key={r.c.id} r={r} a={actions} selected={selected.has(r.c.id)} onSelect={(v) => toggle(r.c.id, v)} onOpen={() => open(r)} />
                  ))}
                </CardGrid>
              )}
            </section>
          )}

          {presets.some((p) => p.dev_only) && (
            <p className="text-xs text-muted-foreground">
              This dev build also offers a mock connector (<Code>COREV_DEV=1</Code>) that returns fixed findings, so you can try the whole pipeline without a key.
            </p>
          )}
        </div>
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {can("connectors.manage") && (
          <>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={bulk.pending} onClick={testAll}>
              {bulk.pending ? <Spinner /> : <Zap />} Test
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={bulk.pending} onClick={() => setConfirmRemove(true)}>
              <Trash2 /> Remove
            </Button>
          </>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmRemove} onOpenChange={setConfirmRemove} title={`Remove ${countOf(picked.length, "connector")}?`} confirm="Remove" onConfirm={removeAll}>
        Their saved keys are deleted too. {removingDefault ? "One of them is the workspace default: reviews fall back to the first connector left until you pick another default." : "Agents that name them fail until you point them at another model."}
      </ConfirmBulk>

      <Sheet open={!!current} onOpenChange={(o) => !o && open(null)}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
          {current && q.data && <ConnectorDetail key={current.c.id} ws={ws} r={current} data={q.data} a={actions} />}
        </SheetContent>
      </Sheet>

      {editing?.preset && <EditConnectorDialog key={editing.c.id} ws={ws} c={editing.c} preset={editing.preset} open onOpenChange={(o) => !o && setEditing(null)} personal={personal} />}
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.c.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its saved key is deleted too. {removing?.isDefault ? "It is the workspace default: reviews fall back to the first connector left until you pick another default." : "Agents that name it will fail until you point them at another model."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && removeOne.mutate(removing)}>
              <Trash2 data-icon="inline-start" /> Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {q.data && <AddConnectorDialog ws={ws} open={adding} onOpenChange={setAdding} presets={presets} taken={q.data.connectors.map((c) => c.id)} personal={personal} />}
    </>
  );
}
