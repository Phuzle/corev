// The proposed (or applied) repo setup: every item editable, locks win, edits are marked.
// mode "applied": live, with per-item Undo (Personal, or after an admin applies).
// mode "suggest": waiting; section checkboxes pick what "Apply selected" applies.
// mode "readonly": a member without agents.manage.
import { cn } from "cn";
import {
  BadgeCheck,
  BookOpen,
  Bot,
  Check,
  CircleDashed,
  CircleHelp,
  Clock,
  Database,
  FileInput,
  FolderCode,
  FolderCog,
  Gauge,
  Lock,
  type LucideIcon,
  PackageCheck,
  Plus,
  Redo2,
  RotateCcw,
  Route,
  ScanEye,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Undo2,
  Workflow,
  X,
} from "lucide-react";
import { type FormEvent, type ReactElement, type ReactNode, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agentGroups, type Edition, efforts, registrySkills } from "../data";
import { Code, Locked } from "../kit";
import { useNav } from "../lib/nav";
import { InstallReviewDialog } from "../screens/skill-install-review";
import { EditedBadge, LockNote, TechMark } from "./parts";
import {
  agentProposals,
  builtinSkillProposals,
  effortProposal,
  folders,
  groupAgents,
  groupProposal,
  inheritedNeverSend,
  marketProposals,
  neverSendProposals,
  type PartId,
  parts,
  routeProposals,
  routeTargets,
  ruleFiles,
  seededEdits,
  setupLocks,
} from "./stack";

export type SetupMode = "applied" | "suggest" | "readonly";

type Status = "corev" | "edited" | "undone";
interface Item {
  on: boolean;
  status: Status;
  by?: string;
  when?: string;
}
interface RouteState {
  targets: string[];
  status: Status;
  by?: string;
  when?: string;
}

const ME = { by: "you", when: "just now" };

function initialItems(edition: Edition, seeded: boolean): Record<string, Item> {
  const items: Record<string, Item> = {};
  for (const a of agentProposals) items[`agent:${a.id}`] = { on: a.propose, status: "corev" };
  for (const s of builtinSkillProposals) items[`skill:${s.id}`] = { on: s.propose, status: "corev" };
  for (const m of marketProposals) items[`market:${m.name}`] = { on: m.propose, status: "corev" };
  for (const n of neverSendProposals) items[`ns:${n.glob}`] = { on: true, status: "corev" };
  for (const r of ruleFiles) if (r.importable) items[`import:${r.path}`] = { on: !!r.propose, status: "corev" };
  if (seeded) items["agent:lang-css"] = { on: false, status: "edited", ...seededEdits[edition] };
  return items;
}

function initialRoutes(edition: Edition, seeded: boolean): Record<string, RouteState> {
  const routes: Record<string, RouteState> = {};
  for (const p of routeProposals) routes[p.folder] = { targets: p.targets, status: "corev" };
  if (seeded) routes["packages/api"] = { targets: ["lang-ts", "api", "security"], status: "edited", ...seededEdits[edition] };
  return routes;
}

// ───────────────────────── small parts ─────────────────────────

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function TextAction({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={onClick}>
      <Icon data-icon="inline-start" /> {label}
    </Button>
  );
}

function StatusBadge({ s }: { s: { status: Status; by?: string; when?: string } }) {
  if (s.status === "edited") return <EditedBadge by={s.by ?? "you"} when={s.when ?? "just now"} />;
  if (s.status === "undone")
    return (
      <Badge variant="outline" className="gap-1 text-muted-foreground">
        <Undo2 /> Undone
      </Badge>
    );
  return null;
}

function VerifiedBadge() {
  return (
    <Badge variant="outline" className="gap-1 border-sky-500/30 text-sky-700 dark:text-sky-400">
      <BadgeCheck /> Verified
    </Badge>
  );
}

function WaitingReviewBadge() {
  return (
    <Badge variant="outline" className="gap-1 border-amber-500/30 text-amber-700 dark:text-amber-400">
      <Clock /> Waiting for install review
    </Badge>
  );
}

