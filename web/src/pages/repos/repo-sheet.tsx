// One repo's detected stack and review setup: suggestions to apply, defaults and per-repo rules.
import type { RepoListItem, RepoSetupSettings, RepoSetupState } from "@shared/connections";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BookOpen, Bot, Check, CircleCheck, CircleDot, FileText, FolderGit2, GitCommitHorizontal, Info, Plus, RotateCcw, Route, ScanSearch, Settings2, ShieldCheck, Store, Trash2, X, Zap, type LucideIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { Code, HostIcon, HostTile, hostMeta } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { type AgentsResponse, ago, api, qk, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { describeItem, hostOf, langLabel } from "./lib";
import { EditedBadge, LangIcon, LanguageBar, TechChip, Tip } from "./parts";
import { PrDescriptionCard } from "./description";
import { TriggersSection } from "./triggers";
import { Need } from "@/lib/can-gate";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const DEFAULT = "__default";

function Section({ title, icon: Icon, description, children }: { title: string; icon: LucideIcon; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="space-y-0.5">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <Icon className="size-4 text-muted-foreground" /> {title}
        </h3>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

const sameSetup = (a: RepoSetupSettings, b: RepoSetupSettings) => JSON.stringify(a) === JSON.stringify(b);

/** Keys the draft changed against what's saved, named as proposals name them. */
function changedKeys(saved: RepoSetupSettings, draft: RepoSetupSettings): string[] {
  const out: string[] = [];
  if (saved.group !== draft.group) out.push("group");
  if (saved.effort !== draft.effort) out.push("effort");
  const diff = (prefix: string, a: Record<string, unknown>, b: Record<string, unknown>) => {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(`${prefix}:${k}`);
  };
  diff("agent", saved.agents, draft.agents);
  diff("skill", saved.skills, draft.skills);
  diff("route", saved.routes, draft.routes);
  diff("rules", saved.rule_imports, draft.rule_imports);
  for (const p of new Set([...saved.never_send, ...draft.never_send])) if (saved.never_send.includes(p) !== draft.never_send.includes(p)) out.push(`never-send:${p}`);
  return out;
}

export function RepoSheet({ ws, repo, onClose, onRemove }: { ws: string; repo: RepoListItem; onClose: () => void; onRemove?: () => void }) {
  const qc = useQueryClient();
  const ref = repo.ref;
  const setupKey = ["repos", "setup", repo.key];
  // GET detects a repo the first time it's opened (unless auto setup is off), so it can take a few seconds.
  const q = useWsQuery<RepoSetupState | null>(ws, `/repos/setup?ref=${encodeURIComponent(ref ?? "")}`, { key: setupKey, enabled: !!ref, retry: false });
  const state = ref ? q.data : repo.state;
  // Opening a new repo detects it: refresh the list so its row shows the stack.
  const detectedNow = !!q.data && !repo.state;
  useEffect(() => {
    if (detectedNow) void qc.invalidateQueries({ queryKey: qk(ws, "repos"), exact: true });
  }, [detectedNow, qc, ws]);

  const onState = (s: RepoSetupState | null) => {
    qc.setQueryData(qk(ws, ...setupKey), s);
    void qc.invalidateQueries({ queryKey: qk(ws, "repos"), exact: true });
  };
  const detect = useWsMutation(ws, () => api<RepoSetupState | null>(wsPath(ws, "/repos/setup/detect"), { body: { ref } }), {
    onSuccess: onState,
    success: (s) => (s?.changes.length ? `${s.changes.length} ${s.changes.length === 1 ? "change" : "changes"} since the last detection` : state ? "No changes: the stack still matches" : "Stack detected"),
  });

  const agents = useWsQuery<AgentsResponse>(ws, "/agents", { key: ["agents"], staleTime: 60_000 });
  const groups = agents.data?.groups.map((g) => ({ id: g.id, name: g.name })) ?? [];
  const triggers = (
    <>
      <Section title="Triggers" icon={Zap} description="What starts a review of this repo without a click. All off by default except manual.">
        <TriggersSection ws={ws} provider={repo.provider} repo={repo.name} groups={groups} />
      </Section>
      <PrDescriptionCard ws={ws} provider={repo.provider} repoKey={repo.key} />
    </>
  );

  return (
    <>
      <SheetHeader className="border-b">
        <div className="flex min-w-0 items-center gap-3 pr-8">
          <HostTile host={hostOf(repo)} size="lg" />
          <div className="min-w-0">
            <SheetTitle className="truncate">{repo.name}</SheetTitle>
            <SheetDescription className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="inline-flex items-center gap-1">
                <HostIcon host={hostOf(repo)} className="size-3.5" /> {hostMeta[hostOf(repo)].name}
              </span>
              {repo.path && <span className="min-w-0 truncate font-mono text-xs">{repo.path}</span>}
              {state?.profile.languages.slice(0, 3).map((l) => (
                <span key={l.id} className="inline-flex items-center gap-1">
                  <LangIcon id={l.id} className="size-3.5" /> {langLabel(l.id)}
                </span>
              ))}
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>

      {ref && q.isPending ? (
        <div className="flex-1 space-y-4 p-4" aria-busy>
          <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
            <Spinner /> Reading the base branch's manifests, lockfiles and CI files…
          </p>
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : ref && q.isError ? (
        <div className="flex-1 p-4">
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Couldn't read this repo's setup</AlertTitle>
            <AlertDescription>
              <p>{q.error.message}</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => void q.refetch()}>
                <RotateCcw data-icon="inline-start" /> Try again
              </Button>
            </AlertDescription>
          </Alert>
        </div>
      ) : !state ? (
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
          <Card size="sm">
            <Empty className="p-4">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ScanSearch />
                </EmptyMedia>
                <EmptyTitle>Stack not detected yet</EmptyTitle>
                <EmptyDescription>
                  {ref ? "corev reads the base branch's manifests, lockfiles and CI files. No model runs." : "corev detects a hosted repo's stack from its base branch the first time it reviews one of its pull requests."}
                </EmptyDescription>
              </EmptyHeader>
              {ref && (
                <EmptyContent>
                  <Button size="sm" variant="outline" disabled={detect.isPending} onClick={() => detect.mutate()}>
                    {detect.isPending ? <Spinner data-icon="inline-start" /> : <ScanSearch data-icon="inline-start" />} Detect stack
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          </Card>
          {triggers}
        </div>
      ) : (
        <SetupBody
          // A new detection or applied suggestions start a fresh draft (Save resets it itself).
          key={JSON.stringify([state.detected_at, state.pending.map((i) => i.key)])}
          ws={ws}
          repo={repo}
          state={state}
          readOnly={!ref}
          groups={groups}
          triggers={triggers}
          agentNames={Object.fromEntries((agents.data?.agents ?? []).map((a) => [a.id, a.name]))}
          detecting={detect.isPending}
          onDetect={() => detect.mutate()}
          onState={onState}
          onClose={onClose}
          onRemove={onRemove}
        />
      )}
    </>
  );
}

function SetupBody({
  ws,
  repo,
  state,
  readOnly,
  groups,
  agentNames,
  detecting,
  onDetect,
  onState,
  onClose,
  onRemove,
  triggers,
}: {
  ws: string;
  repo: RepoListItem;
  state: RepoSetupState;
  readOnly: boolean;
  groups: { id: string; name: string }[];
  agentNames: Record<string, string>;
  detecting: boolean;
  onDetect: () => void;
  onState: (s: RepoSetupState) => void;
  onClose: () => void;
  onRemove?: () => void;
  triggers: ReactNode;
}) {
  const [draft, setDraft] = useState<RepoSetupSettings>(state.setup);
  const dirty = !sameSetup(draft, state.setup);
  const edited = new Set(state.edited);

  const save = useWsMutation(ws, (v: { setup: RepoSetupSettings; edited: string[] }) => api<RepoSetupState>(wsPath(ws, "/repos/setup"), { method: "PUT", body: { ref: repo.ref, ...v } }), {
    onSuccess: (s) => {
      setDraft(s.setup);
      onState(s);
    },
    success: `Saved ${repo.name}`,
  });

  const p = state.profile;
  const agentIds = Object.keys(agentNames);
  const unsetAgents = agentIds.filter((id) => !(id in draft.agents));
  const [addAgent, setAddAgent] = useState("");
  const [glob, setGlob] = useState("");
  const setAgent = (id: string, on: boolean | null) =>
    setDraft((d) => {
      const agents = { ...d.agents };
      if (on === null) delete agents[id];
      else agents[id] = on;
      return { ...d, agents };
    });
  const setSkill = (name: string, on: boolean | null) =>
    setDraft((d) => {
      const skills = { ...d.skills };
      if (on === null) delete skills[name];
      else skills[name] = on;
      return { ...d, skills };
    });
  const addGlob = (e: FormEvent) => {
    e.preventDefault();
    const g = glob.trim();
    if (!g || draft.never_send.includes(g)) return;
    setDraft((d) => ({ ...d, never_send: [...d.never_send, g] }));
    setGlob("");
  };

  return (
    <>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-4">
        <Card size="sm" className="mt-4">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ScanSearch className="size-4 text-muted-foreground" /> Stack
            </CardTitle>
            <CardDescription className="flex flex-wrap items-center gap-x-1.5 text-xs">
              <GitCommitHorizontal className="size-3.5" />
              <span>
                {state.base_sha ? (
                  <>
                    base <span className="font-mono">{state.base_sha.slice(0, 7)}</span> ·{" "}
                  </>
                ) : null}
                detected {ago(state.detected_at)}
              </span>
            </CardDescription>
            {!readOnly && (
              <CardAction>
                <Button variant="outline" size="sm" onClick={onDetect} disabled={detecting}>
                  {detecting ? <Spinner data-icon="inline-start" /> : <ScanSearch data-icon="inline-start" />}
                  {detecting ? "Re-detecting…" : "Re-detect"}
                </Button>
              </CardAction>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {p.tech.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Detected:</span>
                {p.tech.map((t) => (
                  <TechChip key={t.id} tech={t} tone="color" />
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No frameworks or tools recognised.</p>
            )}
            <LanguageBar languages={p.languages} total={p.files} />
            {(p.packages.length > 1 || p.migrations.length > 0 || p.ruleFiles.length > 0) && (
              <ul className="space-y-1 text-xs text-muted-foreground">
                {p.packages.length > 1 && (
                  <li className="flex items-start gap-1.5">
                    <FolderGit2 className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      {p.packages.length} package folders{p.monorepo ? ` (${p.monorepo.kinds.join(", ")})` : ""}, each with its own stack.
                    </span>
                  </li>
                )}
                {p.migrations.length > 0 && (
                  <li className="flex items-start gap-1.5">
                    <Route className="mt-0.5 size-3.5 shrink-0" />
                    <span className="min-w-0 break-all">Migrations in {p.migrations.join(", ")}</span>
                  </li>
                )}
                {p.ruleFiles.length > 0 && (
                  <li className="flex items-start gap-1.5">
                    <FileText className="mt-0.5 size-3.5 shrink-0" />
                    <span className="min-w-0 break-all">Rule files: {p.ruleFiles.map((r) => r.path).join(", ")}</span>
                  </li>
                )}
              </ul>
            )}
            {p.sensitive.length > 0 && (
              <Alert>
                <ShieldCheck />
                <AlertTitle>Files that look sensitive</AlertTitle>
                <AlertDescription>
                  <ul className="space-y-0.5">
                    {p.sensitive.map((s) => (
                      <li key={s.pattern} className="break-all font-mono text-xs">
                        {s.pattern}: {s.paths.join(", ")}
                      </li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
            <p className="text-xs text-muted-foreground">Only the base branch is read, never the working copy; no model runs.</p>
          </CardContent>
        </Card>

        {state.pending.length > 0 && <Suggestions ws={ws} repo={repo} state={state} readOnly={readOnly} agentNames={agentNames} onState={onState} />}

        {readOnly && (
          <Alert>
            <Info />
            <AlertDescription>A hosted repo's setup can't be edited here yet. Its triggers are below.</AlertDescription>
          </Alert>
        )}

        <Section title="Defaults" icon={Settings2} description="Used when a review of this repo starts without picking. Inside what the workspace policies allow.">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="repo-group">
                Agent group {edited.has("group") && <EditedBadge />}
              </FieldLabel>
              <Select value={draft.group ?? DEFAULT} disabled={readOnly} onValueChange={(v) => setDraft((d) => ({ ...d, group: v === DEFAULT ? undefined : v }))}>
                <SelectTrigger id="repo-group" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT}>Workspace default</SelectItem>
                  {[...groups, ...(draft.group && !groups.some((g) => g.id === draft.group) ? [{ id: draft.group, name: draft.group }] : [])].map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      {g.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="repo-effort">
                Effort {edited.has("effort") && <EditedBadge />}
              </FieldLabel>
              <Select value={draft.effort ?? DEFAULT} disabled={readOnly} onValueChange={(v) => setDraft((d) => ({ ...d, effort: v === DEFAULT ? undefined : (v as RepoSetupSettings["effort"]) }))}>
                <SelectTrigger id="repo-effort" className="w-full capitalize">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT}>Workspace default</SelectItem>
                  {EFFORTS.map((e) => (
                    <SelectItem key={e} value={e} className="capitalize">
                      {e}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        </Section>

        <Separator />

        <Section title="Agents" icon={Bot} description="Turn agents on or off for this repo. Agents not listed follow the agent group.">
          <div className="divide-y rounded-lg border">
            {Object.entries(draft.agents).map(([id, on]) => (
              <div key={id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Label htmlFor={`agent-${id}`} className="text-sm">
                      {agentNames[id] ?? id}
                    </Label>
                    {edited.has(`agent:${id}`) && <EditedBadge />}
                  </div>
                  <p className="font-mono text-xs text-muted-foreground">{id}</p>
                </div>
                {!readOnly && (
                  <Tip label="Follow the agent group">
                    <Button variant="ghost" size="icon-xs" aria-label={`Stop overriding ${id}`} onClick={() => setAgent(id, null)}>
                      <X />
                    </Button>
                  </Tip>
                )}
                <Switch id={`agent-${id}`} checked={on} disabled={readOnly} onCheckedChange={(v) => setAgent(id, v)} />
              </div>
            ))}
            {Object.keys(draft.agents).length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">Every agent follows the agent group.</p>}
          </div>
          {!readOnly && unsetAgents.length > 0 && (
            <div className="flex gap-2">
              <Select value={addAgent} onValueChange={setAddAgent}>
                <SelectTrigger className="w-full" aria-label="Agent to add">
                  <SelectValue placeholder="Pick an agent" />
                </SelectTrigger>
                <SelectContent>
                  {unsetAgents.map((id) => (
                    <SelectItem key={id} value={id}>
                      <Bot /> {agentNames[id]} <span className="font-mono text-muted-foreground">{id}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                disabled={!addAgent}
                onClick={() => {
                  setAgent(addAgent, true);
                  setAddAgent("");
                }}
              >
                <Plus data-icon="inline-start" /> Add
              </Button>
            </div>
          )}
        </Section>

        <Separator />

        <Section title="Skills" icon={BookOpen} description="Skills turned on or off for this repo, and repo rule files imported as skills.">
          <div className="divide-y rounded-lg border">
            {Object.entries(draft.skills).map(([name, on]) => (
              <div key={name} className="flex items-center gap-3 px-3 py-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <Label htmlFor={`skill-${name}`} className="font-mono text-xs">
                    {name}
                  </Label>
                  {edited.has(`skill:${name}`) && <EditedBadge />}
                </div>
                {!readOnly && (
                  <Tip label="Remove the rule">
                    <Button variant="ghost" size="icon-xs" aria-label={`Remove the rule for ${name}`} onClick={() => setSkill(name, null)}>
                      <X />
                    </Button>
                  </Tip>
                )}
                <Switch id={`skill-${name}`} checked={on} disabled={readOnly} onCheckedChange={(v) => setSkill(name, v)} />
              </div>
            ))}
            {Object.entries(draft.rule_imports).map(([path, r]) => (
              <div key={path} className="flex items-center gap-3 px-3 py-2">
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="break-all font-mono text-xs">{path}</p>
                  <p className="text-xs text-muted-foreground">
                    Imported as <Code>{r.skill}</Code>
                    {r.paths.length ? ` for ${r.paths.join(", ")}` : ""}
                  </p>
                </div>
                {!readOnly && (
                  <Tip label="Stop importing">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Stop importing ${path}`}
                      onClick={() =>
                        setDraft((d) => {
                          const rule_imports = { ...d.rule_imports };
                          delete rule_imports[path];
                          return { ...d, rule_imports };
                        })
                      }
                    >
                      <X />
                    </Button>
                  </Tip>
                )}
              </div>
            ))}
            {Object.keys(draft.skills).length + Object.keys(draft.rule_imports).length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">No skill rules for this repo.</p>}
          </div>
        </Section>

        {Object.keys(draft.routes).length > 0 && (
          <>
            <Separator />
            <Section title="Folder routes" icon={Route} description="Changes under these folders go to these agents and skills.">
              <div className="divide-y rounded-lg border">
                {Object.entries(draft.routes).map(([folder, r]) => (
                  <div key={folder} className="flex items-start gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-all font-mono text-xs font-medium">{folder || "(root)"}/</span>
                        {edited.has(`route:${folder}`) && <EditedBadge />}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {r.agents.map((a) => (
                          <Badge key={a} variant="secondary">
                            <Bot /> {agentNames[a] ?? a}
                          </Badge>
                        ))}
                        {r.skills.map((s) => (
                          <Badge key={s} variant="outline">
                            <BookOpen /> {s}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    {!readOnly && (
                      <Tip label="Remove route">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Remove the route for ${folder || "the root"}`}
                          onClick={() =>
                            setDraft((d) => {
                              const routes = { ...d.routes };
                              delete routes[folder];
                              return { ...d, routes };
                            })
                          }
                        >
                          <X />
                        </Button>
                      </Tip>
                    )}
                  </div>
                ))}
              </div>
            </Section>
          </>
        )}

        <Separator />

        <Section title="Never-send paths" icon={ShieldCheck} description="Agents never read these files, even with read_file. Added to the workspace's own list in Limits & guardrails.">
          <div className="space-y-1.5">
            {draft.never_send.map((g) => (
              <div key={g} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5">
                <span className="min-w-0 flex-1 break-all font-mono text-xs">{g}</span>
                {edited.has(`never-send:${g}`) && <EditedBadge />}
                {!readOnly && (
                  <Tip label="Remove path">
                    <Button variant="ghost" size="icon-xs" aria-label={`Remove ${g}`} onClick={() => setDraft((d) => ({ ...d, never_send: d.never_send.filter((x) => x !== g) }))}>
                      <X />
                    </Button>
                  </Tip>
                )}
              </div>
            ))}
            {draft.never_send.length === 0 && <p className="text-xs text-muted-foreground">No repo never-send paths.</p>}
          </div>
          {!readOnly && (
            <form className="flex gap-2" onSubmit={addGlob}>
              <Input className="font-mono text-xs" placeholder="e.g. **/*.tfvars" value={glob} onChange={(e) => setGlob(e.target.value)} aria-label="New never-send glob" />
              <Button type="submit" variant="outline" disabled={!glob.trim()}>
                <Plus data-icon="inline-start" /> Add
              </Button>
            </form>
          )}
        </Section>

        <Separator />

        {triggers}

        {onRemove && (
          <>
            <Separator />
            <Section title="This workspace" icon={FolderGit2} description="Removing the folder only takes it off this workspace's list. Nothing on disk changes.">
              <Button variant="outline" size="sm" className="text-destructive" onClick={onRemove}>
                <Trash2 data-icon="inline-start" /> Remove from workspace
              </Button>
            </Section>
          </>
        )}
      </div>

      <SheetFooter className="flex-row justify-end border-t">
        <Button variant="outline" onClick={dirty ? () => setDraft(state.setup) : onClose}>
          {dirty ? (
            <>
              <RotateCcw data-icon="inline-start" /> Discard
            </>
          ) : (
            "Close"
          )}
        </Button>
        {!readOnly && (
          <Need ws={ws} perm="repos.manage">
            <Button disabled={!dirty || save.isPending} onClick={() => save.mutate({ setup: draft, edited: changedKeys(state.setup, draft) })}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} Save
            </Button>
          </Need>
        )}
      </SheetFooter>
    </>
  );
}

function Suggestions({ ws, repo, state, readOnly, agentNames, onState }: { ws: string; repo: RepoListItem; state: RepoSetupState; readOnly: boolean; agentNames: Record<string, string>; onState: (s: RepoSetupState) => void }) {
  const applicable = useMemo(() => state.pending.filter((i) => i.kind !== "marketplace").map((i) => i.key), [state.pending]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(applicable));
  const accept = useWsMutation(ws, (keys: string[]) => api<RepoSetupState>(wsPath(ws, "/repos/setup/accept"), { body: { ref: repo.ref, keys } }), {
    onSuccess: onState,
    success: (_s, keys) => `Applied ${keys.length} ${keys.length === 1 ? "suggestion" : "suggestions"}`,
  });

  return (
    <Card size="sm" className="gap-0 border-amber-500/30 py-0">
      <div className="flex flex-wrap items-start gap-3 border-b px-4 py-3">
        <div className="min-w-60 flex-1 space-y-0.5">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <CircleDot className="size-4 text-amber-600 dark:text-amber-400" /> {state.pending.length} {state.pending.length === 1 ? "suggestion" : "suggestions"}
          </h3>
          <p className="text-xs text-muted-foreground">From the detected stack. Nothing changes until you apply it; settings you edited are left alone.</p>
        </div>
        {!readOnly && (
          <div className="flex shrink-0 flex-wrap gap-1.5">
            <Button size="xs" variant="outline" disabled={!picked.size || accept.isPending} onClick={() => accept.mutate([...picked])}>
              {accept.isPending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} Apply selected
            </Button>
            <Button size="xs" disabled={!applicable.length || accept.isPending} onClick={() => accept.mutate(applicable)}>
              <CircleCheck data-icon="inline-start" /> Apply all
            </Button>
          </div>
        )}
      </div>
      {state.changes.length > 0 && (
        <div className="border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          Since the last detection: {state.changes.map((c) => c.reason).join(" · ")}
        </div>
      )}
      <ul className="divide-y">
        {state.pending.map((i) => {
          const d = describeItem(i, (id) => agentNames[id] ?? id);
          const market = i.kind === "marketplace";
          const id = `sugg-${i.key}`;
          return (
            <li key={i.key} className="flex items-start gap-3 px-4 py-2.5">
              {!readOnly && (
                <Checkbox
                  id={id}
                  className="mt-0.5"
                  disabled={market}
                  checked={picked.has(i.key)}
                  onCheckedChange={(v) =>
                    setPicked((s) => {
                      const n = new Set(s);
                      if (v === true) n.add(i.key);
                      else n.delete(i.key);
                      return n;
                    })
                  }
                />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <Label htmlFor={id} className="flex-wrap text-sm font-medium">
                  <d.icon className="size-4 text-muted-foreground" /> <span className="break-words">{d.title}</span>
                  {market && (
                    <Badge variant="outline" className="gap-1 text-muted-foreground">
                      <Store /> Install from Skills
                    </Badge>
                  )}
                </Label>
                <p className="text-xs text-muted-foreground">{i.reason}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

