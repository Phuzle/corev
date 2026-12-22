// Import skills. Git URL and Zip or folder read many skills and hand them to the install review
// (sources/import-source.tsx). Paste and Upload a file take one SKILL.md, Cursor rule, AGENTS.md,
// CLAUDE.md or other rules file: the server converts and checks it (skills/import/preview);
// nothing is saved until Save.
import type { SkillDetail, SkillImportPreview, SkillOrigin } from "@shared/engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeft, ArrowRight, Check, ChevronDown, CircleAlert, ClipboardPaste, FileArchive, FileText, FileUp, GitBranch, Info, Loader2, Pencil, Save, ShieldCheck, TriangleAlert, WandSparkles } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, qk, wsPath } from "@/lib/client";
import { DEFAULTS, NAME_RE, ORIGINS, skillPath } from "./lib";
import { Facets, SkillMarkdown } from "./parts";
import { SourceImport } from "./sources/import-source";
import { InstallReviewDialog, type ReviewRequest } from "./sources/review";

const MAX_BYTES = 256 * 1024;
const FORMATS = Object.keys(ORIGINS).filter((f) => f !== "editor") as SkillOrigin[];

export function FormatIcon({ format, className }: { format: SkillOrigin; className?: string }) {
  return <BrandIcon brand={ORIGINS[format].brand} tone="mono" fallback={FileText} className={className} />;
}

const bodyOf = (text: string) => text.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/)?.[1] ?? text;

export type ImportTab = "git" | "zip" | "paste" | "upload";

const TABS: { id: ImportTab; label: string; short: string; icon: ReactNode }[] = [
  { id: "git", label: "Git URL", short: "Git", icon: <GitBranch /> },
  { id: "zip", label: "Zip or folder", short: "Zip", icon: <FileArchive /> },
  { id: "paste", label: "Paste", short: "Paste", icon: <ClipboardPaste /> },
  { id: "upload", label: "Upload a file", short: "File", icon: <FileUp /> },
];

export function ImportSkillDialog({ ws, open, onOpenChange }: { ws: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  // The install review opens after this dialog closes, so it outlives it.
  const [review, setReview] = useState<ReviewRequest | null>(null);
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl">
          {/* Inside the content, so it resets on every open. */}
          <ImportTabs
            ws={ws}
            onClose={() => onOpenChange(false)}
            onReview={(r) => {
              onOpenChange(false);
              setReview(r);
            }}
          />
        </DialogContent>
      </Dialog>
      <InstallReviewDialog ws={ws} request={review} onOpenChange={(v) => !v && setReview(null)} />
    </>
  );
}

