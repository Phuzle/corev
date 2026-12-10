import { cn } from "cn";
import {
  Bot,
  CircleCheck,
  CircleDot,
  Code,
  Download,
  Eye,
  FileText,
  FlaskConical,
  GitFork,
  Info,
  Library,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  SquarePen,
  Store,
  TriangleExclamationPoint,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fixtures, refFiles, type Skill, skillDoc, skills } from "../data";
import { Code as InlineCode, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { draftDoc, webhookRetriesDraft, libraryDoc, libraryDocs, libraryRefFiles } from "../data";

// ───────────── SKILL.md → frontmatter + body ─────────────

interface Frontmatter {
  name: string;
  description: string;
  languages: string[];
  paths: string[];
  agents: string[];
}

function parseDoc(doc: string): { fm: Frontmatter; body: string } {
  const [, frontmatter = "", ...rest] = doc.split(/^---$/m);
  const value = (k: string) => frontmatter.match(new RegExp(`^${k}: (.*)$`, "m"))?.[1] ?? "";
  const list = (k: string) =>
    value(k)
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((s) => s.trim().replace(/^"|"$/g, ""))
      .filter(Boolean);
  return {
    fm: { name: value("name"), description: value("description"), languages: list("languages"), paths: list("paths"), agents: list("agents") },
    body: rest.join("---").replace(/^\n+/, ""),
  };
}

/** What the editor opens: the built-in statechart, a library skill (?skill=), or a draft from Cori (?draft=). */
type Opened =
  | { kind: "built-in"; skill: Skill; doc: string }
  | { kind: "library"; skill: Skill; doc: string }
  | { kind: "draft"; name: string; doc: string };

function useOpened(): Opened {
  const { params } = useNav();
  if (params.draft) {
    const doc = params.draft === webhookRetriesDraft.name ? webhookRetriesDraft.excerpt : draftDoc(params.draft);
    return { kind: "draft", name: params.draft, doc };
  }
  const lib = skills.find((s) => s.id === params.skill && s.source === "library");
  if (lib) return { kind: "library", skill: lib, doc: libraryDocs[lib.id] ?? libraryDoc(lib) };
  return { kind: "built-in", skill: skills.find((s) => s.id === "statechart")!, doc: skillDoc };
}

// ───────────── preview ─────────────

const md: Components = {
  h1: ({ children }) => <h1 className="mb-3 font-heading text-xl font-semibold tracking-tight">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-6 mb-2 font-heading text-base font-semibold">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-4 mb-2 text-sm font-semibold">{children}</h3>,
  p: ({ children }) => <p className="my-3 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ul>,
  ol: ({ children }) => <ol className="my-3 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  a: ({ children, href }) => (
    <a href={href} className="break-all underline underline-offset-4">
      {children}
    </a>
  ),
  blockquote: ({ children }) => <blockquote className="my-3 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>,
  code: ({ children, className }) => <code className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]", className)}>{children}</code>,
  pre: ({ children }) => (
    <pre className="my-4 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-[1em]">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b bg-muted/50 px-3 py-1.5 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b px-3 py-1.5 align-top">{children}</td>,
  hr: () => <hr className="my-6" />,
};

function Preview({ body }: { body: string }) {
  return (
    <div className="text-sm text-foreground">
      <Markdown remarkPlugins={[remarkGfm]} components={md}>
        {body}
      </Markdown>
    </div>
  );
}

// ───────────── chips ─────────────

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
            <Badge key={v} variant="secondary" className={cn("gap-1 pr-1", mono && "font-mono")}>
              {icon?.(v)}
              {v}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" aria-label={`Remove ${v}`} className="rounded-full p-0.5 hover:bg-foreground/10" onClick={() => onChange(value.filter((x) => x !== v))}>
                    <X />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Remove {v}</TooltipContent>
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
            <TooltipContent>Add to {label.toLowerCase()}</TooltipContent>
          </Tooltip>
        </InputGroupAddon>
      </InputGroup>
    </Field>
  );
}

