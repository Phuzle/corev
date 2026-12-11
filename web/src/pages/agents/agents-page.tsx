import type { AgentStats } from "@shared/engine";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { BookOpen, Bot, Code, Copy, Database, FilePlus, History, Languages, LayoutGrid, type LucideIcon, Pencil, Plus, PowerOff, Search, ShieldCheck, Wrench } from "lucide-react";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type AgentDef, fmtTokens, fmtUsd } from "@/lib/client";
import { type AgentKind, kindLabel, kindOf, slugify, useAgents, useAgentStats, useSaveAgent, useWs } from "./lib";
import { CardsSkeleton, LoadError, ModelText } from "./parts";

type Filter = "all" | "core" | "language" | "verify" | "custom" | "off";

const filters: { id: Filter; label: string; icon: LucideIcon }[] = [
  { id: "all", label: "All", icon: LayoutGrid },
  { id: "core", label: "Core", icon: Bot },
  { id: "language", label: "Language", icon: Languages },
  { id: "verify", label: "Verify", icon: ShieldCheck },
  { id: "custom", label: "Custom", icon: Wrench },
  { id: "off", label: "Off", icon: PowerOff },
];

function inFilter(a: AgentDef, f: Filter) {
  const k = kindOf(a);
  switch (f) {
    case "all":
      return true;
    case "core":
      return k === "lead" || k === "specialist";
    case "language":
      return k === "language";
    case "verify":
      return k === "verify";
    case "custom":
      return k === "custom";
    case "off":
      return !a.enabled;
  }
}

const keptShare = (s?: AgentStats) => (s && s.findings > 0 ? Math.round((s.kept / s.findings) * 100) : undefined);

