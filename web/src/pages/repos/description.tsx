// Repo setting: corev writes the PR description with a skill. Off, after approval, or automatic.
// Mockup: mockups/repo/pr-description.tsx. API: /repos/describe (src/api/descriptions.ts).
import { CAP_MAX, DESCRIBE_LABEL, type DescribeConfig, type DescribeMode, type DescribePolicy, type DescribeSettingResponse, type DescriptionListResponse } from "@shared/describe";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, BookOpen, Check, CircleAlert, CircleCheck, CircleDollarSign, CircleDot, FilePen, GitCommitHorizontal, GitPullRequestArrow, Library, Lock, type LucideIcon, MessageSquare, Power, RotateCcw, Tag, UserCheck, Zap } from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn } from "cn";
import { BrandIcon } from "@/components/brand-icon";
import { Hint, IconTip } from "@/components/tips";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMeta } from "@/app/meta";
import { useCan } from "@/lib/can";
import { api, qk, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { isTriggerHost } from "./lib";

const MODES: { value: DescribeMode; label: string; icon: LucideIcon; text: string }[] = [
  { value: "off", label: "Off", icon: Power, text: "corev never touches descriptions." },
  { value: "approval", label: "After approval", icon: UserCheck, text: "corev drafts it. Someone applies it." },
  { value: "auto", label: "Automatic", icon: Zap, text: "corev writes its part by itself." },
];

type Trigger = "on_open" | "on_push" | "comment" | "label";
const TRIGGERS: { value: Trigger; label: string; icon: LucideIcon }[] = [
  { value: "on_open", label: "PR opens", icon: GitPullRequestArrow },
  { value: "on_push", label: "New commits", icon: GitCommitHorizontal },
  { value: "comment", label: "@corev describe", icon: MessageSquare },
  { value: "label", label: DESCRIBE_LABEL, icon: Tag },
];

const LAYER: Record<string, string> = { instance: "the instance", tenant: "this workspace", team: "a team", repo: "this repo" };
const settingKey = (repoKey: string) => ["repos", "describe", repoKey];

/** Only pull requests on a git host have a description. */
export function PrDescriptionCard({ ws, provider, repoKey }: { ws: string; provider: string; repoKey: string }) {
  const q = useWsQuery<DescribeSettingResponse>(ws, `/repos/describe?key=${encodeURIComponent(repoKey)}`, { key: settingKey(repoKey), enabled: isTriggerHost(provider), staleTime: 60_000 });
  if (!isTriggerHost(provider)) return null;
  if (q.isPending) return <Skeleton className="h-36 w-full rounded-xl" aria-label="Loading the PR description setting" />;
  if (q.isError)
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>Couldn't load the PR description setting</AlertTitle>
        <AlertDescription>
          <p>{q.error.message}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => void q.refetch()}>
            <RotateCcw /> Try again
          </Button>
        </AlertDescription>
      </Alert>
    );
  return <DescribeForm key={repoKey} ws={ws} view={q.data} />;
}

