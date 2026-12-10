import { ChevronDown, Info, Lock, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agentGroups, agents, changedFiles, type Effort, efforts, modelConnectors, runLocks } from "../data";
import { HostTile, Locked } from "../kit";
import { useNav } from "../lib/nav";
import { AttachedSkill, DropOverlay, useFileDrop } from "./skill-drop";

const allowedConnectors = new Set(["anthropic", "bedrock", "ollama"]);

const estimate = [
  { agent: "Lead (plan + summary)", tokens: "24k", cost: "$0.04" },
  { agent: "Correctness ×4 chunks", tokens: "55k", cost: "$0.11" },
  { agent: "Security (claude-opus-5-5)", tokens: "46k", cost: "$0.12" },
  { agent: "Performance", tokens: "22k", cost: "$0.04" },
  { agent: "Payments invariants ×3", tokens: "40k", cost: "$0.08" },
  { agent: "Tests", tokens: "18k", cost: "$0.02" },
  { agent: "Language agents (TypeScript, SQL)", tokens: "28k", cost: "$0.00 · local" },
  { agent: "Verify", tokens: "24k", cost: "$0.05" },
];

export function NewReviewDialog({
  open,
  onOpenChange,
  attachedSkill,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** File name of a skill attached to this run only (as if dropped on the dialog). */
  attachedSkill?: string;
}) {
  const { edition, go } = useNav();
  const locks = runLocks[edition];
  const [mode, setMode] = useState("approve");
  const [effort, setEffort] = useState<Effort>("high");
  const [budget, setBudget] = useState([2]);
  const [picked, setPicked] = useState<string[]>(["correctness", "security", "performance", "tests"]);
  const [exclude, setExclude] = useState(["bun.lock", "**/*.snap"]);
  const [draft, setDraft] = useState("");
  const specialists = agents.filter((a) => a.kind !== "language" && a.kind !== "lead" && a.kind !== "verify");
  // A skill dropped on the dialog is used for this run only.
  const [attached, setAttached] = useState<{ file: string; checked: boolean } | null>(attachedSkill ? { file: attachedSkill, checked: true } : null);
  const drop = useFileDrop((file) => setAttached({ file, checked: false }));

  const start = () => {
    onOpenChange(false);
    toast.success("Review started", { description: `acme/payments#482 · Payments strict · 8 agents${attached ? " · 1 attached skill" : ""}` });
    go("review");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl" {...drop.bind}>
        {drop.active && <DropOverlay label="Drop a skill to attach it to this run only" />}
        <DialogHeader className="border-b p-4">
          <DialogTitle>New review</DialogTitle>
          <DialogDescription>Choose what runs. Options set by a policy are shown but can't be changed here.</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
          {/* Target */}
          <FieldSet>
            <FieldLegend variant="label">Change</FieldLegend>
            <InputGroup>
              <InputGroupAddon>
                <HostTile host="github" size="sm" />
              </InputGroupAddon>
              <InputGroupInput defaultValue="https://github.com/acme/payments/pull/482" aria-label="Pull request link" />
            </InputGroup>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">acme/payments#482</span>
              <span>Retry webhook deliveries with idempotency keys</span>
              <span className="font-mono">14 files · +546 −85</span>
              <Badge variant="outline">TypeScript</Badge>
              <Badge variant="outline">SQL</Badge>
              <Button variant="link" size="xs" className="h-auto px-0">
                <Plus /> Add a change (bundle)
              </Button>
            </div>
          </FieldSet>

          {/* Agents */}
          <FieldSet>
            <FieldLegend variant="label">Agents</FieldLegend>
            <Tabs defaultValue="group">
              <TabsList>
                <TabsTrigger value="group">Agent group</TabsTrigger>
                <TabsTrigger value="custom">Pick agents</TabsTrigger>
              </TabsList>
              <TabsContent value="group" className="space-y-2 pt-2">
                <Select defaultValue="payments-strict">
                  <SelectTrigger className="w-full sm:w-72">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectLabel>{edition === "enterprise" ? "Allowed for team Payments" : "Groups"}</SelectLabel>
                      {agentGroups.map((g) => (
                        <SelectItem key={g.id} value={g.id} disabled={edition === "enterprise" && g.id === "quick"}>
                          {g.name}
                          <span className="text-muted-foreground"> · {g.avgCost} · {g.avgTime}</span>
                          {edition === "enterprise" && g.id === "quick" && <Lock className="ml-auto" />}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Default for this repo, from {locks.group.layer}. Plan → Correctness, Security, Performance, Payments invariants, Tests, language router → Verify → Summary.
                  {edition === "enterprise" && " Quick isn't allowed for team Payments."}
                </p>
              </TabsContent>
              <TabsContent value="custom" className="pt-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  {specialists.map((a) => {
                    const forced = a.id === "security";
                    const box = (
                      <Field orientation="horizontal" className="rounded-lg border p-2.5" data-disabled={forced || undefined}>
                        <Checkbox
                          id={`a-${a.id}`}
                          checked={forced || picked.includes(a.id)}
                          disabled={forced}
                          onCheckedChange={(v) => setPicked((p) => (v ? [...p, a.id] : p.filter((x) => x !== a.id)))}
                        />
                        <FieldContent>
                          <FieldLabel htmlFor={`a-${a.id}`} className="gap-1.5">
                            {a.name} {forced && <Lock className="size-3 text-muted-foreground" />}
                          </FieldLabel>
                          <FieldDescription className="line-clamp-1 text-xs">{a.description}</FieldDescription>
                        </FieldContent>
                      </Field>
                    );
                    return forced ? (
                      <Locked key={a.id} layer={locks.security.layer} by={locks.security.by} className="block">
                        {box}
                      </Locked>
                    ) : (
                      <div key={a.id}>{box}</div>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">Lead plans and summarizes, Verify re-checks, and the language router adds TypeScript and SQL agents. They always run.</p>
              </TabsContent>
            </Tabs>
            {attached && <AttachedSkill key={attached.file} fileName={attached.file} checked={attached.checked} onRemove={() => setAttached(null)} />}
          </FieldSet>

          {/* Effort + model */}
          <div className="grid gap-6 sm:grid-cols-2">
            <FieldSet>
              <FieldLegend variant="label">Effort</FieldLegend>
              <ToggleGroup type="single" variant="outline" value={effort} onValueChange={(v) => v && setEffort(v as Effort)} className="w-full">
                {efforts.map((e) =>
                  e === "low" || e === "medium" ? (
                    <Locked key={e} layer={`${locks.effortMin.layer} (at least high)`} by={locks.effortMin.by} className="flex-1">
                      <ToggleGroupItem value={e} disabled className="w-full capitalize">
                        {e}
                      </ToggleGroupItem>
                    </Locked>
                  ) : (
                    <ToggleGroupItem key={e} value={e} className="flex-1 capitalize">
                      {e}
                    </ToggleGroupItem>
                  ),
                )}
              </ToggleGroup>
            </FieldSet>
            <FieldSet>
              <FieldLegend variant="label">Model</FieldLegend>
              <Select defaultValue="agent-default">
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="agent-default">Each agent's own model</SelectItem>
                  {modelConnectors.map((c) => (
                    <SelectGroup key={c.id}>
                      <SelectLabel>
                        {c.name}
                        {!allowedConnectors.has(c.id) && ` · not allowed by ${locks.models.layer}`}
                      </SelectLabel>
                      {c.models.map((m) => (
                        <SelectItem key={m.id} value={`${c.id}/${m.id}`} disabled={!allowedConnectors.has(c.id)}>
                          {m.id}
                          {c.kind === "local" && <span className="text-muted-foreground"> · local</span>}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </FieldSet>
          </div>

          {/* Files */}
          <FieldSet>
            <FieldLegend variant="label">Files</FieldLegend>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Exclude</span>
              {exclude.map((g) => (
                <Badge key={g} variant="secondary" className="font-mono">
                  {g}
                  <button type="button" aria-label={`Remove ${g}`} onClick={() => setExclude((x) => x.filter((y) => y !== g))}>
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
              <Locked layer="instance (never-send paths)" by="setup">
                <Badge variant="outline" className="gap-1 font-mono text-muted-foreground">
                  <Lock /> .env* · *.pem · secrets/**
                </Badge>
              </Locked>
              <form
                className="flex"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (draft.trim()) setExclude((x) => [...x, draft.trim()]);
                  setDraft("");
                }}
              >
                <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a glob…" className="h-6 w-32 font-mono text-xs" />
              </form>
            </div>
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
                  <ChevronDown /> 13 of 14 files included
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border text-xs">
                  {changedFiles.map((f) => (
                    <li key={f.path} className="flex items-center gap-2 border-b px-2.5 py-1.5 last:border-0">
                      <Checkbox defaultChecked={f.status !== "excluded"} aria-label={f.path} />
                      <span className={`min-w-0 flex-1 truncate font-mono ${f.status === "excluded" ? "text-muted-foreground line-through" : ""}`}>{f.path}</span>
                      <span className="shrink-0 font-mono text-muted-foreground">
                        +{f.additions} −{f.deletions}
                      </span>
                    </li>
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          </FieldSet>

          {/* Mode */}
          <FieldSet>
            <FieldLegend variant="label">After the review</FieldLegend>
            <RadioGroup value={mode} onValueChange={setMode} className="gap-2">
              <FieldLabel htmlFor="m-review">
                <Field orientation="horizontal">
                  <RadioGroupItem value="review" id="m-review" />
                  <FieldContent>
                    <FieldTitle>Review only</FieldTitle>
                    <FieldDescription>Findings stay in corev. Nothing is posted.</FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
              <FieldLabel htmlFor="m-approve">
                <Field orientation="horizontal">
                  <RadioGroupItem value="approve" id="m-approve" />
                  <FieldContent>
                    <FieldTitle>Review, then post after I approve</FieldTitle>
                    <FieldDescription>You edit, include or reject findings, then post them as comments.</FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
              <Locked layer={`${locks.autopost.layer} (auto-post off)`} by={locks.autopost.by} className="block">
                <FieldLabel htmlFor="m-auto" className="opacity-60">
                  <Field orientation="horizontal" data-disabled>
                    <RadioGroupItem value="auto" id="m-auto" disabled />
                    <FieldContent>
                      <FieldTitle>
                        Auto-post <Lock className="size-3" />
                      </FieldTitle>
                      <FieldDescription>Posts as soon as Verify finishes. {edition === "enterprise" ? "Needs review.autopost." : ""}</FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
              </Locked>
            </RadioGroup>
          </FieldSet>

          {/* Budget */}
          <FieldSet>
            <div className="flex items-center justify-between">
              <FieldLegend variant="label" className="mb-0">
                Budget cap
              </FieldLegend>
              <span className="font-mono text-sm">${budget[0].toFixed(2)}</span>
            </div>
            <Slider value={budget} onValueChange={setBudget} min={0.25} max={5} step={0.25} aria-label="Budget cap" />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>$0.25</span>
              <Tooltip>
                <TooltipTrigger className="inline-flex items-center gap-1">
                  <Lock className="size-3" /> max $5.00
                </TooltipTrigger>
                <TooltipContent>Locked by {locks.budget.layer} · set by {locks.budget.by}</TooltipContent>
              </Tooltip>
            </div>
            <div className="rounded-lg bg-muted/60 p-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">Estimate</span>
                <span className="font-mono">≈ 257k tokens in · 11k out · $0.38–0.55 · ~3 min</span>
              </div>
              <Collapsible>
                <CollapsibleTrigger asChild>
                  <Button variant="link" size="xs" className="h-auto px-0 text-muted-foreground">
                    <Info /> Per agent
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ul className="mt-2 space-y-1 text-xs">
                    {estimate.map((e) => (
                      <li key={e.agent} className="flex justify-between gap-3">
                        <span className="truncate text-muted-foreground">{e.agent}</span>
                        <span className="shrink-0 font-mono">
                          {e.tokens} · {e.cost}
                        </span>
                      </li>
                    ))}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
              <p className="mt-1 text-xs text-muted-foreground">The run stops if it reaches the cap; findings so far are kept.</p>
            </div>
          </FieldSet>
        </div>

        <DialogFooter className="m-0 flex-row items-center justify-between gap-2 rounded-b-xl border-t bg-muted/40 p-4 sm:justify-between">
          <Label className="hidden text-xs font-normal text-muted-foreground sm:flex">
            <Checkbox defaultChecked /> Remember for acme/payments
          </Label>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={start}>Start review</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