export default function AgentsPage() {
  const ws = useWs();
  const q = useAgents(ws);
  const stats = useAgentStats(ws);
  const save = useSaveAgent(ws);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const agents = useMemo(() => q.data?.agents ?? [], [q.data]);
  const edited = new Set(stats.data?.edited.agents ?? []);
  const needle = query.trim().toLowerCase();
  const visible = agents.filter(
    (a) => inFilter(a, filter) && (!needle || a.name.toLowerCase().includes(needle) || a.description.toLowerCase().includes(needle) || a.id.includes(needle) || a.skills.some((s) => s.includes(needle))),
  );
  const cards = visible.filter((a) => kindOf(a) !== "language");
  const langs = visible.filter((a) => kindOf(a) === "language");
  const counts = Object.fromEntries(filters.map((f) => [f.id, agents.filter((a) => inFilter(a, f.id)).length])) as Record<Filter, number>;

  const toggle = (a: AgentDef, on: boolean) => save.mutate({ ...a, enabled: on });
  const enabledSwitch = (a: AgentDef) => (
    <Switch checked={a.enabled} disabled={save.isPending && save.variables?.id === a.id} onCheckedChange={(v) => toggle(a, v)} aria-label={`${a.name} enabled`} />
  );

  return (
    <div className="pb-28">
      <PageHeader
        title="Agents"
        description="Each agent reviews one aspect of a change. Edit a built-in agent to change it for this workspace; you can reset it to the shipped version any time."
        actions={<NewAgentDialog agents={agents} />}
      />

      <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={(v) => v && setFilter(v as Filter)} className="flex-wrap" aria-label="Filter by kind">
          {filters.map((f) => (
            <ToggleGroupItem key={f.id} value={f.id} className="gap-1.5">
              <f.icon />
              {f.label}
              <span className="text-xs text-muted-foreground tabular-nums">{q.data ? counts[f.id] : ""}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <InputGroup className="w-full lg:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search agents or skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search agents" />
        </InputGroup>
      </div>

      {q.error && <LoadError what="agents" error={q.error} />}
      {q.isLoading && <CardsSkeleton />}

      {q.data && visible.length === 0 && (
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
            <AgentCard key={a.id} ws={ws} agent={a} edited={edited.has(a.id)} control={enabledSwitch(a)} stats={stats.data?.agents[a.id]} days={stats.data?.days ?? 30} />
          ))}
        </div>
      )}

      {langs.length > 0 && (
        <Card className={cn("gap-0 pb-0", cards.length > 0 && "mt-8")}>
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <Languages className="size-4 text-muted-foreground" /> Language agents
            </CardTitle>
            <CardDescription>The language router runs these only for languages present in the change, and each gets only its own files.</CardDescription>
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
              {langs.map((a) => {
                const s = stats.data?.agents[a.id];
                const kept = keptShare(s);
                return (
                  <TableRow key={a.id} className={cn(!a.enabled && "text-muted-foreground")}>
                    <TableCell className="max-w-48 pl-4 font-medium">
                      <Link to="/w/$ws/agents/$id" params={{ ws, id: a.id }} className="flex min-w-0 items-center gap-2 underline-offset-4 hover:underline">
                        <BrandIcon brand={guessBrand(a.languages[0] ?? a.name)} fallback={a.languages[0] === "sql" ? Database : Code} tone="mono" />
                        <span className="truncate">{a.name.replace(/ edge cases$/, "")}</span>
                        {edited.has(a.id) && <Badge variant="outline">Edited</Badge>}
                      </Link>
                    </TableCell>
                    <TableCell className="hidden max-w-56 md:table-cell">
                      <ModelText value={a.model} />
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs text-muted-foreground sm:table-cell">
                      {a.skills[0] && (
                        <span className="flex items-center gap-1.5">
                          <BookOpen className="size-3.5" /> {a.skills[0]}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{s?.runs ?? 0}</TableCell>
                    <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">{kept === undefined ? "—" : `${kept}%`}</TableCell>
                    <TableCell className="pr-4 text-right">{enabledSwitch(a)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

function AgentCard({ ws, agent, edited, control, stats, days }: { ws: string; agent: AgentDef; edited: boolean; control: ReactNode; stats?: AgentStats; days: number }) {
  const kind: AgentKind = kindOf(agent);
  const extra = agent.skills.length - 3;
  const kept = keptShare(stats);
  return (
    <Card className={cn("relative transition-colors hover:bg-muted/40", !agent.enabled && "opacity-70")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
          <Bot className="size-4 shrink-0 text-muted-foreground" />
          <Link to="/w/$ws/agents/$id" params={{ ws, id: agent.id }} className="truncate outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline">
            {agent.name}
          </Link>
          <Badge variant={kind === "custom" ? "outline" : "secondary"}>{kindLabel[kind]}</Badge>
          {edited && (
            <Badge variant="outline">
              <Pencil /> Edited
            </Badge>
          )}
        </CardTitle>
        <CardAction className="relative z-10">{control}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="line-clamp-2 text-muted-foreground">{agent.description || "No description."}</p>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 text-xs">
          <dt className="text-muted-foreground">Model</dt>
          <dt className="text-muted-foreground">Effort</dt>
          <dd className="flex min-w-0 font-medium">
            <ModelText value={agent.model} />
          </dd>
          <dd className="font-medium capitalize">{agent.effort || "Group's"}</dd>
        </dl>
        {(agent.focus.length > 0 || agent.languages.length > 0) && (
          <p className="truncate text-xs text-muted-foreground">
            {[agent.focus.join(", "), agent.languages.length ? `${agent.languages.join(", ")} only` : ""].filter(Boolean).join(" · ")}
          </p>
        )}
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
          {!stats?.runs ? (
            `No runs in ${days} days`
          ) : (
            <span className="truncate">
              <span className="font-medium text-foreground tabular-nums">{stats.runs}</span> runs in {days} days
              {kept !== undefined && (
                <>
                  {" "}
                  · <span className="font-medium text-foreground tabular-nums">{kept}%</span> kept
                </>
              )}{" "}
              · {stats.cost_usd === null ? `${fmtTokens(Math.round(stats.tokens / stats.runs))} tokens` : fmtUsd(stats.cost_usd / stats.runs)} avg
            </span>
          )}
        </span>
        <span className="truncate">{agent.builtin ? `v${agent.version}` : "Custom"}</span>
      </CardFooter>
    </Card>
  );
}

/** A blank agent, or a copy of any agent; saved right away, then opened in the editor. */
function NewAgentDialog({ agents }: { agents: AgentDef[] }) {
  const ws = useWs();
  const navigate = useNavigate();
  const save = useSaveAgent(ws);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [from, setFrom] = useState("blank");
  const taken = new Set(agents.map((a) => a.id));
  const id = slugify(name);
  const error = !name.trim() ? null : !id ? "Use letters or digits in the name." : taken.has(id) ? `An agent with the id "${id}" exists. Pick another name.` : null;
  const builtins = agents.filter((a) => a.builtin);
  const custom = agents.filter((a) => !a.builtin);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!id || error) return;
    const base = agents.find((a) => a.id === from);
    const agent: AgentDef = base
      ? { ...base, id, name: name.trim(), builtin: false, version: 1 }
      : { id, name: name.trim(), description: "", builtin: false, version: 1, instructions: "", model: "", effort: "", focus: [], languages: [], paths: [], skills: [], tools: ["list_changed_files", "get_diff", "read_file", "search", "read_skill"], fanout: { mode: "single" }, enabled: true };
    save.mutate(agent, {
      onSuccess: () => {
        setOpen(false);
        void navigate({ to: "/w/$ws/agents/$id", params: { ws, id } });
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> New agent
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>New agent</DialogTitle>
            <DialogDescription>Start blank or from a copy of another agent. Add it to a group to run it in reviews.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={!!error}>
              <FieldLabel htmlFor="agent-name">Name</FieldLabel>
              <Input id="agent-name" placeholder="Payments invariants" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!error} autoFocus />
              {error ? <FieldError>{error}</FieldError> : id && <FieldDescription>Id: <span className="font-mono">{id}</span></FieldDescription>}
            </Field>
            <Field>
              <FieldLabel htmlFor="agent-from">Start from</FieldLabel>
              <Select value={from} onValueChange={setFrom}>
                <SelectTrigger id="agent-from" className="w-full">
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
                  {custom.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>Copy of yours</SelectLabel>
                      {custom.map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          <Copy className="text-muted-foreground" /> {a.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
              <FieldDescription>A copy keeps the instructions, skills and tools as they are now.</FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!id || !!error || save.isPending}>
              {save.isPending ? <Spinner /> : <Plus />} Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

