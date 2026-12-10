import { cn } from "cn";
import { ArrowRightLeft, BookOpen, Check, Download, ExternalLink, FileArchive, FileText, GitBranch, Info, Library, type LucideIcon, Package } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { exportBundle, orgs, type Skill, skills, workspaces } from "../data";
import { Monogram, PageHeader } from "../kit";
import { useNav } from "../lib/nav";

const sourceLabel: Record<Skill["source"], string> = { "built-in": "Built-in", library: "Library", repo: "Repo" };
/** Built-in ships with corev, library is yours, repo skills live on the base branch (GitBranch, as on the Skills page). */
const sourceIcon: Record<Skill["source"], LucideIcon> = { "built-in": Package, library: Library, repo: GitBranch };

function downloaded(fileName = exportBundle.fileName) {
  toast.success(`Downloaded ${fileName}`, { description: "Import it in another corev from Skills → Import → Zip or folder." });
}

// ───────────── export ─────────────

export function ExportSkillsDialog({ open, onOpenChange, selected }: { open: boolean; onOpenChange: (v: boolean) => void; selected: string[] }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-lg">
        <ExportBody selected={selected} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ExportBody({ selected, onClose }: { selected: string[]; onClose: () => void }) {
  const [refs, setRefs] = useState(true);
  const [fileName, setFileName] = useState(exportBundle.fileName);
  const rows = selected.map((id) => skills.find((s) => s.id === id) ?? id);
  const files = rows.reduce((n, s) => n + (typeof s === "string" ? 1 : refs ? s.files : 1), 0);

  return (
    <>
      <DialogHeader className="border-b p-4 pr-12">
        <DialogTitle>Export skills</DialogTitle>
        <DialogDescription>A zip you can import into any corev workspace or org.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        <section className="space-y-2">
          <h3 className="text-sm font-medium">
            {rows.length} {rows.length === 1 ? "skill" : "skills"} <span className="font-normal text-muted-foreground">· {files} files</span>
          </h3>
          <ul className="max-h-48 divide-y overflow-y-auto rounded-lg border">
            {rows.map((s) => {
              const id = typeof s === "string" ? s : s.id;
              const SourceIcon = typeof s === "string" ? null : sourceIcon[s.source];
              return (
                <li key={id} className="flex items-center gap-2 px-3 py-2">
                  <BookOpen className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{id}</span>
                  {typeof s !== "string" && SourceIcon && (
                    <>
                      <Badge variant="outline">
                        <SourceIcon /> {sourceLabel[s.source]}
                      </Badge>
                      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        <FileText className="size-3.5" />
                        {s.files} {s.files === 1 ? "file" : "files"}
                      </span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">In the zip</h3>
          <ul className="space-y-1.5 text-sm">
            {exportBundle.includes.map((x) => (
              <li key={x} className="flex items-start gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>{x}</span>
              </li>
            ))}
          </ul>
        </section>

        <FieldGroup className="gap-4">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="exp-refs">Include reference files</FieldLabel>
              <FieldDescription className="text-xs">Everything next to each SKILL.md, scripts included as text.</FieldDescription>
            </FieldContent>
            <Switch id="exp-refs" checked={refs} onCheckedChange={setRefs} />
          </Field>
          <Field orientation="horizontal" data-disabled>
            <FieldContent>
              <FieldLabel htmlFor="exp-repo">Include repo skills</FieldLabel>
              <FieldDescription className="text-xs">Repo skills live in their repos.</FieldDescription>
            </FieldContent>
            <Switch id="exp-repo" checked={false} disabled />
          </Field>
          <Field>
            <FieldLabel htmlFor="exp-name">File name</FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <FileArchive />
              </InputGroupAddon>
              <InputGroupInput id="exp-name" value={fileName} onChange={(e) => setFileName(e.target.value)} className="font-mono text-xs" />
            </InputGroup>
          </Field>
        </FieldGroup>
      </div>
      <DialogFooter className="m-0">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={rows.length === 0 || !fileName.trim()}
          onClick={() => {
            downloaded(fileName.trim());
            onClose();
          }}
        >
          <Download /> Export zip
        </Button>
      </DialogFooter>
    </>
  );
}

// ───────────── copy to another workspace / org ─────────────

export function CopyToWorkspaceDialog({ open, onOpenChange, selected }: { open: boolean; onOpenChange: (v: boolean) => void; selected: string[] }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-lg">
        <CopyBody selected={selected} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function CopyBody({ selected, onClose }: { selected: string[]; onClose: () => void }) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const unit = enterprise ? "org" : "workspace";
  const tenants = enterprise ? orgs : workspaces;
  const [current, ...others] = tenants;
  const [targetId, setTargetId] = useState(others[0]?.id ?? "");
  const [exported, setExported] = useState(false);
  const target = others.find((t) => t.id === targetId);

  return (
    <>
      <DialogHeader className="border-b p-4 pr-12">
        <DialogTitle>Copy to another {unit}</DialogTitle>
        <DialogDescription>
          {enterprise ? "Orgs" : "Workspaces"} are isolated, so the copy goes through your browser. The server never reads across workspaces.
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <ol className="space-y-5">
          <CopyStep n={1} done={exported} title="Export a zip here" detail={`${selected.length} ${selected.length === 1 ? "skill" : "skills"} from ${current.name}.`}>
            <Button
              variant="outline"
              size="sm"
              disabled={selected.length === 0}
              onClick={() => {
                downloaded();
                setExported(true);
              }}
            >
              {exported ? <Check /> : <Download />} {exported ? "Exported" : "Export zip"}
            </Button>
          </CopyStep>
          <CopyStep n={2} done={!!target && exported} title={`Pick the other ${unit}`} detail="You need access to it in this browser.">
            <Select value={targetId} onValueChange={setTargetId}>
              <SelectTrigger className="w-full sm:w-72" aria-label={`Target ${unit}`}>
                <SelectValue placeholder={`Choose a ${unit}`} />
              </SelectTrigger>
              <SelectContent>
                {others.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    <Monogram text={t.initials} size="sm" />
                    {t.name}
                    <span className="text-muted-foreground"> · {t.detail}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CopyStep>
          <CopyStep n={3} done={false} title="Import the zip there" detail={`Each skill goes through the install review in that ${unit}.`}>
            <Button
              size="sm"
              disabled={!target}
              onClick={() => {
                toast.info(`Opened import in ${target?.name}`, { description: `Choose ${exportBundle.fileName} on the Zip or folder tab.` });
                onClose();
              }}
              className="max-w-full"
            >
              <ExternalLink /> <span className="truncate">Open import in {target?.name ?? "…"}</span>
            </Button>
          </CopyStep>
        </ol>
      </div>
      <DialogFooter className="m-0">
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </DialogFooter>
    </>
  );
}

function CopyStep({ n, title, detail, done, children }: { n: number; title: string; detail: string; done: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular-nums",
          done ? "border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-muted",
        )}
      >
        {done ? <Check className="size-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{detail}</p>
        </div>
        {children}
      </div>
    </li>
  );
}

// ───────────── screen ─────────────

const groups: { source: Skill["source"]; label: string }[] = [
  { source: "library", label: "Library" },
  { source: "built-in", label: "Built-in" },
];
const selectable = skills.filter((s) => s.source !== "repo");

export default function SkillTransferScreen() {
  const { edition } = useNav();
  const unit = edition === "enterprise" ? "org" : "workspace";
  const [selected, setSelected] = useState<string[]>(["acme-money", "security-acme", "statechart"]);
  const [dialog, setDialog] = useState<"export" | "copy" | null>(null);
  const all = selected.length === selectable.length;
  const toggle = (id: string, on: boolean) => setSelected((s) => (on ? [...s, id] : s.filter((x) => x !== id)));

  return (
    <>
      <PageHeader title="Export skills" description={`Pick skills to download as a zip, or copy them to another ${unit}.`} />

      <Card className="gap-0 py-0">
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <Checkbox
            id="sel-all"
            checked={all ? true : selected.length > 0 ? "indeterminate" : false}
            onCheckedChange={(v) => setSelected(v === true ? selectable.map((s) => s.id) : [])}
          />
          <Label htmlFor="sel-all" className="flex-1">
            Select all
          </Label>
          <span className="text-xs text-muted-foreground tabular-nums">
            {selected.length} of {selectable.length}
          </span>
        </div>
        {groups.map((g) => {
          const rows = selectable.filter((s) => s.source === g.source);
          const GroupIcon = sourceIcon[g.source];
          return (
            <section key={g.source}>
              <h2 className="flex items-center gap-1.5 border-b bg-muted/40 px-4 py-1.5 text-xs font-medium text-muted-foreground">
                <GroupIcon className="size-3.5" /> {g.label} · {rows.length}
              </h2>
              <ul className="divide-y border-b last:border-b-0">
                {rows.map((s) => {
                  const id = `sel-${s.id}`;
                  const on = selected.includes(s.id);
                  return (
                    <li key={s.id} className={cn("transition-colors", on && "bg-primary/5 dark:bg-primary/10")}>
                      <Field orientation="horizontal" className="px-4 py-2.5">
                        <Checkbox id={id} checked={on} onCheckedChange={(v) => toggle(s.id, v === true)} />
                        <FieldContent className="min-w-0">
                          <FieldLabel htmlFor={id} className="flex-wrap font-mono">
                            {s.id}
                            {s.forked && <Badge variant="secondary">Fork</Badge>}
                          </FieldLabel>
                          <FieldDescription className="line-clamp-1 text-xs">{s.description}</FieldDescription>
                        </FieldContent>
                        <span className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground sm:flex">
                          <FileText className="size-3.5" />
                          {s.files} {s.files === 1 ? "file" : "files"}
                        </span>
                      </Field>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </Card>
      <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" /> Repo skills aren't listed. They live in their repos.
      </p>

      <div className="sticky bottom-20 z-10 mt-4 flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 p-2 pl-4 shadow-lg backdrop-blur">
        <span className="mr-auto text-sm font-medium tabular-nums">{selected.length} selected</span>
        <Button size="sm" disabled={selected.length === 0} onClick={() => setDialog("export")}>
          <Download /> Export zip
        </Button>
        <Button variant="outline" size="sm" disabled={selected.length === 0} onClick={() => setDialog("copy")}>
          <ArrowRightLeft /> Copy<span className="hidden sm:inline"> to another {unit}</span>
        </Button>
      </div>

      <ExportSkillsDialog open={dialog === "export"} onOpenChange={(v) => setDialog(v ? "export" : null)} selected={selected} />
      <CopyToWorkspaceDialog open={dialog === "copy"} onOpenChange={(v) => setDialog(v ? "copy" : null)} selected={selected} />
    </>
  );
}
