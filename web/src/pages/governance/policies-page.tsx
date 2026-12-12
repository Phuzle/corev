import type { PolicyEntry, ResolvedSetting, SettingGroup, SettingMeta } from "@shared/governance";
import { ArrowDownToLine, ArrowRight, Bot, Brain, Briefcase, Check, CircleAlert, CircleDot, Cpu, Database, Eye, FolderGit2, Gauge, Info, Lock, type LucideIcon, Play, RotateCcw, Send, Server, ShieldCheck, UsersRound } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { toast } from "sonner";
import { Locked, PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, wsPath } from "@/lib/client";
import { useQueryClient } from "@tanstack/react-query";
import { qk, useWsQuery } from "@/lib/client";
import { useMeta } from "@/app/meta";
import { Need } from "@/lib/can-gate";
import { formatValue, layerWord, plural, sameValue, useLayer, useRegistry, useResolved, useScopes, useWs } from "./hooks";
import { LoadError, RowsSkeleton, SettingControl } from "./lib";

// Policies (plan §6): every registry setting, per layer. A layer sets a default
// (lower layers may change it) or locks a value (they can't). The instance layer
// is set by flags and the instance settings, and is read-only here.

/** "team" only in Enterprise: between the org and its repos, for the team's members. */
type View = "instance" | "tenant" | "team" | "repo";
type Mode = "inherit" | "default" | "lock";
type Edit = { value: unknown; locked: boolean } | null;

const viewIcon: Record<View | "run", LucideIcon> = { instance: Server, tenant: Briefcase, team: UsersRound, repo: FolderGit2, run: Play };
const groupIcon: Record<SettingGroup, LucideIcon> = { review: Play, memory: Brain, models: Cpu, posting: Send, limits: Gauge, guardrails: ShieldCheck, data: Database, capacity: Bot };

function ViewIcon({ view, className }: { view: View | "run"; className?: string }) {
  const Icon = viewIcon[view];
  return <Icon className={className} />;
}

/** The layers that set a value, highest first, and what each set. */
function Trail({ def, instance, tenant, team, repo, resolved, showRepo }: { def: SettingMeta; instance?: PolicyEntry; tenant?: PolicyEntry; team?: PolicyEntry; repo?: PolicyEntry; resolved?: ResolvedSetting; showRepo: boolean }) {
  const lockedAt = resolved?.locked_by?.layer;
  const steps = [
    ["instance", instance],
    ["tenant", tenant],
    ["team", team],
    ...(showRepo ? [["repo", repo] as const] : []),
  ].filter((s): s is [View, PolicyEntry] => !!s[1]);
  const order: View[] = ["instance", "tenant", "team", "repo"];
  const ignored = (l: View) => !!lockedAt && lockedAt !== l && order.indexOf(l) > order.indexOf(lockedAt as View) && def.merge !== "min" && def.merge !== "max";
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {steps.length === 0 && (
        <Badge variant="outline" className="text-muted-foreground">
          <CircleDot /> corev default
        </Badge>
      )}
      {steps.map(([l, e], i) => (
        <Fragment key={l}>
          {i > 0 && <ArrowRight className="size-3 text-muted-foreground" aria-hidden />}
          <Badge variant="outline" className={ignored(l) ? "max-w-64 text-muted-foreground line-through" : "max-w-64"} title={`${layerWord(l)} · ${e.locked ? "locked" : "default"}${e.by ? ` · set by ${e.by}` : ""}${ignored(l) ? " · ignored: locked above" : ""}`}>
            {e.locked ? <Lock /> : <ViewIcon view={l} />}
            <span className="text-muted-foreground">{layerWord(l)}</span>
            <span className="truncate">{formatValue(def, e.value)}</span>
          </Badge>
        </Fragment>
      ))}
      <span className="ml-1 text-muted-foreground">=</span>
      <span className="min-w-0 truncate font-medium">{resolved ? formatValue(def, resolved.value) : "…"}</span>
    </div>
  );
}