function DescribeForm({ ws, view }: { ws: string; view: DescribeSettingResponse }) {
  const qc = useQueryClient();
  const readOnly = !useCan(ws)("repos.manage", view.key);
  // What's on screen. It is saved as soon as it can work: a mode other than Off needs a skill.
  const [cfg, setCfg] = useState<DescribeConfig>(view.config);
  const [cap, setCap] = useState(view.config.cap_usd.toFixed(2));
  const save = useWsMutation(ws, (config: DescribeConfig) => api<{ config: DescribeConfig }>(wsPath(ws, "/repos/describe"), { method: "PUT", body: { key: view.key, config } }), {
    // One at a time, in order: two quick clicks can't land the wrong way round.
    scope: { id: `describe:${ws}:${view.key}` },
    // The list of repos says which ones corev writes for.
    invalidate: [["descriptions"]],
    onSuccess: ({ config }) => qc.setQueryData<DescribeSettingResponse>(qk(ws, ...settingKey(view.key)), (v) => (v ? { ...v, config } : v)),
    onError: () => {
      const saved = qc.getQueryData<DescribeSettingResponse>(qk(ws, ...settingKey(view.key)))?.config ?? view.config;
      setCfg(saved);
      setCap(saved.cap_usd.toFixed(2));
    },
  });
  const change = (patch: Partial<DescribeConfig>) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    if (next.mode === "off" || next.skill) save.mutate(next);
  };

  const { skills } = view;
  const chosen = cfg.skill ? `${cfg.skill.source}/${cfg.skill.name}` : "";
  const missing = !!cfg.skill && !skills[cfg.skill.source].includes(cfg.skill.name);
  const noSkills = !skills.repo.length && !skills.library.length && !cfg.skill;
  const when = TRIGGERS.filter((t) => cfg[t.value]).map((t) => t.value);
  const autoOff = !view.auto.allowed;
  const capValue = Number(cap);
  const capBad = !(capValue > 0 && capValue <= CAP_MAX);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FilePen className="size-4 text-muted-foreground" /> PR description
          <Hint about="what corev writes" className="-ml-1.5">
            corev adds its own part to the description and only ever changes that part. The author's text stays as it is.
          </Hint>
          <span className="ml-auto inline-flex min-h-6 items-center gap-1.5 text-xs font-normal text-muted-foreground" role="status">
            {readOnly ? (
              <IconTip label="View only. Changing this needs repos.manage.">
                <Lock className="size-4" />
              </IconTip>
            ) : save.isPending ? (
              <>
                <Spinner /> Saving
              </>
            ) : cfg.mode !== "off" && !cfg.skill ? (
              "Not saved yet"
            ) : (
              save.isSuccess && (
                <>
                  <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> Saved
                </>
              )
            )}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <ToggleGroup type="single" variant="outline" spacing={1} value={cfg.mode} disabled={readOnly} onValueChange={(v) => v && change({ mode: v as DescribeMode })} className="flex-wrap" aria-label="When corev writes the description">
            {MODES.map((m) => {
              const locked = m.value === "auto" && autoOff;
              return (
                <ToggleGroupItem key={m.value} value={m.value} disabled={readOnly || locked} className="px-3">
                  {locked ? <Lock /> : <m.icon />} {m.label}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
          <p className="text-sm text-muted-foreground">{MODES.find((m) => m.value === cfg.mode)!.text}</p>
          {autoOff && view.edit.allowed && (
            <PolicyNote ws={ws} policy={view.auto} setting="review.auto_description">
              {cfg.mode === "auto" ? "Automatic is off now, so drafts wait for approval." : "Automatic is off."}
            </PolicyNote>
          )}
        </div>

        {cfg.mode !== "off" && !view.edit.allowed && (
          <Alert>
            <CircleAlert className="text-amber-600 dark:text-amber-400" />
            <AlertTitle>corev can't change descriptions here</AlertTitle>
            <AlertDescription>
              <PolicyNote ws={ws} policy={view.edit} setting="review.edit_description">
                Nothing is written until that's allowed.
              </PolicyNote>
            </AlertDescription>
          </Alert>
        )}

        {cfg.mode !== "off" &&
          (noSkills ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4">
                <BookOpen className="size-5 text-muted-foreground" />
                <p className="mr-auto text-sm">No skill to write with yet.</p>
                <Button asChild size="sm" variant="outline">
                  <Link to="/w/$ws/skills" params={{ ws }}>
                    <Library /> Pick from Skills
                  </Link>
                </Button>
              </div>
              {view.repo_note && <p className="text-xs text-muted-foreground">{view.repo_note}</p>}
            </div>
          ) : (
            <>
              <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_9rem]">
                <div className="min-w-0 space-y-2">
                  <div className="flex h-6 items-center">
                    <Label htmlFor="describe-skill">Skill</Label>
                    <Hint about="which version of the skill runs">A repo's skill is read from {view.base_label ?? "the base branch"}{view.base_label ? ", the base branch" : ""}. A PR that changes the skill doesn't use it on itself.</Hint>
                  </div>
                  <Select
                    value={chosen}
                    disabled={readOnly}
                    onValueChange={(v) => {
                      const cut = v.indexOf("/");
                      change({ skill: { source: v.slice(0, cut) as "repo" | "library", name: v.slice(cut + 1) } });
                    }}
                  >
                    <SelectTrigger id="describe-skill" className="w-full" aria-describedby={!cfg.skill || missing || view.repo_note ? "describe-skill-note" : undefined}>
                      <SelectValue placeholder="Pick a skill" />
                    </SelectTrigger>
                    <SelectContent>
                      {(["repo", "library"] as const).map((source) => {
                        const names = [...skills[source], ...(missing && cfg.skill!.source === source ? [cfg.skill!.name] : [])];
                        const Icon = source === "repo" ? BookOpen : Library;
                        return (
                          names.length > 0 && (
                            <SelectGroup key={source}>
                              <SelectLabel>{source === "repo" ? "In this repo" : "Your library"}</SelectLabel>
                              {names.map((s) => (
                                <SelectItem key={s} value={`${source}/${s}`}>
                                  <Icon /> {s}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          )
                        );
                      })}
                    </SelectContent>
                  </Select>
                  <div id="describe-skill-note" className="text-xs text-muted-foreground empty:hidden">
                    {!cfg.skill && <p className="text-amber-700 dark:text-amber-400">Pick a skill to turn this on.</p>}
                    {/* A repo that can't be read says so below: its skill may well be there. */}
                    {missing && !(cfg.skill!.source === "repo" && view.repo_note) && <p className="text-amber-700 dark:text-amber-400">This skill isn't there any more. Pick another one.</p>}
                    {view.repo_note && <p>{view.repo_note}</p>}
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="flex h-6 items-center">
                    <Label htmlFor="describe-cap">Limit per PR</Label>
                    <Hint about="the limit">Counts every rewrite of one PR. At the limit corev stops and leaves the last version.</Hint>
                  </div>
                  <InputGroup className="h-8">
                    <InputGroupAddon>
                      <CircleDollarSign />
                    </InputGroupAddon>
                    <InputGroupInput
                      id="describe-cap"
                      type="number"
                      min={0.01}
                      max={CAP_MAX}
                      step="any"
                      inputMode="decimal"
                      value={cap}
                      disabled={readOnly}
                      aria-invalid={capBad}
                      aria-describedby={capBad ? "describe-cap-error" : undefined}
                      onChange={(e) => setCap(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      onBlur={() => !capBad && capValue !== cfg.cap_usd && change({ cap_usd: capValue })}
                      className="tabular-nums"
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText className="text-xs">USD</InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                  {capBad && (
                    <p id="describe-cap-error" className="text-xs text-destructive">
                      Between 0.01 and {CAP_MAX}.
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <p className="flex h-6 items-center text-sm font-medium" id="describe-when">
                  Write it when
                  <Hint about="the comment and the label">A comment or label with these words asks for it by hand, on any PR.</Hint>
                </p>
                <ToggleGroup
                  type="multiple"
                  variant="outline"
                  size="sm"
                  spacing={1}
                  value={when}
                  disabled={readOnly}
                  onValueChange={(v) => change(Object.fromEntries(TRIGGERS.map((t) => [t.value, v.includes(t.value)])) as Record<Trigger, boolean>)}
                  className="flex-wrap"
                  aria-labelledby="describe-when"
                >
                  {TRIGGERS.map((t) => (
                    <ToggleGroupItem key={t.value} value={t.value} className={cn("px-2.5", cfg[t.value] && "border-primary/40")}>
                      {cfg[t.value] ? <Check className="text-primary" /> : <t.icon className="text-muted-foreground" />} {t.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                {when.length === 0 && <p className="text-xs text-amber-700 dark:text-amber-400">Pick at least one, or nothing starts it.</p>}
              </div>

              {(cfg.mode === "approval" || autoOff) && (
                <div className="space-y-2">
                  <p className="flex h-6 items-center text-sm font-medium">
                    Apply it from
                    <Hint about="who can apply it">Anyone whose role has review.edit_description. Slack shows it in the channels linked to this repo.</Hint>
                  </p>
                  <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
                    <li className="inline-flex items-center gap-2">
                      <UserCheck className="size-4" /> corev
                    </li>
                    <li className="inline-flex items-center gap-2">
                      <BrandIcon brand="slack" /> Slack
                    </li>
                    <li className="inline-flex items-center gap-2">
                      <MessageSquare className="size-4" /> <span className="font-mono text-xs">@corev apply</span>
                    </li>
                  </ul>
                </div>
              )}
            </>
          ))}
        {view.config.mode !== "off" && <Waiting ws={ws} repoKey={view.key} />}
      </CardContent>
    </Card>
  );
}

/** What a policy decides here, who locked it, and where to change it. */
function PolicyNote({ ws, policy, setting, children }: { ws: string; policy: DescribePolicy; setting: string; children: ReactNode }) {
  const enterprise = useMeta()?.edition === "enterprise";
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <Lock className="mt-0.5 size-3.5 shrink-0" />
      <span>
        {children}{" "}
        {policy.lock ? (
          <>
            Locked by {LAYER[policy.lock.layer] ?? policy.lock.layer}
            {policy.lock.by ? ` · set by ${policy.lock.by}` : ""}.
          </>
        ) : (
          <>
            {enterprise ? "An admin can allow" : "Allow"} <span className="font-mono">{setting}</span> in{" "}
            <Link to="/w/$ws/policies" params={{ ws }} className="underline underline-offset-4">
              Policies
            </Link>
            .
          </>
        )}
      </span>
    </p>
  );
}

/** This repo's drafts that wait for someone. */
function Waiting({ ws, repoKey }: { ws: string; repoKey: string }) {
  const q = useWsQuery<DescriptionListResponse>(ws, "/descriptions");
  const items = (q.data?.items ?? []).filter((d) => d.key === repoKey && (d.state === "waiting" || d.state === "edited"));
  if (!items.length) return null;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Waiting for someone</p>
      <ul className="divide-y rounded-lg border">
        {items.slice(0, 5).map((d) => (
          <li key={d.ref}>
            <Link to="/w/$ws/prs/description" params={{ ws }} search={{ ref: d.ref }} className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50">
              <CircleDot aria-hidden className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
              {d.number !== null && <span className="shrink-0 font-mono text-xs text-muted-foreground">#{d.number}</span>}
              <span className="min-w-0 flex-1 truncate">{d.title}</span>
              {d.state === "edited" && <span className="shrink-0 text-xs text-muted-foreground">edited by a person</span>}
              <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
      {items.length > 5 && <p className="text-xs text-muted-foreground">and {items.length - 5} more</p>}
    </div>
  );
}
