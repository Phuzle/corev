// The skill editor: frontmatter fields, the body and a preview, saved as one SKILL.md.
// Built from the mockup's screens/skill-editor.tsx.
import type { SkillDetail, SkillRouteResult } from "@shared/engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Bot,
  CircleAlert,
  CircleCheck,
  CircleDot,
  CircleMinus,
  Download,
  Ellipsis,
  Eye,
  FileText,
  FlaskConical,
  GitFork,
  Info,
  Loader2,
  Package,
  Pencil,
  Play,
  RotateCcw,
  Save,
  Store,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/lib/can";
import { api, qk, wsPath } from "@/lib/client";
import { AGENT_IDS, blankDraft, DEFAULTS, type Draft, draftOf, KINDS, LANGUAGES, languageName, NAME_RE, plural, problemsOf, skillPath, toSkillMd, triggerText } from "./lib";
import { useExport } from "./hooks";
import { ChipsField, DeleteSkillDialog, EnabledSwitch, Facets, LangIcon, MultiPick, SkillMarkdown, SourceBadge } from "./parts";

type Mode = "new" | "edit" | "customize";

const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

export function SkillEditor({ ws, mode, detail }: { ws: string; mode: Mode; detail?: SkillDetail }) {
  const ids = useId();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [baseline] = useState<Draft>(() => (detail ? draftOf(detail) : blankDraft));
  const [d, setD] = useState<Draft>(baseline);
  const [problems, setProblems] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const can = useCan(ws);
  const exp = useExport(ws);
  const extra = detail?.extra ?? {};
  const dirty = !sameDraft(d, baseline);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  // Leaving with unsaved edits asks first. Saving, deleting and cancelling on purpose skip the question.
  const skip = useRef(false);
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const blocker = useBlocker({ shouldBlockFn: () => dirtyRef.current && !skip.current, enableBeforeUnload: () => dirtyRef.current && !skip.current, withResolver: true });

  const nameProblem =
    mode !== "new" ? null : !d.name ? null : !NAME_RE.test(d.name) || d.name.length > 64 ? "Lower-case letters, digits and single hyphens, up to 64 characters." : d.name === "new" ? "Pick another name: new is taken by this page's address." : null;

  const save = useMutation({
    mutationFn: () =>
      api<SkillDetail>(wsPath(ws, skillPath(mode === "edit" && detail ? detail.ref : d.name)), { method: "PUT", body: { text: toSkillMd(d, extra), origin: mode === "edit" ? undefined : "editor", create: mode === "new" || undefined, fork: mode === "customize" || undefined } }),
    onSuccess: (saved) => {
      skip.current = true;
      setProblems(null);
      qc.setQueryData(qk(ws, "skills", saved.ref), saved);
      void qc.invalidateQueries({ queryKey: qk(ws, "skills") });
      toast.success(mode === "edit" ? `Saved ${saved.name}` : mode === "customize" ? `Saved your copy of ${saved.name}` : `Created ${saved.name}`, {
        description: mode === "customize" ? "Reviews in this workspace use it instead of the built-in." : "Reviews use it from the next run.",
      });
      if (mode !== "edit") void navigate({ to: "/w/$ws/skills/$name", params: { ws, name: saved.ref }, search: {}, replace: true });
    },
    onError: (e) => {
      const list = problemsOf(e);
      if (list) setProblems(list);
      else toast.error("Couldn't save the skill", { description: e.message });
    },
  });

  const lines = d.body.split("\n").length;
  const title = d.name || "New skill";
  const live = detail && mode === "edit" ? detail : undefined;

  const body = (className?: string) => (
    <Textarea
      value={d.body}
      onChange={(e) => set("body", e.target.value)}
      aria-label="Skill body (markdown)"
      spellCheck={false}
      className={cn("font-mono text-xs leading-relaxed md:text-xs", className)}
    />
  );

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className={cn("break-all", d.name && "font-mono")}>{title}</span>
            {live && <SourceBadge skill={live} />}
            {mode === "customize" && (
              <Badge variant="secondary">
                <GitFork /> Customizing built-in
              </Badge>
            )}
            {dirty && (
              <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
                <CircleDot /> Unsaved
              </Badge>
            )}
          </span>
        }
        description={mode === "new" ? "Write the checklist agents follow, and say when it attaches. Nothing is saved until you press Save." : detail?.description}
        actions={
          <>
            {mode !== "new" && (
              <Button variant="outline" onClick={() => void exp.run(detail?.ref ?? d.name, toSkillMd(d, extra))} disabled={exp.busy !== null}>
                <Download /> Export
              </Button>
            )}
            {mode === "customize" ? (
              <Button variant="outline" onClick={() => void navigate({ to: ".", search: {} })}>
                <X /> Cancel
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => {
                  setD(baseline);
                  setProblems(null);
                }}
                disabled={!dirty}
              >
                <RotateCcw /> Revert
              </Button>
            )}
            {live && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label={`More actions for ${live.name}`}>
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {!live.forks_builtin && !live.ref.includes("/") && can("skills.publish") && (
                    <DropdownMenuItem onSelect={() => void navigate({ to: "/w/$ws/skills/$name/publish", params: { ws, name: live.ref } })}>
                      <Store /> Publish
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem variant={live.forks_builtin ? "default" : "destructive"} onSelect={() => setDeleting(true)}>
                    {live.forks_builtin ? <RotateCcw /> : <Trash2 />} {live.forks_builtin ? "Reset to built-in" : "Delete"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button type="submit" form={`${ids}-form`} disabled={save.isPending || (mode === "edit" && !dirty) || !!nameProblem}>
              {save.isPending ? <Loader2 className="animate-spin" /> : <Save />}
              {mode === "customize" ? "Save my copy" : mode === "new" ? "Create skill" : "Save"}
            </Button>
          </>
        }
      />

      {mode === "customize" && (
        <Alert className="mb-6">
          <Info />
          <AlertTitle>Customizing a built-in skill</AlertTitle>
          <AlertDescription>
            Saving makes this workspace's own copy, which reviews here use instead of the shipped one. Reset to built-in brings the shipped version back.
            {detail && detail.files.length > 0 && " Your copy is only the SKILL.md: the built-in's reference files aren't part of it."}
          </AlertDescription>
        </Alert>
      )}
      {live?.forks_builtin && (
        <Alert className="mb-6">
          <GitFork />
          <AlertTitle>Edited copy of the built-in {live.name}</AlertTitle>
          <AlertDescription>Reviews in this workspace use this copy instead of the shipped one. Reset to built-in deletes it.</AlertDescription>
        </Alert>
      )}
      {problems && (
        <Alert variant="destructive" className="mb-6">
          <CircleAlert />
          <AlertTitle>Couldn't save: fix {problems.length === 1 ? "this" : "these"} first</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-0.5 pl-4">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <form
          id={`${ids}-form`}
          className="min-w-0 space-y-6"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Card>
            <CardHeader>
              <CardTitle>Frontmatter</CardTitle>
              <CardDescription>Decides when the skill attaches and which agents get it.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup className="gap-4">
                <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
                  <Field data-invalid={!!nameProblem || undefined}>
                    <FieldLabel htmlFor={`${ids}-name`}>Name</FieldLabel>
                    <Input
                      id={`${ids}-name`}
                      className="font-mono"
                      value={d.name}
                      readOnly={mode !== "new"}
                      required
                      placeholder="payments-ledger"
                      aria-invalid={!!nameProblem || undefined}
                      aria-describedby={`${ids}-name-help`}
                      onChange={(e) => set("name", e.target.value.trim())}
                    />
                    {nameProblem ? (
                      <FieldError id={`${ids}-name-help`}>{nameProblem}</FieldError>
                    ) : (
                      <FieldDescription id={`${ids}-name-help`}>{mode === "new" ? "Kebab-case. It can't change later." : "Fixed once created."}</FieldDescription>
                    )}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${ids}-desc`}>Description</FieldLabel>
                    <Textarea
                      id={`${ids}-desc`}
                      value={d.description}
                      required
                      rows={2}
                      className="min-h-0"
                      placeholder="What it checks and when it applies, in one sentence."
                      onChange={(e) => set("description", e.target.value.replace(/\n/g, " "))}
                    />
                    <FieldDescription>Agents see this line in every review; they read the body only when it's relevant.</FieldDescription>
                  </Field>
                </div>
                <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_120px]">
                  <Field>
                    <FieldLabel htmlFor={`${ids}-kind`}>Kind</FieldLabel>
                    <Select value={d.kind} onValueChange={(v) => set("kind", v as Draft["kind"])}>
                      <SelectTrigger id={`${ids}-kind`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {KINDS.map((k) => (
                          <SelectItem key={k.id} value={k.id}>
                            {k.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>{KINDS.find((k) => k.id === d.kind)?.hint}</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${ids}-default`}>When it attaches</FieldLabel>
                    <Select value={d.default} onValueChange={(v) => set("default", v as Draft["default"])}>
                      <SelectTrigger id={`${ids}-default`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {DEFAULTS.map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            {m.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>{DEFAULTS.find((m) => m.id === d.default)?.hint}</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${ids}-version`}>Version</FieldLabel>
                    <Input id={`${ids}-version`} type="number" min={1} step={1} value={d.version} onChange={(e) => set("version", Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
                  </Field>
                </div>
                <div className="grid gap-4 md:grid-cols-3">
                  <MultiPick
                    label="Languages"
                    id={`${ids}-langs`}
                    value={d.languages}
                    onChange={(v) => set("languages", v)}
                    options={LANGUAGES}
                    render={languageName}
                    icon={(l) => <LangIcon id={l} />}
                    placeholder="Any language"
                    invalid={d.kind === "language" && d.languages.length === 0}
                    description={d.kind === "language" ? "A language pack needs at least one." : undefined}
                  />
                  <ChipsField label="Paths" id={`${ids}-paths`} value={d.paths} onChange={(v) => set("paths", v)} placeholder="migrations/**" mono description="Globs against repo paths." />
                  <MultiPick
                    label="Agents"
                    id={`${ids}-agents`}
                    value={d.agents}
                    onChange={(v) => set("agents", v)}
                    options={AGENT_IDS}
                    icon={() => <Bot />}
                    placeholder="Every agent"
                    custom
                    description="Empty means every agent."
                  />
                </div>
                <FieldDescription>
                  {d.default === "auto" ? "With Auto, it attaches when a changed file is in one of the languages or matches a path. With neither, it attaches to every review." : DEFAULTS.find((m) => m.id === d.default)?.hint}
                </FieldDescription>
                {Object.keys(extra).length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Other frontmatter kept as written: <span className="font-mono">{Object.keys(extra).join(", ")}</span>
                  </p>
                )}
              </FieldGroup>
            </CardContent>
          </Card>

          {/* lg and up: side by side */}
          <div className="hidden lg:block">
            <ResizablePanelGroup orientation="horizontal" className="h-[620px] overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
              <ResizablePanel defaultSize="50%" minSize="30%">
                <div className="flex h-full flex-col">
                  <PaneBar icon={<FileText />} label="SKILL.md body" detail={`${plural(lines, "line")} · ~${Math.round(d.body.length / 4)} tokens`} />
                  {body("min-h-0 flex-1 resize-none rounded-none border-0 px-4 py-3 field-sizing-fixed focus-visible:ring-0 dark:bg-transparent")}
                </div>
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel defaultSize="50%" minSize="30%">
                <div className="flex h-full flex-col">
                  <PaneBar icon={<Eye />} label="Preview" detail="What agents read" />
                  <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
                    <SkillMarkdown body={d.body} />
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
              <span className="truncate text-xs text-muted-foreground">{plural(lines, "line")}</span>
            </div>
            <TabsContent value="edit">{body("min-h-[28rem]")}</TabsContent>
            <TabsContent value="preview">
              <div className="rounded-xl bg-card px-4 py-3 ring-1 ring-foreground/10">
                <SkillMarkdown body={d.body} />
              </div>
            </TabsContent>
          </Tabs>
        </form>

        <aside className="grid content-start gap-4 md:grid-cols-2 xl:grid-cols-1">
          {live && <StatusCard ws={ws} skill={live} />}
          {mode === "new" ? (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Test triggers</CardTitle>
                <CardDescription>After you create the skill, try which changed files make a review attach it.</CardDescription>
                <CardAction>
                  <FlaskConical className="size-4 text-muted-foreground" />
                </CardAction>
              </CardHeader>
            </Card>
          ) : (
            detail && <TriggerTest ws={ws} skill={detail} dirty={dirty} />
          )}
          {live?.builtin_text && <ShippedCard text={live.builtin_text} />}
        </aside>
      </div>

      {live && (
        <>
          <DeleteSkillDialog
            ws={ws}
            skill={live}
            open={deleting}
            onOpenChange={setDeleting}
            onDone={() => {
              skip.current = true;
              if (!live.forks_builtin) void navigate({ to: "/w/$ws/skills", params: { ws }, search: {} });
            }}
          />
        </>
      )}

      <AlertDialog open={blocker.status === "blocked"}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>Your changes to {d.name || "this skill"} are lost if you leave now.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>Keep editing</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => blocker.proceed?.()}>
              <Trash2 /> Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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

/** On/off for this workspace, and when it attaches (as saved). */
export function StatusCard({ ws, skill }: { ws: string; skill: SkillDetail }) {
  const id = useId();
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>In reviews</CardTitle>
        <CardDescription>{triggerText(skill)}.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <FieldLabel htmlFor={id} className="font-normal">
            Use in this workspace's reviews
          </FieldLabel>
          <EnabledSwitch ws={ws} skill={skill} id={id} />
        </div>
        <Facets skill={skill} />
      </CardContent>
    </Card>
  );
}

const reasonText: Record<SkillRouteResult["skills"][number]["reason"], string> = {
  picked: "picked by hand",
  on: "it's always on",
  path: "a path matches",
  language: "a language matches",
  untriggered: "it has no languages or paths, so it matches every change",
};

/** Asks the server which skills a review would attach for some changed paths (saved versions only). */
export function TriggerTest({ ws, skill, dirty }: { ws: string; skill: SkillDetail; dirty?: boolean }) {
  const id = useId();
  const [paths, setPaths] = useState("");
  const [agent, setAgent] = useState("any");
  const list = paths
    .split("\n")
    .map((p) => p.trim())
    .filter(Boolean);
  const run = useMutation({
    mutationFn: () => api<SkillRouteResult>(wsPath(ws, "/skills/route"), { body: { paths: list, agent: agent === "any" ? undefined : agent } }),
  });
  const hit = run.data?.skills.find((s) => s.name === skill.name);
  const others = run.data?.skills.filter((s) => s.name !== skill.name) ?? [];
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Test triggers</CardTitle>
        <CardDescription>Which skills a review attaches for these changed files. Uses the saved version{dirty ? ", not your unsaved edits" : ""}.</CardDescription>
        <CardAction>
          <FlaskConical className="size-4 text-muted-foreground" />
        </CardAction>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (list.length) run.mutate();
          }}
        >
          <Field>
            <FieldLabel htmlFor={`${id}-paths`}>Changed files, one per line</FieldLabel>
            <Textarea id={`${id}-paths`} value={paths} onChange={(e) => setPaths(e.target.value)} rows={3} spellCheck={false} placeholder={"src/api/users.ts\nmigrations/0042_add_index.sql"} className="font-mono text-xs md:text-xs" />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-agent`}>Agent</FieldLabel>
            <Select value={agent} onValueChange={setAgent}>
              <SelectTrigger id={`${id}-agent`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">
                  <Bot /> Any agent
                </SelectItem>
                {AGENT_IDS.filter((a) => !a.includes("*")).map((a) => (
                  <SelectItem key={a} value={a}>
                    <Bot /> {a}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Button type="submit" variant="outline" size="sm" disabled={!list.length || run.isPending}>
            {run.isPending ? <Loader2 className="animate-spin" /> : <Play />} Test
          </Button>
        </form>
        <div role="status" className="mt-3 space-y-2 text-sm empty:hidden">
          {run.error && <p className="text-destructive">Couldn't test: {run.error.message}</p>}
          {run.data &&
            (hit ? (
              <p className="flex items-start gap-1.5">
                <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>
                  <span className="font-mono">{skill.name}</span> attaches: {reasonText[hit.reason]}
                  {hit.files.length > 0 && hit.files.length < list.length && <> ({hit.files.join(", ")})</>}.
                </span>
              </p>
            ) : (
              <p className="flex items-start gap-1.5">
                <CircleMinus className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span>
                  <span className="font-mono">{skill.name}</span> doesn't attach{!skill.enabled ? ": it's off in this workspace" : " for these files"}.
                </span>
              </p>
            ))}
          {run.data && others.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Also attached: <span className="font-mono">{others.map((s) => s.name).join(", ")}</span>
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ShippedCard({ text }: { text: string }) {
  return (
    <Card size="sm">
      <Collapsible>
        <CardHeader>
          <CardTitle>Shipped version</CardTitle>
          <CardDescription>The built-in SKILL.md your copy replaces.</CardDescription>
          <CardAction>
            <Package className="size-4 text-muted-foreground" />
          </CardAction>
        </CardHeader>
        <CardFooter className="pt-3">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="group -ml-2">
              <Eye /> <span className="group-data-[state=open]:hidden">Show</span>
              <span className="hidden group-data-[state=open]:inline">Hide</span>
            </Button>
          </CollapsibleTrigger>
        </CardFooter>
        <CollapsibleContent>
          <CardContent className="pt-2">
            <pre className="max-h-80 overflow-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">{text}</pre>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
