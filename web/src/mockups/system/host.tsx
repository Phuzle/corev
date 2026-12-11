// System → Docker and System → This machine (single binary).
import { Box, CircleStop, Cpu, FolderOpen, HardDrive, MemoryStick, Play, Power, RotateCw, Rows3, Server } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type Edition, workers } from "../data";
import { Code, Kv, Monogram, StatusDot } from "../kit";
import { useNav } from "../lib/nav";
import { composeScale, container, dataFolder, processes } from "./data";
import { BusyButton, CodeBlock, ConfirmDialog, type ConfirmSpec, Section } from "./parts";

function restartSpec(where: string): ConfirmSpec {
  return {
    title: "Restart the server?",
    body: (
      <>
        <p>corev stops taking new reviews, waits up to 10 minutes for running ones to finish, then restarts {where}.</p>
        <p>Queued reviews wait and start after the restart. The page reconnects by itself.</p>
      </>
    ),
    action: "Restart",
    icon: <RotateCw />,
    done: "Restarting",
    doneDetail: "Waiting for 1 running review",
  };
}

export function DockerTab() {
  const { go } = useNav();
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const c = container;
  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Container"
        icon={<BrandIcon brand="docker" />}
        description={<span className="font-mono text-xs">{c.image}</span>}
        action={
          <Badge variant="outline">
            <StatusDot status="ok" /> {c.status}
          </Badge>
        }
        footer={
          <>
            <Button size="sm" variant="outline" onClick={() => setConfirm(restartSpec("the process; Docker's restart policy brings it back"))}>
              <RotateCw data-icon="inline-start" /> Restart server
            </Button>
            <Button size="sm" variant="ghost" onClick={() => go("settings", { section: "workers" })}>
              <Cpu data-icon="inline-start" /> Worker processes in Capacity
            </Button>
          </>
        }
      >
        <div className="grid gap-6 md:grid-cols-2">
          <div className="divide-y">
            <Kv k="Name">
              <span className="font-mono text-xs">{c.name}</span>
            </Kv>
            <Kv k="Restart policy">
              <Code>{c.restart}</Code>
            </Kv>
            <Kv k="Volume">
              <span className="font-mono text-xs">{c.volume}</span>
            </Kv>
          </div>
          <div className="space-y-4">
            <Usage icon={<Cpu />} label="CPU" used={c.cpu.used} limit={c.cpu.limit} unit=" cores" />
            <Usage icon={<MemoryStick />} label="Memory" used={c.memory.used} limit={c.memory.limit} unit=" GiB" />
          </div>
        </div>
      </Section>

      <Section title="Add replicas with Compose" icon={<Rows3 />} description="Inside one container, more capacity means more worker processes. To spread work over several containers, split the web and worker roles.">
        <div className="space-y-3">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Move to PostgreSQL first: containers can't share the SQLite files. See the Database tab.</li>
            <li>Run one web container and as many worker containers as you need, all with the same <Code>COREV_DATABASE_URL</Code>.</li>
            <li>Workers pick jobs from the shared queue, so you can add or remove them at any time.</li>
          </ol>
          <CodeBlock code={composeScale} label="compose file" />
          <CodeBlock code="docker compose up -d --scale corev-worker=5" label="scale command" />
        </div>
      </Section>

      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

function Usage({ icon, label, used, limit, unit, of = "limit" }: { icon: React.ReactNode; label: string; used: number; limit: number; unit: string; of?: string }) {
  const pct = Math.round((used / limit) * 100);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-2 text-muted-foreground [&_svg]:size-4">
          {icon} {label}
        </span>
        <span className="tabular-nums">
          {used}
          {unit} of {limit}
          {unit} {of && <span className="text-muted-foreground">{of}</span>}
        </span>
      </div>
      <Progress value={pct} aria-label={`${label} use`} />
    </div>
  );
}