function Row({ lead, title, badges, reason, from, control, actions, struck, children }: { lead?: ReactNode; title: ReactNode; badges?: ReactNode; reason?: ReactNode; from?: ReactNode; control?: ReactNode; actions?: ReactNode; struck?: boolean; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      {lead && <span className="mt-0.5 flex shrink-0 text-muted-foreground">{lead}</span>}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("min-w-0 text-sm font-medium break-words", struck && "text-muted-foreground line-through")}>{title}</span>
          {badges}
        </div>
        {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
        {from && <p className="font-mono text-xs break-all text-muted-foreground">{from}</p>}
        {children}
      </div>
      {(actions || control) && (
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          {control}
        </div>
      )}
    </div>
  );
}

function SubHead({ children }: { children: ReactNode }) {
  return <div className="border-y bg-muted/40 px-4 py-1.5 text-xs font-medium text-muted-foreground first:border-t-0">{children}</div>;
}

function PartCard({ id, icon: Icon, mode, selected, onSelect, notApplied, onApplyPart, children }: { id: PartId; icon: LucideIcon; mode: SetupMode; selected: boolean; onSelect: (v: boolean) => void; notApplied: boolean; onApplyPart: () => void; children: ReactNode }) {
  const meta = parts.find((p) => p.id === id)!;
  const selectId = `part-select-${id}`;
  return (
    <Card className="scroll-mt-20 gap-0 py-0" id={`part-${id}`}>
      <div className="flex items-start gap-3 border-b px-4 py-3">
        {mode === "suggest" && <Checkbox id={selectId} checked={selected} onCheckedChange={(v) => onSelect(v === true)} className="mt-0.5" />}
        <div className="min-w-0 flex-1 space-y-0.5">
          {mode === "suggest" ? (
            <Label htmlFor={selectId} className="text-sm font-medium">
              <Icon className="size-4 text-muted-foreground" /> {meta.title}
            </Label>
          ) : (
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Icon className="size-4 text-muted-foreground" /> {meta.title}
            </h3>
          )}
          <p className="text-xs text-muted-foreground">{meta.description}</p>
        </div>
        {notApplied && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            <Badge variant="outline" className="gap-1 text-muted-foreground">
              <CircleDashed /> Not applied
            </Badge>
            <Button variant="outline" size="xs" onClick={onApplyPart}>
              <Check data-icon="inline-start" /> Apply
            </Button>
          </div>
        )}
      </div>
      {children}
    </Card>
  );
}

// ───────────────────────── the setup ─────────────────────────

