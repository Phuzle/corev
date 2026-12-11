// Settings → Instance → System (plan §1a): where corev runs and how it's doing.
// Screens: system (Kubernetes), system-readonly, system-docker, system-binary, database.
// Parts live in ../system/.
import { cn } from "cn";
import { Activity, Clock, Container, Cpu, Database, Download, Gauge, Inbox, Layers, ListOrdered, Monitor, RotateCw, Server, TriangleAlert, Wrench } from "lucide-react";
import { type ReactNode, useState } from "react";
import { BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { capacityUse, type Deploy, deployFor, deployLabel, deployScreen, overviewStats, recentRestarts } from "../system/data";
import { DatabaseTab } from "../system/database";
import { BinaryTab, DockerTab } from "../system/host";
import { KubernetesTab } from "../system/kubernetes";
import { MaintenanceTab, SupportBundleDialog, UpdatesTab } from "../system/maintenance";
import { Section } from "../system/parts";

type TabId = "overview" | "deployment" | "database" | "maintenance" | "updates";

const deployIcon: Record<Deploy, ReactNode> = {
  kubernetes: <BrandIcon brand="kubernetes" />,
  "kubernetes-ro": <BrandIcon brand="kubernetes" />,
  docker: <BrandIcon brand="docker" />,
  binary: <Monitor />,
};

export default function Screen() {
  const { screen, edition, params, go } = useNav();
  const enterprise = edition === "enterprise";
  const deploy = deployFor(screen, edition);
  // The tab lives in the URL so links like ?tab=maintenance work from anywhere.
  const tab: TabId = (params.tab as TabId) ?? (screen === "database" ? "database" : "overview");
  const setTab = (v: TabId) => {
    const target = screen === "database" && v !== "database" ? "system" : screen;
    go(target, v === "overview" || (target === "database" && v === "database") ? {} : { tab: v });
  };
  const [bundle, setBundle] = useState(false);
  const where = deploy === "binary" ? (enterprise ? "Server" : "This machine") : deployLabel[deploy === "kubernetes-ro" ? "kubernetes" : deploy];

  return (
    <>
      <PageHeader
        title="System"
        description={
          enterprise
            ? "Where corev runs, how it's doing, and the controls for it. Instance admins only; every change goes in the audit log and raises an alert."
            : "This install: processes, memory, the data folder and maintenance."
        }
        actions={
          <>
            <Button variant="outline" onClick={() => go("settings", { section: "workers" })}>
              <Gauge data-icon="inline-start" /> Capacity
            </Button>
            <Button variant="outline" onClick={() => setBundle(true)}>
              <Download data-icon="inline-start" /> Support bundle
            </Button>
          </>
        }
      >
        {enterprise && <DeploySwitcher current={deploy} />}
      </PageHeader>

      <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)} className="gap-4">
        <TabsList className="no-scrollbar w-full justify-start overflow-x-auto overflow-y-hidden sm:w-fit">
          <TabsTrigger value="overview" className="flex-none">
            <Activity /> Overview
          </TabsTrigger>
          <TabsTrigger value="deployment" className="flex-none">
            {deployIcon[deploy]} {where}
          </TabsTrigger>
          <TabsTrigger value="database" className="flex-none">
            <Database /> Database
          </TabsTrigger>
          <TabsTrigger value="maintenance" className="flex-none">
            <Wrench /> Maintenance
          </TabsTrigger>
          {enterprise && (
            <TabsTrigger value="updates" className="flex-none">
              <RotateCw /> Updates <Badge className="ml-1 h-4 px-1.5 text-[10px]">1</Badge>
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="overview">
          <Overview deploy={deploy} onTab={setTab} />
        </TabsContent>
        <TabsContent value="deployment">
          {deploy === "kubernetes" || deploy === "kubernetes-ro" ? <KubernetesTab readOnly={deploy === "kubernetes-ro"} /> : deploy === "docker" ? <DockerTab /> : <BinaryTab edition={edition} onMaintenance={() => setTab("maintenance")} />}
        </TabsContent>
        <TabsContent value="database">
          <DatabaseTab deploy={deploy} edition={edition} />
        </TabsContent>
        <TabsContent value="maintenance">
          <MaintenanceTab edition={edition} />
        </TabsContent>
        {enterprise && (
          <TabsContent value="updates">
            <UpdatesTab deploy={deploy} edition={edition} />
          </TabsContent>
        )}
      </Tabs>

      <SupportBundleDialog open={bundle} onOpenChange={setBundle} />
    </>
  );
}

/** Mockup only: corev detects where it runs; this picks which one to show. */
function DeploySwitcher({ current }: { current: Deploy }) {
  const { href } = useNav();
  const all: Deploy[] = ["kubernetes", "kubernetes-ro", "docker", "binary"];
  return (
    <nav aria-label="Deployment (mockup)" className="flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-2xl border bg-background p-1">
      <span className="px-2 text-xs text-muted-foreground">Mockup</span>
      {all.map((d) => (
        <Button key={d} asChild size="sm" variant={d === current ? "secondary" : "ghost"} className="rounded-xl">
          <a href={href(deployScreen[d])} aria-current={d === current ? "true" : undefined}>
            {d === "binary" ? <Server /> : d === "docker" ? <Container /> : <Layers />}
            {deployLabel[d]}
          </a>
        </Button>
      ))}
    </nav>
  );
}

const statIcon: Record<string, ReactNode> = {
  Version: <Server />,
  Uptime: <Clock />,
  Database: <Database />,
  Queue: <ListOrdered />,
  Reviews: <Inbox />,
  "Workers alive": <Cpu />,
  "Error rate": <TriangleAlert />,
  Restarts: <RotateCw />,
};

function Overview({ deploy, onTab }: { deploy: Deploy; onTab: (t: TabId) => void }) {
  const { edition, go } = useNav();
  const stats = overviewStats(deploy, edition);
  const use = capacityUse(edition);
  const restarts = recentRestarts(deploy);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label} size="sm" className="min-w-0">
            <CardHeader className="gap-1">
              <CardDescription className="flex items-center gap-1.5 [&_svg]:size-3.5">
                {statIcon[s.label]} {s.label}
              </CardDescription>
              <CardTitle className="flex items-center gap-1.5 truncate text-base tabular-nums">
                {s.tone && <span className={cn("size-2 shrink-0 rounded-full", s.tone === "ok" ? "bg-emerald-500" : "bg-amber-500")} aria-hidden />}
                {s.value}
              </CardTitle>
            </CardHeader>
            <CardContent className="truncate text-xs text-muted-foreground">{s.detail}</CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          title="Capacity use"
          icon={<Gauge />}
          description="Right now, against the limits in Capacity."
          action={
            <Button variant="ghost" size="sm" onClick={() => go("settings", { section: "workers" })}>
              <Gauge data-icon="inline-start" /> Change
            </Button>
          }
        >
          <ul className="space-y-4">
            {use.map((u) => (
              <li key={u.label} className="space-y-1.5">
                <div className="flex justify-between gap-2 text-sm">
                  <span>{u.label}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {u.used} of {u.max}
                  </span>
                </div>
                <Progress value={(u.used / u.max) * 100} aria-label={`${u.label} in use`} />
              </li>
            ))}
          </ul>
        </Section>

        <Section
          title="Recent restarts"
          icon={<RotateCw />}
          action={
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="sm" onClick={() => onTab("deployment")}>
                  {deployIcon[deploy]} Details
                </Button>
              </TooltipTrigger>
              <TooltipContent>Open the {deployLabel[deploy]} tab</TooltipContent>
            </Tooltip>
          }
        >
          <ul className="divide-y">
            {restarts.map((r) => (
              <li key={r.what + r.when} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                <RotateCw className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs">{r.what}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.why} · {r.by}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">{r.when}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}
