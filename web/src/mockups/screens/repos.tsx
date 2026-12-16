import { BookOpen, Check, CircleCheck, CircleDot, Copy, Database, Eye, FileCode2, FilterX, FolderGit2, FolderPlus, GitCommitHorizontal, KeyRound, Layers, MessageSquare, MousePointerClick, Plus, RefreshCw, ScanSearch, Search, SearchX, Send, Settings2, ShieldCheck, SlidersHorizontal, Tag, Trash2, UserCheck, UsersRound, Webhook, Workflow, X, Zap, type LucideIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows, useSelection } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { addableRepos, agentGroups, commentAllowlist, type Edition, type Effort, efforts, gitConnectors, type HostId, hostMeta, modeFromRepo, neverSendPaths, policies, type Repo, type RepoMode, repos, runLocks, skills, triggerHelp, type TriggerId, triggerLabels, triggerOrder } from "../data";
import { Code, HostIcon, HostTile, Locked, LockBadge, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { RepoProfileCard } from "../repo/profile";

// ───────────────────────── helpers ─────────────────────────

const modeIcon: Record<RepoMode, LucideIcon> = { review: Eye, approve: UserCheck, auto: Send };

function ModeIcon({ mode, className }: { mode: RepoMode; className?: string }) {
  const Icon = modeIcon[mode];
  return <Icon className={className} />;
}

/** How a review can start. Slack is a product, so it gets its mark. */
function TriggerIcon({ t, className }: { t: TriggerId; className?: string }) {
  if (t === "slack") return <BrandIcon brand="slack" tone="mono" fallback={MessageSquare} className={className} />;
  const Icon = { manual: MousePointerClick, comment: MessageSquare, label: Tag, auto: GitCommitHorizontal }[t];
  return <Icon className={className} />;
}

/** A language's mark; SQL and unknown languages get a lucide icon. */
function LangIcon({ name, className }: { name: string; className?: string }) {
  return <BrandIcon brand={guessBrand(name)} tone="mono" fallback={/sql/i.test(name) ? Database : FileCode2} className={className} />;
}

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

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

function neverSendLock(layer: string, edition: Edition): { layer: string; by: string } {
  if (edition === "personal") return { layer: "workspace Personal", by: layer === "instance" ? "corev defaults" : "you" };
  if (layer === "instance") return { layer: "instance", by: "setup" };
  if (layer === "org") return { layer: "org Acme Inc.", by: "Maya Chen" };
  return { layer, by: "Kenji Tanaka" };
}

function copy(text: string) {
  void navigator.clipboard?.writeText(text);
  toast.success("Copied");
}

// ───────────────────────── repo settings sheet ─────────────────────────

function RepoSheet({ repo, onClose }: { repo: Repo; onClose: () => void }) {
  const { edition, go } = useNav();
  const isPayments = repo.name === "acme/payments";
  const isLocal = repo.host === "local";
  const groupEffort = agentGroups.find((g) => g.name === repo.defaultGroup)?.effort ?? "medium";

  const [group, setGroup] = useState(repo.defaultGroup);
  const [effort, setEffort] = useState<Effort>(isPayments ? "high" : groupEffort);
  const [mode, setMode] = useState<RepoMode>(modeFromRepo[repo.mode]);
  const [triggers, setTriggers] = useState(() => new Set<TriggerId>(repo.triggers));
  const [delivery, setDelivery] = useState<"webhook" | "polling">(repo.delivery === "webhook" ? "webhook" : "polling");
  const [pollEvery, setPollEvery] = useState(repo.delivery === "polling 2 min" ? "2" : "5");
  const [exclude, setExclude] = useState(repo.exclude);
  const [glob, setGlob] = useState("");
  const [allow, setAllow] = useState(commentAllowlist);
  const [user, setUser] = useState("");
  const [secretReplaced, setSecretReplaced] = useState(false);

  const autopostLock = runLocks[edition].autopost;
  const inheritedExclude = edition === "enterprise" ? policies.find((p) => p.id === "exclude")?.entries.find((e) => e.layer === "org") : undefined;
  const needsDelivery = !isLocal && (triggers.has("comment") || triggers.has("label") || triggers.has("auto"));
  const base = edition === "enterprise" ? "https://corev.acme.dev" : "http://corev.localhost:4985";
  const hookUrl = `${base}/api/hooks/${repo.host}/${repo.id}`;
  const nsPaths = neverSendPaths.filter((p) => {
    if (!p.layer.startsWith("team")) return true;
    return edition === "enterprise" && p.layer === `team ${repo.team}`;
  });
  const repoSkills = skills.filter((s) => s.source === "repo" && s.repo?.startsWith(`${repo.name} `));

  const modes: { value: RepoMode; title: string; description: string }[] = [
    { value: "review", title: "Review only", description: "Findings stay in corev." },
    { value: "approve", title: "Post after approval", description: "Someone approves, then corev posts." },
    { value: "auto", title: "Auto-post", description: edition === "enterprise" ? "Posts when done. Needs review.autopost." : "Posts as soon as the review is done." },
  ];

  const toggle = (t: TriggerId, on: boolean) => {
    const next = new Set(triggers);
    if (on) next.add(t);
    else next.delete(t);
    setTriggers(next);
  };

  return (
    <>
      <SheetHeader className="border-b">
        <div className="flex min-w-0 items-center gap-3 pr-8">
          <HostTile host={repo.host} size="lg" />
          <div className="min-w-0">
            <SheetTitle className="truncate">{repo.name}</SheetTitle>
            <SheetDescription className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
              {edition === "enterprise" && repo.team && (
                <span className="inline-flex items-center gap-1">
                  <UsersRound className="size-3.5" /> Team {repo.team}
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <HostIcon host={repo.host} className="size-3.5" /> {hostMeta[repo.host].name}
              </span>
              {repo.languages.map((l) => (
                <span key={l} className="inline-flex items-center gap-1">
                  <LangIcon name={l} className="size-3.5" /> {l}
                </span>
              ))}
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-4">
        <RepoProfileCard repo={repo.name} className="mt-4" />
        <Section title="Defaults" icon={Settings2} description={`Used when a review starts without picking. Inside what the ${edition === "enterprise" ? "org and team" : "workspace"} policies allow.`}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>Agent group</FieldLabel>
              <Select value={group} onValueChange={setGroup}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {agentGroups.map((g) => (
                    <SelectItem key={g.id} value={g.name}>
                      <Workflow /> {g.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Effort</FieldLabel>
              <Select value={effort} onValueChange={(v) => setEffort(v as Effort)}>
                <SelectTrigger className="w-full capitalize">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {efforts.map((e) => (
                    <SelectItem key={e} value={e} className="capitalize" disabled={isPayments && (e === "low" || e === "medium")}>
                      {e}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {isPayments && <FieldDescription>Policy: at least high.</FieldDescription>}
            </Field>
          </div>
          <Field>
            <FieldLabel>Mode</FieldLabel>
            <RadioGroup value={mode} onValueChange={(v) => setMode(v as RepoMode)} className="gap-2">
              {modes.map((m) => {
                const locked = isPayments && m.value === "auto";
                const card = (
                  <FieldLabel htmlFor={`mode-${m.value}`} className="w-full">
                    <Field orientation="horizontal" data-disabled={locked ? "true" : undefined}>
                      <RadioGroupItem value={m.value} id={`mode-${m.value}`} disabled={locked} />
                      <FieldContent>
                        <FieldTitle>
                          <ModeIcon mode={m.value} className="size-4 text-muted-foreground" /> {m.title}
                        </FieldTitle>
                        <FieldDescription>{m.description}</FieldDescription>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                );
                return locked ? (
                  <Locked key={m.value} layer={autopostLock.layer} by={autopostLock.by} className="w-full">
                    {card}
                  </Locked>
                ) : (
                  <div key={m.value}>{card}</div>
                );
              })}
            </RadioGroup>
            {isPayments && (
              <FieldDescription>
                Auto-post is locked off for this repo.{" "}
                <Button variant="link" size="xs" className="h-auto px-0" onClick={() => go("policies")}>
                  <SlidersHorizontal data-icon="inline-start" /> See Policies
                </Button>
              </FieldDescription>
            )}
          </Field>
        </Section>

        <Separator />

        <Section title="Triggers" icon={Zap} description="All off by default except manual.">
          <div className="divide-y rounded-lg border">
            {triggerOrder.map((t) => {
              const on = t === "manual" || triggers.has(t);
              const disabled = t === "manual" || isLocal;
              return (
                <div key={t} className="space-y-2 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <Label htmlFor={`trig-${t}`} className="text-sm">
                        <TriggerIcon t={t} className="size-4 text-muted-foreground" /> {triggerLabels[t]}
                      </Label>
                      <p className="text-xs text-muted-foreground">{isLocal && t !== "manual" ? "Local repos are reviewed on demand only." : triggerHelp[t]}</p>
                    </div>
                    <Switch id={`trig-${t}`} checked={on} disabled={disabled} onCheckedChange={(v) => toggle(t, v)} />
                  </div>
                  {t === "comment" && on && !isLocal && (
                    <div className="rounded-md bg-muted/50 p-2.5 text-xs text-muted-foreground">
                      {edition === "enterprise" ? (
                        <>
                          Runs only when the commenter maps to a member with <Code>review.run</Code>. Others get a short reply saying they can't start reviews.
                        </>
                      ) : (
                        <div className="space-y-2">
                          <p>Runs only for these users. Comments from anyone else are ignored.</p>
                          <div className="flex flex-wrap gap-1">
                            {allow.map((u) => (
                              <Badge key={u} variant="outline" className="gap-1 pr-1 font-mono">
                                {u}
                                <Tip label="Remove user">
                                  <Button variant="ghost" size="icon-xs" className="size-4" aria-label={`Remove ${u}`} onClick={() => setAllow(allow.filter((x) => x !== u))}>
                                    <X />
                                  </Button>
                                </Tip>
                              </Badge>
                            ))}
                          </div>
                          <div className="flex gap-2">
                            <Input className="h-7 font-mono text-xs" placeholder="@username" value={user} onChange={(e) => setUser(e.target.value)} />
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!user.trim()}
                              onClick={() => {
                                setAllow([...allow, user.trim().startsWith("@") ? user.trim() : `@${user.trim()}`]);
                                setUser("");
                              }}
                            >
                              <Plus data-icon="inline-start" /> Add
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {needsDelivery ? (
            <div className="space-y-3 rounded-lg border p-3">
              <Field>
                <FieldLabel>How events arrive</FieldLabel>
                <RadioGroup value={delivery} onValueChange={(v) => setDelivery(v as "webhook" | "polling")} className="grid-cols-2">
                  <FieldLabel htmlFor="del-webhook">
                    <Field orientation="horizontal">
                      <RadioGroupItem value="webhook" id="del-webhook" />
                      <FieldContent>
                        <FieldTitle>
                          <Webhook className="size-4 text-muted-foreground" /> Webhook
                        </FieldTitle>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                  <FieldLabel htmlFor="del-polling">
                    <Field orientation="horizontal">
                      <RadioGroupItem value="polling" id="del-polling" />
                      <FieldContent>
                        <FieldTitle>
                          <RefreshCw className="size-4 text-muted-foreground" /> Polling
                        </FieldTitle>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                </RadioGroup>
              </Field>
              {delivery === "webhook" ? (
                <div className="space-y-3">
                  <Field>
                    <FieldLabel htmlFor="hook-url">Webhook URL</FieldLabel>
                    <InputGroup>
                      <InputGroupInput id="hook-url" readOnly value={hookUrl} className="font-mono text-xs" />
                      <InputGroupAddon align="inline-end">
                        <Tip label="Copy webhook URL">
                          <Button variant="ghost" size="icon-xs" aria-label="Copy webhook URL" onClick={() => copy(hookUrl)}>
                            <Copy />
                          </Button>
                        </Tip>
                      </InputGroupAddon>
                    </InputGroup>
                    {edition === "personal" && <FieldDescription>The host has to reach this URL. On a laptop, polling is easier.</FieldDescription>}
                  </Field>
                  <Field>
                    <FieldLabel>HMAC secret</FieldLabel>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-mono text-xs">{secretReplaced ? "••••••••••••••••c71d" : "••••••••••••••••3f9a"}</span>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          setSecretReplaced(true);
                          toast.success("New HMAC secret generated", { description: "Paste it into the webhook settings on the host. The old one stops working now." });
                        }}
                      >
                        <KeyRound data-icon="inline-start" /> Replace
                      </Button>
                    </div>
                    <FieldDescription>Requests without a valid signature are dropped. corev never shows a saved secret.</FieldDescription>
                  </Field>
                </div>
              ) : (
                <Field>
                  <FieldLabel>Check every</FieldLabel>
                  <Select value={pollEvery} onValueChange={setPollEvery}>
                    <SelectTrigger className="w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["1", "2", "5", "15"].map((m) => (
                        <SelectItem key={m} value={m}>{m} min</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>Works without a public URL. Uses ETags, so unchanged checks don't count against the host's rate limit.</FieldDescription>
                </Field>
              )}
            </div>
          ) : (
            !isLocal && <p className="text-xs text-muted-foreground">Turn on a comment, label or pull request trigger to choose how events arrive.</p>
          )}
        </Section>

        <Separator />

        <Section title="Exclusions" icon={FilterX} description="Files matching these globs are left out of reviews for this repo.">
          {inheritedExclude && (
            <p className="text-xs text-muted-foreground">
              Inherited from org Acme Inc.: <span className="font-mono">{inheritedExclude.value}</span>
            </p>
          )}
          <div className="space-y-1.5">
            {exclude.map((g) => (
              <div key={g} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5">
                <span className="min-w-0 flex-1 break-all font-mono text-xs">{g}</span>
                <Tip label="Remove exclusion">
                  <Button variant="ghost" size="icon-xs" aria-label={`Remove ${g}`} onClick={() => setExclude(exclude.filter((x) => x !== g))}>
                    <X />
                  </Button>
                </Tip>
              </div>
            ))}
            {exclude.length === 0 && <p className="text-xs text-muted-foreground">No repo exclusions.</p>}
          </div>
          <div className="flex gap-2">
            <Input className="font-mono text-xs" placeholder="e.g. **/*.generated.ts" value={glob} onChange={(e) => setGlob(e.target.value)} aria-label="New exclusion glob" />
            <Button
              variant="outline"
              disabled={!glob.trim()}
              onClick={() => {
                setExclude([...exclude, glob.trim()]);
                setGlob("");
              }}
            >
              <Plus data-icon="inline-start" /> Add
            </Button>
          </div>
        </Section>

        <Separator />

        <Section title="Never-send paths" icon={ShieldCheck} description="Never read by agents, even with read_file. Set in Limits & guardrails; repos can't remove them.">
          <div className="space-y-1.5">
            {nsPaths.map((p) => {
              const lock = neverSendLock(p.layer, edition);
              return (
                <div key={p.glob} className="flex items-center gap-2 rounded-md border bg-muted/30 px-2.5 py-1.5">
                  <span className="min-w-0 flex-1 break-all font-mono text-xs">{p.glob}</span>
                  {p.locked ? (
                    <LockBadge layer={lock.layer} by={lock.by} />
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground">
                      <Layers /> from {lock.layer}
                    </Badge>
                  )}
                </div>
              );
            })}
          </div>
        </Section>

        <Separator />

        <Section title="Repo skills" icon={BookOpen} description="Read from the base branch only. Skills added in a pull request are ignored until merged.">
          {repoSkills.length > 0 ? (
            <div className="space-y-2">
              {repoSkills.map((s) => (
                <div key={s.id} className="flex items-start gap-3 rounded-lg border p-3">
                  <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-medium">{s.id}</span>
                      <Badge variant="outline" className="text-muted-foreground">{s.updated}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{s.description}</p>
                    <p className="break-all font-mono text-[11px] text-muted-foreground">{s.repo?.split(" · ")[1]}{s.id}/SKILL.md</p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              None found in <Code>.corev/skills/</Code> or <Code>.claude/skills/</Code> on the default branch.
            </p>
          )}
        </Section>
      </div>

      <SheetFooter className="flex-row justify-end border-t">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button
          onClick={() => {
            onClose();
            toast.success(`Saved ${repo.name}`, { description: `${group} · ${effort} effort · ${modes.find((m) => m.value === mode)?.title}` });
          }}
        >
          <Check data-icon="inline-start" /> Save
        </Button>
      </SheetFooter>
    </>
  );
}

// ───────────────────────── add repository ─────────────────────────

function AddRepoDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { edition } = useNav();
  const connectors = gitConnectors.filter((g) => g.editions.includes(edition));
  const [connector, setConnector] = useState(connectors[0]?.id ?? "g1");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const options = (addableRepos[connector] ?? []).filter((r) => r.toLowerCase().includes(query.trim().toLowerCase()));

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setPicked(new Set());
      setQuery("");
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add repositories</DialogTitle>
          <DialogDescription>New repos start with manual reviews only and inherit the {edition === "enterprise" ? "org and team" : "workspace"} policies.</DialogDescription>
        </DialogHeader>
        <div className="-mx-4 min-h-0 flex-1 space-y-3 overflow-y-auto px-4">
          <Field>
            <FieldLabel>Connector</FieldLabel>
            <Select
              value={connector}
              onValueChange={(v) => {
                setConnector(v);
                setPicked(new Set());
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {connectors.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    <HostTile host={c.host} size="sm" /> {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <InputGroup>
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search repositories" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search repositories" />
          </InputGroup>
          <div className="divide-y rounded-lg border">
            {options.map((r) => (
              <Label key={r} className="cursor-pointer gap-3 px-3 py-2.5 font-normal hover:bg-muted/50">
                <Checkbox
                  checked={picked.has(r)}
                  onCheckedChange={(v) => {
                    const next = new Set(picked);
                    if (v) next.add(r);
                    else next.delete(r);
                    setPicked(next);
                  }}
                />
                <FolderGit2 className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{r}</span>
              </Label>
            ))}
            {options.length === 0 && (
              <p className="flex items-center justify-center gap-2 px-3 py-6 text-sm text-muted-foreground">
                <SearchX className="size-4" /> No repositories match.
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
          <Button
            disabled={picked.size === 0}
            onClick={() => {
              toast.success(`Added ${picked.size} ${picked.size === 1 ? "repository" : "repositories"}`, { description: "Manual reviews only until you turn on other triggers." });
              close(false);
            }}
          >
            <Plus data-icon="inline-start" /> Add {picked.size > 0 ? picked.size : ""} {picked.size === 1 ? "repository" : "repositories"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── page ─────────────────────────

// The list matches the Repositories page: cards or table, multi-select filters in the address
// (?host=…&setup=…&group=…), and bulk Detect again / Remove for the selection.

type SetupStatus = "ready" | "suggestions" | "none";
const setupOf: Record<string, SetupStatus> = { r1: "ready", r2: "suggestions", r3: "ready", r4: "suggestions", r5: "ready", r6: "none", r7: "ready", r8: "ready" };
const setupMeta: Record<SetupStatus, { label: string; icon: LucideIcon; tone: string }> = {
  ready: { label: "Set up", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" },
  suggestions: { label: "Suggestions waiting", icon: CircleDot, tone: "text-amber-600 dark:text-amber-400" },
  none: { label: "Not detected", icon: ScanSearch, tone: "text-muted-foreground" },
};

function SetupBadge({ r }: { r: Repo }) {
  const st = setupOf[r.id] ?? "none";
  const M = setupMeta[st].icon;
  return (
    <Badge variant="outline" className="gap-1">
      <M className={setupMeta[st].tone} /> {setupMeta[st].label}
    </Badge>
  );
}

function Stack({ r, max = 3 }: { r: Repo; max?: number }) {
  if (!r.languages.length) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex max-w-72 flex-wrap gap-1">
      {r.languages.slice(0, max).map((l) => (
        <Badge key={l} variant="secondary" className="gap-1">
          <LangIcon name={l} className="size-3" /> {l}
        </Badge>
      ))}
      {r.languages.length > max && <Badge variant="secondary">+{r.languages.length - max}</Badge>}
    </div>
  );
}

function TriggerIcons({ r }: { r: Repo }) {
  const on = r.triggers.filter((t) => t !== "manual");
  if (!on.length) return <span className="text-muted-foreground">Manual</span>;
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      {on.map((t) => (
        <Tip key={t} label={triggerLabels[t]}>
          <span tabIndex={0} aria-label={triggerLabels[t]} className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <TriggerIcon t={t} className="size-4" />
          </span>
        </Tip>
      ))}
    </span>
  );
}

export default function Screen() {
  const { edition, params, go, screen } = useNav();
  const [query, setQuery] = useState("");
  const set = (k: string, v: string[]) => go(screen, { ...params, [k]: joinParam(v) });
  const hosts = listParam(params, "host");
  const statuses = listParam(params, "setup");
  const groups = listParam(params, "group");
  // ?repo=acme/web opens that repo's sheet (the setup screen's "Repo settings" links here).
  const [current, setCurrent] = useState<Repo | null>(() => repos.find((r) => r.name === params.repo) ?? null);
  const [sheetOpen, setSheetOpen] = useState(() => repos.some((r) => r.name === params.repo));
  const [adding, setAdding] = useState(false);
  const [view, setView] = useViewMode("repos", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const enterprise = edition === "enterprise";

  const all = repos.filter((r) => (enterprise ? r.host !== "local" : true));
  const q = query.trim().toLowerCase();
  const shown = all.filter((r) => (!hosts.length || hosts.includes(r.host)) && (!statuses.length || statuses.includes(setupOf[r.id] ?? "none")) && (!groups.length || groups.includes(r.defaultGroup)) && r.name.toLowerCase().includes(q));
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((r) => r.id));
  const picked = shown.filter((r) => selected.has(r.id));
  const removable = picked.filter((r) => r.host === "local");
  const filtered = !!(q || hosts.length || statuses.length || groups.length);
  const resetFilters = () => {
    setQuery("");
    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => !["host", "setup", "group"].includes(k))));
  };
  const open = (r: Repo) => {
    setCurrent(r);
    setSheetOpen(true);
  };

  const hostOpts: FilterOption[] = [...countBy(all, (r) => r.host)].map(([h, n]) => ({ value: h, label: hostMeta[h as HostId].name, icon: <HostIcon host={h as HostId} />, count: n }));
  const statusCount = countBy(all, (r) => setupOf[r.id] ?? "none");
  const statusOpts: FilterOption[] = (Object.keys(setupMeta) as SetupStatus[]).map((k) => {
    const M = setupMeta[k].icon;
    return { value: k, label: setupMeta[k].label, icon: <M className={setupMeta[k].tone} />, count: statusCount.get(k) ?? 0 };
  });
  const groupOpts: FilterOption[] = [...countBy(all, (r) => r.defaultGroup)].map(([g, n]) => ({ value: g, label: g, icon: <Workflow />, count: n }));

  const columns: Column<Repo>[] = [
    {
      id: "name",
      header: "Repository",
      sortValue: (r) => r.name,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <HostTile host={r.host} size="sm" />
          <div className="min-w-0">
            <div className="truncate font-medium">{r.name}</div>
            {enterprise && r.team && <div className="truncate text-xs text-muted-foreground">{r.team}</div>}
          </div>
        </div>
      ),
    },
    { id: "stack", header: "Stack", hideBelow: "@5xl", sortValue: (r) => r.languages.length, className: "whitespace-normal", cell: (r) => <Stack r={r} /> },
    { id: "group", header: "Group", hideBelow: "@3xl", sortValue: (r) => r.defaultGroup, className: "text-muted-foreground", cell: (r) => r.defaultGroup },
    { id: "triggers", header: "Triggers", hideBelow: "@3xl", cell: (r) => <TriggerIcons r={r} /> },
    { id: "detected", header: "Last review", hideBelow: "@xl", className: "text-muted-foreground", cell: (r) => r.lastReview },
    { id: "setup", header: "Setup", align: "right", sortValue: (r) => ["suggestions", "none", "ready"].indexOf(setupOf[r.id] ?? "none"), cell: (r) => <SetupBadge r={r} /> },
  ];

  return (
    <>
      <PageHeader
        title="Repositories"
        description="Each repo's detected stack and the review setup corev keeps for it, within the workspace policies."
        actions={
          <>
            <Button variant="outline" onClick={() => setAdding(true)}>
              <Plus data-icon="inline-start" /> Add hosted repo
            </Button>
            <Button onClick={() => setAdding(true)}>
              <FolderPlus data-icon="inline-start" /> Add local repo
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search repositories" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search repositories" />
        </InputGroup>
        <MultiSelectFilter label="Host" icon={Layers} options={hostOpts} value={hosts} onChange={(v) => set("host", v)} />
        <MultiSelectFilter label="Setup" icon={CircleCheck} options={statusOpts} value={statuses} onChange={(v) => set("setup", v)} />
        <MultiSelectFilter label="Group" icon={Workflow} options={groupOpts} value={groups} onChange={(v) => set("group", v)} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {shown.length} of {all.length}
          </span>
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {shown.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX />
              </EmptyMedia>
              <EmptyTitle>No repositories match</EmptyTitle>
              <EmptyDescription>Try another name, host, setup or group.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" size="sm" onClick={resetFilters}>
                <FilterX data-icon="inline-start" /> Clear filters
              </Button>
            </EmptyContent>
          </Empty>
        </Card>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Repositories" rows={shown} columns={columns} rowId={(r) => r.id} rowLabel={(r) => r.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} onRowClick={open} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((r) => (
            <Card key={r.id} size="sm" className={cn("relative transition-colors hover:border-primary/40", selected.has(r.id) && "border-primary ring-1 ring-primary/30")}>
              <CardHeader>
                <CardTitle className="flex min-w-0 items-center gap-2.5">
                  <CardCheck checked={selected.has(r.id)} onChange={(v) => toggle(r.id, v)} label={r.name} className="relative" />
                  <HostTile host={r.host} size="sm" />
                  <button type="button" onClick={() => open(r)} className="min-w-0 truncate text-left after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                    {r.name}
                  </button>
                </CardTitle>
                {enterprise && r.team && <CardDescription className="truncate text-xs">{r.team}</CardDescription>}
                <CardAction className="relative">
                  <SetupBadge r={r} />
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="relative">
                  <Stack r={r} max={4} />
                </div>
                <div className="relative flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Workflow className="size-3.5" /> {r.defaultGroup}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Zap className="size-3.5" /> <TriggerIcons r={r} />
                  </span>
                  <span className="ml-auto">Last review {r.lastReview}</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={clear}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => (toast.success(`Detected ${picked.length} ${picked.length === 1 ? "repository" : "repositories"}`), clear())}>
          <ScanSearch /> Detect again
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!removable.length} onClick={() => setConfirmRemove(true)}>
          <Trash2 /> Remove{removable.length < picked.length ? ` (${removable.length})` : ""}
        </Button>
      </BulkBar>
      <ConfirmBulk
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove ${removable.length} local ${removable.length === 1 ? "repository" : "repositories"}?`}
        confirm="Remove"
        onConfirm={() => (toast.success(`Removed ${removable.length} local ${removable.length === 1 ? "repository" : "repositories"}`), clear(), setConfirmRemove(false))}
      >
        corev stops listing {removable.length === 1 ? "this folder" : "these folders"}. Nothing on disk changes, and past reviews stay. Hosted repos in the selection aren't affected.
      </ConfirmBulk>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {current && <RepoSheet key={current.id} repo={current} onClose={() => setSheetOpen(false)} />}
        </SheetContent>
      </Sheet>

      <AddRepoDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}