function PolicyRow({
  def,
  view,
  here,
  edit,
  parentValue,
  lockedAbove,
  error,
  onEdit,
  trail,
}: {
  def: SettingMeta;
  view: View;
  here?: PolicyEntry;
  edit: Edit | undefined;
  parentValue: unknown;
  lockedAbove?: ResolvedSetting["locked_by"];
  error?: string;
  onEdit: (e: Edit) => void;
  trail: React.ReactNode;
}) {
  const current: Edit = edit === undefined ? (here ? { value: here.value, locked: !!here.locked } : null) : edit;
  const mode: Mode = current ? (current.locked ? "lock" : "default") : "inherit";
  const value = current ? current.value : parentValue;
  const readOnly = view === "instance";
  const disabled = readOnly || !!lockedAbove;
  const controlId = `policy-${view}-${def.key}`;

  const setMode = (m: string) => {
    if (!m) return;
    if (m === "inherit") onEdit(null);
    else onEdit({ value, locked: m === "lock" });
  };

  const controls = (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
      {!readOnly && (
        <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={mode} onValueChange={setMode} disabled={disabled} aria-label={`${def.label}: inherit, default or lock`}>
          <ToggleGroupItem value="inherit">
            <ArrowDownToLine data-icon="inline-start" /> Inherit
          </ToggleGroupItem>
          <ToggleGroupItem value="default">
            <Check data-icon="inline-start" /> Default
          </ToggleGroupItem>
          <ToggleGroupItem value="lock">
            <Lock data-icon="inline-start" /> Lock
          </ToggleGroupItem>
        </ToggleGroup>
      )}
      <SettingControl id={controlId} def={def} compact value={value} disabled={disabled || mode === "inherit"} onChange={(v) => onEdit({ value: v, locked: mode === "lock" })} />
    </div>
  );

  return (
    <div className="space-y-2.5 px-4 py-3.5" data-dirty={edit !== undefined || undefined}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-0.5 lg:max-w-sm">
          <label htmlFor={controlId} className="flex items-center gap-2 text-sm font-medium">
            {def.label}
            {edit !== undefined && <Badge variant="secondary">Unsaved</Badge>}
          </label>
          {def.help && <p className="text-xs text-muted-foreground">{def.help}</p>}
          <p className="font-mono text-xs text-muted-foreground">{def.key}</p>
        </div>
        {lockedAbove ? (
          <Locked layer={layerWord(lockedAbove.layer)} by={lockedAbove.by} className="w-full sm:w-auto">
            {controls}
          </Locked>
        ) : (
          controls
        )}
      </div>
      {trail}
      {lockedAbove && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3" aria-hidden /> Locked at the {layerWord(lockedAbove.layer)} level{lockedAbove.by ? ` by ${lockedAbove.by}` : ""}: this layer can't change it.
        </p>
      )}
      {error && (
        <p role="alert" className="flex items-start gap-1 text-xs text-destructive">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> Not saved: {error}
        </p>
      )}
    </div>
  );
}

