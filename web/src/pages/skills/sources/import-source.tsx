// The import dialog's Git URL and Zip or folder tabs: read a repo, one SKILL.md URL, a zip or a folder,
// pick its skills, then open the install review. A repo can be followed (added as a source) or
// imported once. Built from the mockup's skill-import-dialog.tsx (GitSource, UploadSource, Preview).
import { type ImportOffer, type ImportPreview, sourceName, type SourceView, urlHost } from "@shared/skill-sources";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCheck,
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  Download,
  FileArchive,
  FileUp,
  Folder,
  FolderUp,
  GitBranch,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { BrandIcon } from "@/components/brand-icon";
import { Code } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { api, qk, wsPath } from "@/lib/client";
import { CloneNote, type GitAuth, GitSignIn, SecretNote } from "./add-source";
import { shortPin, useAccounts, useSourcePolicy, useSources } from "./api";
import { GitHostIcon, urlProblem } from "./marks";
import type { ReviewRequest } from "./review";

const ZIP_MAX = 16 * 1024 * 1024;
const FOLDER_FILES_MAX = 2000;
/** The server's limit for one file of a skill (SKILL_LIMITS.fileBytes). */
const FILE_MAX = 256 * 1024;

/** One SKILL.md by URL (a raw file or a GitHub file page), rather than a repo. */
const isFileUrl = (url: string) => /\.md$/i.test(url.trim()) || /github\.com\/[^/]+\/[^/]+\/blob\//.test(url);

type Step = "source" | "preview";
/** Where reading stands. Changing the URL or the upload goes back to idle. */
type Read = { s: "idle" } | { s: "reading" } | { s: "done"; preview: ImportPreview; input: Record<string, unknown>; isRepo: boolean } | { s: "error"; message: string };

