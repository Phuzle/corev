import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronDown, Coins, Copy, FilePlus, Gauge, Layers, Plus, Workflow } from "lucide-react";
import { type FormEvent, useState } from "react";
import { PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { fmtUsd, type GroupDef } from "@/lib/client";
import { plural, slugify, stagesOf, TASKS, useAgents, useAgentStats, useSaveGroup, useWs } from "./lib";
import { CardsSkeleton, LoadError, TaskBadge } from "./parts";

export default function GroupsPage() {
  const ws = useWs();
  const q = useAgents(ws);
  const stats = useAgentStats(ws);
  const [from, setFrom] = useState<GroupDef | "blank" | null>(null);
  const groups = q.data?.groups ?? [];
  const edited = new Set(stats.data?.edited.groups ?? []);

  return (
    <div className="pb-28">
      <PageHeader
        title="Agent groups"
        description="A group is a flow of agents in stages. Nodes in a stage run in parallel once the nodes they wait for are done; lines carry findings forward."
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button disabled={!q.data}>
                <Plus /> New group <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Start from</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setFrom("blank")}>
                <FilePlus /> Blank
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {groups.map((g) => (
                <DropdownMenuItem key={g.id} onSelect={() => setFrom(g)}>
                  <Copy /> Copy of {g.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      {q.error && <LoadError what="agent groups" error={q.error} />}
      {q.isLoading && <CardsSkeleton n={3} />}
      {q.data && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {groups.map((g) => {
            const { stage } = stagesOf(g.nodes);
            const stages = g.nodes.length ? Math.max(...stage.values()) + 1 : 0;
            const tasks = TASKS.filter((t) => g.nodes.some((n) => n.task === t));
            const agentIds = [...new Set(g.nodes.map((n) => n.agent).filter(Boolean))] as string[];
            const cost = agentIds.reduce<number | null>((sum, id) => {
              const s = stats.data?.agents[id];
              if (sum === null || !s?.runs) return sum;
              return s.cost_usd === null ? null : sum + s.cost_usd / s.runs;
            }, 0);
            return (
              <Card key={g.id} className="relative transition-colors hover:bg-muted/40">
                <CardHeader>
                  <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
                    <Workflow className="size-4 shrink-0 text-muted-foreground" />
                    <Link to="/w/$ws/groups/$id" params={{ ws, id: g.id }} className="truncate outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline">
                      {g.name}
                    </Link>
                    <Badge variant={g.builtin ? "secondary" : "outline"}>{g.builtin ? "Built-in" : "Custom"}</Badge>
                    {edited.has(g.id) && <Badge variant="outline">Edited</Badge>}
                  </CardTitle>
                  <CardDescription className="line-clamp-2">{g.description || "No description."}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-3">
                  <dl className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <dt className="flex items-center gap-1 text-muted-foreground">
                        <Layers className="size-3.5" /> Stages
                      </dt>
                      <dd className="font-medium tabular-nums">{stages}</dd>
                    </div>
                    <div>
                      <dt className="flex items-center gap-1 text-muted-foreground">
                        <Workflow className="size-3.5" /> Nodes
                      </dt>
                      <dd className="font-medium tabular-nums">{g.nodes.length}</dd>
                    </div>
                    <div>
                      <dt className="flex items-center gap-1 text-muted-foreground">
                        <Gauge className="size-3.5" /> Effort
                      </dt>
                      <dd className="font-medium capitalize">{g.effort ?? "Run's"}</dd>
                    </div>
                  </dl>
                  <div className="mt-auto flex flex-wrap gap-1">
                    {tasks.map((t) => (
                      <TaskBadge key={t} task={t} />
                    ))}
                  </div>
                </CardContent>
                <CardFooter className={cn("gap-1.5 text-xs text-muted-foreground")}>
                  <Coins className="size-3.5 shrink-0" />
                  {cost === null ? "A model has no price" : cost > 0 ? `About ${fmtUsd(cost)} per review, from recent runs` : `${plural(agentIds.length, "agent")}, no priced runs yet`}
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}
      {from && q.data && <NewGroupDialog from={from} groups={groups} onClose={() => setFrom(null)} />}
    </div>
  );
}

function NewGroupDialog({ from, groups, onClose }: { from: GroupDef | "blank"; groups: GroupDef[]; onClose: () => void }) {
  const ws = useWs();
  const navigate = useNavigate();
  const save = useSaveGroup(ws);
  const [name, setName] = useState(from === "blank" ? "" : `${from.name} (copy)`);
  const id = slugify(name);
  const taken = new Set(groups.map((g) => g.id));
  const error = !name.trim() ? null : !id ? "Use letters or digits in the name." : taken.has(id) ? `A group with the id "${id}" exists. Pick another name.` : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!id || error) return;
    // A blank group starts as one reviewer and a summary, so it's valid and runnable.
    const group: GroupDef =
      from === "blank"
        ? { id, name: name.trim(), description: "", builtin: false, version: 1, nodes: [{ id: "review", task: "review", agent: "general", after: [] }, { id: "summary", task: "summarize", agent: "general", after: ["review"] }] }
        : { ...from, id, name: name.trim(), builtin: false, version: 1 };
    save.mutate(group, {
      onSuccess: () => {
        onClose();
        void navigate({ to: "/w/$ws/groups/$id", params: { ws, id } });
      },
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{from === "blank" ? "New group" : `Copy ${from.name}`}</DialogTitle>
            <DialogDescription>{from === "blank" ? "Starts with one reviewer and a summary. Add stages and nodes in the editor." : "The copy is yours to edit. The original stays as it is."}</DialogDescription>
          </DialogHeader>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="group-name">Name</FieldLabel>
            <Input id="group-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Payments strict" aria-invalid={!!error} autoFocus />
            {error ? <FieldError>{error}</FieldError> : id && <FieldDescription>Id: <span className="font-mono">{id}</span></FieldDescription>}
          </Field>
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