export function ProposedSetup({
  mode,
  edition,
  seeded,
  update,
  selected,
  onSelect,
  appliedParts,
  onApplyPart,
}: {
  mode: SetupMode;
  edition: Edition;
  /** Show edits a person made after corev applied the setup. */
  seeded: boolean;
  /** On the update screen: the Data & migrations reason points at the Prisma suggestion. */
  update?: boolean;
  selected: Set<PartId>;
  onSelect: (id: PartId, v: boolean) => void;
  /** After "Apply selected": the parts that were applied. */
  appliedParts: Set<PartId> | null;
  onApplyPart: (id: PartId) => void;
}) {
  const { href } = useNav();
  const enterprise = edition === "enterprise";
  const readonly = mode === "readonly";
  const locks = setupLocks[edition];

  const [items, setItems] = useState(() => initialItems(edition, seeded));
  const [routes, setRoutes] = useState(() => initialRoutes(edition, seeded));
  const [group, setGroup] = useState<{ value: string; status: Status; by?: string; when?: string }>({ value: "new", status: "corev" });
  const [extraNs, setExtraNs] = useState<string[]>([]);
  const [glob, setGlob] = useState("");
  const [reviewing, setReviewing] = useState<string | null>(null);

  const set = (key: string, on: boolean) => setItems((s) => ({ ...s, [key]: { on, status: "edited", ...ME } }));
  const undo = (key: string) => setItems((s) => ({ ...s, [key]: { on: false, status: "undone" } }));
  const redo = (key: string) => setItems((s) => ({ ...s, [key]: { on: true, status: "corev" } }));

  /** Undo for something corev turned on; Redo once undone. Only when the setup is live. */
  const undoAction = (key: string, proposed: boolean) => {
    if (mode !== "applied") return null;
    const it = items[key];
    if (it.status === "undone") return <TextAction icon={Redo2} label="Redo" onClick={() => redo(key)} />;
    if (it.status === "corev" && proposed && it.on) return <TextAction icon={Undo2} label="Undo" onClick={() => undo(key)} />;
    return null;
  };

  const toggle = (key: string, label: string) => <Switch checked={items[key].on} disabled={readonly} onCheckedChange={(v) => set(key, v)} aria-label={label} />;

  const card = (id: PartId, icon: LucideIcon, children: ReactNode) => (
    <PartCard
      id={id}
      icon={icon}
      mode={mode}
      selected={selected.has(id)}
      onSelect={(v) => onSelect(id, v)}
      notApplied={mode === "applied" && !!appliedParts && !appliedParts.has(id)}
      onApplyPart={() => onApplyPart(id)}
    >
      {children}
    </PartCard>
  );

  const specialists = agentProposals.filter((a) => a.kind === "specialist");
  const languageAgents = agentProposals.filter((a) => a.kind === "language");

  const addNs = (e: FormEvent) => {
    e.preventDefault();
    const g = glob.trim();
    if (!g || items[`ns:${g}`]) return;
    setExtraNs((x) => [...x, g]);
    setItems((s) => ({ ...s, [`ns:${g}`]: { on: true, status: "edited", ...ME } }));
    setGlob("");
  };

  const setRoute = (folder: string, targets: string[]) => setRoutes((r) => ({ ...r, [folder]: { targets, status: "edited", ...ME } }));

  return (
    <div className="space-y-4">
      {/* Agent group */}
      {card(
        "group",
        Workflow,
        <div className="space-y-2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={group.value}
              disabled={readonly}
              onValueChange={(v) => setGroup({ value: v, status: "edited", ...ME })}
            >
              <SelectTrigger className="w-full sm:w-80" aria-label="Agent group">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="new">
                  <Workflow /> New group “{groupProposal.name}”, from {groupProposal.base}
                </SelectItem>
                {agentGroups
                  .filter((g) => g.builtin)
                  .map((g) => {
                    const locked = enterprise && g.name === "Deep";
                    return (
                      <SelectItem key={g.id} value={g.name} disabled={locked}>
                        {locked ? <Lock /> : <Workflow />} {g.name}
                        <span className="text-muted-foreground">· {g.avgCost} a review</span>
                      </SelectItem>
                    );
                  })}
              </SelectContent>
            </Select>
            <StatusBadge s={group} />
            {mode === "applied" && group.status === "corev" && <TextAction icon={Undo2} label="Undo" onClick={() => setGroup({ value: "Standard", status: "undone" })} />}
            {mode === "applied" && group.status === "undone" && <TextAction icon={Redo2} label="Redo" onClick={() => setGroup({ value: "new", status: "corev" })} />}
          </div>
          <p className="text-xs text-muted-foreground">{groupProposal.why}</p>
          <p className="text-xs text-muted-foreground">
            {group.value === "new"
              ? `corev makes it from ${groupProposal.base}; the agents below go into it.`
              : `The agents below are added on top of ${group.value}, for acme/web only.`}
          </p>
          {locks.deep && <LockNote lock={locks.deep}>Deep isn't allowed for team Web.</LockNote>}
        </div>,
      )}

      {/* Agents */}
      {card(
        "agents",
        Bot,
        <>
          <div className="space-y-2 px-4 py-3">
            <p className="text-xs text-muted-foreground">Come with the group</p>
            <div className="flex flex-wrap gap-1.5">
              {groupAgents.map((a) =>
                a === "Security" ? (
                  <Locked key={a} layer={locks.security.layer} by={locks.security.by}>
                    <Badge variant="outline" className="gap-1">
                      <Lock className="text-muted-foreground" /> Security
                    </Badge>
                  </Locked>
                ) : (
                  <Badge key={a} variant="outline" className="gap-1">
                    <Bot className="text-muted-foreground" /> {a}
                  </Badge>
                ),
              )}
            </div>
            <LockNote lock={locks.security}>Security always runs.</LockNote>
          </div>
          <SubHead>Specialists for this repo</SubHead>
          <div className="divide-y">
            {specialists.map((a) => {
              const key = `agent:${a.id}`;
              const it = items[key];
              const required = a.id === "infra" && locks.infra;
              const reason = update && a.id === "data" ? "Suggested above: Prisma was added in packages/api." : a.why;
              return (
                <Row
                  key={a.id}
                  lead={<Bot className="size-4" />}
                  title={a.name}
                  badges={
                    required ? (
                      <Badge variant="outline" className="gap-1 text-muted-foreground">
                        <Lock /> Required
                      </Badge>
                    ) : (
                      <StatusBadge s={it} />
                    )
                  }
                  reason={reason}
                  from={a.from}
                  actions={!required && undoAction(key, a.propose)}
                  control={
                    required ? (
                      <Locked layer={required.layer} by={required.by}>
                        <Switch checked disabled aria-label={`${a.name} (required)`} />
                      </Locked>
                    ) : (
                      toggle(key, `Include ${a.name}`)
                    )
                  }
                >
                  {required && <LockNote lock={required}>Required on repos with infra or CI files; the setup can't turn it off.</LockNote>}
                </Row>
              );
            })}
          </div>
          <SubHead>Language agents: the router sends each one only its own files</SubHead>
          <div className="divide-y">
            {languageAgents.map((a) => {
              const key = `agent:${a.id}`;
              return (
                <Row
                  key={a.id}
                  lead={<TechMark mark={a.mark} icon={a.id === "lang-sql" ? Database : Bot} tone="mono" />}
                  title={a.name}
                  badges={<StatusBadge s={items[key]} />}
                  reason={a.why}
                  actions={undoAction(key, a.propose)}
                  control={toggle(key, `Include ${a.name}`)}
                />
              );
            })}
          </div>
        </>,
      )}

      {/* Built-in skills */}
      {card(
        "skills",
        BookOpen,
        <div className="grid gap-2 p-4 sm:grid-cols-2">
          {builtinSkillProposals.map((s) => {
            const key = `skill:${s.id}`;
            const it = items[key];
            const id = `skill-${s.id}`;
            return (
              <div key={s.id} className={cn("flex items-start gap-2.5 rounded-lg border p-3", !it.on && "bg-muted/30")}>
                <Checkbox id={id} checked={it.on} disabled={readonly} onCheckedChange={(v) => set(key, v === true)} className="mt-0.5" />
                <div className="min-w-0 flex-1 space-y-1">
                  <Label htmlFor={id} className="font-mono text-sm">
                    <BookOpen className="size-4 text-muted-foreground" /> {s.id}
                  </Label>
                  <p className="text-xs text-muted-foreground">{s.why}</p>
                  {(it.status !== "corev" || undoAction(key, s.propose)) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge s={it} />
                      {undoAction(key, s.propose)}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>,
      )}

      {/* Marketplace skills */}
      {card(
        "market",
        Store,
        <div className="divide-y">
          {marketProposals.map((m) => {
            const reg = registrySkills.find((r) => r.name === m.name);
            const key = `market:${m.name}`;
            const it = items[key];
            const id = `market-${m.name}`;
            const installed = reg?.installed;
            return (
              <Row
                key={m.name}
                lead={<BookOpen className="size-4" />}
                title={
                  <Label htmlFor={id} className="font-mono text-sm">
                    {m.name}
                  </Label>
                }
                badges={
                  <>
                    {reg && <span className="font-mono text-xs text-muted-foreground">{reg.version}</span>}
                    {reg?.verified ? (
                      <VerifiedBadge />
                    ) : (
                      <Badge variant="outline" className="gap-1 text-muted-foreground">
                        <CircleHelp /> Not verified
                      </Badge>
                    )}
                    {installed && (
                      <Badge variant="secondary" className="gap-1">
                        <PackageCheck /> Installed {installed.version}
                      </Badge>
                    )}
                    <StatusBadge s={it} />
                  </>
                }
                reason={`Because ${m.why.charAt(0).toLowerCase()}${m.why.slice(1)}`}
                from={m.from}
                actions={undoAction(key, m.propose)}
                control={<Checkbox id={id} checked={it.on} disabled={readonly} onCheckedChange={(v) => set(key, v === true)} aria-label={`Use ${m.name}`} />}
              >
                {it.on && installed && <p className="text-xs text-muted-foreground">Already installed in this {enterprise ? "org" : "workspace"}: it only gets attached to acme/web, no new review.</p>}
                {it.on && !installed && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {mode === "applied" ? <WaitingReviewBadge /> : <span className="text-xs text-muted-foreground">Installs only after its install review passes.</span>}
                    <Button asChild variant="outline" size="xs">
                      <a href={href("skill-install", { skill: m.name })}>
                        <ScanEye data-icon="inline-start" /> Install review
                      </a>
                    </Button>
                  </div>
                )}
              </Row>
            );
          })}
        </div>,
      )}

      {/* Per-folder routing */}
      {card(
        "routing",
        Route,
        <div className="divide-y">
          {routeProposals.map((p) => {
            const r = routes[p.folder];
            const folder = folders.find((f) => f.path === p.folder);
            const undone = r.status === "undone";
            const missing = routeTargets.filter((t) => !r.targets.includes(t.id));
            return (
              <Row
                key={p.folder}
                lead={folder?.kind === "infra" ? <FolderCog className="size-4" /> : <FolderCode className="size-4" />}
                title={<span className="font-mono">{p.glob}</span>}
                struck={undone}
                badges={<StatusBadge s={r} />}
                reason={folder && `Owners ${folder.owners} · ${folder.files} files`}
                actions={
                  mode === "applied" && r.status === "corev" ? (
                    <TextAction icon={Undo2} label="Undo" onClick={() => setRoutes((x) => ({ ...x, [p.folder]: { targets: p.targets, status: "undone" } }))} />
                  ) : mode === "applied" && undone ? (
                    <TextAction icon={Redo2} label="Redo" onClick={() => setRoutes((x) => ({ ...x, [p.folder]: { targets: p.targets, status: "corev" } }))} />
                  ) : null
                }
                control={
                  !readonly &&
                  !undone &&
                  missing.length > 0 && (
                    <DropdownMenu>
                      <Tip label={`Add an agent or skill to ${p.folder}`}>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-xs" aria-label={`Add an agent or skill to ${p.folder}`}>
                            <Plus />
                          </Button>
                        </DropdownMenuTrigger>
                      </Tip>
                      <DropdownMenuContent align="end" className="w-60">
                        <DropdownMenuLabel>Agents</DropdownMenuLabel>
                        {missing
                          .filter((t) => t.kind === "agent")
                          .map((t) => (
                            <DropdownMenuItem key={t.id} onSelect={() => setRoute(p.folder, [...r.targets, t.id])}>
                              <Bot /> {t.label}
                            </DropdownMenuItem>
                          ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>Skills</DropdownMenuLabel>
                        {missing
                          .filter((t) => t.kind === "skill")
                          .map((t) => (
                            <DropdownMenuItem key={t.id} onSelect={() => setRoute(p.folder, [...r.targets, t.id])} className="font-mono">
                              <BookOpen /> {t.label}
                            </DropdownMenuItem>
                          ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )
                }
              >
                {undone ? (
                  <p className="text-xs text-muted-foreground">No folder rule. The language router picks agents by file type.</p>
                ) : (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {r.targets.map((id) => {
                      const t = routeTargets.find((x) => x.id === id);
                      if (!t) return null;
                      const Icon = t.kind === "agent" ? Bot : BookOpen;
                      return (
                        <Badge key={id} variant="outline" className={cn("gap-1 font-normal", t.kind === "skill" && "font-mono", !readonly && "pr-0.5")}>
                          <Icon className="text-muted-foreground" /> {t.label}
                          {!readonly && (
                            <Tip label="Remove from this folder">
                              <Button variant="ghost" size="icon-xs" className="size-4 rounded-full" aria-label={`Remove ${t.label} from ${p.folder}`} onClick={() => setRoute(p.folder, r.targets.filter((x) => x !== id))}>
                                <X />
                              </Button>
                            </Tip>
                          )}
                        </Badge>
                      );
                    })}
                  </div>
                )}
              </Row>
            );
          })}
        </div>,
      )}

      {/* Never-send paths */}
      {card(
        "neversend",
        ShieldCheck,
        <>
          <div className="divide-y">
            {[...neverSendProposals.map((n) => ({ ...n, proposed: true })), ...extraNs.map((g) => ({ glob: g, why: "Added by you.", proposed: false }))].map((n) => {
              const key = `ns:${n.glob}`;
              const it = items[key];
              let action: ReactNode = null;
              if (!readonly) {
                if (mode === "applied" && it.status === "corev" && it.on) action = <TextAction icon={Undo2} label="Undo" onClick={() => undo(key)} />;
                else if (mode === "applied" && it.status === "undone") action = <TextAction icon={Redo2} label="Redo" onClick={() => redo(key)} />;
                else if (it.on)
                  action = (
                    <Tip label="Remove path">
                      <Button variant="ghost" size="icon-xs" aria-label={`Remove ${n.glob}`} onClick={() => set(key, false)}>
                        <X />
                      </Button>
                    </Tip>
                  );
                else action = <TextAction icon={RotateCcw} label="Restore" onClick={() => set(key, true)} />;
              }
              return (
                <Row
                  key={n.glob}
                  lead={<ShieldCheck className="size-4" />}
                  title={<span className="font-mono">{n.glob}</span>}
                  struck={!it.on}
                  badges={n.proposed || it.status !== "edited" ? <StatusBadge s={it} /> : null}
                  reason={n.why}
                  actions={action}
                />
              );
            })}
          </div>
          <div className="space-y-3 border-t px-4 py-3">
            <LockNote lock={locks.neverSend}>
              Already never sent:{" "}
              {inheritedNeverSend.map((g, i) => (
                <span key={g}>
                  {i > 0 && ", "}
                  <Code>{g}</Code>
                </span>
              ))}
              .
            </LockNote>
            {!readonly && (
              <form onSubmit={addNs} className="flex gap-2">
                <Input className="font-mono text-xs" placeholder="e.g. fixtures/customers/**" value={glob} onChange={(e) => setGlob(e.target.value)} aria-label="Another never-send path" />
                <Button type="submit" variant="outline" disabled={!glob.trim()}>
                  <Plus data-icon="inline-start" /> Add
                </Button>
              </form>
            )}
          </div>
        </>,
      )}

      {/* Default effort */}
      {card(
        "effort",
        Gauge,
        <div className="space-y-2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Locked layer={locks.effort.layer} by={locks.effort.by}>
              <Select value={locks.effort.value} disabled>
                <SelectTrigger className="w-40 capitalize" aria-label="Default effort">
                  <Lock className="text-muted-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {efforts.map((e) => (
                    <SelectItem key={e} value={e} className="capitalize">
                      {e}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Locked>
            <span className="text-xs text-muted-foreground">
              corev proposed <span className="font-medium line-through">{effortProposal.value}</span>
            </span>
          </div>
          <p className="text-xs text-muted-foreground">corev's reason: {effortProposal.why}</p>
          <LockNote lock={locks.effort}>Effort is high on every repo, so the proposal can't lower it.</LockNote>
          <Button asChild variant="link" size="xs" className="h-auto px-0">
            <a href={href("policies")}>
              <SlidersHorizontal data-icon="inline-start" /> See Policies
            </a>
          </Button>
        </div>,
      )}

      {/* Rule files */}
      {card(
        "imports",
        FileInput,
        <div className="divide-y">
          {ruleFiles.map((r) => {
            const lead = <TechMark mark={r.mark} icon={r.icon} tone="mono" />;
            if (!r.importable)
              return (
                <Row
                  key={r.path}
                  lead={lead}
                  title={r.name}
                  badges={
                    <Badge variant="outline" className="text-muted-foreground">
                      Not imported
                    </Badge>
                  }
                  reason={r.why}
                  from={r.path}
                />
              );
            const key = `import:${r.path}`;
            const it = items[key];
            return (
              <Row
                key={r.path}
                lead={lead}
                title={r.name}
                badges={<StatusBadge s={it} />}
                reason={r.why}
                from={`${r.path} · ${r.size}`}
                actions={undoAction(key, !!r.propose)}
                control={toggle(key, `Import ${r.name} as a skill`)}
              >
                {it.on && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="text-xs text-muted-foreground">
                      Becomes skill <Code>{r.skill}</Code>
                    </span>
                    {mode === "applied" && <WaitingReviewBadge />}
                    {mode !== "readonly" && (
                      <Button variant="outline" size="xs" onClick={() => setReviewing(r.skill ?? null)}>
                        <ScanEye data-icon="inline-start" /> Install review
                      </Button>
                    )}
                  </div>
                )}
              </Row>
            );
          })}
        </div>,
      )}

      <InstallReviewDialog open={!!reviewing} onOpenChange={(o) => !o && setReviewing(null)} variant="clean" skillName={reviewing ?? undefined} />
    </div>
  );
}
