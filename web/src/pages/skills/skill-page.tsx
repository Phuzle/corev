// One skill. Built-ins open read-only with Customize; this workspace's skills open in the editor.
import type { SkillDetail } from "@shared/engine";
import { cn } from "cn";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, BookOpen, Code, Download, Eye, FileText, GitFork, Languages, Package, ShieldAlert, TriangleAlert } from "lucide-react";
import { useCrumb } from "@/app/crumbs";
import { Kv, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiError, useWsQuery } from "@/lib/client";
import { SkillEditor, StatusCard, TriggerTest } from "./editor";
import { DEFAULTS, skillPath, useWs } from "./lib";
import { useExport } from "./hooks";
import { MarketBadge, SkillMarkdown, SourceBadge } from "./parts";
import { skillRoute } from "./routes";

export default function SkillPage() {
  const ws = useWs();
  const { name } = skillRoute.useParams();
  const { customize } = skillRoute.useSearch();
  const q = useWsQuery<SkillDetail>(ws, skillPath(name), { key: ["skills", name] });
  useCrumb(name);

  if (q.isLoading)
    return (
      <>
        <PageHeader title={<span className="font-mono break-all">{name}</span>} />
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]" aria-busy="true" aria-label="Loading the skill">
          <Skeleton className="h-96 w-full rounded-xl" />
          <div className="space-y-4">
            <Skeleton className="h-32 w-full rounded-xl" />
            <Skeleton className="h-48 w-full rounded-xl" />
          </div>
        </div>
      </>
    );

  if (q.error)
    return (
      <>
        <PageHeader title={<span className="font-mono break-all">{name}</span>} />
        {q.error instanceof ApiError && q.error.status === 404 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BookOpen />
              </EmptyMedia>
              <EmptyTitle>No skill named {name}</EmptyTitle>
              <EmptyDescription>It may have been deleted. The library lists every skill in this workspace.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" asChild>
                <Link to="/w/$ws/skills" params={{ ws }}>
                  <ArrowLeft /> Back to skills
                </Link>
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <Alert variant="destructive">
            <AlertTitle>Couldn't load {name}</AlertTitle>
            <AlertDescription>{q.error.message}</AlertDescription>
          </Alert>
        )}
      </>
    );

  const d = q.data;
  if (!d) return null;
  // Keyed on what was saved, so the editor starts over from the server's copy after a save or reset.
  const key = `${d.name}:${d.source}:${d.updated ?? ""}`;
  if (d.source === "tenant") return <SkillEditor key={key} ws={ws} mode="edit" detail={d} />;
  if (customize) return <SkillEditor key={key} ws={ws} mode="customize" detail={d} />;
  return <BuiltinView ws={ws} d={d} />;
}

function BuiltinView({ ws, d }: { ws: string; d: SkillDetail }) {
  const exp = useExport(ws);
  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono break-all">{d.name}</span>
            <SourceBadge skill={d} />
            <MarketBadge skill={d} />
            {d.kind === "language" && (
              <Badge variant="outline">
                <Languages /> Language pack
              </Badge>
            )}
          </span>
        }
        description={d.description}
        actions={
          <>
            <Button variant="outline" onClick={() => void exp.run(d.ref, d.text)}>
              <Download /> Export
            </Button>
            <Button asChild>
              <Link to="/w/$ws/skills/$name" params={{ ws, name: d.ref }} search={{ customize: true }}>
                <GitFork /> Customize
              </Link>
            </Button>
          </>
        }
      />
      {d.market && d.market.status !== "active" && (
        <Alert className={cn("mb-6", d.market.status === "revoked" ? "border-destructive/40 *:[svg]:text-destructive" : "border-amber-500/50 *:[svg]:text-amber-600 dark:*:[svg]:text-amber-400")}>
          {d.market.status === "revoked" ? <ShieldAlert /> : <TriangleAlert />}
          <AlertTitle>{d.market.status !== "revoked" ? "Deprecated" : d.enabled ? "Revoked, and turned back on here" : "Revoked: reviews don't use it"}</AlertTitle>
          <AlertDescription>
            {d.market.reason ?? "Its publisher gave no reason."}
            {d.market.status === "revoked" && (d.enabled ? " An admin turned it back on. Turn it off to go back." : " An admin can turn it back on.")}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Tabs defaultValue="read" className="min-w-0 gap-3">
          <TabsList>
            <TabsTrigger value="read">
              <Eye /> Rendered
            </TabsTrigger>
            <TabsTrigger value="source">
              <Code /> SKILL.md
            </TabsTrigger>
          </TabsList>
          <TabsContent value="read">
            <div className="rounded-xl bg-card px-4 py-4 ring-1 ring-foreground/10 sm:px-6">
              <SkillMarkdown body={d.body} />
            </div>
          </TabsContent>
          <TabsContent value="source">
            <pre className="overflow-x-auto rounded-xl border bg-muted/50 p-4 font-mono text-xs leading-relaxed">{d.text}</pre>
          </TabsContent>
        </Tabs>

        <aside className="grid content-start gap-4 md:grid-cols-2 xl:grid-cols-1">
          <StatusCard ws={ws} skill={d} />
          <Card size="sm">
            <CardHeader>
              <CardTitle>Frontmatter</CardTitle>
              <CardAction>
                <Package className="size-4 text-muted-foreground" />
              </CardAction>
            </CardHeader>
            <CardContent className="divide-y">
              <Kv k="Kind">{d.kind === "language" ? "Language pack" : "Review"}</Kv>
              <Kv k="When">{DEFAULTS.find((m) => m.id === d.default)?.label}</Kv>
              <Kv k="Agents">{d.agents.length ? d.agents.join(", ") : "Every agent"}</Kv>
              <Kv k="Version">{d.version}</Kv>
            </CardContent>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardTitle>Files</CardTitle>
              <CardDescription>Agents load reference files with read_skill when they need them.</CardDescription>
              <CardAction>
                <FileText className="size-4 text-muted-foreground" />
              </CardAction>
            </CardHeader>
            <CardContent>
              <ul className="divide-y rounded-lg border">
                {["SKILL.md", ...d.files].map((f) => (
                  <li key={f} className="flex items-center gap-2.5 px-3 py-2">
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{f}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <TriggerTest ws={ws} skill={d} />
        </aside>
      </div>
    </>
  );
}