export function BinaryTab({ edition, onMaintenance }: { edition: Edition; onMaintenance: () => void }) {
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [list, setList] = useState(workers[edition]);
  const p = processes(edition);
  const folder = dataFolder(edition);
  const total = folder.parts.reduce((n, x) => n + x.size, 0);
  const idle = list.filter((w) => w.state === "idle");

  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Processes"
        icon={<Server />}
        description="The server and one worker per workspace. Idle workers stop by themselves after 10 minutes."
        footer={
          <>
            <Button size="sm" variant="outline" onClick={() => setConfirm(restartSpec("in place"))}>
              <Power data-icon="inline-start" /> Restart server
            </Button>
            <BusyButton
              size="sm"
              variant="ghost"
              disabled={idle.length === 0}
              icon={<CircleStop data-icon="inline-start" />}
              onDone={() => {
                setList(list.map((w) => (w.state === "idle" ? { ...w, state: "stopped" as const, pid: null, memory: "—", uptime: "—", note: "stopped just now" } : w)));
                toast.success(`Stopped ${idle.length} idle worker${idle.length === 1 ? "" : "s"}`, { description: "They start again on the next review." });
              }}
            >
              Stop idle workers
            </BusyButton>
          </>
        }
      >
        <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Process</TableHead>
                <TableHead className="hidden sm:table-cell">PID</TableHead>
                <TableHead>State</TableHead>
                <TableHead className="text-right">Memory</TableHead>
                <TableHead className="hidden pr-4 md:table-cell">Uptime</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="pl-4">
                  <span className="flex items-center gap-2">
                    <Server className="size-4 shrink-0 text-muted-foreground" />
                    <span className="font-mono text-xs">corev serve</span>
                  </span>
                </TableCell>
                <TableCell className="hidden font-mono text-xs sm:table-cell">{p.server.pid}</TableCell>
                <TableCell>
                  <span className="flex items-center gap-1.5 text-xs">
                    <StatusDot status="ok" /> running
                  </span>
                </TableCell>
                <TableCell className="text-right font-mono text-xs">{p.server.memory}</TableCell>
                <TableCell className="hidden pr-4 text-muted-foreground md:table-cell">{p.server.uptime}</TableCell>
              </TableRow>
              {list.map((w) => (
                <TableRow key={w.tenant}>
                  <TableCell className="max-w-0 pl-4 sm:max-w-none">
                    <span className="flex min-w-0 items-center gap-2">
                      <Monogram text={w.initials} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate">{w.tenant}</span>
                        <span className="block truncate text-xs text-muted-foreground">{w.note}</span>
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs sm:table-cell">{w.pid ?? "—"}</TableCell>
                  <TableCell>
                    <span className="flex items-center gap-1.5 text-xs">
                      {w.state === "stopped" ? <CircleStop className="size-3.5 text-muted-foreground" /> : w.state === "idle" ? <StatusDot status="untested" /> : <Play className="size-3.5 text-emerald-600 dark:text-emerald-400" />}
                      {w.state}
                    </span>
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs">{w.memory}</TableCell>
                  <TableCell className="hidden pr-4 text-muted-foreground md:table-cell">{w.uptime}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="mt-4">
          <Usage icon={<MemoryStick />} label="Machine memory used by corev" used={p.host.used} limit={p.host.total} unit=" GB" of="" />
        </div>
      </Section>

      <Section
        title="Data folder"
        icon={<HardDrive />}
        description={
          <span>
            <span className="font-mono text-xs">{folder.path}</span> · {total.toFixed(2)} GB used · {folder.free}
          </span>
        }
        footer={
          <>
            {edition === "personal" && (
              <Button size="sm" variant="outline" onClick={() => toast.info("Opens the folder in Finder")}>
                <FolderOpen data-icon="inline-start" /> Show folder
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onMaintenance}>
              <Box data-icon="inline-start" /> Clean caches in Maintenance
            </Button>
          </>
        }
      >
        <ul className="space-y-3">
          {folder.parts.map((x) => (
            <li key={x.label} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0">
                  {x.label} <span className="hidden font-mono text-xs text-muted-foreground sm:inline">{x.path}</span>
                  {x.note && <span className="block text-xs text-muted-foreground">{x.note}</span>}
                </span>
                <span className="shrink-0 tabular-nums">{x.size >= 0.1 ? `${x.size.toFixed(2)} GB` : `${Math.round(x.size * 1000)} MB`}</span>
              </div>
              <Progress value={(x.size / total) * 100} className="h-1.5" aria-label={`${x.label} share of the data folder`} />
            </li>
          ))}
        </ul>
      </Section>

      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
