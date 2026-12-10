import { cn } from "cn";
import { ArrowRight, BookOpen, Check, CircleArrowUp, Code, Copy, Database, Download, FileDiff, FolderGit2, History, Lock, Play, Plus, RotateCcw, Save, Server, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { agents, BLOCKED_CONNECTORS, type Effort, effortHint, efforts, focusCategories, focusDefault, languageNames, modelConnectors, modelOptions, runLocks, securityPrompt, skills, TENANT_DEFAULT, toolInfo, tryFindings, update210 } from "../data";
import { Code as CodeText, Kv, Locked, PageHeader, SeverityBadge } from "../kit";
import { useNav } from "../lib/nav";
import { securityLast30 } from "../data";

const agent = agents.find((a) => a.id === "security")!;

function resolveModel(value: string) {
  const v = value === "default" ? TENANT_DEFAULT : value;
  const [cid, ...rest] = v.split("/");
  const connector = modelConnectors.find((c) => c.id === cid);
  const model = connector?.models.find((m) => m.id === rest.join("/"));
  return connector && model ? { connector, model } : undefined;
}

function Cap({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <Badge variant="outline" className={cn("gap-1", ok ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400")}>
      {ok ? <Check /> : <X />}
      {children}
    </Badge>
  );
}

export default function AgentEditorScreen() {
  const { edition, go, href } = useNav();
  const locks = runLocks[edition];

  const [name, setName] = useState(agent.name);
  const [description, setDescription] = useState(agent.description);
  const [prompt, setPrompt] = useState(securityPrompt);
  const [model, setModel] = useState(agent.model);
  const [effort, setEffort] = useState<Effort>(agent.effort);
  const [focus, setFocus] = useState<string[]>(focusDefault);
  const [langs, setLangs] = useState<string[]>([]);
  const [paths, setPaths] = useState<string[]>(["src/**", "config/**", ".github/workflows/**"]);
  const [newPath, setNewPath] = useState("");
  const [attached, setAttached] = useState<{ id: string; on: boolean }[]>(agent.skills.map((id) => ({ id, on: true })));
  const [skillOpen, setSkillOpen] = useState(false);
  const [tools, setTools] = useState<string[]>(agent.tools);
  const [fanout, setFanout] = useState<"single" | "chunk">("single");
  const [copies, setCopies] = useState("3");

  const resolved = resolveModel(model);
  const connectorNames = [...new Set(modelOptions.map((o) => o.connector))];

  const addPath = () => {
    const p = newPath.trim();
    if (!p || paths.includes(p)) return;
    setPaths([...paths, p]);
    setNewPath("");
  };

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {name || "Untitled agent"}
            <Badge variant="secondary">Built-in</Badge>
            <Badge variant="outline">v{agent.version}</Badge>
          </span>
        }
        description="Specialist. Runs in Standard, Deep and Payments strict."
        actions={
          <>
            <Button variant="outline" asChild>
              <a href={href("agent-history")}>
                <History /> History
              </a>
            </Button>
            <Button variant="outline" onClick={() => toast.success("Exported security.agent.json")}>
              <Download /> Export
            </Button>
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {/* Basics */}
          <Card>
            <CardHeader>
              <CardTitle>Basics</CardTitle>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="ag-name">Name</FieldLabel>
                  <Input id="ag-name" value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="ag-desc">Description</FieldLabel>
                  <Textarea id="ag-desc" value={description} onChange={(e) => setDescription(e.target.value)} className="min-h-14" />
                  <FieldDescription>The lead reads this when it picks specialists for a plan.</FieldDescription>
                </Field>
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldTitle>Enabled</FieldTitle>
                    <FieldDescription>A policy keeps the Security agent on in every run.</FieldDescription>
                  </FieldContent>
                  <Locked layer={locks.security.layer} by={locks.security.by}>
                    <Switch checked disabled aria-label="Enabled" />
                  </Locked>
                </Field>
              </FieldGroup>
            </CardContent>
          </Card>

          {/* Role instructions */}
          <Card>
            <CardHeader>
              <CardTitle>Role instructions</CardTitle>
              <CardDescription>Sent as the system prompt. Attached skills and the PR are added after it.</CardDescription>
              <CardAction>
                <span className="text-xs text-muted-foreground tabular-nums">~{Math.round(prompt.length / 4)} tokens</span>
              </CardAction>
            </CardHeader>
            <CardContent>
              <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} aria-label="Role instructions" className="min-h-64 font-mono text-xs leading-relaxed md:text-xs" spellCheck={false} />
            </CardContent>
          </Card>

          {/* Model */}
          <Card>
            <CardHeader>
              <CardTitle>Model</CardTitle>
              <CardDescription>Use the tenant default, or pin a model for this agent.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <Field>
                  <FieldLabel>Model</FieldLabel>
                  <Select value={model} onValueChange={setModel}>
                    <SelectTrigger className="w-full sm:w-96">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">
                        <BrandIcon brand={guessBrand(TENANT_DEFAULT)} />
                        Use default (claude-sonnet-5-5)
                      </SelectItem>
                      {connectorNames.map((connectorName) => {
                        const opts = modelOptions.filter((o) => o.connector === connectorName);
                        const blocked = BLOCKED_CONNECTORS.has(opts[0].value.split("/")[0]);
                        return (
                          <SelectGroup key={connectorName}>
                            <SelectSeparator />
                            <SelectLabel className="flex items-center gap-1.5">
                              <BrandIcon brand={guessBrand(connectorName)} fallback={Server} tone="mono" className="size-3.5" />
                              {connectorName}
                              {blocked && <Lock className="size-3" />}
                              {blocked && <span>· not allowed</span>}
                            </SelectLabel>
                            {opts.map((o) => (
                              <SelectItem key={o.value} value={o.value} disabled={blocked}>
                                <BrandIcon brand={guessBrand(o.value)} fallback={Server} />
                                {o.label}
                                {o.local && <span className="text-xs text-muted-foreground">local</span>}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  <Locked layer={locks.models.layer} by={locks.models.by} className="w-fit text-xs text-muted-foreground">
                    <Lock className="size-3.5" /> OpenAI, OpenRouter and LM Studio are not allowed
                  </Locked>
                </Field>
                {resolved && (
                  <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 flex items-center gap-1.5 text-xs font-medium">
                        <BrandIcon brand={guessBrand(`${resolved.connector.id}/${resolved.model.id}`)} fallback={Server} />
                        {resolved.model.id}
                      </span>
                      <Cap ok={resolved.model.tools}>Tool calling</Cap>
                      <Cap ok={resolved.model.json}>JSON schema</Cap>
                      <Badge variant="outline">{resolved.model.context} context</Badge>
                      <Badge variant="outline">{resolved.connector.kind === "local" ? "Local" : "Hosted"}</Badge>
                      {resolved.model.priceIn !== undefined && (
                        <Badge variant="ghost" className="text-muted-foreground">
                          ${resolved.model.priceIn} / ${resolved.model.priceOut} per 1M tokens
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {resolved.model.tools
                        ? "This model calls corev's read-only tools to fetch files and search. Models without tool calling get the changed files packed into the prompt, within the budget."
                        : "This model has no tool calling, so the changed files are packed into the prompt within the budget. It can't read other files or search."}
                    </p>
                  </div>
                )}
              </FieldGroup>
            </CardContent>
          </Card>

          {/* Effort + focus */}
          <Card>
            <CardHeader>
              <CardTitle>Effort and focus</CardTitle>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <Field>
                  <FieldLabel>Effort</FieldLabel>
                  <ToggleGroup type="single" variant="outline" spacing={0} value={effort} onValueChange={(v) => v && setEffort(v as Effort)} aria-label="Effort">
                    {efforts.map((e) => (
                      <ToggleGroupItem key={e} value={e} className="px-3 capitalize">
                        {e}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <FieldDescription>{effortHint[effort]}</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel>Focus categories</FieldLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {focusCategories.map((c) => (
                      <Toggle
                        key={c}
                        size="sm"
                        variant="outline"
                        pressed={focus.includes(c)}
                        onPressedChange={(p) => setFocus(p ? [...focus, c] : focus.filter((x) => x !== c))}
                        className="data-[state=on]:border-primary/40 data-[state=on]:bg-primary/10"
                      >
                        {focus.includes(c) && <Check />}
                        {c}
                      </Toggle>
                    ))}
                  </div>
                  <FieldDescription>Findings outside these categories are dropped. {focus.length} of {focusCategories.length} on.</FieldDescription>
                </Field>
              </FieldGroup>
            </CardContent>
          </Card>

          {/* Routing */}
          <Card>
            <CardHeader>
              <CardTitle>Routing</CardTitle>
              <CardDescription>When the plan includes this agent, and which files it gets.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <Field>
                  <FieldLabel>Languages</FieldLabel>
                  <ToggleGroup type="multiple" variant="outline" size="sm" value={langs} onValueChange={setLangs} className="flex-wrap" spacing={1.5} aria-label="Languages">
                    {languageNames.map((l) => (
                      <ToggleGroupItem key={l} value={l} className="data-[state=on]:border-primary/40 data-[state=on]:bg-primary/10">
                        <BrandIcon brand={guessBrand(l)} fallback={l === "SQL" ? Database : Code} />
                        {l}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <FieldDescription>{langs.length === 0 ? "None picked: runs for every language." : `Runs only when the change has ${langs.join(", ")} files.`}</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="ag-path">Path globs</FieldLabel>
                  <ul className="divide-y rounded-lg border">
                    {paths.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No globs: every changed file.</li>}
                    {paths.map((p) => (
                      <li key={p} className="flex items-center gap-2 py-1 pr-1 pl-3">
                        <code className="min-w-0 flex-1 truncate font-mono text-xs">{p}</code>
                        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${p}`} onClick={() => setPaths(paths.filter((x) => x !== p))}>
                          <X />
                        </Button>
                      </li>
                    ))}
                  </ul>
                  <InputGroup>
                    <InputGroupInput
                      id="ag-path"
                      placeholder="src/auth/**"
                      className="font-mono text-xs"
                      value={newPath}
                      onChange={(e) => setNewPath(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && addPath()}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton onClick={addPath}>
                        <Plus /> Add
                      </InputGroupButton>
                    </InputGroupAddon>
                  </InputGroup>
                  <FieldDescription>Gets only matching files. Leave empty for every changed file.</FieldDescription>
                </Field>
              </FieldGroup>
            </CardContent>
          </Card>

          {/* Skills */}
          <Card>
            <CardHeader>
              <CardTitle>Skills</CardTitle>
              <CardDescription>Names and descriptions go into the prompt; the agent loads a full skill with read_skill.</CardDescription>
              <CardAction>
                <Popover open={skillOpen} onOpenChange={setSkillOpen}>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm">
                      <Plus /> Attach skill
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-80 p-0">
                    <Command>
                      <CommandInput placeholder="Search skills" />
                      <CommandList>
                        <CommandEmpty>No skills found.</CommandEmpty>
                        <CommandGroup heading="Library">
                          {skills
                            .filter((s) => !attached.some((a) => a.id === s.id))
                            .map((s) => (
                              <CommandItem
                                key={s.id}
                                value={`${s.id} ${s.description}`}
                                onSelect={() => {
                                  setAttached([...attached, { id: s.id, on: true }]);
                                  setSkillOpen(false);
                                  toast.info(`Attached ${s.id}`);
                                }}
                              >
                                <BookOpen className="text-muted-foreground" />
                                <div className="flex min-w-0 flex-col">
                                  <span className="font-mono text-xs">{s.id}</span>
                                  <span className="truncate text-xs text-muted-foreground">{s.description}</span>
                                </div>
                              </CommandItem>
                            ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </CardAction>
            </CardHeader>
            <CardContent>
              <ul className="divide-y rounded-lg border">
                {attached.map((a) => {
                  const s = skills.find((x) => x.id === a.id);
                  return (
                    <li key={a.id} className="flex items-start gap-3 p-3">
                      <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-medium">{a.id}</span>
                          {s && <Badge variant="outline">{s.source}</Badge>}
                        </div>
                        {s && <p className="line-clamp-1 text-xs text-muted-foreground">{s.description}</p>}
                        {s && <p className="text-xs text-muted-foreground">Auto-attaches: {s.autoAttach}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Switch checked={a.on} onCheckedChange={(on) => setAttached(attached.map((x) => (x.id === a.id ? { ...x, on } : x)))} aria-label={`${a.id} enabled`} />
                        <Button variant="ghost" size="icon-sm" aria-label={`Detach ${a.id}`} onClick={() => setAttached(attached.filter((x) => x.id !== a.id))}>
                          <X />
                        </Button>
                      </div>
                    </li>
                  );
                })}
                {attached.length === 0 && <li className="p-3 text-sm text-muted-foreground">No skills attached.</li>}
              </ul>
            </CardContent>
          </Card>

          {/* Tools + fan-out */}
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Tools</CardTitle>
                <CardDescription>All tools are read-only. No network or shell tool exists.</CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup className="gap-3">
                  {toolInfo.map((t) => (
                    <Field key={t.id} orientation="horizontal">
                      <Checkbox
                        id={`tool-${t.id}`}
                        checked={t.required || tools.includes(t.id)}
                        disabled={t.required}
                        onCheckedChange={(c) => setTools(c ? [...tools, t.id] : tools.filter((x) => x !== t.id))}
                      />
                      <FieldContent>
                        <FieldLabel htmlFor={`tool-${t.id}`} className="font-mono text-xs">
                          {t.id}
                          {t.required && <span className="font-sans text-muted-foreground">required</span>}
                        </FieldLabel>
                        <FieldDescription className="text-xs">{t.hint}</FieldDescription>
                      </FieldContent>
                    </Field>
                  ))}
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Fan-out</CardTitle>
                <CardDescription>Run one copy, or one copy per chunk from the plan in parallel.</CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <RadioGroup value={fanout} onValueChange={(v) => setFanout(v as "single" | "chunk")}>
                    <Field orientation="horizontal">
                      <RadioGroupItem value="single" id="fan-single" />
                      <FieldContent>
                        <FieldLabel htmlFor="fan-single">Single</FieldLabel>
                        <FieldDescription className="text-xs">One copy sees every file routed to it.</FieldDescription>
                      </FieldContent>
                    </Field>
                    <Field orientation="horizontal">
                      <RadioGroupItem value="chunk" id="fan-chunk" />
                      <FieldContent>
                        <FieldLabel htmlFor="fan-chunk">Per chunk</FieldLabel>
                        <FieldDescription className="text-xs">One copy per chunk. Better on big PRs, costs more.</FieldDescription>
                      </FieldContent>
                    </Field>
                  </RadioGroup>
                  <Field data-disabled={fanout === "single"}>
                    <FieldLabel htmlFor="fan-max">Max copies</FieldLabel>
                    <div>
                      <Input id="fan-max" type="number" min={2} max={6} value={copies} onChange={(e) => setCopies(e.target.value)} disabled={fanout === "single"} className="w-24" />
                    </div>
                    <FieldDescription className="text-xs">Limit: 6 per agent ({edition === "enterprise" ? "org" : "workspace"}).</FieldDescription>
                  </Field>
                </FieldGroup>
              </CardContent>
            </Card>
          </div>

          {/* Footer actions. bottom-16 keeps it clear of the mockup bar. */}
          <div className="sticky bottom-16 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl border bg-background/90 p-3 shadow-sm backdrop-blur">
            <span className="mr-auto hidden text-xs text-muted-foreground sm:block">Changes apply to new runs.</span>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="ghost">
                  <RotateCcw /> Reset<span className="hidden sm:inline"> to built-in</span>
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Reset Security to built-in v{agent.version}?</AlertDialogTitle>
                  <AlertDialogDescription>Your edits to instructions, model, routing, skills and tools are replaced with the built-in values.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    onClick={() => {
                      setName(agent.name);
                      setDescription(agent.description);
                      setPrompt(securityPrompt);
                      setModel(agent.model);
                      setEffort(agent.effort);
                      setAttached(agent.skills.map((id) => ({ id, on: true })));
                      setTools(agent.tools);
                      toast.success("Reset to built-in v" + agent.version);
                    }}
                  >
                    <RotateCcw /> Reset
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <Button
              variant="outline"
              onClick={() => {
                toast.success("Created Security (copy)", { description: "The copy doesn't get built-in updates." });
                go("agents");
              }}
            >
              <Copy /> Duplicate
            </Button>
            <Button onClick={() => toast.success("Saved Security", { description: "New runs use these settings." })}>
              <Save /> Save
            </Button>
          </div>
        </div>

        {/* Side column */}
        <aside className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100svh-6rem)] lg:self-start lg:overflow-y-auto lg:p-px">
          <VersionCard />
          <TryCard />
          <Card size="sm">
            <CardHeader>
              <CardTitle>Last 30 days</CardTitle>
              <CardAction>
                <Button variant="link" size="sm" className="h-auto px-0" asChild>
                  <a href={href("agent-history")}>
                    <History /> History <ArrowRight />
                  </a>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="divide-y">
              <Kv k="Runs">{securityLast30[edition].runs}</Kv>
              <Kv k="Median tokens">{securityLast30[edition].tokens}</Kv>
              <Kv k="Cost per run">{securityLast30[edition].cost}</Kv>
              <Kv k="Kept by people">{securityLast30[edition].kept}</Kv>
              <Kv k="Median time">{securityLast30[edition].time}</Kv>
              <Kv k="Failed">{securityLast30[edition].failed}</Kv>
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}

function VersionCard() {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Version</CardTitle>
        <CardDescription>Built-in v{agent.version} with your edits</CardDescription>
      </CardHeader>
      <CardContent>
        <Alert className="border-sky-500/30 bg-sky-500/5">
          <CircleArrowUp className="text-sky-600 dark:text-sky-400" />
          <AlertTitle>{agent.update} available</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>SSRF checks for webhook URLs and stricter JWT rules.</p>
            <UpdateDialog />
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}

function UpdateDialog() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <FileDiff /> Review changes
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Security {agent.version} → {agent.update}
          </DialogTitle>
          <DialogDescription>Your edits to the model, routing and skills are kept. The role instructions are merged; you'll see the diff before saving.</DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1.5 pl-5 text-sm">
          {update210.map((u) => (
            <li key={u}>{u}</li>
          ))}
        </ul>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Not now</Button>
          </DialogClose>
          <DialogClose asChild>
            <Button onClick={() => toast.success(`Updated Security to ${agent.update}`, { description: "Your edits were kept." })}>
              <CircleArrowUp /> Update to {agent.update}
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TryCard() {
  const [url, setUrl] = useState("https://github.com/acme/payments/pull/482");
  const [state, setState] = useState<"idle" | "running" | "done">("idle");
  const run = () => {
    setState("running");
    setTimeout(() => {
      setState("done");
      toast.info("Security found 3 issues", { description: "acme/payments#482 · 41s · $0.09 · nothing posted" });
    }, 1400);
  };
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Try on a PR</CardTitle>
        <CardDescription>Runs this agent alone with your unsaved edits. Nothing is posted.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex gap-2">
          <InputGroup className="min-w-0 flex-1">
            <InputGroupAddon>
              <BrandIcon brand={guessBrand(url)} fallback={FolderGit2} tone="mono" />
            </InputGroupAddon>
            <InputGroupInput value={url} onChange={(e) => setUrl(e.target.value)} aria-label="PR link" className="text-xs" />
          </InputGroup>
          <Button onClick={run} disabled={state === "running" || !url.trim()}>
            {state === "running" ? <Spinner /> : <Play />} Run
          </Button>
        </div>
        {state === "running" && <p className="text-xs text-muted-foreground">Reading 13 files…</p>}
        {state === "done" && (
          <>
            <Separator />
            <ul className="space-y-2.5">
              {tryFindings.map((f) => (
                <li key={f.title} className="space-y-1">
                  <div className="flex items-start gap-2">
                    <SeverityBadge severity={f.severity} className="mt-px" />
                    <span className="min-w-0 text-sm leading-snug">{f.title}</span>
                  </div>
                  <CodeText className="block truncate text-[11px] text-muted-foreground">{f.where}</CodeText>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">3 findings · 41s · $0.09</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
