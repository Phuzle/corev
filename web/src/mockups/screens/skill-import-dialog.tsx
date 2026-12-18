import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  CircleArrowUp,
  CircleCheck,
  CircleExclamationPoint,
  CircleMinus,
  CirclePlus,
  ClipboardPaste,
  Download,
  FileArchive,
  FileCode,
  FileText,
  FileUp,
  Folder,
  FolderUp,
  GitBranch,
  Info,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  WandSparkles,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agents, convertSample, type ConvertSourceId, convertSources, importGit, importPaste, importSkillDocs, importUpload, registrySkills } from "../data";
import { Code } from "../kit";
import { InstallReviewDialog } from "./skill-install-review";
import { LanguageIcon } from "./skill-market";
import { CloneNote, GitHostIcon, type GitAuth, GitSignIn, SecretNote, urlHost, urlProblem } from "./skill-sources";

export type ImportTab = "git" | "upload" | "paste" | "convert";
type Step = "source" | "preview";

const tabMeta: { id: ImportTab; label: string; short: string; icon: ReactNode }[] = [
  { id: "git", label: "Git URL", short: "Git", icon: <GitBranch /> },
  { id: "upload", label: "Zip or folder", short: "Upload", icon: <Upload /> },
  { id: "paste", label: "Paste SKILL.md", short: "Paste", icon: <ClipboardPaste /> },
  { id: "convert", label: "Convert rules", short: "Convert", icon: <WandSparkles /> },
];

/** The tool each convertible rules file comes from. AGENTS.md belongs to no one product: lucide FileText. */
const convertBrands: Record<ConvertSourceId, BrandId | undefined> = {
  cursor: "cursor",
  windsurf: "windsurf",
  cline: "cline",
  copilot: "githubcopilot",
  claude: "claude",
  agents: undefined,
};

function ConvertSourceIcon({ source, tone, className }: { source: ConvertSourceId; tone?: "color" | "mono"; className?: string }) {
  return <BrandIcon brand={convertBrands[source]} tone={tone} fallback={FileText} className={className} />;
}

// ───────────── SKILL.md parsing ─────────────

interface Parsed {
  hasFrontmatter: boolean;
  name: string;
  description: string;
  languages: string[];
  paths: string[];
  agents: string[];
  body: string;
}

const list = (v = "") =>
  v
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map((s) => s.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);

function parseSkillMd(text: string): Parsed {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/);
  if (!m) return { hasFrontmatter: false, name: "", description: "", languages: [], paths: [], agents: [], body: text };
  const f: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (kv) f[kv[1]] = kv[2].trim();
  }
  return {
    hasFrontmatter: true,
    name: f.name ?? "",
    description: f.description ?? "",
    languages: list(f.languages),
    paths: list(f.paths ?? f.globs),
    agents: list(f.agents),
    body: m[2].replace(/^\s+/, ""),
  };
}

function validate(p: Parsed) {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!p.hasFrontmatter) errors.push("No frontmatter. Start the file with a block between --- lines.");
  else {
    if (!p.name) errors.push("Missing name.");
    else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.name)) errors.push("Name must be lowercase letters, digits and dashes.");
    if (!p.description) errors.push("Missing description. Agents read it to decide when to load the skill.");
    if (p.languages.length === 0) warnings.push("No languages, so it can attach to any file.");
    if (p.paths.length === 0) warnings.push("No paths, so agents decide from the description alone.");
  }
  if (!p.body.trim()) errors.push("The body is empty.");
  return { errors, warnings };
}

/** A dropped or chosen .md file is one skill, not a bundle. */
const isSingleMd = (name: string | null) => !!name && /\.md$/i.test(name);

function sourceFromName(name?: string): ConvertSourceId {
  const n = (name ?? "").toLowerCase();
  if (n.endsWith("agents.md")) return "agents";
  if (n.endsWith("claude.md")) return "claude";
  if (n.includes("copilot")) return "copilot";
  if (n.includes("windsurf")) return "windsurf";
  if (n.includes("cline")) return "cline";
  return "cursor";
}

// ───────────── markdown ─────────────

