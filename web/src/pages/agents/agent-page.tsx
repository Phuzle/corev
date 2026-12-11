import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Bot, Download, History, SlidersHorizontal } from "lucide-react";
import { useCrumb } from "@/app/crumbs";
import { PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AgentEditor } from "./agent-editor";
import { AgentHistory } from "./agent-history";
import { kindLabel, kindOf, useAgents, useAgentStats, useWs } from "./lib";
import { LoadError } from "./parts";

export default function AgentPage() {
  const ws = useWs();
  const { id } = useParams({ from: "/w/$ws/agents/$id" });
  const { tab } = useSearch({ from: "/w/$ws/agents/$id" });
  const navigate = useNavigate({ from: "/w/$ws/agents/$id" });
  const q = useAgents(ws);
  const stats = useAgentStats(ws);
  const agent = q.data?.agents.find((a) => a.id === id);
  useCrumb(agent?.name ?? id);

  if (q.error) return <LoadError what="the agent" error={q.error} />;
  if (q.isLoading)
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  if (!agent)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Bot />
          </EmptyMedia>
          <EmptyTitle>No agent "{id}"</EmptyTitle>
          <EmptyDescription>It may have been deleted, or the link is wrong.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild variant="outline">
            <Link to="/w/$ws/agents" params={{ ws }}>
              <ArrowLeft /> All agents
            </Link>
          </Button>
        </EmptyContent>
      </Empty>
    );

  const edited = stats.data?.edited.agents.includes(agent.id) ?? false;
  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(agent, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${agent.id}.agent.json` });
    a.click();
    URL.revokeObjectURL(url);
  };
  const setTab = (t: string) => void navigate({ search: t === "history" ? { tab: "history" } : {}, replace: true });

  return (
    <div className="pb-28">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {agent.name}
            <Badge variant={agent.builtin ? "secondary" : "outline"}>{agent.builtin ? "Built-in" : "Custom"}</Badge>
            {edited && <Badge variant="outline">Edited</Badge>}
            {!agent.enabled && <Badge variant="outline">Off</Badge>}
          </span>
        }
        description={
          <>
            {kindLabel[kindOf(agent)]} · <span className="font-mono">{agent.id}</span> · v{agent.version}
            {agent.description && <> · {agent.description}</>}
          </>
        }
        actions={
          <Button variant="outline" onClick={exportJson}>
            <Download /> Export
          </Button>
        }
      />
      <Tabs value={tab ?? "settings"} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="settings">
            <SlidersHorizontal /> Settings
          </TabsTrigger>
          <TabsTrigger value="history">
            <History /> History
          </TabsTrigger>
        </TabsList>
        <TabsContent value="settings">
          <AgentEditor key={agent.id} agent={agent} agents={q.data!.agents} groups={q.data!.groups} edited={edited} stats={stats.data?.agents[agent.id]} days={stats.data?.days ?? 30} onHistory={() => setTab("history")} />
        </TabsContent>
        <TabsContent value="history">
          <AgentHistory agent={agent} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