export function SourceImport({ ws, kind, tabs, onCancel, onReview, stepper }: { ws: string; kind: "git" | "zip"; tabs: ReactNode; onCancel: () => void; onReview: (r: ReviewRequest) => void; stepper: (step: Step) => ReactNode }) {
  const qc = useQueryClient();
  const pol = useSourcePolicy(ws);
  const accounts = useAccounts(ws, kind === "git");
  const sources = useSources(ws);
  const [step, setStep] = useState<Step>("source");
  const [read, setRead] = useState<Read>({ s: "idle" });
  const [picked, setPicked] = useState<string[]>([]);
  // Git
  const [url, setUrl] = useState("");
  const [ref, setRef] = useState("");
  const [auth, setAuth] = useState<GitAuth>("none");
  const [account, setAccount] = useState("");
  const [secret, setSecret] = useState("");
  const [follow, setFollow] = useState<"follow" | "once">("follow");
  // Zip or folder
  const [upload, setUpload] = useState<{ name: string; detail: string } | null>(null);

  const accountList = accounts.data?.accounts ?? [];
  const fits = accountList.filter((a) => a.host.split(":")[0] === urlHost(url));
  const pickedAccount = account || fits[0]?.id || "";
  const problem = kind === "git" ? urlProblem(url, "git") : null;
  const marketplaceOnly = pol.policy === "marketplace";

  const reset = () => {
    setRead({ s: "idle" });
    setPicked([]);
  };

  const preview = async (input: Record<string, unknown>, isRepo: boolean) => {
    setRead({ s: "reading" });
    try {
      const p = await api<ImportPreview>(wsPath(ws, "/skill-imports/preview"), { body: input });
      setRead({ s: "done", preview: p, input, isRepo });
      setPicked(p.skills.filter((x) => x.exists !== "builtin" && x.exists !== "same").map((x) => x.name));
    } catch (e) {
      setRead({ s: "error", message: (e as Error).message });
    }
  };

  const scan = () => {
    const u = url.trim();
    if (isFileUrl(u)) return void preview({ kind: "url", url: u }, false);
    void preview({ kind: "git", url: u, ref: ref.trim() || null, auth, auth_user: auth === "account" ? pickedAccount : null, secret: auth === "token" ? secret : null }, true);
  };

  const readZip = async (f: File) => {
    if (f.size > ZIP_MAX) return setRead({ s: "error", message: `${f.name} is larger than 16 MB.` });
    setUpload({ name: f.name, detail: kb(f.size) });
    const bytes = new Uint8Array(await f.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    void preview({ kind: "zip", data: btoa(bin), label: f.name }, false);
  };
  const readFolder = async (files: { path: string; file: File }[], name: string) => {
    if (files.length > FOLDER_FILES_MAX) return setRead({ s: "error", message: `The folder has more than ${FOLDER_FILES_MAX} files.` });
    // Files that can't be taken in are named without their text, so the preview can say so.
    const out: ({ path: string; text: string } | { path: string; left: "large" | "binary" })[] = [];
    let total = 0;
    let texts = 0;
    for (const { path, file } of files) {
      if (/(^|\/)\.git\//.test(path)) continue;
      const text = file.size > FILE_MAX ? null : await file.text();
      if (text === null || text.includes("\u0000")) {
        out.push({ path, left: text === null ? "large" : "binary" });
        continue;
      }
      out.push({ path, text });
      total += file.size;
      texts++;
    }
    setUpload({ name, detail: `${texts} text ${texts === 1 ? "file" : "files"} · ${kb(total)}` });
    void preview({ kind: "folder", files: out, label: name }, false);
  };
  const pickFiles = (list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    reset();
    if (/\.zip$/i.test(f.name)) void readZip(f);
    else setRead({ s: "error", message: "Choose a .zip, or a folder. To import one .md file, use Upload a file." });
  };
  const pickFolder = (list: FileList | null) => {
    if (!list?.length) return;
    reset();
    const files = [...list].map((file) => ({ path: file.webkitRelativePath.split("/").slice(1).join("/") || file.name, file }));
    void readFolder(files, list[0]!.webkitRelativePath.split("/")[0] || "folder");
  };
  const drop = async (e: React.DragEvent) => {
    const entry = e.dataTransfer.items[0]?.webkitGetAsEntry?.();
    if (entry?.isDirectory) {
      reset();
      void readFolder(await walk(entry as FileSystemDirectoryEntry), entry.name);
    } else pickFiles(e.dataTransfer.files);
  };

  const newName = sourceName(url, "git", sources.data?.sources.map((s) => s.name));
  // Follow: add the repo as a source, then review the picked skills from it.
  const addSource = useMutation({
    mutationFn: () =>
      api<{ source: SourceView }>(wsPath(ws, "/skill-sources"), {
        body: { name: newName, type: "git", url: url.trim(), ref: ref.trim() || null, auth, auth_user: auth === "account" ? pickedAccount : null, secret: auth === "token" ? secret : null },
      }),
    onSuccess: ({ source }) => {
      void qc.invalidateQueries({ queryKey: qk(ws, "skill-sources") });
      onReview({ kind: "source", sourceId: source.id, source, names });
    },
  });

  const done = read.s === "done" ? read : null;
  const following = !!done?.isRepo && follow === "follow";
  // A followed repo's skills are named source/skill, so they clash with no built-in or skill of yours.
  const skills = (done?.preview.skills ?? []).map((x) => (following ? { ...x, exists: "no" as const } : x));
  const valid = skills.filter((x) => x.exists !== "builtin");
  const plan = valid.filter((x) => picked.includes(x.name));
  const names = plan.map((x) => x.name);
  const prefix = following ? `${newName}/` : "";

  const importAndReview = () => {
    if (!done) return;
    if (following) return addSource.mutate();
    onReview({
      kind: "import",
      input: done.input,
      label: done.preview.label,
      names,
      pin: done.preview.pin,
      replace: plan.filter((x) => x.exists === "tenant").map((x) => x.name),
    });
  };

  const sourceIcon = kind === "git" ? <GitHostIcon url={url} tone="mono" className="mt-px size-3.5" /> : <FileArchive className="mt-px size-3.5 shrink-0" />;
  const sourceLabel = done ? `${done.preview.label} · ${shortPin(done.preview.pin)}${done.isRepo ? (following ? " · following" : " · once") : ""}` : "";

  return (
    <>
      {step === "source" && <div className="border-b px-4 py-3">{tabs}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {marketplaceOnly ? (
          <Alert>
            <Ban />
            <AlertTitle>Imports are off</AlertTitle>
            <AlertDescription>skills.sources allows the marketplace only. An admin can change it under Marketplace → Sources.</AlertDescription>
          </Alert>
        ) : step === "preview" && done ? (
          <PlannedList plan={plan} prefix={prefix} label={sourceLabel} icon={sourceIcon} />
        ) : (
          <div className="space-y-5">
            {kind === "git" ? (
              <FieldGroup className="gap-4">
                <Field data-invalid={!!problem || undefined}>
                  <FieldLabel htmlFor="imp-git-url">Repository or SKILL.md URL</FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <GitHostIcon url={url} />
                    </InputGroupAddon>
                    <InputGroupInput
                      id="imp-git-url"
                      value={url}
                      aria-invalid={!!problem}
                      onChange={(e) => {
                        setUrl(e.target.value);
                        reset();
                      }}
                      placeholder="https://github.com/acme/review-skills"
                      className="font-mono text-xs md:text-xs"
                    />
                  </InputGroup>
                  {problem && <FieldError>{problem}</FieldError>}
                </Field>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <Field className="sm:w-48">
                    <FieldLabel htmlFor="imp-git-ref">Branch, tag or commit</FieldLabel>
                    <InputGroup>
                      <InputGroupAddon>
                        <GitBranch />
                      </InputGroupAddon>
                      <InputGroupInput id="imp-git-ref" value={ref} placeholder="default branch" disabled={isFileUrl(url)} onChange={(e) => (setRef(e.target.value), reset())} className="font-mono text-xs md:text-xs" />
                    </InputGroup>
                  </Field>
                  <Button
                    variant="secondary"
                    onClick={scan}
                    disabled={!url.trim() || !!problem || read.s === "reading" || (auth === "token" && !secret) || (auth === "account" && !pickedAccount && !isFileUrl(url))}
                  >
                    {read.s === "reading" ? <Spinner /> : <Search />} Scan
                  </Button>
                </div>
                <FieldDescription className="text-xs">
                  Finds <Code>skills/*/SKILL.md</Code>, <Code>.claude/skills</Code>, <Code>.corev/skills</Code>, a root <Code>SKILL.md</Code>, <Code>.claude-plugin/marketplace.json</Code> and an <Code>index.json</Code> like corev-skills has. A raw URL to one SKILL.md works too.
                </FieldDescription>
                {!isFileUrl(url) && (
                  <GitSignIn
                    idPrefix="imp"
                    auth={auth}
                    setAuth={(a) => {
                      setAuth(a);
                      setSecret("");
                      reset();
                    }}
                    accounts={{ list: accountList, fits, loading: accounts.isLoading, ws }}
                    account={pickedAccount}
                    setAccount={(v) => (setAccount(v), reset())}
                    secret={secret}
                    setSecret={(v) => (setSecret(v), reset())}
                    deployKey={null}
                  />
                )}
                <SecretNote host={urlHost(url) || "the repo's host"} show={auth === "token"} enterprise={pol.enterprise} />
                <CloneNote />
              </FieldGroup>
            ) : (
              <UploadZone reading={read.s === "reading"} upload={upload} onFiles={pickFiles} onFolder={pickFolder} onDrop={(e) => void drop(e)} />
            )}

            {read.s === "error" && (
              <Alert variant="destructive">
                <CircleAlert />
                <AlertTitle>Couldn't read it</AlertTitle>
                <AlertDescription>{read.message}</AlertDescription>
              </Alert>
            )}

            {done && (
              <FieldSet>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FieldLegend variant="label" className="mb-0">
                    Found {done.preview.skills.length} {done.preview.skills.length === 1 ? "skill" : "skills"}
                    <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">{shortPin(done.preview.pin)}</span>
                  </FieldLegend>
                  {valid.length > 1 && (
                    <Button variant="link" size="xs" className="h-auto px-0" onClick={() => setPicked(plan.length === valid.length ? [] : valid.map((f) => f.name))}>
                      {plan.length === valid.length ? <X /> : <CheckCheck />}
                      {plan.length === valid.length ? "Clear" : "Select all"}
                    </Button>
                  )}
                </div>
                <div className="space-y-2">
                  {skills.map((f) => (
                    <FoundRow key={f.name} f={f} prefix={prefix} checked={picked.includes(f.name)} onChange={(v) => setPicked((p) => (v ? [...p, f.name] : p.filter((x) => x !== f.name)))} />
                  ))}
                </div>
                {done.preview.errors.length > 0 && (
                  <Alert>
                    <CircleAlert />
                    <AlertTitle>{done.preview.errors.length === 1 ? "One thing was left out" : `${done.preview.errors.length} things were left out`}</AlertTitle>
                    <AlertDescription>
                      <ul className="list-disc pl-4">
                        {done.preview.errors.slice(0, 5).map((e) => (
                          <li key={e}>{e}</li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </Alert>
                )}
                <FieldDescription className="text-xs">
                  Pinned to <Code>{shortPin(done.preview.pin)}</Code>. Each skill is copied into corev; reviews never fetch from {kind === "git" ? "the repo" : "the upload"}.
                </FieldDescription>
              </FieldSet>
            )}

            {done?.isRepo && (
              <FieldSet>
                <FieldLegend variant="label">After this import</FieldLegend>
                <RadioGroup value={follow} onValueChange={(v) => setFollow(v as "follow" | "once")} className="gap-2">
                  <FieldLabel htmlFor="imp-follow">
                    <Field orientation="horizontal">
                      <RadioGroupItem value="follow" id="imp-follow" />
                      <FieldContent>
                        <FieldTitle>
                          <RefreshCw className="size-4 text-muted-foreground" /> Keep following for updates
                        </FieldTitle>
                        <FieldDescription className="text-xs">
                          Adds the repo under Marketplace → Sources. corev checks {ref.trim() ? <span className="font-mono">{ref.trim()}</span> : "the default branch"} daily and shows updates with a diff. Nothing updates by itself.
                        </FieldDescription>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                  <FieldLabel htmlFor="imp-once">
                    <Field orientation="horizontal">
                      <RadioGroupItem value="once" id="imp-once" />
                      <FieldContent>
                        <FieldTitle>
                          <Download className="size-4 text-muted-foreground" /> Import once
                        </FieldTitle>
                        <FieldDescription className="text-xs">Copies these skills and forgets the repo. No updates.</FieldDescription>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                </RadioGroup>
              </FieldSet>
            )}
          </div>
        )}
      </div>

      <DialogFooter className="m-0 flex-row flex-wrap items-center justify-between gap-x-2 gap-y-3 sm:justify-between">
        {stepper(step)}
        <div className="ml-auto flex gap-2">
          {step === "source" ? (
            <>
              <Button variant="outline" onClick={onCancel}>
                Cancel
              </Button>
              <Button onClick={() => setStep("preview")} disabled={!plan.length || marketplaceOnly}>
                Next <ArrowRight data-icon="inline-end" />
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setStep("source")} disabled={addSource.isPending}>
                <ArrowLeft data-icon="inline-start" /> Back
              </Button>
              <Button onClick={importAndReview} disabled={!plan.length || addSource.isPending}>
                {addSource.isPending ? <Spinner /> : <ShieldCheck data-icon="inline-start" />} Import and review
              </Button>
            </>
          )}
        </div>
      </DialogFooter>
      {addSource.error && (
        <p className="px-4 pb-3 text-sm text-destructive" role="alert">
          Couldn't add the source: {addSource.error.message}
        </p>
      )}
    </>
  );
}

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Every file under a dropped folder, by its path inside it. */
async function walk(dir: FileSystemDirectoryEntry, prefix = ""): Promise<{ path: string; file: File }[]> {
  const entries: FileSystemEntry[] = [];
  const reader = dir.createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    entries.push(...batch);
    if (entries.length > FOLDER_FILES_MAX) break;
  }
  const out: { path: string; file: File }[] = [];
  for (const e of entries) {
    const path = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory) {
      if (e.name === ".git" || e.name === "node_modules") continue;
      out.push(...(await walk(e as FileSystemDirectoryEntry, path)));
    } else out.push({ path, file: await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej)) });
    if (out.length > FOLDER_FILES_MAX) break;
  }
  return out;
}

function UploadZone({
  reading,
  upload,
  onFiles,
  onFolder,
  onDrop,
}: {
  reading: boolean;
  upload: { name: string; detail: string } | null;
  onFiles: (l: FileList | null) => void;
  onFolder: (l: FileList | null) => void;
  onDrop: (e: React.DragEvent) => void;
}) {
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  // webkitdirectory isn't in React's input props, so set it on the element.
  useEffect(() => {
    folderRef.current?.setAttribute("webkitdirectory", "");
  }, []);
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
          onDrop(e);
        }}
        className={cn("flex flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition-colors", over ? "border-primary bg-primary/5" : "border-border")}
      >
        <span className="flex size-10 items-center justify-center rounded-full bg-muted">
          <Upload className="size-5 text-muted-foreground" />
        </span>
        <p className="font-medium">Drop a .zip or a folder</p>
        <p className="text-xs text-muted-foreground">Up to 16 MB. Every folder with a SKILL.md becomes a skill. Links and paths outside the zip are refused.</p>
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          <Button variant="outline" size="sm" onClick={() => filesRef.current?.click()} disabled={reading}>
            <FileUp /> Choose a zip
          </Button>
          <Button variant="outline" size="sm" onClick={() => folderRef.current?.click()} disabled={reading}>
            <FolderUp /> Choose folder
          </Button>
        </div>
        <input
          ref={filesRef}
          type="file"
          accept=".zip,application/zip"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a zip to import"
          onChange={(e) => {
            onFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={folderRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a folder to import"
          onChange={(e) => {
            onFolder(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      {upload && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" aria-live="polite">
          {reading ? <Spinner /> : <FileArchive className="size-4 text-muted-foreground" />}
          <span className="min-w-0 truncate font-mono font-medium">{upload.name}</span>
          <span className="text-xs text-muted-foreground">{upload.detail}</span>
        </p>
      )}
    </div>
  );
}

function FoundRow({ f, prefix, checked, onChange }: { f: ImportOffer; prefix: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = `imp-found-${f.name}`;
  const refused = f.exists === "builtin";
  const flagged = f.findings.filter((x) => x.level !== "info").length;
  return (
    <FieldLabel htmlFor={id}>
      <Field orientation="horizontal" data-disabled={refused || undefined}>
        <Checkbox id={id} disabled={refused} checked={!refused && checked} onCheckedChange={(v) => onChange(v === true)} />
        <FieldContent className="min-w-0">
          <FieldTitle className="flex-wrap">
            <span className="font-mono break-all">{prefix + f.name}</span>
            {f.exists === "tenant" && (
              <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
                <CircleArrowUp /> replaces yours
              </Badge>
            )}
            {f.exists === "same" && (
              <Badge variant="secondary">
                <CircleCheck /> already imported
              </Badge>
            )}
            {refused && (
              <Badge variant="destructive">
                <Ban /> a built-in has this name
              </Badge>
            )}
            {flagged > 0 && (
              <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
                <CircleAlert /> {flagged} to check
              </Badge>
            )}
          </FieldTitle>
          <span className="flex min-w-0 items-start gap-1.5 font-mono text-xs text-muted-foreground">
            {f.path.startsWith(".claude/") ? <BrandIcon brand="claude" tone="mono" className="mt-px size-3.5" title="Claude Code skills folder" /> : <Folder className="mt-px size-3.5 shrink-0" />}
            <span className="min-w-0 break-all">{f.path ? `${f.path}/SKILL.md` : "SKILL.md"}</span>
          </span>
          {f.description && <FieldDescription className="line-clamp-2 text-xs">{f.description}</FieldDescription>}
        </FieldContent>
      </Field>
    </FieldLabel>
  );
}

function PlannedList({ plan, prefix, label, icon }: { plan: ImportOffer[]; prefix: string; label: string; icon: ReactNode }) {
  return (
    <div className="space-y-4">
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        {icon}
        <span className="min-w-0 font-mono break-all">{label}</span>
      </p>
      <ul className="divide-y rounded-lg border">
        {plan.map((f) => (
          <li key={f.name} className="space-y-1 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-medium break-all">{prefix + f.name}</span>
              {f.exists === "tenant" && <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">replaces yours</Badge>}
            </div>
            {f.description && <p className="line-clamp-2 text-xs text-muted-foreground">{f.description}</p>}
          </li>
        ))}
      </ul>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-px size-3.5 shrink-0" />
        Next, the install review checks {plan.length === 1 ? "it" : "each one"}. Nothing is saved until you choose there.
      </p>
    </div>
  );
}
