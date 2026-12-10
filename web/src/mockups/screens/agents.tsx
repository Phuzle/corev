import { cn } from "cn";
import { BookOpen, Bot, CircleArrowUp, Code, Copy, Database, FilePlus, History, Languages, LayoutGrid, type LucideIcon, Plus, PowerOff, Search, Server, ShieldCheck, Upload, Wrench } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type Agent, agents, type Edition, type Filter, filters, kindLabel, modelOptions, personalScale, runLocks, TENANT_DEFAULT, TENANT_DEFAULT_MODEL } from "../data";
import { Locked, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { agentKeptShare, securityHistory } from "../data";

function inFilter(a: Agent, f: Filter, on: boolean) {
  switch (f) {
    case "all":
      return true;
    case "core":
      return a.kind === "lead" || a.kind === "specialist" || a.kind === "style";
    case "language":
      return a.kind === "language";
    case "verify":
      return a.kind === "verify";
    case "custom":
      return a.kind === "custom";
    case "off":
      return !on;
  }
}

function modelOf(value: string) {
  if (value === "default") return { label: TENANT_DEFAULT_MODEL, isDefault: true, local: false };
  const o = modelOptions.find((m) => m.value === value);
  return { label: o?.label ?? value, isDefault: false, local: o?.local ?? false };
}

const filterIcon: Record<Filter, LucideIcon> = { all: LayoutGrid, core: Bot, language: Languages, verify: ShieldCheck, custom: Wrench, off: PowerOff };

/** Runs in the last 30 days. Personal is one person's workspace, scaled down as on the usage screen. */
function runsOf(a: Agent, edition: Edition) {
  if (a.id === "security") return securityHistory[edition].runs;
  return edition === "personal" ? Math.round(a.runs30d * personalScale.count) : a.runs30d;
}

function keptOf(a: Agent, edition: Edition) {
  return a.id === "security" ? securityHistory[edition].kept : agentKeptShare[a.id];
}

function ModelText({ value }: { value: string }) {
  const m = modelOf(value);
  if (m.isDefault)
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <BrandIcon brand={guessBrand(TENANT_DEFAULT)} tone="mono" />
        <span className="truncate">
          Default <span className="text-muted-foreground">· {m.label}</span>
        </span>
      </span>
    );
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <BrandIcon brand={guessBrand(value)} fallback={Server} tone="mono" />
      <span className="truncate">{m.label}</span>
      {m.local && (
        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
          local
        </Badge>
      )}
    </span>
  );
}