const md: Components = {
  h1: ({ children }) => <h1 className="mb-2 font-heading text-lg font-semibold tracking-tight">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-4 mb-1.5 font-heading text-sm font-semibold">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-3 mb-1 text-sm font-semibold">{children}</h3>,
  p: ({ children }) => <p className="my-2 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-muted-foreground">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-muted-foreground">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  a: ({ children, href }) => (
    <a href={href} className="underline underline-offset-4">
      {children}
    </a>
  ),
  code: ({ children, className }) => <code className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]", className)}>{children}</code>,
  pre: ({ children }) => <pre className="my-3 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs [&>code]:bg-transparent [&>code]:p-0">{children}</pre>,
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b bg-muted/50 px-3 py-1.5 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b px-3 py-1.5 align-top">{children}</td>,
};

function Rendered({ body }: { body: string }) {
  return (
    <div className="max-h-72 overflow-y-auto rounded-lg border bg-background p-3 text-sm break-words">
      <Markdown remarkPlugins={[remarkGfm]} components={md}>
        {body}
      </Markdown>
    </div>
  );
}

// ───────────── dialog ─────────────

interface Planned extends Parsed {
  /** "new", or an update label such as "update 1.2.0 → 1.3.0". */
  status: string;
  files: string;
}

export function SkillImportDialog({
  open,
  onOpenChange,
  initialTab = "git",
  initialStep = "source",
  droppedName,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialTab?: ImportTab;
  /** Jump straight to the preview step (used after a drop). */
  initialStep?: "source" | "preview";
  /** Name of a dropped file or folder, shown in the upload tab. */
  droppedName?: string;
}) {
  const [review, setReview] = useState<{ open: boolean; name?: string }>({ open: false });
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl">
          {/* Lives inside the content, so it remounts (and resets) on every open. */}
          <ImportBody
            initialTab={initialTab}
            initialStep={initialStep}
            droppedName={droppedName}
            onCancel={() => onOpenChange(false)}
            onImport={(name) => {
              onOpenChange(false);
              setReview({ open: true, name });
            }}
          />
        </DialogContent>
      </Dialog>
      <InstallReviewDialog open={review.open} onOpenChange={(v) => setReview((r) => ({ ...r, open: v }))} skillName={review.name} />
    </>
  );
}

