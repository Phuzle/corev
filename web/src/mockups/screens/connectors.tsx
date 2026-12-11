import { Ban, Building2, Check, CheckCircle2, ChevronLeft, CircleDashed, CircleX, Cloud, Copy, Cpu, ExternalLink, FolderGit2, GitBranch, Globe, HardDrive, KeyRound, List, ListChecks, Lock, LogIn, MoreHorizontal, Pencil, Plug, Plus, Replace, Server, Settings2, ShieldCheck, SlidersHorizontal, Star, Trash2, User, X, Zap } from "lucide-react";
import { type ComponentProps, type ReactElement, type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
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
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { allowedByPolicy, appInstallations, type GitConnector, gitConnectors, gitErrors, type HostOption, hostOptions, installationRepos, type MethodKind, type ModelConnector, modelConnectors, modelPresets, policies, presetUrls, probeFor, runLocks } from "../data";
import { Code, HostIcon, HostTile, Kv, LockBadge, Monogram, PageHeader } from "../kit";
import { useNav } from "../lib/nav";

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

function ConnectorCard({ c, live, isDefault, allowed, onTested, onSetDefault, onRemove }: { c: ModelConnector; live: LiveStatus; isDefault: boolean; allowed: boolean; onTested: (s: LiveStatus) => void; onSetDefault: () => void; onRemove: () => void }) {
  const [replacing, setReplacing] = useState(false);
  const hasKey = c.auth.includes("••••");
  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <PresetTile preset={c.preset} />
          <div className="min-w-0 space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              <span className="truncate">{c.name}</span>
              <KindBadge kind={c.kind} />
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
            <CardDescription>{c.preset} preset</CardDescription>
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
              <DropdownMenuItem disabled={isDefault} onSelect={onSetDefault}>
                <Star /> Set as default
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => toast.info("Editing opens the connector form", { description: c.name })}>
                <Pencil /> Edit
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={isDefault} onSelect={onRemove}>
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
            <div className="truncate font-mono text-xs" title={c.baseUrl}>{c.baseUrl}</div>
          </div>
          <div className="min-w-0 py-1.5">
            <div className="text-xs text-muted-foreground">Auth</div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-mono text-xs">{c.auth}</span>
              {hasKey && (
                <Button variant="outline" size="xs" onClick={() => setReplacing(true)}>
                  <KeyRound data-icon="inline-start" /> Replace
                </Button>
              )}
            </div>
          </div>
          <div className="min-w-0 py-1.5">
            <div className="text-xs text-muted-foreground">Status</div>
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <StatusIcon status={live.status} />
              <span className="font-medium">{live.status === "ok" ? `Connected · ${live.latency}` : live.status === "error" ? "Error" : "Not tested yet"}</span>
              <span className="truncate text-muted-foreground">tested {live.lastTested}</span>
            </div>
          </div>
        </div>
        {live.status === "error" && c.error && (
          <Alert variant="destructive">
            <CircleX />
            <AlertTitle>{c.error}</AlertTitle>
            <AlertDescription>Runs that use this connector fail. Replace the key, then test again.</AlertDescription>
          </Alert>
        )}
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
                  <span className="sm:hidden">$/1M in · out</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {c.models.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="max-w-[10rem] font-mono text-xs sm:max-w-none">
                    <ModelId id={m.id} />
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{m.context}</TableCell>
                  <TableCell><Yes value={m.tools} /></TableCell>
                  <TableCell className="hidden md:table-cell"><Yes value={m.json} /></TableCell>
                  <TableCell className="hidden md:table-cell"><Yes value={c.kind === "local"} /></TableCell>
                  <TableCell className="text-right">
                    {c.kind === "hosted" ? (
                      <div className="inline-flex items-center gap-1">
                        <Input aria-label={`${m.id} input price`} type="number" step="0.01" defaultValue={m.priceIn} className="h-7 w-16 px-1.5 text-right text-xs" />
                        <span className="text-muted-foreground">/</span>
                        <Input aria-label={`${m.id} output price`} type="number" step="0.01" defaultValue={m.priceOut} className="h-7 w-16 px-1.5 text-right text-xs" />
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">free · local</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <BusyButton
          variant="outline"
          size="sm"
          icon={<Zap data-icon="inline-start" />}
          onDone={() => {
            if (c.status === "error") {
              onTested({ status: "error", lastTested: "just now" });
              toast.error(`${c.name}: ${c.error}`, { description: "Replace the API key, then test again." });
            } else {
              const latency = live.latency ?? "52 ms";
              onTested({ status: "ok", latency, lastTested: "just now" });
              toast.success(`${c.name} is reachable`, { description: `${latency} · ${c.models.length} models` });
            }
          }}
        >
          Test
        </BusyButton>
        <BusyButton
          variant="ghost"
          size="sm"
          icon={<List data-icon="inline-start" />}
          onDone={() =>
            c.status === "error"
              ? toast.error(`Couldn't list models on ${c.name}`, { description: c.error })
              : toast.success(`${c.models.length} models on ${c.name}`, { description: c.models.map((m) => m.id).join(", ") })
          }
        >
          List models
        </BusyButton>
      </CardFooter>
      <ReplaceSecretDialog label="API key" target={c.name} open={replacing} onOpenChange={setReplacing} />
    </Card>
  );
}

function AddConnectorDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { edition } = useNav();
  const [step, setStep] = useState<1 | 2 | 3>(1);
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
  const showKey = !(preset.name === "Anthropic" && edition === "personal" && antAuth === "profile");

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex min-w-0 items-center gap-2">
            {step > 1 && <PresetIcon preset={preset.name} />}
            <span className="min-w-0 truncate">{step === 1 ? "Add a model connector" : step === 2 ? `Connect ${preset.name}` : `${name || preset.name}: probe result`}</span>
          </DialogTitle>
          <DialogDescription>
            {step === 1 ? "Pick a preset. It sets the base URL, auth style, how models are listed and the capability probe." : step === 2 ? preset.note : "Capabilities are probed once. You can edit them later."}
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
                    {probed.map((m) => (
                      <TableRow key={m.id}>
                        <TableCell className="max-w-[11rem] font-mono text-xs sm:max-w-none">
                          <ModelId id={m.id} />
                        </TableCell>
                        <TableCell className="text-muted-foreground">{m.context}</TableCell>
                        <TableCell><Yes value={m.tools} /></TableCell>
                        <TableCell className="hidden sm:table-cell"><Yes value={m.json} /></TableCell>
                        <TableCell className="hidden sm:table-cell"><Yes value={preset.kind === "local"} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">Agents explore with tools when a model supports tool calling. Without it, they get the files packed into the prompt.</p>
            </div>
          )}
        </div>

        {step > 1 && (
          <DialogFooter>
            <Button variant="outline" onClick={() => setStep(step === 3 ? 2 : 1)}>
              <ChevronLeft data-icon="inline-start" /> Back
            </Button>
            {step === 2 ? (
              <BusyButton ms={1200} icon={<Zap data-icon="inline-start" />} disabled={!url && preset.name !== "Anthropic"} onDone={() => setStep(3)}>
                Test & probe
              </BusyButton>
            ) : (
              <Button
                onClick={() => {
                  close(false);
                  toast.success(`Added ${name || preset.name}`, { description: `${probed.length} models · set prices per model for cost estimates` });
                }}
              >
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

export default function Screen() {
  const { edition, go, screen } = useNav();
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
          {list.map((c) => (
            <ConnectorCard
              key={c.id}
              c={c}
              live={live[c.id]}
              isDefault={defaultId === c.id}
              allowed={!allowed || allowed.includes(c.id)}
              onTested={(s) => setLive({ ...live, [c.id]: s })}
              onSetDefault={() => {
                setDefaultId(c.id);
                toast.success(`${c.name} is now the default`, { description: "Agents set to “default” use it from the next run." });
              }}
              onRemove={() => remove(c)}
            />
          ))}
          {edition === "personal" && (
            <p className="text-xs text-muted-foreground">
              Dev builds also have a mock connector (<Code>COREV_DEV=1</Code>) that returns fixed findings, so you can try the whole pipeline without a key.
            </p>
          )}
        </TabsContent>

        <TabsContent value="git" className="space-y-6">
          {hosts.length === 0 ? (
            <ConnectHostEmpty onPick={openHost} />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {hosts.map((g) => (
                <GitHostCard key={g.id} g={g} />
              ))}
            </div>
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

      <AddConnectorDialog open={addModel} onOpenChange={setAddModel} />
      <AddGitHostDialog key={pickHost ?? "any"} open={addHost} onOpenChange={setAddHost} initialHost={pickHost} />
    </>
  );
}
