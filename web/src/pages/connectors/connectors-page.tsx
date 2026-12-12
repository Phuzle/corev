import type { ConnectorInput, ConnectorModel, ConnectorPreset, ConnectorProbe, ConnectorsResponse, ConnectorTest, ModelPrice, SavedConnector } from "@shared/connections";
import { Link } from "@tanstack/react-router";
import { Ban, Check, ChevronLeft, Cloud, Cpu, ExternalLink, FlaskConical, Gauge, Globe, HardDrive, KeyRound, List, MoreHorizontal, Pencil, Plug, Plus, Replace, Save, ScanSearch, Server, ShieldCheck, SlidersHorizontal, Star, Trash2, X, Zap } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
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
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, fmtTokens, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { usePolicy, useSetPolicy, useWs } from "./hooks";
import { CardsSkeleton, LoadError, Section, StatusIcon, Tip, Yes } from "./parts";
import { Need } from "@/lib/can-gate";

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
      {models && models.length > 0 && <ModelsTable models={models.slice(0, 12)} />}
      {models && models.length > 12 && <p className="text-xs text-muted-foreground">…and {models.length - 12} more. All of them are listed on the connector.</p>}
    </div>
  );
}

function ModelsTable({ models }: { models: ConnectorModel[] }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Model</TableHead>
            <TableHead>Context</TableHead>
            <TableHead>Tools</TableHead>
            <TableHead className="hidden sm:table-cell">JSON schema</TableHead>
            <TableHead className="hidden sm:table-cell">Local</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {models.map((m) => (
            <TableRow key={m.id}>
              <TableCell className="max-w-[11rem] font-mono text-xs sm:max-w-none">
                <ModelId id={m.id} />
              </TableCell>
              <TableCell className="text-muted-foreground">{fmtCtx(m.context_window)}</TableCell>
              <TableCell>
                <Yes value={m.capabilities.tools} />
              </TableCell>
              <TableCell className="hidden sm:table-cell">
                <Yes value={m.capabilities.json_schema} />
              </TableCell>
              <TableCell className="hidden sm:table-cell">
                <Yes value={m.capabilities.local} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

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

// ───────────────────────── connector card ─────────────────────────

function PriceInputs({ ws, refId, price, disabled }: { ws: string; refId: string; price?: ModelPrice; disabled?: boolean }) {
  const [inp, setIn] = useState(price ? String(price.input) : "");
  const [out, setOut] = useState(price ? String(price.output) : "");
  const save = useWsMutation(ws, (body: { model: string; price: ModelPrice | null }) => api(wsPath(ws, "/prices"), { method: "PUT", body }), { invalidate: [["connectors"]], success: `Price saved for ${refId}` });
  const commit = () => {
    const i = inp.trim();
    const o = out.trim();
    if (!i && !o) {
      if (price) save.mutate({ model: refId, price: null });
      return;
    }
    const n = { input: Number(i) || 0, output: Number(o) || 0, cache_read: price?.cache_read ?? 0, cache_write: price?.cache_write ?? 0 };
    if (n.input < 0 || n.output < 0) return toast.error("Prices can't be negative");
    if (price && price.input === n.input && price.output === n.output) return;
    save.mutate({ model: refId, price: n });
  };
  return (
    <div className="inline-flex items-center gap-1">
      <Input aria-label={`${refId} input price per 1M tokens`} type="number" min={0} step="0.01" placeholder="in" value={inp} disabled={disabled} onChange={(e) => setIn(e.target.value)} onBlur={commit} className="h-7 w-16 px-1.5 text-right text-xs" />
      <span className="text-muted-foreground">/</span>
      <Input aria-label={`${refId} output price per 1M tokens`} type="number" min={0} step="0.01" placeholder="out" value={out} disabled={disabled} onChange={(e) => setOut(e.target.value)} onBlur={commit} className="h-7 w-16 px-1.5 text-right text-xs" />
    </div>
  );
}

function ConnectorCard({ ws, c, preset, prices, isDefault, allowed, defaultLocked, personal, onSetDefault }: { ws: string; c: SavedConnector; preset: ConnectorPreset | undefined; prices: Record<string, ModelPrice>; isDefault: boolean; allowed: boolean; defaultLocked: boolean; personal: boolean; onSetDefault: (ref: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [listed, setListed] = useState(false);
  const [test, setTest] = useState<(ConnectorTest & { at: number }) | null>(null);
  const [probes, setProbes] = useState<Record<string, ConnectorProbe>>({});
  const local = isLocal(c, preset);
  const enc = encodeURIComponent(c.id);

  const models = useWsQuery<ConnectorModel[]>(ws, `/connectors/${enc}/models`, { key: ["connectors", c.id, "models"], enabled: listed, staleTime: 5 * 60_000, retry: false });
  const runTest = useWsMutation(ws, () => api<ConnectorTest>(wsPath(ws, `/connectors/${enc}/test`), { body: {} }), {
    onSuccess: (r) => {
      setTest({ ...r, at: Date.now() });
      if (r.ok) toast.success(`${c.name} is reachable`, { description: `${r.latency_ms} ms${r.models !== undefined ? ` · ${r.models} models` : ""}` });
      else toast.error(`${c.name}: ${r.error?.message ?? "connection failed"}`, { description: r.hint });
    },
  });
  const probe = useWsMutation(ws, (model: string) => api<ConnectorProbe>(wsPath(ws, `/connectors/${enc}/probe`), { body: { model } }), {
    onSuccess: (r) => {
      setProbes((p) => ({ ...p, [r.model]: r }));
      toast.success(`Probed ${r.model}`, { description: `${r.checked === "live" ? `Checked live in ${r.latency_ms} ms` : "Known from the provider"}${r.notes.length ? ` · ${r.notes.join(" ")}` : ""}` });
    },
  });
  const remove = useWsMutation(ws, () => api(wsPath(ws, `/connectors/${enc}`), { method: "DELETE" }), { invalidate: [["connectors"]], success: `Removed ${c.name}` });

  // Rows: listed models, else the ones corev knows about (its default and priced models).
  const rows = useMemo(() => {
    const base: ConnectorModel[] = models.data ?? [];
    const known = new Set(base.map((m) => m.id));
    const extra = [connectorModel(c, preset), ...Object.keys(prices).filter((k) => k.startsWith(`${c.id}/`)).map((k) => k.slice(c.id.length + 1)), ...Object.keys(probes)].filter((m) => m && !known.has(m));
    const caps = { ...(preset?.capabilities ?? { tools: false, json_schema: false }), local };
    const all = [...base, ...[...new Set(extra)].map((id) => ({ id, capabilities: caps }) as ConnectorModel)];
    return all.map((m) => {
      const p = probes[m.id];
      return p ? { ...m, capabilities: { ...p.capabilities, local }, context_window: p.context_window ?? m.context_window, probed: true } : { ...m, probed: false };
    });
  }, [models.data, c, preset, prices, probes, local]);

  const keyText = c.extra?.machine_login ? "This computer's login" : preset?.key === "none" ? "No key" : c.has_key ? "Key saved ••••" : preset?.key === "optional" ? "No key" : "No key yet";
  const status: "ok" | "error" | "untested" = test ? (test.ok ? "ok" : "error") : "untested";

  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <PresetTile preset={preset} />
          <div className="min-w-0 space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              <span className="truncate">{c.name}</span>
              <KindBadge local={local} />
              {isDefault && (
                <Badge>
                  <Star /> Default
                </Badge>
              )}
              {!allowed && (
                <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
                  <Ban /> Not allowed by policy
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              {preset?.label ?? c.type} · <Code>{c.id}</Code>
            </CardDescription>
          </div>
        </div>
        <CardAction>
          <DropdownMenu>
            <Tip label="More actions">
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${c.name}`}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={isDefault || defaultLocked || !connectorModel(c, preset)} onSelect={() => onSetDefault(`${c.id}/${connectorModel(c, preset)}`)}>
                <Star /> Set as default
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!preset} onSelect={() => setEditing(true)}>
                <Pencil /> Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(true)}>
                <Trash2 /> Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-x-6 gap-y-1 md:grid-cols-3">
          <div className="min-w-0 py-1.5">
            <div className="text-xs text-muted-foreground">Base URL</div>
            <div className="truncate font-mono text-xs" title={c.base_url || preset?.base_url}>
              {c.base_url || preset?.base_url || (preset?.group === "claude-cloud" ? "From the region" : "—")}
            </div>
          </div>
          <div className="min-w-0 py-1.5">
            <div className="text-xs text-muted-foreground">Auth</div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-xs">{keyText}</span>
              {preset && preset.key !== "none" && !c.extra?.machine_login && (
                <Button variant="outline" size="xs" onClick={() => setEditing(true)}>
                  <KeyRound data-icon="inline-start" /> {c.has_key ? "Replace" : "Add key"}
                </Button>
              )}
            </div>
          </div>
          <div className="min-w-0 py-1.5">
            <div className="text-xs text-muted-foreground">Status</div>
            <div className="flex min-w-0 items-center gap-2 text-xs" aria-live="polite">
              <StatusIcon status={status} />
              <span className="font-medium">{status === "ok" ? `Connected · ${test!.latency_ms} ms` : status === "error" ? "Error" : "Not tested yet"}</span>
              {test && <span className="truncate text-muted-foreground">tested just now</span>}
            </div>
          </div>
        </div>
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
        {rows.length > 0 ? (
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Model</TableHead>
                  <TableHead className="hidden md:table-cell">Context</TableHead>
                  <TableHead>Tools</TableHead>
                  <TableHead className="hidden md:table-cell">JSON schema</TableHead>
                  <TableHead className="hidden md:table-cell">Local</TableHead>
                  <TableHead className="text-right">
                    <span className="hidden sm:inline">Price in / out per 1M</span>
                    <span className="sm:hidden">$/1M</span>
                  </TableHead>
                  <TableHead className="w-0">
                    <span className="sr-only">Probe</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="max-w-[9rem] font-mono text-xs sm:max-w-none">
                      <ModelId id={m.id} />
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">{fmtCtx(m.context_window)}</TableCell>
                    <TableCell>
                      <Yes value={m.capabilities.tools} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <Yes value={m.capabilities.json_schema} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <Yes value={local} />
                    </TableCell>
                    <TableCell className="text-right">{local ? <span className="text-xs text-muted-foreground">free · local</span> : <PriceInputs key={JSON.stringify(prices[`${c.id}/${m.id}`] ?? null)} ws={ws} refId={`${c.id}/${m.id}`} price={prices[`${c.id}/${m.id}`]} />}</TableCell>
                    <TableCell>
                      <Tip label={m.probed ? "Probed. Probe again" : "Probe tools and JSON schema support"}>
                        <Button variant="ghost" size="icon-sm" aria-label={`Probe ${m.id}`} disabled={probe.isPending} onClick={() => probe.mutate(m.id)}>
                          {probe.isPending && probe.variables === m.id ? <Spinner /> : <ScanSearch className={m.probed ? "text-emerald-600 dark:text-emerald-400" : undefined} />}
                        </Button>
                      </Tip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">List the models to set prices and probe capabilities.</p>
        )}
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={runTest.isPending} onClick={() => runTest.mutate()}>
          {runTest.isPending ? <Spinner data-icon="inline-start" /> : <Zap data-icon="inline-start" />} Test
        </Button>
        <Button variant="ghost" size="sm" disabled={models.isFetching} onClick={() => (listed ? void models.refetch() : setListed(true))}>
          {models.isFetching ? <Spinner data-icon="inline-start" /> : <List data-icon="inline-start" />} {listed && models.data ? `${models.data.length} models · refresh` : "List models"}
        </Button>
      </CardFooter>

      {preset && editing && <EditConnectorDialog ws={ws} c={c} preset={preset} open={editing} onOpenChange={setEditing} personal={personal} />}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {c.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its saved key is deleted too. {isDefault ? "It is the workspace default: reviews fall back to the first connector left until you pick another default." : "Agents that name it will fail until you point them at another model."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              <Trash2 data-icon="inline-start" /> Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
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

export default function ConnectorsPage() {
  const ws = useWs();
  const meta = useMeta();
  const personal = meta?.edition !== "enterprise";
  const q = useWsQuery<ConnectorsResponse>(ws, "/connectors", { key: ["connectors"] });
  const policy = usePolicy(ws);
  const setPolicy = useSetPolicy(ws);
  const [adding, setAdding] = useState(false);

  const allowedList = (policy.data?.["models.allowed_connectors"]?.value as string[] | undefined) ?? [];
  const allowedEntry = policy.data?.["models.allowed_connectors"];
  const localOnly = !!policy.data?.["models.local_only"]?.value;
  const def = (policy.data?.["models.default"]?.value as string) || "";
  const defLocked = !!policy.data?.["models.default"]?.locked_by && policy.data["models.default"].locked_by!.layer !== "tenant";
  const presets = q.data?.presets ?? [];
  const presetById = (id: string) => presets.find((p) => p.id === id);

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

          {q.data.connectors.length === 0 ? (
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
            q.data.connectors.map((c) => (
              <ConnectorCard
                key={c.id}
                ws={ws}
                c={c}
                preset={presetById(c.type)}
                prices={q.data.prices}
                isDefault={def.startsWith(`${c.id}/`)}
                allowed={(!allowedList.length || allowedList.includes(c.id)) && (!localOnly || isLocal(c, presetById(c.type)))}
                defaultLocked={defLocked}
                personal={personal}
                onSetDefault={(ref) => setPolicy.mutate({ key: "models.default", value: ref }, { onSuccess: () => toast.success(`${c.name} is now the default`, { description: `${ref} · from the next run` }) })}
              />
            ))
          )}

          {presets.some((p) => p.dev_only) && (
            <p className="text-xs text-muted-foreground">
              This dev build also offers a mock connector (<Code>COREV_DEV=1</Code>) that returns fixed findings, so you can try the whole pipeline without a key.
            </p>
          )}
        </div>
      )}

      {q.data && <AddConnectorDialog ws={ws} open={adding} onOpenChange={setAdding} presets={presets} taken={q.data.connectors.map((c) => c.id)} personal={personal} />}
    </>
  );
}
