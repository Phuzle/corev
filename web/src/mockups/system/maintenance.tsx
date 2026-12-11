// System → Maintenance and System → Updates.
import { ArrowUpCircle, CircleCheck, CirclePause, Database, Download, Eraser, FileArchive, FileText, Hammer, PauseCircle, Rocket, ScrollText, Terminal } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import type { Edition } from "../data";
import { Code } from "../kit";
import { type Deploy, update } from "./data";
import { AuditNote, BusyButton, CodeBlock, ConfirmDialog, type ConfirmSpec, Section } from "./parts";

export function MaintenanceTab({ edition }: { edition: Edition }) {
  const enterprise = edition === "enterprise";
  const [readOnly, setReadOnly] = useState(false);
  const [paused, setPaused] = useState(false);
  const [level, setLevel] = useState("info");
  const [bundle, setBundle] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <Section title="Pause work" icon={<CirclePause />} description="For upgrades, database moves or an incident. Nothing is lost while these are on.">
        <FieldGroup>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="ro-mode">Read-only mode</FieldLabel>
              <FieldDescription>Reviews queue but don't start. Running ones finish. People can still read reviews and findings.</FieldDescription>
            </FieldContent>
            <Switch
              id="ro-mode"
              checked={readOnly}
              onCheckedChange={(v) => {
                setReadOnly(v);
                toast.success(v ? "Read-only mode on" : "Read-only mode off", { description: v ? "A banner tells everyone reviews are paused." : "7 queued reviews start now." });
              }}
            />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="pause-triggers">Pause triggers</FieldLabel>
              <FieldDescription>Webhooks, polling, Slack and PR comment commands are recorded but start nothing. Manual runs still work.</FieldDescription>
            </FieldContent>
            <Switch
              id="pause-triggers"
              checked={paused}
              onCheckedChange={(v) => {
                setPaused(v);
                toast.success(v ? "Triggers paused" : "Triggers running", { description: v ? "Events are kept for 24 h. Replay them when you turn triggers back on." : "3 events from the pause were replayed." });
              }}
            />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="log-level">Log level</FieldLabel>
              <FieldDescription>Debug adds request timings and model call sizes. Secrets never go in logs.</FieldDescription>
            </FieldContent>
            <Select
              value={level}
              onValueChange={(v) => {
                setLevel(v);
                toast.success(`Log level: ${v}`, { description: v === "debug" ? "Goes back to info in 1 hour." : undefined });
              }}
            >
              <SelectTrigger id="log-level" className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["error", "warn", "info", "debug"].map((l) => (
                  <SelectItem key={l} value={l}>
                    <ScrollText /> {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </FieldGroup>
      </Section>

      <Section title="Housekeeping" icon={<Hammer />} footer={<AuditNote enterprise={enterprise} />}>
        <div className="divide-y">
          <Row icon={<Database />} title="Run pending migrations" detail="All 42 migrations applied. corev also runs them at startup.">
            <Button size="sm" variant="outline" disabled>
              <CircleCheck data-icon="inline-start" /> Up to date
            </Button>
          </Row>
          <Row icon={<Eraser />} title="Clean caches and old clones" detail="Deletes clones older than 7 days and unused model-list caches. Frees about 1.2 GB.">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setConfirm({
                  title: "Clean caches and old clones?",
                  body: <p>Clones are fetched again the next time a review needs them. Reviews, findings and settings aren't touched.</p>,
                  action: "Clean",
                  icon: <Eraser />,
                  done: "Freed 1.21 GB",
                  doneDetail: "38 clones and 4 caches removed",
                })
              }
            >
              <Eraser data-icon="inline-start" /> Clean
            </Button>
          </Row>
          <Row icon={<FileArchive />} title="Support bundle" detail="Versions, settings and logs in one zip, with secrets removed. Attach it to a bug report.">
            <Button size="sm" variant="outline" onClick={() => setBundle(true)}>
              <Download data-icon="inline-start" /> Download
            </Button>
          </Row>
        </div>
      </Section>

      <SupportBundleDialog open={bundle} onOpenChange={setBundle} />
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

function Row({ icon, title, detail, children }: { icon: React.ReactNode; title: string; detail: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{icon}</span>
        <div className="min-w-0">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{detail}</p>
        </div>
      </div>
      <div className="shrink-0 pl-7 sm:pl-0">{children}</div>
    </div>
  );
}

export function SupportBundleDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const parts = [
    { id: "versions", label: "Versions and build info", hint: "corev, Bun, OS, database server", on: true },
    { id: "settings", label: "Settings", hint: "Instance and tenant settings, with tokens and keys removed", on: true },
    { id: "logs", label: "Logs from the last 24 hours", hint: "Server and worker logs. PR text and diffs are left out.", on: true },
    { id: "metrics", label: "Queue and worker metrics", hint: "Last 24 hours, from /metrics", on: false },
  ];
  const [picked, setPicked] = useState(() => new Set(parts.filter((p) => p.on).map((p) => p.id)));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Download a support bundle</DialogTitle>
          <DialogDescription>Secrets, tokens, passwords and email addresses are removed before the zip is written.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {parts.map((p) => (
            <Label key={p.id} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal">
              <Checkbox
                checked={picked.has(p.id)}
                onCheckedChange={(v) => {
                  const next = new Set(picked);
                  if (v) next.add(p.id);
                  else next.delete(p.id);
                  setPicked(next);
                }}
                className="mt-0.5"
              />
              <span className="min-w-0">
                <span className="block text-sm">{p.label}</span>
                <span className="block text-xs text-muted-foreground">{p.hint}</span>
              </span>
            </Label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <BusyButton
            disabled={picked.size === 0}
            ms={1500}
            icon={<Download data-icon="inline-start" />}
            onDone={() => {
              onOpenChange(false);
              toast.success("corev-support-2026-12-11.zip", { description: "2.4 MB · secrets removed" });
            }}
          >
            Download
          </BusyButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function UpdatesTab({ deploy, edition }: { deploy: Deploy; edition: Edition }) {
  const k8s = deploy === "kubernetes" || deploy === "kubernetes-ro";
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [rolling, setRolling] = useState(false);
  const cmd =
    deploy === "docker"
      ? "docker compose pull && docker compose up -d"
      : deploy === "kubernetes-ro"
        ? `helm upgrade corev phuzle/corev -n corev --reuse-values --set image.tag=${update.next}`
        : edition === "personal"
          ? "corev update"
          : `curl -fsSL https://corev.phuzle.com/install.sh | sh -s -- --version ${update.next}`;

  return (
    <div className="flex flex-col gap-4">
      <Section
        title={
          <span className="flex flex-wrap items-center gap-2">
            corev {update.next} is available <Badge variant="outline">Mockup: no releases yet</Badge>
          </span>
        }
        icon={<ArrowUpCircle />}
        description={`You run ${update.current}. Published ${update.published}.`}
        footer={
          deploy === "kubernetes" ? (
            <Button
              size="sm"
              disabled={rolling}
              onClick={() =>
                setConfirm({
                  title: `Update to ${update.next}?`,
                  body: (
                    <>
                      <p>
                        corev sets the image tag of corev-web and corev-worker to <Code>{update.next}</Code> from <span className="font-mono text-xs">ghcr.io/phuzle/corev</span>. It never pulls any other image.
                      </p>
                      <p>The new migration runs first. Pods are replaced one at a time; old workers are drained so running reviews finish.</p>
                    </>
                  ),
                  action: "Start rolling update",
                  icon: <Rocket />,
                  done: "Rolling update started",
                  doneDetail: "Migration 0043 applied · corev-web 1 of 2",
                  onConfirm: () => setRolling(true),
                })
              }
            >
              <Rocket data-icon="inline-start" /> Rolling update
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => toast.info("Opens the release notes")}>
              <FileText data-icon="inline-start" /> Release notes
            </Button>
          )
        }
      >
        <div className="space-y-4">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {update.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          {rolling && (
            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2">
                  <Rocket className="size-4 text-muted-foreground" /> Updating to {update.next}
                </span>
                <span className="text-muted-foreground tabular-nums">2 of 6 pods</span>
              </div>
              <Progress value={33} aria-label="Rolling update progress" />
              <p className="text-xs text-muted-foreground">Migration 0043 applied · corev-web 2 of 2 · corev-worker 0 of 4 (draining corev-worker-…4kd9w)</p>
            </div>
          )}
          {!k8s || deploy === "kubernetes-ro" ? (
            <>
              <Separator />
              <div className="space-y-1.5">
                <p className="flex items-center gap-1.5 text-sm">
                  <Terminal className="size-4 text-muted-foreground" />
                  {deploy === "kubernetes-ro" ? "corev can't change the cluster here. Update with Helm:" : "Update from the command line:"}
                </p>
                <CodeBlock code={cmd} label="update command" />
              </div>
            </>
          ) : null}
        </div>
      </Section>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <PauseCircle className="size-3.5" /> corev checks for new versions once a day. Turn it off with <Code>COREV_UPDATE_CHECK=0</Code>.
      </p>
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