function ImportTabs({ ws, onClose, onReview }: { ws: string; onClose: () => void; onReview: (r: ReviewRequest) => void }) {
  const [tab, setTab] = useState<ImportTab>("git");
  const tabs = (
    <Tabs value={tab} onValueChange={(v) => setTab(v as ImportTab)}>
      <TabsList className="w-full">
        {TABS.map((t) => (
          <TabsTrigger key={t.id} value={t.id}>
            {t.icon}
            <span className="sm:hidden">{t.short}</span>
            <span className="hidden sm:inline">{t.label}</span>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
  const many = tab === "git" || tab === "zip";
  return (
    <>
      <DialogHeader className="border-b p-4 pr-12">
        <DialogTitle>Import skills</DialogTitle>
        <DialogDescription>
          {many
            ? "From a repo, a zip or a folder. Every skill is checked before anything is saved."
            : "A SKILL.md, a Cursor rule, AGENTS.md, CLAUDE.md or another rules file. Nothing is saved until you press Save."}
        </DialogDescription>
      </DialogHeader>
      {many ? (
        <>
          <SourceImport key={tab} ws={ws} kind={tab} tabs={tabs} onCancel={onClose} onReview={onReview} stepper={(step) => <Stepper step={step} />} />
        </>
      ) : (
        <ImportBody key={tab} ws={ws} tab={tab} tabs={tabs} onClose={onClose} />
      )}
    </>
  );
}

type Step = "source" | "preview";

function ImportBody({ ws, tab, tabs, onClose }: { ws: string; tab: "paste" | "upload"; tabs: ReactNode; onClose: () => void }) {
  const ids = useId();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("source");
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [format, setFormat] = useState<SkillOrigin | "detect">("detect");
  const [fileError, setFileError] = useState<string | null>(null);
  const [rename, setRename] = useState("");
  // The last good preview; the mutation's own data clears while a rename is checked.
  const [p, setP] = useState<SkillImportPreview | null>(null);

  const source = tab === "paste" ? { text, filename: undefined } : { text: file?.text ?? "", filename: file?.name };

  const preview = useMutation({
    mutationFn: (name?: string) =>
      api<SkillImportPreview>(wsPath(ws, "/skills/import/preview"), {
        body: { text: source.text, filename: source.filename, format: format === "detect" ? undefined : format, name: name || undefined },
      }),
    onSuccess: (pv) => {
      setP(pv);
      setRename(pv.skill?.name ?? rename);
      setStep("preview");
    },
  });

  const save = useMutation({
    mutationFn: (pv: SkillImportPreview) =>
      api<SkillDetail>(wsPath(ws, skillPath(pv.skill!.name)), { method: "PUT", body: { text: pv.text, origin: pv.format, create: pv.exists !== "tenant", fork: pv.exists === "builtin" || undefined } }),
    onSuccess: (d) => {
      qc.setQueryData(qk(ws, "skills", d.name), d);
      void qc.invalidateQueries({ queryKey: qk(ws, "skills") });
      toast.success(`Imported ${d.name}`, { description: d.enabled ? "Reviews in this workspace can attach it now." : undefined });
      onClose();
      void navigate({ to: "/w/$ws/skills/$name", params: { ws, name: d.name } });
    },
    onError: (e) => toast.error("Couldn't save the skill", { description: e.message }),
  });

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    setFileError(null);
    if (f.size > MAX_BYTES) {
      setFile(null);
      setFileError(`${f.name} is larger than 256 KB.`);
      return;
    }
    setFile({ name: f.name, text: await f.text() });
  };

  const canNext = source.text.trim().length > 0 && !preview.isPending;
  const renameValid = NAME_RE.test(rename) && rename.length <= 64;
  const canSave = !!p?.skill && p.problems.length === 0 && !save.isPending && rename === p.skill.name;

  return (
    <>
      {step === "source" && <div className="border-b px-4 py-3">{tabs}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {step === "source" ? (
          <div className="space-y-4">
            {tab === "paste" ? (
                <Field>
                  <FieldLabel htmlFor={`${ids}-text`}>File contents</FieldLabel>
                  <Textarea
                    id={`${ids}-text`}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    spellCheck={false}
                    placeholder={"---\nname: my-skill\ndescription: What it checks and when it applies.\n---\n## What to look for\n…"}
                    className="max-h-80 min-h-48 font-mono text-xs md:text-xs"
                  />
                </Field>
            ) : (
              <FileDrop file={file} error={fileError} onFile={readFile} inputId={`${ids}-file`} />
            )}
            <Field className="sm:max-w-xs">
              <FieldLabel htmlFor={`${ids}-format`}>Read it as</FieldLabel>
              <Select value={format} onValueChange={(v) => setFormat(v as SkillOrigin | "detect")}>
                <SelectTrigger id={`${ids}-format`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="detect">
                    <WandSparkles /> Detect from the file
                  </SelectItem>
                  {FORMATS.map((f) => (
                    <SelectItem key={f} value={f}>
                      <FormatIcon format={f} /> {ORIGINS[f].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>Detection uses the file name and the frontmatter.</FieldDescription>
            </Field>
            {preview.error && (
              <Alert variant="destructive">
                <CircleAlert />
                <AlertTitle>Couldn't read the file</AlertTitle>
                <AlertDescription>{preview.error.message}</AlertDescription>
              </Alert>
            )}
          </div>
        ) : (
          p && (
            <PreviewStep
              p={p}
              sourceLabel={source.filename ?? "Pasted text"}
              rename={rename}
              setRename={setRename}
              renameId={`${ids}-name`}
              renameValid={renameValid}
              onRename={() => preview.mutate(rename)}
              renaming={preview.isPending}
              renameError={preview.error?.message}
            />
          )
        )}
      </div>

      <DialogFooter className="m-0 flex-row flex-wrap items-center justify-between gap-x-2 gap-y-3 sm:justify-between">
        <Stepper step={step} />
        <div className="ml-auto flex gap-2">
          {step === "source" ? (
            <>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => preview.mutate(undefined)} disabled={!canNext}>
                {preview.isPending && <Loader2 className="animate-spin" />}
                Next <ArrowRight data-icon="inline-end" />
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setStep("source")} disabled={save.isPending}>
                <ArrowLeft data-icon="inline-start" /> Back
              </Button>
              <Button onClick={() => p && save.mutate(p)} disabled={!canSave}>
                {save.isPending ? <Loader2 className="animate-spin" /> : <Save />}
                {p?.exists === "tenant" ? `Replace ${p.skill?.name}` : "Save skill"}
              </Button>
            </>
          )}
        </div>
      </DialogFooter>
    </>
  );
}

function FileDrop({ file, error, onFile, inputId }: { file: { name: string; text: string } | null; error: string | null; onFile: (f: File | undefined) => void; inputId: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          onFile(e.dataTransfer.files[0]);
        }}
        className={cn("flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-8 text-center", over && "border-primary bg-primary/5")}
      >
        <FileUp className="size-6 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          Drop a file here, or choose one. <span className="font-mono text-xs">.md</span>, <span className="font-mono text-xs">.mdc</span>, <span className="font-mono text-xs">AGENTS.md</span>,{" "}
          <span className="font-mono text-xs">CLAUDE.md</span> and <span className="font-mono text-xs">.cursorrules</span>, up to 256 KB.
        </p>
        <Button variant="outline" size="sm" onClick={() => ref.current?.click()}>
          <FileUp /> Choose a file
        </Button>
        <input
          ref={ref}
          id={inputId}
          type="file"
          accept=".md,.mdc,.markdown,.txt,.cursorrules,.windsurfrules,.clinerules,text/markdown,text/plain"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a file to import"
          onChange={(e) => {
            void onFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-sm text-destructive">
          <CircleAlert className="size-4" /> {error}
        </p>
      )}
      {file && (
        <div className="flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-mono text-sm">{file.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{(new Blob([file.text]).size / 1024).toFixed(1)} KB</span>
        </div>
      )}
    </div>
  );
}

function PreviewStep({
  p,
  sourceLabel,
  rename,
  setRename,
  renameId,
  renameValid,
  onRename,
  renaming,
  renameError,
}: {
  p: SkillImportPreview;
  sourceLabel: string;
  rename: string;
  setRename: (v: string) => void;
  renameId: string;
  renameValid: boolean;
  onRename: () => void;
  renaming: boolean;
  renameError?: string;
}) {
  const s = p.skill;
  const renamed = !!s && rename !== s.name;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="outline" className="gap-1">
          <FormatIcon format={p.format} /> {ORIGINS[p.format].label}
        </Badge>
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{sourceLabel}</span>
      </div>

      {p.problems.length > 0 && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Fix these before saving</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-0.5 pl-4">
              {p.problems.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <p className="mt-1">Edit the file and go back, or save it after fixing it in the editor.</p>
          </AlertDescription>
        </Alert>
      )}

      {s && p.exists === "tenant" && (
        <Alert>
          <TriangleAlert />
          <AlertTitle>Replaces your skill {s.name}</AlertTitle>
          <AlertDescription>Saving overwrites the {s.name} you already have. Rename it below to keep both.</AlertDescription>
        </Alert>
      )}
      {s && p.exists === "builtin" && (
        <Alert>
          <Info />
          <AlertTitle>Customises the built-in {s.name}</AlertTitle>
          <AlertDescription>This workspace uses your copy instead of the shipped one until you reset it. Rename it below to add it alongside.</AlertDescription>
        </Alert>
      )}

      {s && (
        <section className="space-y-3 rounded-xl border p-4" aria-labelledby={`${renameId}-h`}>
          <h3 id={`${renameId}-h`} className="text-sm font-medium">
            Frontmatter
          </h3>
          <Field data-invalid={(!renameValid && rename !== "") || undefined}>
            <FieldLabel htmlFor={renameId}>Name</FieldLabel>
            <div className="flex gap-2">
              <Input
                id={renameId}
                value={rename}
                onChange={(e) => setRename(e.target.value.trim())}
                className="font-mono"
                aria-invalid={!renameValid || undefined}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && renamed && renameValid) onRename();
                }}
              />
              <Button variant="outline" onClick={onRename} disabled={!renamed || !renameValid || renaming}>
                {renaming ? <Loader2 className="animate-spin" /> : <Pencil />} Rename
              </Button>
            </div>
            {!renameValid ? (
              <FieldError>Lower-case letters, digits and single hyphens, up to 64 characters.</FieldError>
            ) : renamed ? (
              <FieldDescription>Press Rename to check the new name before saving.</FieldDescription>
            ) : (
              renameError && <FieldError>{renameError}</FieldError>
            )}
          </Field>
          <dl className="space-y-2 text-sm">
            <Row k="Description">{s.description}</Row>
            <Row k="Kind">{s.kind === "language" ? "Language pack" : "Review"}</Row>
            <Row k="When">{DEFAULTS.find((d) => d.id === s.default)?.label}</Row>
            {(s.languages.length > 0 || s.paths.length > 0 || s.agents.length > 0) && (
              <Row k="Triggers">
                <Facets skill={s} />
              </Row>
            )}
          </dl>
        </section>
      )}

      {p.notes.length > 0 && (
        <Alert>
          <WandSparkles />
          <AlertTitle>How it was converted</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-0.5 pl-4">
              {p.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <Collapsible defaultOpen>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className="group -ml-2 text-muted-foreground">
            <ChevronDown className="transition-transform group-data-[state=closed]:-rotate-90" /> Body
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-1">
          <div className="max-h-72 overflow-y-auto rounded-lg border bg-background p-3">
            <SkillMarkdown body={bodyOf(p.text)} />
          </div>
        </CollapsibleContent>
      </Collapsible>

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-px size-3.5 shrink-0" /> Skills are text only. corev puts them in front of review agents as instructions and never runs anything in them.
      </p>
    </div>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[6.5rem_1fr]">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Stepper({ step }: { step: Step }) {
  const item = (n: number, label: string, active: boolean, done: boolean) => (
    <li className={cn("flex items-center gap-1.5", active ? "font-medium text-foreground" : "text-muted-foreground")} aria-current={active ? "step" : undefined}>
      <span
        className={cn(
          "flex size-5 items-center justify-center rounded-full border text-xs tabular-nums",
          active && "border-primary bg-primary text-primary-foreground",
          done && "border-transparent bg-muted text-foreground",
        )}
      >
        {done ? <Check className="size-3" /> : n}
      </span>
      {label}
    </li>
  );
  return (
    <ol className="flex items-center gap-1.5 text-xs" aria-label="Steps">
      {item(1, "Source", step === "source", step === "preview")}
      <li aria-hidden className="text-muted-foreground">
        ·
      </li>
      {item(2, "Check", step === "preview", false)}
    </ol>
  );
}
