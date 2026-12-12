import type { AgentStats, SkillsResponse } from "@shared/engine";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, BookOpen, Check, Code, Copy, Database, History, Play, Plus, RotateCcw, Save, Server, Trash2, Workflow, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useMemo, useState } from "react";
import { useNewReview } from "@/app/new-review-context";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Kv } from "@/components/kit";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type AgentDef, type Effort, fmtMs, fmtTokens, fmtUsd, type GroupDef, useWsQuery } from "@/lib/client";
import { CATEGORIES, EFFORTS, effortHint, freeId, LANGUAGES, languageName, TOOLS, useConnectors, useDeleteAgent, useSaveAgent, useWs } from "./lib";
import { Need } from "@/lib/can-gate";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function AgentEditor({ agent, agents, groups, edited, stats, days, onHistory }: { agent: AgentDef; agents: AgentDef[]; groups: GroupDef[]; edited: boolean; stats?: AgentStats; days: number; onHistory: () => void }) {
  const ws = useWs();
  const navigate = useNavigate();
  const openReview = useNewReview();
  const save = useSaveAgent(ws, `Saved ${agent.name}`);
  const reset = useDeleteAgent(ws);
  const [draft, setDraft] = useState<AgentDef>(agent);
  // A save or reset elsewhere replaces the draft only when it has no unsaved edits.
  const [base, setBase] = useState(agent);
  if (!same(base, agent)) {
    setBase(agent);
    if (same(draft, base)) setDraft(agent);
  }
  const dirty = !same(draft, agent);
  const set = <K extends keyof AgentDef>(k: K, v: AgentDef[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const usedIn = groups.filter((g) => g.nodes.some((n) => n.agent === agent.id));

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(draft);
  };

  const duplicate = () => {
    const id = freeId(agent.id, new Set(agents.map((a) => a.id)));
    save.mutate(
      { ...draft, id, name: `${draft.name} (copy)`, builtin: false, version: 1 },
      { onSuccess: () => void navigate({ to: "/w/$ws/agents/$id", params: { ws, id } }) },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Basics</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="ag-name">Name</FieldLabel>
                <Input id="ag-name" value={draft.name} onChange={(e) => set("name", e.target.value)} required maxLength={80} />
              </Field>
              <Field>
                <FieldLabel htmlFor="ag-desc">Description</FieldLabel>
                <Textarea id="ag-desc" value={draft.description} onChange={(e) => set("description", e.target.value)} className="min-h-14" />
                <FieldDescription>The lead reads this when it picks specialists for a plan.</FieldDescription>
              </Field>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor="ag-enabled">Enabled</FieldLabel>
                  <FieldDescription>Groups skip a turned-off agent.</FieldDescription>
                </FieldContent>
                <Switch id="ag-enabled" checked={draft.enabled} onCheckedChange={(v) => set("enabled", v)} />
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <label htmlFor="ag-instructions">Role instructions</label>
            </CardTitle>
            <CardDescription>Sent as the system prompt. Attached skills and the change are added after it.</CardDescription>
            <CardAction>
              <span className="text-xs text-muted-foreground tabular-nums">~{fmtTokens(Math.round(draft.instructions.length / 4))} tokens</span>
            </CardAction>
          </CardHeader>
          <CardContent>
            <Textarea
              id="ag-instructions"
              value={draft.instructions}
              onChange={(e) => set("instructions", e.target.value)}
              className="min-h-64 font-mono text-xs leading-relaxed md:text-xs"
              spellCheck={false}
              placeholder="What this agent looks for, and how it reports it."
            />
          </CardContent>
        </Card>

        <ModelCard value={draft.model} onChange={(v) => set("model", v)} />

        <Card>
          <CardHeader>
            <CardTitle>Effort and focus</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <FieldSet>
                <FieldLegend variant="label">Effort</FieldLegend>
                <ToggleGroup type="single" variant="outline" spacing={0} value={draft.effort || "group"} onValueChange={(v) => v && set("effort", v === "group" ? "" : (v as Effort))} aria-label="Effort" className="flex-wrap">
                  <ToggleGroupItem value="group" className="px-3">
                    Group's
                  </ToggleGroupItem>
                  {EFFORTS.map((e) => (
                    <ToggleGroupItem key={e} value={e} className="px-3 capitalize">
                      {e}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <FieldDescription>{draft.effort ? effortHint[draft.effort] : "Uses the effort of the group or the run."}</FieldDescription>
              </FieldSet>
              <FieldSet>
                <FieldLegend variant="label">Focus categories</FieldLegend>
                <div className="flex flex-wrap gap-1.5">
                  {CATEGORIES.map((c) => {
                    const on = draft.focus.includes(c);
                    return (
                      <Toggle
                        key={c}
                        size="sm"
                        variant="outline"
                        pressed={on}
                        onPressedChange={(p) => set("focus", p ? [...draft.focus, c] : draft.focus.filter((x) => x !== c))}
                        className="capitalize data-[state=on]:border-primary/40 data-[state=on]:bg-primary/10"
                      >
                        {on && <Check />}
                        {c}
                      </Toggle>
                    );
                  })}
                </div>
                <FieldDescription>{draft.focus.length === 0 ? "None picked: the agent reports any category." : `The agent is told to report ${draft.focus.join(", ")} findings.`}</FieldDescription>
              </FieldSet>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Routing</CardTitle>
            <CardDescription>Which changed files this agent gets.</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <FieldSet>
                <FieldLegend variant="label">Languages</FieldLegend>
                <ToggleGroup type="multiple" variant="outline" size="sm" value={draft.languages} onValueChange={(v) => set("languages", v)} className="flex-wrap" spacing={1.5} aria-label="Languages">
                  {LANGUAGES.map((l) => (
                    <ToggleGroupItem key={l} value={l} className="data-[state=on]:border-primary/40 data-[state=on]:bg-primary/10">
                      <BrandIcon brand={guessBrand(l)} fallback={l === "sql" ? Database : Code} />
                      {languageName(l)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <FieldDescription>{draft.languages.length === 0 ? "None picked: every language." : `Only ${draft.languages.map(languageName).join(", ")} files.`}</FieldDescription>
              </FieldSet>
              <ListField label="Path globs" placeholder="src/auth/**" values={draft.paths} onChange={(v) => set("paths", v)} empty="No globs: every changed file." hint="Gets only matching files. Leave empty for every changed file." />
            </FieldGroup>
          </CardContent>
        </Card>

        <SkillsCard value={draft.skills} onChange={(v) => set("skills", v)} />

        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Tools</CardTitle>
              <CardDescription>All tools are read-only. There is no network or shell tool.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup className="gap-3">
                {TOOLS.map((t) => (
                  <Field key={t.id} orientation="horizontal">
                    <Checkbox id={`tool-${t.id}`} checked={draft.tools.includes(t.id)} onCheckedChange={(c) => set("tools", c ? [...draft.tools, t.id] : draft.tools.filter((x) => x !== t.id))} />
                    <FieldContent>
                      <FieldLabel htmlFor={`tool-${t.id}`} className="font-mono text-xs">
                        {t.id}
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
              <CardDescription>Run one copy, or one copy per chunk of the change in parallel.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <RadioGroup value={draft.fanout.mode} onValueChange={(v) => set("fanout", v === "chunk" ? { mode: "chunk", max: 3 } : { mode: "single" })} aria-label="Fan-out">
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
                      <FieldDescription className="text-xs">One copy per chunk. Better on big changes, costs more.</FieldDescription>
                    </FieldContent>
                  </Field>
                </RadioGroup>
                <Field data-disabled={draft.fanout.mode === "single"}>
                  <FieldLabel htmlFor="fan-max">Max copies</FieldLabel>
                  <Input
                    id="fan-max"
                    type="number"
                    min={2}
                    max={6}
                    className="w-24"
                    disabled={draft.fanout.mode === "single"}
                    value={draft.fanout.mode === "chunk" ? draft.fanout.max : 3}
                    onChange={(e) => set("fanout", { mode: "chunk", max: Math.min(6, Math.max(2, Number(e.target.value) || 2)) })}
                  />
                </Field>
              </FieldGroup>
            </CardContent>
          </Card>
        </div>

        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl border bg-background/90 p-3 shadow-sm backdrop-blur">
          <span className="mr-auto hidden text-xs text-muted-foreground sm:block" aria-live="polite">
            {dirty ? "Unsaved changes. New runs use the saved agent." : "Saved. Changes apply to new runs."}
          </span>
          {dirty && (
            <Button type="button" variant="ghost" onClick={() => setDraft(agent)}>
              <X /> Discard
            </Button>
          )}
          {agent.builtin ? (
            edited && <ResetButton agent={agent} pending={reset.isPending} onReset={() => {
                setDraft(agent);
                reset.mutate(agent.id);
              }} />
          ) : (
            <DeleteButton agent={agent} usedIn={usedIn} pending={reset.isPending} onDelete={() => reset.mutate(agent.id, { onSuccess: () => void navigate({ to: "/w/$ws/agents", params: { ws } }) })} />
          )}
          <Button type="button" variant="outline" onClick={duplicate} disabled={save.isPending}>
            <Copy /> Duplicate
          </Button>
          <Need ws={ws} perm="agents.manage">
            <Button type="submit" disabled={!dirty || save.isPending || !draft.name.trim()}>
              {save.isPending && save.variables?.id === agent.id ? <Spinner /> : <Save />} Save
            </Button>
          </Need>
        </div>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100svh-6rem)] lg:self-start lg:overflow-y-auto lg:p-px">
        <Card size="sm">
          <CardHeader>
            <CardTitle>Version</CardTitle>
            <CardDescription>{agent.builtin ? (edited ? `Built-in v${agent.version} with your edits` : `Built-in v${agent.version}, as shipped`) : `Custom agent, v${agent.version}`}</CardDescription>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {agent.builtin
              ? edited
                ? "Reset brings back the shipped instructions, model, routing, skills and tools."
                : "Saving keeps your copy for this workspace. You can reset it later."
              : "Yours only. Built-in updates don't change it."}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>Try on a PR</CardTitle>
            <CardDescription>Opens a new review with this agent alone. Nothing is posted until you post it.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Button type="button" variant="outline" className="w-full" onClick={() => openReview({ options: { agents: [agent.id] } })}>
              <Play /> Try {agent.name}
            </Button>
            {dirty && <p className="text-xs text-muted-foreground">The run uses the saved agent: save first to try your edits.</p>}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>Last {days} days</CardTitle>
            <CardAction>
              <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={onHistory}>
                <History /> History <ArrowRight />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="divide-y">
            {stats?.runs ? (
              <>
                <Kv k="Runs">{stats.runs}</Kv>
                <Kv k="Tokens per run">{fmtTokens(Math.round(stats.tokens / stats.runs))}</Kv>
                <Kv k="Cost per run">{stats.cost_usd === null ? "No price" : fmtUsd(stats.cost_usd / stats.runs)}</Kv>
                <Kv k="Kept after verify">{stats.findings ? `${Math.round((stats.kept / stats.findings) * 100)}%` : "—"}</Kv>
                <Kv k="Time per run">{fmtMs(Math.round(stats.ms / stats.runs))}</Kv>
                <Kv k="Failed">{stats.failed}</Kv>
              </>
            ) : (
              <p className="py-1.5 text-sm text-muted-foreground">No runs yet.</p>
            )}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>Used in</CardTitle>
          </CardHeader>
          <CardContent>
            {usedIn.length === 0 ? (
              <p className="text-sm text-muted-foreground">{agent.languages.length && agent.id.startsWith("lang-") ? "Language router nodes, when the change has these languages." : "No group runs it yet. Add it to a group to use it in reviews."}</p>
            ) : (
              <ul className="space-y-1.5">
                {usedIn.map((g) => (
                  <li key={g.id}>
                    <Link to="/w/$ws/groups/$id" params={{ ws, id: g.id }} className="flex items-center gap-2 text-sm underline-offset-4 hover:underline">
                      <Workflow className="size-4 text-muted-foreground" /> {g.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </aside>
    </form>
  );
}

function ResetButton({ agent, pending, onReset }: { agent: AgentDef; pending: boolean; onReset: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost">
          <RotateCcw /> Reset<span className="hidden sm:inline"> to built-in</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reset {agent.name} to built-in v{agent.version}?</AlertDialogTitle>
          <AlertDialogDescription>Your edits to its instructions, model, routing, skills and tools are replaced with the shipped values. This can't be undone.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              onReset();
              setOpen(false);
            }}
          >
            {pending ? <Spinner /> : <RotateCcw />} Reset
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteButton({ agent, usedIn, pending, onDelete }: { agent: AgentDef; usedIn: GroupDef[]; pending: boolean; onDelete: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
          <Trash2 /> Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {agent.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {usedIn.length
              ? `${usedIn.map((g) => g.name).join(", ")} ${usedIn.length === 1 ? "uses" : "use"} it: remove it from ${usedIn.length === 1 ? "that group" : "those groups"} first, or their runs will fail.`
              : "The agent is removed from this workspace. Its run history stays."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              onDelete();
            }}
          >
            {pending ? <Spinner /> : <Trash2 />} Delete agent
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** "connector/model": a connector from the workspace (or the default) plus a model id, with the connector's models as suggestions. */
function ModelCard({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ws = useWs();
  const connectors = useConnectors(ws);
  const listId = useId();
  const slash = value.indexOf("/");
  const connector = value ? value.slice(0, slash < 0 ? undefined : slash) : "default";
  const model = slash < 0 ? "" : value.slice(slash + 1);
  const models = useWsQuery<{ id: string }[]>(ws, `/connectors/${encodeURIComponent(connector)}/models`, { key: ["connectors", connector, "models"], enabled: connector !== "default", retry: false, staleTime: 300_000 });
  const known = connectors.data?.connectors ?? [];
  const missing = connector !== "default" && connectors.data && !known.some((c) => c.id === connector);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Model</CardTitle>
        <CardDescription>Use the workspace default, or pin a model for this agent.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="sm:flex-row">
          <Field>
            <FieldLabel htmlFor="ag-connector">Connector</FieldLabel>
            <Select value={connector} onValueChange={(c) => onChange(c === "default" ? "" : `${c}/${c === connector ? model : ""}`)}>
              <SelectTrigger id="ag-connector" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">
                  <Server className="text-muted-foreground" /> Workspace default
                </SelectItem>
                {(known.length > 0 || missing) && <SelectSeparator />}
                {known.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    <BrandIcon brand={guessBrand(c.type) ?? guessBrand(c.name)} fallback={Server} tone="mono" /> {c.name}
                  </SelectItem>
                ))}
                {missing && (
                  <SelectItem value={connector}>
                    <Server className="text-muted-foreground" /> {connector} (not set up)
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
          </Field>
          <Field data-disabled={connector === "default"}>
            <FieldLabel htmlFor="ag-model">Model id</FieldLabel>
            <Input id="ag-model" list={listId} className="font-mono text-xs" placeholder={connector === "default" ? "—" : "model id"} disabled={connector === "default"} value={model} onChange={(e) => onChange(`${connector}/${e.target.value.trim()}`)} />
            <datalist id={listId}>{models.data?.map((m) => <option key={m.id} value={m.id} />)}</datalist>
          </Field>
        </FieldGroup>
        {connectors.error && <p className="mt-2 text-xs text-destructive">Couldn't load connectors: {connectors.error.message}</p>}
        {missing && <p className="mt-2 text-xs text-destructive">No connector "{connector}" in this workspace: runs fall back to failing this agent. Pick another.</p>}
      </CardContent>
    </Card>
  );
}

function SkillsCard({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const ws = useWs();
  const q = useWsQuery<SkillsResponse>(ws, "/skills", { key: ["skills", "list"] });
  const [open, setOpen] = useState(false);
  const byName = useMemo(() => new Map((q.data?.skills ?? []).map((s) => [s.name, s])), [q.data]);
  const available = (q.data?.skills ?? []).filter((s) => !value.includes(s.name));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Skills</CardTitle>
        <CardDescription>Always attached to this agent, on top of the skills the change's files trigger. The agent reads a full skill with read_skill.</CardDescription>
        <CardAction>
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="sm">
                <Plus /> Attach skill
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0">
              <Command>
                <CommandInput placeholder="Search skills" />
                <CommandList>
                  <CommandEmpty>{q.isLoading ? "Loading…" : q.error ? `Couldn't load skills: ${q.error.message}` : "No skills found."}</CommandEmpty>
                  <CommandGroup heading="Library">
                    {available.map((s) => (
                      <CommandItem
                        key={s.name}
                        value={`${s.name} ${s.description}`}
                        onSelect={() => {
                          onChange([...value, s.name]);
                          setOpen(false);
                        }}
                      >
                        <BookOpen className="text-muted-foreground" />
                        <div className="flex min-w-0 flex-col">
                          <span className="font-mono text-xs">{s.name}</span>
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
          {value.map((name) => {
            const s = byName.get(name);
            return (
              <li key={name} className="flex items-start gap-3 p-3">
                <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to="/w/$ws/skills/$name" params={{ ws, name }} className="font-mono text-sm font-medium underline-offset-4 hover:underline">
                      {name}
                    </Link>
                    {s && <Badge variant="outline">{s.source === "builtin" ? "Built-in" : s.forks_builtin ? "Edited built-in" : "Yours"}</Badge>}
                    {s && !s.enabled && <Badge variant="secondary">Off in this workspace</Badge>}
                    {q.data && !s && <Badge variant="destructive">Missing</Badge>}
                  </div>
                  {s && <p className="line-clamp-1 text-xs text-muted-foreground">{s.description}</p>}
                </div>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Detach ${name}`} onClick={() => onChange(value.filter((x) => x !== name))}>
                  <X />
                </Button>
              </li>
            );
          })}
          {value.length === 0 && <li className="p-3 text-sm text-muted-foreground">No skills attached. Skills still attach when the change's files trigger them.</li>}
        </ul>
      </CardContent>
    </Card>
  );
}

/** A list of strings (globs) with add and remove. */
export function ListField({ label, placeholder, values, onChange, empty, hint }: { label: string; placeholder: string; values: string[]; onChange: (v: string[]) => void; empty: string; hint: string }) {
  const id = useId();
  const [next, setNext] = useState("");
  const add = () => {
    const v = next.trim();
    if (!v || values.includes(v)) return;
    onChange([...values, v]);
    setNext("");
  };
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <ul className="divide-y rounded-lg border">
        {values.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{empty}</li>}
        {values.map((p) => (
          <li key={p} className="flex items-center gap-2 py-1 pr-1 pl-3">
            <code className="min-w-0 flex-1 truncate font-mono text-xs">{p}</code>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${p}`} onClick={() => onChange(values.filter((x) => x !== p))}>
              <X />
            </Button>
          </li>
        ))}
      </ul>
      <InputGroup>
        <InputGroupInput
          id={id}
          placeholder={placeholder}
          className="font-mono text-xs"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton type="button" onClick={add} disabled={!next.trim()}>
            <Plus /> Add
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <FieldDescription>{hint}</FieldDescription>
    </Field>
  );
}