export default function AgentsScreen() {
  const { edition, go } = useNav();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => Object.fromEntries(agents.map((a) => [a.id, a.enabled])));
  const securityLock = runLocks[edition].security;

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      agents.filter(
        (a) =>
          inFilter(a, filter, enabled[a.id]) &&
          (!q || a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q) || a.skills.some((s) => s.includes(q))),
      ),
    [filter, q, enabled],
  );
  const cards = visible.filter((a) => a.kind !== "language");
  const langs = visible.filter((a) => a.kind === "language");
  const counts = Object.fromEntries(filters.map((f) => [f.id, agents.filter((a) => inFilter(a, f.id, enabled[a.id])).length])) as Record<Filter, number>;

  const toggle = (a: Agent, on: boolean) => {
    setEnabled((e) => ({ ...e, [a.id]: on }));
    toast.info(`${a.name} ${on ? "turned on" : "turned off"}`, { description: on ? "Groups that include it will run it again." : "Groups skip it until you turn it back on." });
  };

  const enabledSwitch = (a: Agent) =>
    a.id === "security" ? (
      <Locked layer={securityLock.layer} by={securityLock.by}>
        <Switch checked disabled aria-label="Security agent is always on" />
      </Locked>
    ) : (
      <Switch checked={enabled[a.id]} onCheckedChange={(v) => toggle(a, v)} aria-label={`${a.name} enabled`} />
    );

  return (
    <>
      <PageHeader
        title="Agents"
        description="Each agent reviews one aspect of a change. Built-in agents are editable copies; when a new version ships, corev offers the update and keeps your edits."
        actions={
          <>
            <Button variant="outline" onClick={() => toast.info("Import an agent", { description: "Pick an exported agent (.json). corev shows a preview before saving it." })}>
              <Upload /> Import
            </Button>
            <NewAgentDialog onCreate={() => go("agent-editor")} />
          </>
        }
      />

      <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={(v) => v && setFilter(v as Filter)} className="flex-wrap" aria-label="Filter by kind">
          {filters.map((f) => {
            const Icon = filterIcon[f.id];
            return (
              <ToggleGroupItem key={f.id} value={f.id} className="gap-1.5">
                <Icon />
                {f.label}
                <span className="text-xs text-muted-foreground tabular-nums">{counts[f.id]}</span>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        <InputGroup className="w-full lg:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search agents or skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search agents" />
        </InputGroup>
      </div>

      {visible.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No agents match</EmptyTitle>
            <EmptyDescription>Try another filter or search term.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      {cards.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((a) => (
            <AgentCard key={a.id} agent={a} on={enabled[a.id]} control={enabledSwitch(a)} runs={runsOf(a, edition)} kept={keptOf(a, edition)} />
          ))}
        </div>
      )}

      {langs.length > 0 && (
        <Card className={cn("gap-0 pb-0", cards.length > 0 && "mt-8")}>
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <Languages className="size-4 text-muted-foreground" /> Language agents
            </CardTitle>
            <CardDescription>
              The language router spawns these only for languages present in the change, and each gets only its own files. Their findings go into the same verify step.
            </CardDescription>
            <CardAction>
              <Badge variant="secondary">{langs.length}</Badge>
            </CardAction>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Language</TableHead>
                <TableHead className="hidden md:table-cell">Model</TableHead>
                <TableHead className="hidden sm:table-cell">Skill</TableHead>
                <TableHead className="text-right">Runs · 30 d</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Kept</TableHead>
                <TableHead className="w-14 pr-4 text-right">
                  <span className="sr-only">Enabled</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {langs.map((a) => (
                <TableRow key={a.id} className={cn("cursor-pointer", !enabled[a.id] && "text-muted-foreground")} onClick={() => go("agent-editor")}>
                  <TableCell className="max-w-48 pl-4 font-medium">
                    <span className="flex min-w-0 items-center gap-2">
                      <BrandIcon brand={guessBrand(a.name)} fallback={a.languages[0] === "SQL" ? Database : Code} tone="mono" />
                      <span className="truncate">{a.name.replace(/ edge cases$/, "")}</span>
                    </span>
                  </TableCell>
                  <TableCell className="hidden max-w-56 md:table-cell">
                    <ModelText value={a.model} />
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs text-muted-foreground sm:table-cell">
                    <span className="flex items-center gap-1.5">
                      <BookOpen className="size-3.5" /> {a.skills[0]}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{runsOf(a, edition)}</TableCell>
                  <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">{keptOf(a, edition) !== undefined && runsOf(a, edition) > 0 ? `${keptOf(a, edition)}%` : "—"}</TableCell>
                  <TableCell className="pr-4 text-right" onClick={(e) => e.stopPropagation()}>
                    {enabledSwitch(a)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  );
}

function AgentCard({ agent, on, control, runs, kept }: { agent: Agent; on: boolean; control: ReactNode; runs: number; kept?: number }) {
  const { href } = useNav();
  const extra = agent.skills.length - 3;
  return (
    <Card className={cn("relative transition-colors hover:bg-muted/40", !on && "opacity-70")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
          <Bot className="size-4 shrink-0 text-muted-foreground" />
          <a href={href("agent-editor")} className="truncate outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline">
            {agent.name}
          </a>
          <Badge variant={agent.kind === "custom" ? "outline" : "secondary"}>{kindLabel[agent.kind]}</Badge>
          {agent.update && (
            <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
              <CircleArrowUp /> Update {agent.update}
            </Badge>
          )}
        </CardTitle>
        <CardAction className="relative z-10">{control}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="line-clamp-2 text-muted-foreground">{agent.description}</p>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 text-xs">
          <dt className="text-muted-foreground">Model</dt>
          <dt className="text-muted-foreground">Effort</dt>
          <dd className="flex min-w-0 font-medium">
            <ModelText value={agent.model} />
          </dd>
          <dd className="font-medium capitalize">{agent.effort}</dd>
        </dl>
        <div className="mt-auto flex flex-wrap gap-1">
          {agent.skills.slice(0, 3).map((s) => (
            <Badge key={s} variant="outline" className="font-mono text-[11px] font-normal">
              <BookOpen /> {s}
            </Badge>
          ))}
          {extra > 0 && (
            <Badge variant="ghost" className="text-muted-foreground">
              +{extra}
            </Badge>
          )}
        </div>
      </CardContent>
      <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          <History className="size-3.5 shrink-0" />
          {runs === 0 ? (
            "No runs in 30 days"
          ) : (
            <span className="truncate">
              <span className="font-medium text-foreground tabular-nums">{runs}</span> runs in 30 days
              {kept !== undefined && (
                <>
                  {" "}
                  · <span className="font-medium text-foreground tabular-nums">{kept}%</span> kept
                </>
              )}{" "}
              · {agent.avgCost} avg
            </span>
          )}
        </span>
        <span className="truncate">{agent.builtin ? `v${agent.version}` : "Custom"}</span>
      </CardFooter>
    </Card>
  );
}

function NewAgentDialog({ onCreate }: { onCreate: () => void }) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState("blank");
  const builtins = agents.filter((a) => a.builtin && a.kind !== "language");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button>
          <Plus /> New agent
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>Start blank or from a copy of a built-in agent. You can add it to groups after saving.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="agent-name">Name</FieldLabel>
            <Input id="agent-name" placeholder="Payments invariants" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel>Start from</FieldLabel>
            <Select value={from} onValueChange={setFrom}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="blank">
                  <FilePlus className="text-muted-foreground" /> Blank agent
                </SelectItem>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>Copy of a built-in</SelectLabel>
                  {builtins.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <Copy className="text-muted-foreground" /> {a.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>A copy keeps the instructions, skills and tools, and doesn't get built-in updates.</FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            onClick={() => {
              toast.success(`Created ${name.trim() || "Untitled agent"}`);
              onCreate();
            }}
          >
            <Plus /> Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