function ImportBody({
  initialTab,
  initialStep,
  droppedName,
  onCancel,
  onImport,
}: {
  initialTab: ImportTab;
  initialStep: Step;
  droppedName?: string;
  onCancel: () => void;
  onImport: (reviewName: string) => void;
}) {
  const preview0 = initialStep === "preview";
  const [tab, setTab] = useState<ImportTab>(initialTab);
  const [step, setStep] = useState<Step>(initialStep);

  // Git
  const [url, setUrl] = useState(importGit.url);
  const [ref, setRef] = useState(importGit.ref);
  const [scan, setScan] = useState<"idle" | "scanning" | "done">(preview0 && initialTab === "git" ? "done" : "idle");
  const [picked, setPicked] = useState<string[]>(() => importGit.found.filter((f) => f.valid).map((f) => f.path));
  const [gitAuth, setGitAuth] = useState<GitAuth>("none");
  const [account, setAccount] = useState("gh-acme");
  const [secret, setSecret] = useState("");
  // Keep following adds the repo as a source that's checked daily; import once copies these files and stops.
  const [follow, setFollow] = useState<"follow" | "once">("follow");

  // Upload
  const [fileName, setFileName] = useState<string | null>(initialTab === "upload" ? (droppedName ?? (preview0 ? importUpload.fileName : null)) : null);

  // Paste
  const [pasted, setPasted] = useState(importPaste);

  // Convert
  const convertDropped = initialTab === "convert" ? droppedName : undefined;
  const [source, setSource] = useState<ConvertSourceId>(convertDropped ? sourceFromName(convertDropped) : convertSample.source);
  const [rulesName, setRulesName] = useState(convertDropped ?? convertSample.fileName);
  const [rules, setRules] = useState(convertSample.input);
  const [fm, setFm] = useState(convertSample.inferred);

  const parsedPaste = parseSkillMd(pasted);
  const pasteCheck = validate(parsedPaste);

  const changeUrl = (v: string) => {
    setUrl(v);
    setScan("idle");
  };
  const runScan = () => {
    setScan("scanning");
    setTimeout(() => setScan("done"), 900);
  };

  const canNext = {
    git: scan === "done" && picked.length > 0 && !urlProblem(url, "git"),
    upload: fileName !== null,
    paste: pasteCheck.errors.length === 0,
    convert: rules.trim().length > 0,
  }[tab];

  const planned = plan(tab, { picked, pasted: parsedPaste, single: isSingleMd(fileName) });
  const convertBody = `# ${fm.name || "untitled"}\n\n${parseSkillMd(rules).body}`;
  const canImport = tab === "convert" ? fm.name.trim() !== "" && fm.description.trim() !== "" : planned.length > 0;

  const doImport = () => {
    const names = tab === "convert" ? [fm.name] : planned.map((p) => p.name);
    const unverified = names.find((n) => !registrySkills.some((r) => r.name === n && r.verified));
    if (tab === "git" && follow === "follow") toast.info(`Following ${url.replace(/^https?:\/\/(www\.)?[^/]+\//, "")}`, { description: "Added under Marketplace → Sources. corev checks it daily and tells you about updates." });
    if (names.length > 1) toast.success(`Imported ${names.length} skills`, { description: "Each is saved off until you turn it on." });
    onImport(unverified ?? names[0]);
  };

  const sourceLabel = {
    git: `${url.replace(/^https?:\/\/(www\.)?/, "")} @ ${ref} · commit ${importGit.commit}${follow === "follow" ? " · following" : " · once"}`,
    upload: `${fileName ?? importUpload.fileName} · ${importUpload.sha256}`,
    paste: "pasted text",
    convert: rulesName,
  }[tab];
  const sourceIcon = {
    git: <GitHostIcon url={url} tone="mono" className="mt-px size-3.5" />,
    upload: <FileArchive className="mt-px size-3.5 shrink-0" />,
    paste: <ClipboardPaste className="mt-px size-3.5 shrink-0" />,
    convert: <ConvertSourceIcon source={source} tone="mono" className="mt-px size-3.5" />,
  }[tab];

  return (
    <>
      <DialogHeader className="border-b p-4 pr-12">
        <DialogTitle>Import skills</DialogTitle>
        <DialogDescription>From git, a file, a paste or another tool's rules. Nothing is saved until you review it.</DialogDescription>
      </DialogHeader>

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as ImportTab);
          setStep("source");
        }}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="border-b px-4 py-3">
          <TabsList className="w-full">
            {tabMeta.map((t) => (
              <TabsTrigger key={t.id} value={t.id} className="px-1.5">
                {t.icon}
                <span className="sm:hidden">{t.short}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <TabsContent value="git">
            {step === "source" ? (
              <GitSource
                url={url}
                setUrl={changeUrl}
                gitRef={ref}
                setRef={setRef}
                scan={scan}
                onScan={runScan}
                picked={picked}
                setPicked={setPicked}
                signIn={
                  <GitSignIn
                    idPrefix="imp"
                    auth={gitAuth}
                    setAuth={(a) => {
                      setGitAuth(a);
                      setSecret("");
                      setScan("idle");
                    }}
                    account={account}
                    setAccount={setAccount}
                    secret={secret}
                    setSecret={setSecret}
                  />
                }
                hasSecret={gitAuth === "token" || gitAuth === "deploy-key"}
                follow={follow}
                setFollow={setFollow}
              />
            ) : (
              <Preview planned={planned} sourceLabel={sourceLabel} sourceIcon={sourceIcon} />
            )}
          </TabsContent>
          <TabsContent value="upload">
            {step === "source" ? <UploadSource fileName={fileName} setFileName={setFileName} /> : <Preview planned={planned} sourceLabel={sourceLabel} sourceIcon={sourceIcon} />}
          </TabsContent>
          <TabsContent value="paste">
            {step === "source" ? (
              <PasteSource text={pasted} setText={setPasted} parsed={parsedPaste} check={pasteCheck} />
            ) : (
              <Preview planned={planned} sourceLabel={sourceLabel} sourceIcon={sourceIcon} />
            )}
          </TabsContent>
          <TabsContent value="convert">
            {step === "source" ? (
              <ConvertSource source={source} setSource={setSource} fileName={rulesName} setFileName={setRulesName} text={rules} setText={setRules} />
            ) : (
              <ConvertPreview fm={fm} setFm={setFm} body={convertBody} sourceLabel={sourceLabel} sourceIcon={sourceIcon} />
            )}
          </TabsContent>
        </div>
      </Tabs>

      <DialogFooter className="m-0 flex-row flex-wrap items-center justify-between gap-x-2 gap-y-3 sm:justify-between">
        <Stepper step={step} />
        <div className="ml-auto flex gap-2">
          {step === "source" ? (
            <>
              <Button variant="outline" onClick={onCancel}>
                Cancel
              </Button>
              <Button onClick={() => setStep("preview")} disabled={!canNext}>
                Next <ArrowRight data-icon="inline-end" />
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setStep("source")}>
                <ArrowLeft data-icon="inline-start" /> Back
              </Button>
              <Button onClick={doImport} disabled={!canImport}>
                <ShieldCheck data-icon="inline-start" /> Import and review
              </Button>
            </>
          )}
        </div>
      </DialogFooter>
    </>
  );
}

