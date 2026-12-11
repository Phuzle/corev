import { Bot, BrainCircuit, CircleX, Clock, Coins, FileCode2, Info, Search, TriangleAlert, Wrench } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { type AgentRun, fmtMs, fmtTokens, type Review } from "@/lib/client";
import { laneName, mergeRuns, plural, taskLabel, type ToolEvent, useAgentNames, useNow, useRunFeed } from "./lib";
import { NodeStateBadge } from "./parts";

function Stat({ icon: Icon, children }: { icon: typeof Bot; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Icon className="size-3 shrink-0" aria-hidden /> {children}
    </span>
  );
}

function RunCard({ run, name, tools, live }: { run: AgentRun; name: string; tools: ToolEvent[]; live: boolean }) {
  const now = useNow(run.state === "running");
  const ms = run.started && run.finished ? run.finished - run.started : run.started && run.state === "running" ? now - run.started : null;
  return (
    <Card size="sm">
      <CardContent className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Bot className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="font-medium">{name}</span>
          <Badge variant="outline">{taskLabel[run.task]}</Badge>
          <NodeStateBadge state={run.state} />
          <span className="ml-auto font-mono text-xs text-muted-foreground">{run.node}</span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {run.model && (
            <Stat icon={BrainCircuit}>
              <span className="font-mono">{run.model}</span>
              {run.effort ? ` · ${run.effort}` : ""}
            </Stat>
          )}
          <Stat icon={Coins}>
            <span className="font-mono">
              {fmtTokens(run.usage.input_tokens)} in · {fmtTokens(run.usage.output_tokens)} out
              {run.usage.cache_read_tokens ? ` · ${fmtTokens(run.usage.cache_read_tokens)} cached` : ""}
            </span>
          </Stat>
          <Stat icon={Wrench}>{plural(run.tool_calls, "tool call")}</Stat>
          {run.task === "review" && <Stat icon={TriangleAlert}>{plural(run.findings, "finding")}</Stat>}
          {run.files > 0 && (
            <Stat icon={FileCode2}>
              {plural(run.files, "file")} · {plural(run.lines, "line")}
              {run.languages.length ? ` · ${run.languages.join(", ")}` : ""}
            </Stat>
          )}
          {ms !== null && <Stat icon={Clock}>{fmtMs(ms)}</Stat>}
        </div>
        {run.error && (
          <p className="flex items-start gap-1.5 rounded-md bg-destructive/10 p-2 text-xs text-destructive">
            <CircleX className="mt-0.5 size-3.5 shrink-0" /> {run.error}
          </p>
        )}
        {run.note && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" /> {run.note}
          </p>
        )}
        {tools.length > 0 && (
          <ol className="max-h-56 divide-y overflow-y-auto rounded-md border font-mono text-xs" aria-label={`Tool calls by ${name}`}>
            {tools.map((t, i) => (
              <li key={i} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] gap-2 px-2 py-1">
                <span className="text-muted-foreground">{new Date(t.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                <span className={t.error ? "break-words text-destructive" : "break-words"}>
                  {t.tool}({t.input})
                </span>
                <span className="text-muted-foreground">{t.ms !== undefined ? fmtMs(t.ms) : ""}</span>
              </li>
            ))}
          </ol>
        )}
        {live && run.state === "running" && !tools.length && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Spinner className="size-3" /> Working…
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function LogTab({ ws, review }: { ws: string; review: Review }) {
  const feed = useRunFeed(review.id);
  const names = useAgentNames(ws);
  const runs = mergeRuns(review.runs, feed);
  const [agent, setAgent] = useState("all");
  const running = !["done", "error", "cancelled"].includes(review.state);
  const agents = [...new Set(runs.map((r) => r.agent))];
  const shown = runs.filter((r) => agent === "all" || r.agent === agent);

  if (!runs.length)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">{running ? <Spinner /> : <Search />}</EmptyMedia>
          <EmptyTitle>{running ? "No agent has started yet" : "No agent runs"}</EmptyTitle>
          <EmptyDescription>{running ? "Each agent shows up here when it starts, with its tool calls as they happen." : "This review ran before agent runs were recorded, or stopped before any agent started."}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={agent} onValueChange={setAgent}>
          <SelectTrigger size="sm" className="w-52" aria-label="Agent">
            <Bot />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All agents</SelectItem>
            {agents.map((a) => (
              <SelectItem key={a} value={a}>
                {names(a)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="ml-auto text-xs text-muted-foreground" role="status">
          {plural(shown.length, "run")}
          {running ? " · live" : ""}
        </span>
      </div>
      {running && <p className="text-xs text-muted-foreground">Tool calls appear as they happen while this page is open.</p>}
      {shown.map((r) => (
        <RunCard key={r.node} run={r} name={laneName(names, r)} tools={feed?.tools.filter((t) => t.node === r.node) ?? []} live={running} />
      ))}
    </div>
  );
}