export default function Page() {
  const ws = useWs();
  const qc = useQueryClient();
  const registry = useRegistry(ws);
  const scopes = useScopes(ws);
  const [view, setView] = useState<View>("tenant");
  const [repo, setRepo] = useState("");
  const [team, setTeam] = useState("");
  const enterprise = useMeta()?.edition === "enterprise";
  const tenantWord = enterprise ? "Organization" : "Workspace";
  const teams = useWsQuery<{ id: string; name: string }[]>(ws, "/teams", { enabled: enterprise });
  const [newRepo, setNewRepo] = useState("");
  const [previewRepo, setPreviewRepo] = useState("");
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const tenantLayer = useLayer(ws, "tenant");
  const repoLayer = useLayer(ws, "repo", repo, view === "repo" && !!repo);
  const teamLayer = useLayer(ws, "team", team, view === "team" && !!team);
  const resolvedTop = useResolved(ws);
  const resolvedRepo = useResolved(ws, view === "repo" && repo ? repo : undefined);
  const preview = useResolved(ws, previewRepo || undefined);

  const repoOptions = useMemo(() => [...new Set([...(scopes.data?.with_entries ?? []), ...(scopes.data?.seen ?? [])])].sort(), [scopes.data]);
  const activeRepo = view === "repo" ? repo : view === "team" ? team : "";
  const layerEntries = view === "instance" ? scopes.data?.instance : view === "tenant" ? tenantLayer.data : view === "team" ? teamLayer.data : repoLayer.data;
  const dirty = Object.keys(edits).length;

  const switchView = (v: View) => {
    if (dirty && !confirm(`Discard ${plural(dirty, "unsaved change")}?`)) return;
    setEdits({});
    setErrors({});
    setView(v);
  };

  const save = async () => {
    setSaving(true);
    const failed: Record<string, string> = {};
    let ok = 0;
    for (const [key, e] of Object.entries(edits)) {
      try {
        await api(wsPath(ws, "/policy"), { method: "PUT", body: { layer: view === "instance" ? "tenant" : view, scope: activeRepo || undefined, key, value: e ? e.value : null, locked: e?.locked ?? false } });
        ok++;
      } catch (err) {
        failed[key] = (err as Error).message;
      }
    }
    setSaving(false);
    setErrors(failed);
    setEdits((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => k in failed)));
    void qc.invalidateQueries({ queryKey: qk(ws, "policy") });
    void qc.invalidateQueries({ queryKey: qk(ws, "usage") });
    if (ok) toast.success(`Saved ${plural(ok, "change")}`, { description: "Applies from the next run." });
    if (Object.keys(failed).length) toast.error(`Couldn't save ${plural(Object.keys(failed).length, "setting")}`, { description: Object.values(failed)[0] });
  };

  const settings = registry.data?.settings ?? [];
  const forView = (d: SettingMeta) => (enterprise || !d.enterprise) && (view === "instance" ? true : d.layers.includes(view));

  const loading =
    registry.isLoading || scopes.isLoading || resolvedTop.isLoading || (view === "tenant" && tenantLayer.isLoading) || (view === "team" && !!team && teamLayer.isLoading) || (view === "repo" && !!repo && (repoLayer.isLoading || resolvedRepo.isLoading));
  const loadError = registry.error ?? scopes.error ?? resolvedTop.error ?? tenantLayer.error ?? teamLayer.error ?? repoLayer.error;

  return (
    <>
      <PageHeader
        title="Policies"
        description="Set a default that lower layers can change, or lock a value so they can't. Each setting shows which layers set it and the value a run gets."
        actions={
          view !== "instance" && (
            <>
              <Button variant="outline" disabled={!dirty || saving} onClick={() => (setEdits({}), setErrors({}))}>
                <RotateCcw data-icon="inline-start" /> Discard
              </Button>
              <Need ws={ws} perm="policy.manage">
                <Button disabled={!dirty || saving} onClick={save}>
                  {saving ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} Save{dirty ? ` ${plural(dirty, "change")}` : ""}
                </Button>
              </Need>
            </>
          )
        }
      />

      <div className="mb-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => v && switchView(v as View)} className="flex-wrap" aria-label="Policy layer">
            <ToggleGroupItem value="instance">
              <Server /> Instance
            </ToggleGroupItem>
            <ToggleGroupItem value="tenant">
              <Briefcase /> {tenantWord}
            </ToggleGroupItem>
            {enterprise && (
              <ToggleGroupItem value="team">
                <UsersRound /> Team
              </ToggleGroupItem>
            )}
            <ToggleGroupItem value="repo">
              <FolderGit2 /> Repository
            </ToggleGroupItem>
          </ToggleGroup>
          {view === "team" && (
            <Select value={team} onValueChange={(v) => (dirty && !confirm(`Discard ${plural(dirty, "unsaved change")}?`) ? null : (setEdits({}), setErrors({}), setTeam(v)))}>
              <SelectTrigger size="sm" className="w-full sm:w-60" aria-label="Team">
                <SelectValue placeholder={teams.data?.length ? "Pick a team…" : "No teams yet"} />
              </SelectTrigger>
              <SelectContent>
                {(teams.data ?? []).map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    <UsersRound /> {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {view === "repo" && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Select value={repo} onValueChange={(v) => (dirty && !confirm(`Discard ${plural(dirty, "unsaved change")}?`) ? null : (setEdits({}), setErrors({}), setRepo(v)))}>
                <SelectTrigger size="sm" className="w-full sm:w-60" aria-label="Repository">
                  <SelectValue placeholder={repoOptions.length ? "Pick a repository…" : "No repositories yet"} />
                </SelectTrigger>
                <SelectContent>
                  {repoOptions.map((r) => (
                    <SelectItem key={r} value={r}>
                      <FolderGit2 /> {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const r = newRepo.trim();
                  if (!r) return;
                  setRepo(r);
                  setNewRepo("");
                  setEdits({});
                }}
              >
                <Input className="h-8 w-full font-mono text-xs sm:w-44" placeholder="owner/repo" aria-label="Another repository" value={newRepo} onChange={(e) => setNewRepo(e.target.value)} />
                <Button type="submit" variant="outline" size="sm" disabled={!newRepo.trim()}>
                  <FolderGit2 data-icon="inline-start" /> Open
                </Button>
              </form>
            </div>
          )}
        </div>

        <Card size="sm" className="bg-muted/30">
          <CardContent className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <Info className="mr-1 size-4 text-muted-foreground" aria-hidden />
              {(enterprise ? (["instance", "tenant", "team", "repo", "run"] as const) : (["instance", "tenant", "repo", "run"] as const)).map((l, i) => (
                <Fragment key={l}>
                  {i > 0 && <ArrowRight className="size-3 text-muted-foreground" aria-hidden />}
                  <Badge variant={l === view ? "default" : "outline"}>
                    <ViewIcon view={l} /> {l === "run" ? "This run" : l === "tenant" ? tenantWord : l === "team" ? "Team" : l === "repo" ? "Repository" : "Instance"}
                  </Badge>
                </Fragment>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              A run is resolved from left to right. A <span className="font-medium text-foreground">default</span> can be changed by any layer after it. A <span className="font-medium text-foreground">lock</span> can't: later layers and the run dialog
              see the value greyed out, with where it was locked.
              {view === "instance" && " The instance layer comes from flags and instance settings; it's read-only here."}
              {view === "team" && " A team's layer applies to runs its members start. Someone in several teams gets them in name order."}
            </p>
          </CardContent>
        </Card>
      </div>

      {loadError && <LoadError what="policies" error={loadError} />}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          {view === "team" && !team ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <UsersRound className="size-4 text-muted-foreground" aria-hidden /> Pick a team
                </CardTitle>
                <CardDescription>Team policies apply to reviews its members run, on top of the organization's and under each repository's. A lock here wins over the repository's value.</CardDescription>
              </CardHeader>
            </Card>
          ) : view === "repo" && !repo ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FolderGit2 className="size-4 text-muted-foreground" aria-hidden /> Pick a repository
                </CardTitle>
                <CardDescription>Repo policies apply to reviews of that repository, on top of the workspace's. Pick one corev has reviewed, or type owner/repo.</CardDescription>
              </CardHeader>
            </Card>
          ) : loading ? (
            <RowsSkeleton rows={6} />
          ) : (
            registry.data?.groups.map((g) => {
              const items = settings.filter((d) => d.group === g.id && forView(d));
              if (!items.length) return null;
              const resolved = view === "repo" ? resolvedRepo.data : resolvedTop.data;
              return (
                <Card key={g.id} className="gap-0 py-0">
                  <CardHeader className="border-b py-3">
                    <CardTitle className="flex items-center gap-2">
                      <GroupIcon group={g.id} /> {g.label}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="divide-y px-0">
                    {items.map((def) => {
                      const r = resolved?.[def.key];
                      const lockedAbove =
                        view === "instance"
                          ? undefined
                          : view === "tenant"
                            ? r?.locked_by?.layer === "instance"
                              ? r.locked_by
                              : undefined
                            : view === "team"
                              ? r?.locked_by && (r.locked_by.layer === "instance" || r.locked_by.layer === "tenant")
                                ? r.locked_by
                                : undefined
                              : r?.locked_by && r.locked_by.layer !== "repo"
                                ? r.locked_by
                                : undefined;
                      // What this layer inherits: the value with this layer's own entry left out.
                      const parentValue =
                        view === "repo"
                          ? resolvedTop.data?.[def.key]?.value
                          : view === "team"
                            ? (tenantLayer.data?.[def.key]?.value ?? scopes.data?.instance[def.key]?.value ?? def.default)
                            : view === "tenant"
                              ? (scopes.data?.instance[def.key]?.value ?? def.default)
                              : def.default;
                      return (
                        <PolicyRow
                          key={def.key}
                          def={def}
                          view={view}
                          here={layerEntries?.[def.key]}
                          edit={edits[def.key]}
                          parentValue={parentValue}
                          lockedAbove={lockedAbove}
                          error={errors[def.key]}
                          onEdit={(e) => {
                            const stored = layerEntries?.[def.key];
                            const same = e === null ? !stored : !!stored && sameValue(stored.value, e.value) && !!stored.locked === e.locked;
                            setEdits((cur) => {
                              const next = { ...cur };
                              if (same) delete next[def.key];
                              else next[def.key] = e;
                              return next;
                            });
                          }}
                          trail={<Trail def={def} instance={scopes.data?.instance[def.key]} tenant={tenantLayer.data?.[def.key]} team={view === "team" ? teamLayer.data?.[def.key] : undefined} repo={repoLayer.data?.[def.key]} resolved={r} showRepo={view === "repo"} />}
                        />
                      );
                    })}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>

        <div className="min-w-0">
          <Card className="xl:sticky xl:top-20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Eye className="size-4 text-muted-foreground" aria-hidden /> What a run gets
              </CardTitle>
              <CardDescription>Every setting after every layer, as saved.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Field>
                <FieldLabel htmlFor="preview-repo">Repository</FieldLabel>
                <Select value={previewRepo || "__none"} onValueChange={(v) => setPreviewRepo(v === "__none" ? "" : v)}>
                  <SelectTrigger id="preview-repo" size="sm" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">
                      <Briefcase /> Workspace only
                    </SelectItem>
                    {repoOptions.map((r) => (
                      <SelectItem key={r} value={r}>
                        <FolderGit2 /> {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>Unsaved changes aren't included.</FieldDescription>
              </Field>
              {preview.error ? (
                <p className="text-sm text-destructive">{preview.error.message}</p>
              ) : !preview.data ? (
                <RowsSkeleton rows={3} />
              ) : (
                <ul className="divide-y rounded-lg border">
                  {settings
                    .filter((d) => !d.enterprise && d.group !== "capacity")
                    .map((d) => {
                      const r = preview.data[d.key];
                      return (
                        <li key={d.key} className="flex items-baseline justify-between gap-3 px-3 py-2 text-xs">
                          <span className="min-w-0 truncate text-muted-foreground">{d.label}</span>
                          <span className="flex min-w-0 items-center gap-1 text-right">
                            {r?.locked_by && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Locked" />}
                            <span className="truncate font-medium">{formatValue(d, r?.value)}</span>
                            <span className="shrink-0 text-muted-foreground">· {layerWord(r?.source ?? "default")}</span>
                          </span>
                        </li>
                      );
                    })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function GroupIcon({ group }: { group: SettingGroup }) {
  const Icon = groupIcon[group] ?? ShieldCheck;
  return <Icon className="size-4 text-muted-foreground" aria-hidden />;
}