function Stepper({ step }: { step: Step }) {
  const item = (n: number, label: string, active: boolean, done: boolean) => (
    <li className={cn("flex items-center gap-1.5", active ? "font-medium text-foreground" : "text-muted-foreground")} aria-current={active ? "step" : undefined}>
      <span
        className={cn(
          "flex size-5 items-center justify-center rounded-full border text-[10px] tabular-nums",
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
      {item(2, "Preview", step === "preview", false)}
    </ol>
  );
}

/** What each tab would create. */
function plan(tab: ImportTab, { picked, pasted, single }: { picked: string[]; pasted: Parsed; single: boolean }): Planned[] {
  if (tab === "git") {
    return importGit.found
      .filter((f) => f.valid && picked.includes(f.path))
      .map((f) => ({ ...docFor(f.name, f.description), status: f.exists ?? "new", files: `${f.files} ${f.files === 1 ? "file" : "files"} · ${f.size}` }));
  }
  if (tab === "upload") {
    if (single) return [{ ...docFor("copy-style"), status: "new", files: "1 file" }];
    return [
      { ...docFor("payments-retries"), status: "new", files: "3 files · 1 script kept as reference" },
      { ...docFor("copy-style"), status: "new", files: "1 file" },
    ];
  }
  if (tab === "paste") return [{ ...pasted, status: "new", files: "1 file" }];
  return [];
}

function docFor(name: string, fallbackDescription = ""): Parsed {
  const raw = importSkillDocs[name];
  if (raw) return parseSkillMd(raw);
  return { hasFrontmatter: true, name, description: fallbackDescription, languages: [], paths: [], agents: [], body: `# ${name}\n\n${fallbackDescription}` };
}

// ───────────── sources ─────────────

function GitSource({
  url,
  setUrl,
  gitRef,
  setRef,
  scan,
  onScan,
  picked,
  setPicked,
  signIn,
  hasSecret,
  follow,
  setFollow,
}: {
  url: string;
  setUrl: (v: string) => void;
  gitRef: string;
  setRef: (v: string) => void;
  scan: "idle" | "scanning" | "done";
  onScan: () => void;
  picked: string[];
  setPicked: (fn: (p: string[]) => string[]) => void;
  signIn: ReactNode;
  hasSecret: boolean;
  follow: "follow" | "once";
  setFollow: (v: "follow" | "once") => void;
}) {
  const valid = importGit.found.filter((f) => f.valid);
  const problem = urlProblem(url, "git");
  return (
    <div className="space-y-5">
      <FieldGroup className="gap-4">
        <Field data-invalid={!!problem || undefined}>
          <FieldLabel htmlFor="imp-git-url">Repository or SKILL.md URL</FieldLabel>
          <InputGroup>
            <InputGroupAddon>
              <GitHostIcon url={url} />
            </InputGroupAddon>
            <InputGroupInput id="imp-git-url" value={url} aria-invalid={!!problem} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/acme/review-skills" className="font-mono text-xs" />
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
              <InputGroupInput id="imp-git-ref" value={gitRef} onChange={(e) => setRef(e.target.value)} className="font-mono text-xs" />
            </InputGroup>
          </Field>
          <Button variant="secondary" onClick={onScan} disabled={!url.trim() || !!problem || scan === "scanning"}>
            {scan === "scanning" ? <Spinner /> : <Search />} Scan
          </Button>
        </div>
        <FieldDescription className="text-xs">
          Finds <Code>skills/*/SKILL.md</Code>, <Code>.claude/skills</Code>, <Code>.corev/skills</Code>, a root <Code>SKILL.md</Code> and <Code>.claude-plugin/marketplace.json</Code>. A raw URL to one
          SKILL.md works too.
        </FieldDescription>
        {signIn}
        <SecretNote host={urlHost(url) || "the repo's host"} show={hasSecret} />
        <CloneNote />
      </FieldGroup>

      {scan === "done" && (
        <FieldSet>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FieldLegend variant="label" className="mb-0">
              Found {importGit.found.length} folders with a SKILL.md
              <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">
                {gitRef} @ {importGit.commit}
              </span>
            </FieldLegend>
            <Button variant="link" size="xs" className="h-auto px-0" onClick={() => setPicked((p) => (p.length === valid.length ? [] : valid.map((f) => f.path)))}>
              {picked.length === valid.length ? <X /> : <CheckCheck />}
              {picked.length === valid.length ? "Clear" : "Select all"}
            </Button>
          </div>
          <div className="space-y-2">
            {importGit.found.map((f) => {
              const id = `imp-found-${f.name}`;
              return (
                <FieldLabel key={f.path} htmlFor={id}>
                  <Field orientation="horizontal" data-disabled={!f.valid || undefined}>
                    <Checkbox
                      id={id}
                      disabled={!f.valid}
                      checked={f.valid && picked.includes(f.path)}
                      onCheckedChange={(v) => setPicked((p) => (v ? [...p, f.path] : p.filter((x) => x !== f.path)))}
                    />
                    <FieldContent className="min-w-0">
                      <FieldTitle className="flex-wrap">
                        <span className="font-mono">{f.name}</span>
                        {f.exists && (
                          <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
                            <CircleArrowUp /> {f.exists}
                          </Badge>
                        )}
                        {!f.valid && (
                          <Badge variant="destructive">
                            <Ban /> Can't import
                          </Badge>
                        )}
                      </FieldTitle>
                      <span className="flex min-w-0 items-start gap-1.5 font-mono text-xs text-muted-foreground">
                        {f.path.startsWith(".claude/") ? (
                          <BrandIcon brand="claude" tone="mono" className="mt-px size-3.5" title="Claude Code skills folder" />
                        ) : (
                          <Folder className="mt-px size-3.5 shrink-0" />
                        )}
                        <span className="min-w-0 break-all">{f.path}/SKILL.md</span>
                      </span>
                      {f.description && <FieldDescription className="text-xs">{f.description}</FieldDescription>}
                      {f.problem && (
                        <span className="flex items-center gap-1 text-xs text-destructive">
                          <CircleExclamationPoint className="size-3.5 shrink-0" /> {f.problem}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {f.files} {f.files === 1 ? "file" : "files"} · {f.size}
                      </span>
                    </FieldContent>
                  </Field>
                </FieldLabel>
              );
            })}
          </div>
          <FieldDescription className="text-xs">
            Pinned to commit <Code>{importGit.commit}</Code>. Each skill is copied into corev; reviews never fetch from the repo.
          </FieldDescription>
        </FieldSet>
      )}

      {scan === "done" && (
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
                    Adds the repo under Marketplace → Sources. corev checks <span className="font-mono">{gitRef}</span> daily and shows updates with a diff. Nothing updates by itself.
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
  );
}

function UploadSource({ fileName, setFileName }: { fileName: string | null; setFileName: (v: string) => void }) {
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const single = isSingleMd(fileName);
  const entries: { path: string; ok: boolean; note?: string }[] = single && fileName ? [{ path: fileName, ok: true }] : importUpload.entries;

  // webkitdirectory isn't in React's input props, so set it on the element.
  useEffect(() => {
    folderRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          const name = e.dataTransfer.files[0]?.name;
          if (name) setFileName(name);
        }}
        className={cn("flex flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition-colors", over ? "border-primary bg-primary/5" : "border-border")}
      >
        <span className="flex size-10 items-center justify-center rounded-full bg-muted">
          <Upload className="size-5 text-muted-foreground" />
        </span>
        <p className="font-medium">Drop a .zip, a folder or .md files</p>
        <p className="text-xs text-muted-foreground">Up to 5 MB. Every folder with a SKILL.md becomes a skill. Links and paths outside the zip are refused.</p>
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          <Button variant="outline" size="sm" onClick={() => filesRef.current?.click()}>
            <FileUp /> Choose files
          </Button>
          <Button variant="outline" size="sm" onClick={() => folderRef.current?.click()}>
            <FolderUp /> Choose folder
          </Button>
        </div>
        <input
          ref={filesRef}
          type="file"
          multiple
          accept=".zip,.md,.mdc"
          className="hidden"
          onChange={(e) => {
            const name = e.target.files?.[0]?.name;
            if (name) setFileName(name);
            e.target.value = "";
          }}
        />
        <input
          ref={folderRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const first = e.target.files?.[0];
            if (first) setFileName(first.webkitRelativePath.split("/")[0] || first.name);
            e.target.value = "";
          }}
        />
      </div>

      {fileName && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <FileArchive className="size-4 text-muted-foreground" />
            <span className="min-w-0 truncate font-mono text-sm font-medium">{fileName}</span>
            <span className="text-xs text-muted-foreground">{single ? "1.1 kB · 1 skill found" : `${importUpload.size} · 2 skills found · ${importUpload.sha256}`}</span>
          </div>
          <ul className="divide-y rounded-lg border">
            {entries.map((e) => {
              const script = !e.ok && e.note?.toLowerCase().startsWith("script");
              const refused = !e.ok && e.note?.startsWith("Refused");
              return (
                <li key={e.path} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
                  {e.ok ? (
                    <CircleCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : script ? (
                    <FileCode className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  ) : (
                    <CircleMinus className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className={cn("min-w-0 flex-1 font-mono text-xs break-all", !e.ok && !script && "text-muted-foreground line-through")}>{e.path}</span>
                  {e.ok ? (
                    <span className="text-xs text-muted-foreground">ok</span>
                  ) : (
                    <Badge className={script ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : undefined} variant={script ? "default" : refused ? "destructive" : "secondary"}>
                      {refused && <Ban />} {e.note}
                    </Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function PasteSource({ text, setText, parsed, check }: { text: string; setText: (v: string) => void; parsed: Parsed; check: { errors: string[]; warnings: string[] } }) {
  return (
    <div className="space-y-4">
      <Field>
        <FieldLabel htmlFor="imp-paste">SKILL.md</FieldLabel>
        <Textarea id="imp-paste" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} className="max-h-72 min-h-48 font-mono text-xs md:text-xs" />
      </Field>
      <Card size="sm" className="bg-muted/30">
        <CardHeader>
          <CardTitle>Parsed frontmatter</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <FrontmatterSummary p={parsed} />
          <div className="space-y-1.5 border-t pt-3">
            {check.errors.map((e) => (
              <p key={e} className="flex items-start gap-1.5 text-xs text-destructive">
                <CircleExclamationPoint className="mt-px size-3.5 shrink-0" /> {e}
              </p>
            ))}
            {check.warnings.map((w) => (
              <p key={w} className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Info className="mt-px size-3.5 shrink-0" /> {w}
              </p>
            ))}
            {check.errors.length === 0 && (
              <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                <CircleCheck className="size-3.5" /> Ready to import
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ConvertSource({
  source,
  setSource,
  fileName,
  setFileName,
  text,
  setText,
}: {
  source: ConvertSourceId;
  setSource: (v: ConvertSourceId) => void;
  fileName: string;
  setFileName: (v: string) => void;
  text: string;
  setText: (v: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-5">
      <FieldSet>
        <FieldLegend variant="label">Convert from</FieldLegend>
        <RadioGroup value={source} onValueChange={(v) => setSource(v as ConvertSourceId)} className="grid-cols-1 sm:grid-cols-2">
          {convertSources.map((s) => (
            <FieldLabel key={s.id} htmlFor={`conv-${s.id}`}>
              <Field orientation="horizontal">
                <RadioGroupItem value={s.id} id={`conv-${s.id}`} />
                <FieldContent className="min-w-0">
                  <FieldTitle>
                    <ConvertSourceIcon source={s.id} />
                    {s.label}
                  </FieldTitle>
                  <span className="font-mono text-xs break-all text-muted-foreground">{s.path}</span>
                </FieldContent>
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
      </FieldSet>
      <Field>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FieldLabel htmlFor="conv-text">Paste or upload the file</FieldLabel>
          <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
            <FileUp /> Upload file
          </Button>
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const name = e.target.files?.[0]?.name;
              if (name) {
                setFileName(name);
                setSource(sourceFromName(name));
              }
              e.target.value = "";
            }}
          />
        </div>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <ConvertSourceIcon source={source} tone="mono" className="size-3.5" />
          <span className="truncate font-mono">{fileName}</span>
        </span>
        <Textarea id="conv-text" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} className="max-h-72 min-h-40 font-mono text-xs md:text-xs" />
        <FieldDescription className="text-xs">corev turns it into a SKILL.md and infers the frontmatter. You can edit it on the next step.</FieldDescription>
      </Field>
    </div>
  );
}

// ───────────── preview ─────────────

function FrontmatterSummary({ p }: { p: Pick<Parsed, "name" | "description" | "languages" | "paths" | "agents"> }) {
  const row = (k: string, v: ReactNode) => (
    <div className="grid gap-1 text-xs sm:grid-cols-[6.5rem_1fr]">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="min-w-0">{v}</dd>
    </div>
  );
  const none = <span className="text-muted-foreground">none</span>;
  const chips = (items: string[], mono?: boolean, icon?: (x: string) => ReactNode) =>
    items.length ? (
      <span className="flex flex-wrap gap-1">
        {items.map((x) => (
          <Badge key={x} variant="secondary" className={cn("max-w-full", mono && "font-mono")}>
            {icon?.(x)}
            <span className="truncate">{x}</span>
          </Badge>
        ))}
      </span>
    ) : (
      none
    );
  return (
    <dl className="space-y-2">
      {row("name", p.name ? <span className="font-mono break-all">{p.name}</span> : none)}
      {row("description", p.description || none)}
      {row("languages", chips(p.languages, false, (l) => <LanguageIcon lang={l} tone="mono" className="size-3" />))}
      {row("paths", chips(p.paths, true))}
      {p.agents.length > 0 && row("agents", chips(p.agents, false, () => <Bot />))}
    </dl>
  );
}

function TextOnlyNote() {
  return (
    <Alert>
      <ShieldCheck />
      <AlertTitle>Text only. Scripts are kept as reference files and never run.</AlertTitle>
      <AlertDescription>Next, corev's Security and unslop agents check each skill. Nothing is enabled until you say so.</AlertDescription>
    </Alert>
  );
}

function Preview({ planned, sourceLabel, sourceIcon }: { planned: Planned[]; sourceLabel: string; sourceIcon: ReactNode }) {
  const updates = planned.filter((p) => p.status !== "new").length;
  return (
    <div className="space-y-4">
      <p className="text-sm">
        <span className="font-medium">
          {planned.length} {planned.length === 1 ? "skill" : "skills"} to create
        </span>
        {updates > 0 && (
          <span className="text-muted-foreground">
            {" "}
            · {updates} {updates === 1 ? "updates an installed skill" : "update installed skills"}
          </span>
        )}
        <span className="flex items-start gap-1.5 font-mono text-xs text-muted-foreground">
          {sourceIcon}
          <span className="min-w-0 break-all">{sourceLabel}</span>
        </span>
      </p>
      <div className="space-y-3">
        {planned.map((p, i) => (
          <Card key={p.name} size="sm">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                <span className="font-mono break-all">{p.name}</span>
                {p.status === "new" ? (
                  <Badge variant="outline">
                    <CirclePlus /> New
                  </Badge>
                ) : (
                  <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
                    <CircleArrowUp /> {p.status}
                  </Badge>
                )}
                <span className="text-xs font-normal text-muted-foreground">{p.files}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <FrontmatterSummary p={p} />
              <Collapsible defaultOpen={i === 0}>
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" size="sm" className="group -ml-2 text-muted-foreground">
                    <ChevronDown className="transition-transform group-data-[state=closed]:-rotate-90" /> SKILL.md preview
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-1">
                  <Rendered body={p.body} />
                </CollapsibleContent>
              </Collapsible>
            </CardContent>
          </Card>
        ))}
      </div>
      <TextOnlyNote />
    </div>
  );
}

const agentChoices = agents.filter((a) => a.kind === "specialist" || a.kind === "custom").map((a) => a.name);

function ConvertPreview({
  fm,
  setFm,
  body,
  sourceLabel,
  sourceIcon,
}: {
  fm: typeof convertSample.inferred;
  setFm: (fn: (f: typeof convertSample.inferred) => typeof convertSample.inferred) => void;
  body: string;
  sourceLabel: string;
  sourceIcon: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm">
        <span className="font-medium">1 skill to create</span>
        <span className="flex items-start gap-1.5 font-mono text-xs text-muted-foreground">
          {sourceIcon}
          <span className="min-w-0 break-all">from {sourceLabel}</span>
        </span>
      </p>
      <Card size="sm">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Inferred frontmatter
            <Badge variant="outline">
              <CirclePlus /> New
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup className="gap-4">
            <Field data-invalid={!fm.name.trim() || undefined}>
              <FieldLabel htmlFor="conv-name">Name</FieldLabel>
              <Input id="conv-name" value={fm.name} onChange={(e) => setFm((f) => ({ ...f, name: e.target.value }))} className="font-mono" aria-invalid={!fm.name.trim() || undefined} />
            </Field>
            <Field data-invalid={!fm.description.trim() || undefined}>
              <FieldLabel htmlFor="conv-desc">Description</FieldLabel>
              <Textarea id="conv-desc" value={fm.description} onChange={(e) => setFm((f) => ({ ...f, description: e.target.value }))} className="min-h-14" aria-invalid={!fm.description.trim() || undefined} />
            </Field>
            <Chips
              label="Languages"
              id="conv-langs"
              value={fm.languages}
              onChange={(v) => setFm((f) => ({ ...f, languages: v }))}
              placeholder="Add a language"
              icon={(l) => <LanguageIcon lang={l.toLowerCase()} tone="mono" className="size-3" />}
            />
            <Chips label="Paths" id="conv-paths" value={fm.paths} onChange={(v) => setFm((f) => ({ ...f, paths: v }))} placeholder="Add a glob" mono />
            <FieldSet>
              <FieldLegend variant="label">Agents</FieldLegend>
              <div className="grid gap-2 sm:grid-cols-2">
                {agentChoices.map((a) => {
                  const id = `conv-agent-${a.replace(/\W+/g, "-")}`;
                  return (
                    <Field key={a} orientation="horizontal">
                      <Checkbox
                        id={id}
                        checked={fm.agents.includes(a)}
                        onCheckedChange={(v) => setFm((f) => ({ ...f, agents: v ? [...f.agents, a] : f.agents.filter((x) => x !== a) }))}
                      />
                      <FieldLabel htmlFor={id} className="font-normal">
                        <Bot className="size-4 text-muted-foreground" />
                        {a}
                      </FieldLabel>
                    </Field>
                  );
                })}
              </div>
            </FieldSet>
          </FieldGroup>
        </CardContent>
      </Card>

      <Alert>
        <WandSparkles />
        <AlertTitle>What corev inferred</AlertTitle>
        <AlertDescription>
          <ul className="list-disc space-y-0.5 pl-4">
            {convertSample.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </AlertDescription>
      </Alert>

      <div className="space-y-1.5">
        <h3 className="text-sm font-medium">Body</h3>
        <Rendered body={body} />
      </div>
      <TextOnlyNote />
    </div>
  );
}

function Chips({
  label,
  id,
  value,
  onChange,
  placeholder,
  mono,
  icon,
}: {
  label: string;
  id: string;
  value: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  mono?: boolean;
  /** Leading mark for each chip, e.g. a language's brand. */
  icon?: (v: string) => ReactNode;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((v) => (
            <Badge key={v} variant="secondary" className={cn("max-w-full gap-1 pr-1", mono && "font-mono")}>
              {icon?.(v)}
              <span className="truncate">{v}</span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" aria-label={`Remove ${v}`} className="rounded-full p-0.5 hover:bg-foreground/10" onClick={() => onChange(value.filter((x) => x !== v))}>
                    <X />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Remove</TooltipContent>
              </Tooltip>
            </Badge>
          ))}
        </div>
      )}
      <InputGroup>
        <InputGroupInput
          id={id}
          placeholder={placeholder}
          value={draft}
          className={cn(mono && "font-mono text-xs")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <InputGroupAddon align="inline-end">
          <Tooltip>
            <TooltipTrigger asChild>
              <InputGroupButton onClick={add} aria-label={`Add to ${label}`}>
                <Plus />
              </InputGroupButton>
            </TooltipTrigger>
            <TooltipContent>Add</TooltipContent>
          </Tooltip>
        </InputGroupAddon>
      </InputGroup>
    </Field>
  );
}