const languageIcon = (v: string) => <BrandIcon brand={guessBrand(v)} tone="mono" fallback={Code} />;
const agentIcon = () => <Bot />;

// ───────────── screen ─────────────

export default function SkillEditorScreen() {
  const opened = useOpened();
  const key = opened.kind === "draft" ? `draft:${opened.name}` : opened.skill.id;
  return <Editor key={key} opened={opened} />;
}

function Editor({ opened }: { opened: Opened }) {
  const { go } = useNav();
  const [initial] = useState(() => parseDoc(opened.doc));
  const [body, setBody] = useState(initial.body);
  const [fm, setFm] = useState(initial.fm);
  const [evalState, setEvalState] = useState<"idle" | "running">("idle");
  const dirty = body !== initial.body || JSON.stringify(fm) !== JSON.stringify(initial.fm);
  const lines = body.split("\n").length;
  const builtIn = opened.kind === "built-in";
  const library = opened.kind === "library";
  const name = fm.name || "untitled";

  const revert = () => {
    setBody(initial.body);
    setFm(initial.fm);
    toast.info(builtIn ? `Reverted to built-in ${opened.skill.updated}` : "Reverted to the saved version");
  };

  const save = () => {
    if (builtIn) toast.success(`Saved ${name} (fork) to your library`, { description: "Correctness now loads your fork instead of the built-in." });
    else if (library) toast.success(`Saved ${name}`, { description: "Agents load the new version from the next run." });
    else toast.success(`Saved ${name} to your library`, { description: "It's off until you enable it on the Skills page." });
  };

  const runEvals = () => {
    setEvalState("running");
    setTimeout(() => {
      setEvalState("idle");
      toast.info("Evals done: 14/16 found, 2 false positives", { description: "4 fixtures · claude-sonnet-5-5 · $0.38" });
    }, 1800);
  };

  const editor = (className?: string) => (
    <Textarea
      value={body}
      onChange={(e) => setBody(e.target.value)}
      aria-label="SKILL.md body"
      spellCheck={false}
      className={cn("font-mono text-xs leading-relaxed md:text-xs", className)}
    />
  );

  const files = library ? libraryRefFiles : opened.kind === "draft" ? [{ path: "SKILL.md", size: "0.6 KB", note: "Entry point" }] : refFiles;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono break-all">{name}</span>
            {builtIn && (
              <>
                <Badge variant="secondary">
                  <Package /> Built-in
                </Badge>
                <Badge variant="outline">{opened.skill.updated}</Badge>
              </>
            )}
            {library && (
              <Badge variant="secondary">
                {opened.skill.forked ? <GitFork /> : <Library />} {opened.skill.forked ? "Fork in library" : "Library"}
              </Badge>
            )}
            {opened.kind === "draft" && (
              <Badge variant="outline" className="text-muted-foreground">
                <SquarePen /> Draft · not saved
              </Badge>
            )}
            {dirty && (
              <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
                <CircleDot /> Unsaved
              </Badge>
            )}
          </span>
        }
        description={opened.kind === "draft" ? "Drafted by Cori. Nothing is saved until you press Save." : library ? `${opened.skill.description} · ${opened.skill.updated}` : opened.skill.description}
        actions={
          <>
            <Button variant="outline" onClick={() => toast.success(`Exported ${name}.zip`, { description: `SKILL.md and ${files.length - 1} reference ${files.length - 1 === 1 ? "file" : "files"}` })}>
              <Download /> Export
            </Button>
            <Button variant="outline" onClick={revert} disabled={!dirty}>
              <RotateCcw /> Revert
            </Button>
            {library && (
              <Button variant="outline" onClick={() => go("skill-publish", { skill: opened.skill.id })}>
                <Store /> Publish to marketplace
              </Button>
            )}
            <Button onClick={save}>
              <Save /> {builtIn ? "Save fork" : opened.kind === "draft" ? "Save to library" : "Save"}
            </Button>
          </>
        }
      />

      {builtIn && (
        <Alert className="mb-6">
          <Info />
          <AlertTitle>Built-in skill</AlertTitle>
          <AlertDescription>Saving creates a fork in your library. The built-in stays as it is and keeps getting updates; your fork doesn't.</AlertDescription>
        </Alert>
      )}
      {opened.kind === "draft" && (
        <Alert className="mb-6">
          <SquarePen />
          <AlertTitle>Draft from Cori</AlertTitle>
          <AlertDescription>Read it and change what you like. It's saved to your library, turned off, only when you press Save to library.</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Frontmatter</CardTitle>
              <CardDescription>Decides when the skill auto-attaches and which agents may load it.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup className="gap-4">
                <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)]">
                  <Field>
                    <FieldLabel htmlFor="sk-name">Name</FieldLabel>
                    <Input id="sk-name" className="font-mono" value={fm.name} onChange={(e) => setFm({ ...fm, name: e.target.value })} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="sk-desc">Description</FieldLabel>
                    <Input id="sk-desc" value={fm.description} onChange={(e) => setFm({ ...fm, description: e.target.value })} />
                  </Field>
                </div>
                <div className="grid gap-4 md:grid-cols-3">
                  <Chips label="Languages" id="sk-langs" value={fm.languages} onChange={(languages) => setFm({ ...fm, languages })} placeholder="rust" icon={languageIcon} />
                  <Chips label="Paths" id="sk-paths" value={fm.paths} onChange={(paths) => setFm({ ...fm, paths })} placeholder="**/*store*" mono />
                  <Chips label="Agents" id="sk-agents" value={fm.agents} onChange={(agents) => setFm({ ...fm, agents })} placeholder="security" icon={agentIcon} />
                </div>
                <FieldDescription>It attaches when a changed file matches a language or a path, for the agents listed. Pick it by hand in the run options too.</FieldDescription>
              </FieldGroup>
            </CardContent>
          </Card>

          {/* lg and up: side by side */}
          <div className="hidden lg:block">
            <ResizablePanelGroup orientation="horizontal" className="h-[620px] overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
              <ResizablePanel defaultSize="50%" minSize="30%">
                <div className="flex h-full flex-col">
                  <PaneBar icon={<FileText />} label="SKILL.md" detail={`${lines} lines · ~${Math.round(body.length / 4)} tokens`} />
                  {editor("min-h-0 flex-1 resize-none rounded-none border-0 px-4 py-3 field-sizing-fixed focus-visible:ring-0 dark:bg-transparent")}
                </div>
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel defaultSize="50%" minSize="30%">
                <div className="flex h-full flex-col">
                  <PaneBar icon={<Eye />} label="Preview" detail="What agents read" />
                  <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
                    <Preview body={body} />
                  </div>
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          </div>

          {/* below lg: tabs */}
          <Tabs defaultValue="edit" className="lg:hidden">
            <div className="flex items-center justify-between gap-2">
              <TabsList>
                <TabsTrigger value="edit">
                  <Pencil /> Edit
                </TabsTrigger>
                <TabsTrigger value="preview">
                  <Eye /> Preview
                </TabsTrigger>
              </TabsList>
              <span className="truncate text-xs text-muted-foreground">{lines} lines</span>
            </div>
            <TabsContent value="edit">{editor("min-h-[28rem]")}</TabsContent>
            <TabsContent value="preview">
              <div className="rounded-xl bg-card px-4 py-2 ring-1 ring-foreground/10">
                <Preview body={body} />
              </div>
            </TabsContent>
          </Tabs>
        </div>

        <aside className="grid content-start gap-4 md:grid-cols-2 xl:grid-cols-1">
          <Card size="sm">
            <CardHeader>
              <CardTitle>Reference files</CardTitle>
              <CardDescription>Agents load these with read_skill when they need them.</CardDescription>
              <CardAction>
                <FileText className="size-4 text-muted-foreground" />
              </CardAction>
            </CardHeader>
            <CardContent>
              <ul className="divide-y rounded-lg border">
                {files.map((f) => (
                  <li key={f.path} className="flex items-center gap-2.5 px-3 py-2">
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-xs">{f.path}</div>
                      <div className="truncate text-xs text-muted-foreground">{f.note}</div>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{f.size}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
            <CardFooter>
              <Button variant="ghost" size="sm" onClick={() => toast.success("Added references/untitled.md")}>
                <Plus /> Add file
              </Button>
            </CardFooter>
          </Card>

          {builtIn ? (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Eval fixtures</CardTitle>
                <CardDescription>
                  3 seeded PRs and 1 clean one, in <InlineCode>test/fixtures/skills/statechart/</InlineCode>
                </CardDescription>
                <CardAction>
                  <FlaskConical className="size-4 text-muted-foreground" />
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-muted/50 p-2.5">
                    <div className="text-lg font-semibold tabular-nums">14/16</div>
                    <div className="text-xs text-muted-foreground">seeded issues found</div>
                  </div>
                  <div className="rounded-lg bg-muted/50 p-2.5">
                    <div className="text-lg font-semibold tabular-nums">2</div>
                    <div className="text-xs text-muted-foreground">false positives</div>
                  </div>
                </div>
                <ul className="space-y-1.5">
                  {fixtures.map((f) => {
                    const ok = f.seeded > 0 ? f.found === f.seeded : f.fp === 0;
                    return (
                      <li key={f.name} className="flex items-center gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate font-mono">{f.name}</span>
                        <BrandIcon brand={guessBrand(f.lang)} tone="mono" fallback={Code} title={f.lang} className="size-3.5 text-muted-foreground" />
                        <Badge variant="outline" className={cn("tabular-nums", ok ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400")}>
                          {ok ? <CircleCheck /> : <TriangleExclamationPoint />}
                          {f.seeded > 0 ? `${f.found}/${f.seeded}` : `clean · ${f.fp} FP`}
                        </Badge>
                      </li>
                    );
                  })}
                </ul>
                <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  Last run 2 days ago with <BrandIcon brand="claude" tone="mono" className="size-3.5" /> <span className="font-mono">claude-sonnet-5-5</span>
                </p>
              </CardContent>
              <CardFooter>
                <Button size="sm" variant="outline" onClick={runEvals} disabled={evalState === "running"}>
                  {evalState === "running" ? <Spinner /> : <FlaskConical />} Run evals
                </Button>
              </CardFooter>
            </Card>
          ) : (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Eval fixtures</CardTitle>
                <CardDescription>None yet. A fixture is a small diff and the findings it should produce.</CardDescription>
                <CardAction>
                  <FlaskConical className="size-4 text-muted-foreground" />
                </CardAction>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">
                  {library ? "Publishing asks for at least one seeded and one clean fixture. You write them by hand or review synthetic drafts; none come from your repos." : "Add fixtures after you save the draft."}
                </p>
              </CardContent>
              {library && (
                <CardFooter>
                  <Button size="sm" variant="outline" onClick={() => go("skill-publish", { skill: opened.skill.id, step: "fixtures" })}>
                    <FlaskConical /> Add fixtures
                  </Button>
                </CardFooter>
              )}
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}

function PaneBar({ icon, label, detail }: { icon: ReactNode; label: string; detail: string }) {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-4 text-xs">
      <span className="flex items-center gap-1.5 font-medium [&_svg]:size-3.5 [&_svg]:text-muted-foreground">
        {icon} {label}
      </span>
      <span className="truncate text-muted-foreground">{detail}</span>
    </div>
  );
}
