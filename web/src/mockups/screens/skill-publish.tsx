// Publish a library skill: checks, details, eval fixtures, then a PR to the
// registry from the user's fork. Nothing leaves corev until "Open PR" is confirmed.
// skill-publish-blocked: Enterprise org policy turns off public registries.
// Jump to a step with ?step=checks|details|fixtures|pr|done, and pick the skill with ?skill=.
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDot,
  CircleX,
  Clock,
  ExternalLink,
  EyeOff,
  FileClock,
  FileCode,
  FileDiff,
  FileText,
  FlaskConical,
  GitBranch,
  GitMerge,
  GitPullRequestCreateArrow,
  Info,
  ListChecks,
  LoaderCircle,
  Lock,
  MessageSquare,
  Pencil,
  PenLine,
  Plus,
  RotateCw,
  Save,
  Scale,
  Scissors,
  Send,
  ShieldCheck,
  ShieldExclamationPoint,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tag,
  Trash,
  TriangleExclamationPoint,
  UserCheck,
  WandSparkles,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia } from "@/components/ui/item";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { members, type Severity, severities, type Skill, type SkillCategory, skillCategories, skills } from "../data";
import { Code, Kv, LockBadge, PageHeader, SeverityBadge } from "../kit";
import { useNav } from "../lib/nav";
import { CategoryIcon, LanguageIcon } from "./skill-market";
import { type CheckStatus as Status, type PublishExpected as Expected, type PublishFixture as Fixture, type PublishReviewFinding as ReviewFinding, type PublishTarget as Target, handFixture, syntheticFixtures, lastPublished, privatePublishLicence, publishChangelog, publishForkOwner, publishLanguageLabel, publishLicences, publishLintChecks, publishPolicy, publishReviewFindings, publishSkillLanguages, publishRegistries } from "../data";

type Bump = "patch" | "minor" | "major";

const steps = [
  { id: "checks", label: "Checks", icon: ListChecks },
  { id: "details", label: "Details", icon: Tag },
  { id: "fixtures", label: "Eval fixtures", icon: FlaskConical },
  { id: "pr", label: "Open PR", icon: GitPullRequestCreateArrow },
] as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ───────────── versions ─────────────

const semver = (v: string) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
const bump = (v: string, b: Bump) => {
  const [a, c, d] = semver(v)!;
  return b === "major" ? `${a + 1}.0.0` : b === "minor" ? `${a}.${c + 1}.0` : `${a}.${c}.${d + 1}`;
};
const newer = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// ───────────── status ─────────────

const statusMeta: Record<Status, { label: string; icon: typeof CircleCheck; text: string; badge: string }> = {
  pass: { label: "Pass", icon: CircleCheck, text: "text-emerald-600 dark:text-emerald-400", badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  warn: { label: "Warning", icon: TriangleExclamationPoint, text: "text-amber-600 dark:text-amber-400", badge: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  fail: { label: "Fail", icon: CircleX, text: "text-destructive", badge: "bg-destructive/10 text-destructive dark:bg-destructive/20" },
};

function StatusBadge({ status }: { status: Status }) {
  const m = statusMeta[status];
  return (
    <Badge className={cn("gap-1", m.badge)}>
      <m.icon /> {m.label}
    </Badge>
  );
}

// ───────────── screen ─────────────

export default function SkillPublishScreen() {
  const { screen, params, edition, href } = useNav();
  const blocked = screen === "skill-publish-blocked" && edition === "enterprise";
  const skill = skills.find((s) => s.id === params.skill && s.source === "library") ?? skills.find((s) => s.id === "acme-money")!;
  const [target, setTarget] = useState<Target | null>(blocked ? null : "public");
  const reg = target ? publishRegistries[target] : publishRegistries.public;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-2">
            Publish <span className="font-mono break-all">{skill.id}</span>
          </span>
        }
        description={
          target === null
            ? "Your org doesn't allow publishing to public registries."
            : `Checks the skill, then opens a pull request to ${reg.name}${target === "public" ? " from your fork" : ""}. Nothing leaves corev until you press Open PR.`
        }
        actions={
          <Button variant="outline" asChild>
            <a href={href("skill-editor", { skill: skill.id })}>
              <ArrowLeft /> Back to skill
            </a>
          </Button>
        }
      />
      {target === null ? <Blocked skill={skill} onPrivate={() => setTarget("private")} /> : <Flow key={target} target={target} skill={skill} />}
    </>
  );
}

// ───────────── enterprise: blocked ─────────────

function Blocked({ skill, onPrivate }: { skill: Skill; onPrivate: () => void }) {
  const [askOpen, setAskOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  const [why, setWhy] = useState("");
  const admins = members.filter((m) => m.role === "Owner" || m.role === "Admin").map((m) => m.name);
  const adminList = admins.join(" and ");

  return (
    <div className="mx-auto max-w-2xl">
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Lock className="size-5" />
            </span>
            <div className="min-w-0 space-y-1">
              <CardTitle>Publishing to public registries is off</CardTitle>
              <CardDescription>
                Acme Inc. keeps skills out of public registries such as <span className="font-medium text-foreground">{publishRegistries.public.name}</span>. You can still publish to the org's private registry, or ask an admin.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
            <SlidersHorizontal className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">{publishPolicy.label}</span>
            <Badge variant="outline">{publishPolicy.value}</Badge>
            <LockBadge layer={publishPolicy.layer} by={publishPolicy.by} />
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> Locked by {publishPolicy.layer} · set by {publishPolicy.by} · {publishPolicy.when}
          </p>
          <div className="flex items-start gap-3 rounded-lg border px-3 py-2.5">
            <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <div className="font-mono text-sm font-medium">{skill.id}</div>
              <div className="text-xs text-muted-foreground">{skill.description}</div>
            </div>
          </div>
          {asked && (
            <Alert>
              <Clock />
              <AlertTitle>Waiting for an admin</AlertTitle>
              <AlertDescription>{adminList} have your request. Publishing stays off until one of them changes the policy.</AlertDescription>
            </Alert>
          )}
        </CardContent>
        <CardFooter className="flex-col items-stretch gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => setAskOpen(true)} disabled={asked}>
            {asked ? <Clock /> : <MessageSquare />} {asked ? "Asked" : "Ask an admin"}
          </Button>
          <Button className="h-auto min-h-9 py-2 whitespace-normal" onClick={onPrivate}>
            <BrandIcon brand="github" tone="mono" /> Publish to {publishRegistries.private.name} (private registry) instead
          </Button>
        </CardFooter>
      </Card>

      <Dialog open={askOpen} onOpenChange={setAskOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ask an admin</DialogTitle>
            <DialogDescription>
              {adminList} get a request to allow publishing {skill.id} to {publishRegistries.public.name}. Nothing is published until one of them changes the policy and you publish again.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="ask-why">Why should it be public?</FieldLabel>
            <Textarea id="ask-why" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="It has no Acme-specific rules and other teams asked for it." />
            <FieldDescription>Optional. Shown with the request.</FieldDescription>
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAskOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setAskOpen(false);
                setAsked(true);
                toast.success(`Sent to ${adminList}`, { description: "You'll get an alert when they answer." });
              }}
            >
              <Send /> Send request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ───────────── the flow ─────────────

const stepFromParam = (p?: string) => ({ checks: 0, details: 1, fixtures: 2, pr: 3, done: 4 })[p ?? ""] ?? 0;

function Flow({ target, skill }: { target: Target; skill: Skill }) {
  const { params } = useNav();
  const start = stepFromParam(params.step);
  const reg = publishRegistries[target];
  const [step, setStep] = useState(Math.min(start, 3));
  const [reached, setReached] = useState(Math.min(start, 3));
  const [done, setDone] = useState(start === 4);

  // Checks
  const [linkRemoved, setLinkRemoved] = useState(start > 0);
  const [trimmed, setTrimmed] = useState(false);
  // Details
  const [version, setVersion] = useState(bump(lastPublished.version, "minor"));
  const [licence, setLicence] = useState(target === "private" ? "Proprietary" : "MIT");
  const [category, setCategory] = useState<SkillCategory>("Payments");
  const [changelog, setChangelog] = useState(publishChangelog);
  // Fixtures
  const [list, setList] = useState<Fixture[]>(() => (start >= 3 ? [handFixture, { ...syntheticFixtures()[2], draft: false }] : [handFixture]));

  const securityFails = target === "public" && !linkRemoved;
  const v = semver(version);
  const versionError = !v ? "Use MAJOR.MINOR.PATCH, for example 1.2.0." : newer(v, semver(lastPublished.version)!) <= 0 ? `Must be higher than ${lastPublished.version}, the last published version.` : null;
  const kept = list.filter((f) => !f.draft);
  const seeded = kept.filter((f) => f.kind === "seeded").length;
  const clean = kept.filter((f) => f.kind === "clean").length;

  const gate: { ok: boolean; reason: string }[] = [
    { ok: !securityFails, reason: "Fix the failing check to continue." },
    { ok: !versionError && changelog.trim().length > 0, reason: versionError ? "Fix the version to continue." : "Write a changelog entry to continue." },
    { ok: seeded >= 1 && clean >= 1, reason: seeded < 1 ? "Add a seeded fixture to continue." : "Add a clean fixture to continue." },
    { ok: true, reason: "" },
  ];

  const goTo = (i: number) => {
    setStep(i);
    setReached((r) => Math.max(r, i));
    window.scrollTo({ top: 0 });
  };

  const state: PublishState = { target, reg, skill, version, licence, category, changelog, kept, linkRemoved, trimmed };

  return (
    <>
      <Stepper step={step} reached={reached} done={done} onGo={goTo} />

      {done ? (
        <DoneCard s={state} />
      ) : (
        <>
          {step === 0 && <ChecksStep target={target} linkRemoved={linkRemoved} onRemoveLink={() => setLinkRemoved(true)} trimmed={trimmed} onTrim={() => setTrimmed(true)} />}
          {step === 1 && (
            <DetailsStep
              s={state}
              setVersion={setVersion}
              versionError={versionError}
              setLicence={setLicence}
              setCategory={setCategory}
              setChangelog={setChangelog}
            />
          )}
          {step === 2 && <FixturesStep list={list} setList={setList} seeded={seeded} clean={clean} />}
          {step === 3 && <PrStep s={state} onDone={() => setDone(true)} />}

          <div className="mt-6 flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
            {step > 0 ? (
              <Button variant="outline" className="self-start" onClick={() => goTo(step - 1)}>
                <ArrowLeft /> Back
              </Button>
            ) : (
              <span />
            )}
            {step < 3 && (
              <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                {!gate[step].ok && (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Info className="size-3.5 shrink-0" /> {gate[step].reason}
                  </p>
                )}
                <Button onClick={() => goTo(step + 1)} disabled={!gate[step].ok}>
                  Next: {steps[step + 1].label} <ArrowRight data-icon="inline-end" />
                </Button>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}

interface PublishState {
  target: Target;
  reg: (typeof publishRegistries)[Target];
  skill: Skill;
  version: string;
  licence: string;
  category: SkillCategory;
  changelog: string;
  kept: Fixture[];
  linkRemoved: boolean;
  trimmed: boolean;
}

function Stepper({ step, reached, done, onGo }: { step: number; reached: number; done: boolean; onGo: (i: number) => void }) {
  return (
    <nav aria-label="Publish steps" className="mb-6">
      <ol className="flex flex-wrap items-center gap-1">
        {steps.map((s, i) => {
          const complete = done || i < step;
          const current = !done && i === step;
          const can = !done && i <= reached && !current;
          return (
            <li key={s.id} className="flex items-center gap-1">
              {i > 0 && <ChevronRight aria-hidden className="size-4 text-muted-foreground" />}
              <Button
                variant={current ? "secondary" : "ghost"}
                size="sm"
                disabled={!can && !current}
                aria-current={current ? "step" : undefined}
                aria-label={`Step ${i + 1} of ${steps.length}: ${s.label}${complete ? ", done" : ""}`}
                onClick={() => can && onGo(i)}
                className={cn(complete && "disabled:opacity-100")}
              >
                <span
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full border [&_svg]:size-3",
                    current && "border-primary bg-primary text-primary-foreground",
                    complete && "border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
                  )}
                >
                  {complete ? <Check /> : <s.icon />}
                </span>
                <span className={cn(!current && "hidden sm:inline")}>{s.label}</span>
              </Button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ───────────── step 1: checks ─────────────

function ChecksStep({ target, linkRemoved, onRemoveLink, trimmed, onTrim }: { target: Target; linkRemoved: boolean; onRemoveLink: () => void; trimmed: boolean; onTrim: () => void }) {
  const [running, setRunning] = useState(false);
  const reg = publishRegistries[target];
  const lint = publishLintChecks(target);
  const security: Status = target === "private" || linkRemoved ? "pass" : "fail";
  const unslop: Status = trimmed ? "pass" : "warn";
  const all = [...lint.map((c) => c.status), security, unslop];
  const count = (s: Status) => all.filter((x) => x === s).length;

  const rerun = () => {
    setRunning(true);
    setTimeout(() => {
      setRunning(false);
      toast.info("Checks done", { description: `${count("fail")} failed · ${plural(count("warn"), "warning")} · ${count("pass")} passed` });
    }, 900);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Checked just now:</span>
        {(["fail", "warn", "pass"] as Status[])
          .filter((s) => count(s) > 0)
          .map((s) => (
            <StatusCount key={s} status={s} n={count(s)} />
          ))}
        <Button variant="ghost" size="sm" className="ml-auto" onClick={rerun} disabled={running}>
          {running ? <Spinner /> : <RotateCw />} Run checks again
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ListChecks className="size-4 text-muted-foreground" /> Lint
          </CardTitle>
          <CardDescription>The same checks {reg.name} runs in CI on every push.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y rounded-lg border">
            {lint.map((c) => {
              const m = statusMeta[c.status];
              return (
                <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5">
                  <m.icon className={cn("mt-0.5 size-4 shrink-0", m.text)} />
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="text-sm font-medium">{c.title}</div>
                    <div className="text-xs text-muted-foreground">{c.detail}</div>
                  </div>
                  <StatusBadge status={c.status} />
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-muted-foreground" /> Security and unslop review
          </CardTitle>
          <CardDescription>corev's Security and unslop agents read the skill text, as they do for skills you import.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <ReviewSection
            agent="Security"
            icon={security === "pass" ? <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> : <ShieldExclamationPoint className="size-4 text-destructive" />}
            status={security}
            summary={
              target === "private"
                ? "Nothing flagged. The link to Acme's internal wiki is fine in a private registry."
                : linkRemoved
                  ? "Nothing left to fix. The internal link is gone."
                  : "1 problem. A public skill can't point at Acme's internal hosts."
            }
          >
            {target === "public" && (
              <FindingRow
                f={publishReviewFindings.security}
                done={linkRemoved}
                doneLabel="Removed"
                action={
                  <Button size="sm" variant="outline" onClick={onRemoveLink} disabled={linkRemoved}>
                    {linkRemoved ? <CircleCheck /> : <Scissors />} {linkRemoved ? "Removed" : "Remove the line"}
                  </Button>
                }
              />
            )}
          </ReviewSection>
          <ReviewSection
            agent="unslop"
            icon={<Sparkles className={cn("size-4", trimmed ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400")} />}
            status={unslop}
            summary={trimmed ? "Filler trimmed." : "1 filler line. It doesn't block publishing, but it costs tokens on every run."}
          >
            <FindingRow
              f={publishReviewFindings.unslop}
              done={trimmed}
              doneLabel="Trimmed"
              action={
                <Button size="sm" variant="outline" onClick={onTrim} disabled={trimmed}>
                  {trimmed ? <CircleCheck /> : <Scissors />} {trimmed ? "Trimmed" : `Trim filler · saves ${publishReviewFindings.unslop.saves} tokens`}
                </Button>
              }
            />
          </ReviewSection>
          <p className="text-xs text-muted-foreground">Fixes here change your library copy too, so the next run uses them.</p>
        </CardContent>
      </Card>
    </div>
  );
}

function StatusCount({ status, n }: { status: Status; n: number }) {
  const m = statusMeta[status];
  return (
    <Badge className={cn("gap-1", m.badge)}>
      <m.icon /> {status === "fail" ? `${n} failed` : status === "warn" ? plural(n, "warning") : `${n} passed`}
    </Badge>
  );
}

function ReviewSection({ agent, icon, status, summary, children }: { agent: string; icon: ReactNode; status: Status; summary: string; children?: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          {icon} {agent}
        </h3>
        <StatusBadge status={status} />
        <span className="basis-full text-sm text-muted-foreground sm:basis-auto">{summary}</span>
      </div>
      {children && <ul className="divide-y rounded-lg border">{children}</ul>}
    </section>
  );
}

function FindingRow({ f, done, doneLabel, action }: { f: ReviewFinding; done: boolean; doneLabel: string; action: ReactNode }) {
  return (
    <li className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={f.severity} />
        <span className="font-mono text-xs text-muted-foreground">
          {f.file}:{f.line}
        </span>
        {done && (
          <Badge variant="secondary" className="gap-1">
            <Scissors /> {doneLabel}
          </Badge>
        )}
      </div>
      <pre className={cn("rounded-md border bg-muted/50 p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap", done && "line-through opacity-60")}>
        <span className="mr-2 text-muted-foreground select-none">{f.line}</span>
        <Highlighted text={f.quote} mark={f.mark} tone={f.agent === "Security" ? "security" : "unslop"} />
      </pre>
      <p className="text-sm text-muted-foreground">{f.why}</p>
      <div>{action}</div>
    </li>
  );
}

function Highlighted({ text, mark, tone }: { text: string; mark: string; tone: "security" | "unslop" }) {
  const i = text.indexOf(mark);
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className={cn("rounded-sm px-0.5", tone === "security" ? "bg-destructive/15 text-destructive dark:bg-destructive/25" : "bg-amber-500/20 text-amber-800 dark:text-amber-300")}>{mark}</mark>
      {text.slice(i + mark.length)}
    </>
  );
}

// ───────────── step 2: details ─────────────

function DetailsStep({
  s,
  setVersion,
  versionError,
  setLicence,
  setCategory,
  setChangelog,
}: {
  s: PublishState;
  setVersion: (v: string) => void;
  versionError: string | null;
  setLicence: (v: string) => void;
  setCategory: (v: SkillCategory) => void;
  setChangelog: (v: string) => void;
}) {
  const current = (["patch", "minor", "major"] as Bump[]).find((b) => bump(lastPublished.version, b) === s.version.trim()) ?? "";
  const licences = s.target === "private" ? [...publishLicences, privatePublishLicence] : publishLicences;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Card className="min-w-0">
        <CardContent>
          <FieldGroup>
            <Field data-invalid={!!versionError || undefined}>
              <FieldLabel htmlFor="pub-version">
                <Tag className="size-4 text-muted-foreground" /> Version
              </FieldLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="pub-version" className="w-28 font-mono" value={s.version} onChange={(e) => setVersion(e.target.value)} aria-invalid={!!versionError} />
                <ToggleGroup type="single" variant="outline" size="sm" value={current} onValueChange={(b) => b && setVersion(bump(lastPublished.version, b as Bump))} aria-label="Bump the last published version">
                  {(["patch", "minor", "major"] as Bump[]).map((b) => (
                    <ToggleGroupItem key={b} value={b} className="gap-1.5 px-2.5">
                      <span className="capitalize">{b}</span>
                      <span className="font-mono text-muted-foreground">{bump(lastPublished.version, b)}</span>
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
              {versionError ? (
                <FieldError>{versionError}</FieldError>
              ) : (
                <FieldDescription>
                  Last published <span className="font-mono">{lastPublished.version}</span> to {s.reg.name} on {lastPublished.date}. Patch for wording, minor for new rules, major when it changes what it reports.
                </FieldDescription>
              )}
            </Field>

            <FieldSet>
              <FieldLegend variant="label" className="flex items-center gap-2">
                <Scale className="size-4 text-muted-foreground" /> Licence
              </FieldLegend>
              <FieldDescription>
                Goes into the frontmatter as <Code>license</Code>. {s.target === "public" ? "The registry takes OSI-approved and Creative Commons licences." : "Proprietary is allowed in a private registry."}
              </FieldDescription>
              <RadioGroup value={s.licence} onValueChange={setLicence} className="grid-cols-1 sm:grid-cols-2">
                {licences.map((o) => (
                  <FieldLabel key={o.id} htmlFor={`lic-${o.id}`}>
                    <Field orientation="horizontal">
                      <RadioGroupItem value={o.id} id={`lic-${o.id}`} />
                      <FieldContent className="min-w-0">
                        <FieldTitle>
                          <span className="font-mono">{o.id}</span>
                          {o.id === "MIT" && <Badge variant="secondary">Default</Badge>}
                        </FieldTitle>
                        <FieldDescription>{o.note}</FieldDescription>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                ))}
              </RadioGroup>
            </FieldSet>

            <Field>
              <FieldLabel htmlFor="pub-category">Category</FieldLabel>
              <Select value={s.category} onValueChange={(c) => setCategory(c as SkillCategory)}>
                <SelectTrigger id="pub-category" className="w-full sm:w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {skillCategories.map((c) => (
                    <SelectItem key={c} value={c}>
                      <CategoryIcon category={c} /> {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>Where it shows in the Marketplace filters.</FieldDescription>
            </Field>

            <Field data-invalid={s.changelog.trim() ? undefined : true}>
              <FieldLabel htmlFor="pub-changelog">Changelog for {s.version || "this version"}</FieldLabel>
              <Textarea id="pub-changelog" rows={5} className="font-mono text-xs md:text-xs" value={s.changelog} onChange={(e) => setChangelog(e.target.value)} aria-invalid={!s.changelog.trim()} />
              {s.changelog.trim() ? <FieldDescription>Markdown. Shown on the skill's page and to people updating from an older version.</FieldDescription> : <FieldError>Write at least one line.</FieldError>}
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Listing s={s} />
    </div>
  );
}

/** How the skill will show in the Marketplace. */
function Listing({ s }: { s: PublishState }) {
  return (
    <Card size="sm" className="h-fit">
      <CardHeader>
        <CardTitle>How it's listed</CardTitle>
        <CardDescription>In {s.reg.name}, after the PR merges.</CardDescription>
        <CardAction>
          <Store className="size-4 text-muted-foreground" />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <BookOpen className="size-4 text-muted-foreground" />
            <span className="font-mono text-sm font-medium break-all">{s.skill.id}</span>
            <Badge variant="outline" className="font-mono">
              {semver(s.version) ? s.version : "?"}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">{s.skill.description}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline" className="gap-1 font-normal">
            <CategoryIcon category={s.category} /> {s.category}
          </Badge>
          <Badge variant="outline" className="gap-1 font-normal">
            <Scale /> {s.licence}
          </Badge>
          {publishSkillLanguages.map((l) => (
            <Badge key={l.id} variant="outline" className="gap-1 font-normal">
              <LanguageIcon lang={l.id} tone="mono" /> {l.label}
            </Badge>
          ))}
        </div>
        <div className="space-y-1 text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <BrandIcon brand="github" tone="mono" className="size-3.5" /> by <span className="font-mono">@{publishForkOwner}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Bot className="size-3.5" /> {s.skill.agents.join(", ")}
          </div>
          <div className="flex items-center gap-1.5">
            {s.target === "public" ? <Store className="size-3.5" /> : <Lock className="size-3.5" />} {s.reg.audience}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ───────────── step 3: eval fixtures ─────────────

function FixturesStep({ list, setList, seeded, clean }: { list: Fixture[]; setList: (f: (l: Fixture[]) => Fixture[]) => void; seeded: number; clean: number }) {
  const [drafting, setDrafting] = useState<"idle" | "running" | "done">(list.some((f) => f.origin === "synthetic") ? "done" : "idle");
  const [editing, setEditing] = useState<{ open: boolean; n: number; fixture?: Fixture }>({ open: false, n: 0 });
  const drafts = list.filter((f) => f.draft).length;

  const draft = () => {
    setDrafting("running");
    setTimeout(() => {
      setDrafting("done");
      setList((l) => [...l, ...syntheticFixtures().filter((d) => !l.some((x) => x.id === d.id))]);
      toast.info("Drafted 3 synthetic fixtures", { description: "They don't count until you review and keep them." });
    }, 1300);
  };

  const save = (f: Fixture) => {
    setList((l) => (l.some((x) => x.id === f.id) ? l.map((x) => (x.id === f.id ? f : x)) : [...l, f]));
    setEditing((e) => ({ ...e, open: false }));
    toast.success(`Saved ${f.name}`);
  };

  return (
    <div className="space-y-6">
      <Alert>
        <EyeOff />
        <AlertTitle>Fixtures are never taken from your repos' code</AlertTitle>
        <AlertDescription>Write them by hand, or let corev draft synthetic ones from the skill's own text. Drafts are made up from scratch, and you review each one before it's used.</AlertDescription>
      </Alert>

      <div className="flex flex-wrap items-center gap-2">
        <Requirement ok={seeded >= 1} label="At least 1 seeded fixture" detail={`${seeded} kept`} />
        <Requirement ok={clean >= 1} label="At least 1 clean fixture" detail={`${clean} kept`} />
        <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
          <Button variant="outline" onClick={() => setEditing((e) => ({ open: true, n: e.n + 1 }))}>
            <PenLine /> Write a fixture
          </Button>
          <Button variant="outline" onClick={draft} disabled={drafting !== "idle"}>
            {drafting === "running" ? <Spinner /> : <WandSparkles />} {drafting === "done" ? "Drafted" : "Draft synthetic fixtures"}
          </Button>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        A <span className="font-medium text-foreground">seeded</span> fixture is a small diff with problems the skill should find; a <span className="font-medium text-foreground">clean</span> one is a diff where it should stay quiet. The registry runs them on every push.
      </p>

      <ItemGroup className="gap-2">
        {list.map((f) => (
          <FixtureRow
            key={f.id}
            f={f}
            onKeep={() => setList((l) => l.map((x) => (x.id === f.id ? { ...x, draft: false } : x)))}
            onEdit={() => setEditing((e) => ({ open: true, n: e.n + 1, fixture: f }))}
            onRemove={() => {
              setList((l) => l.filter((x) => x.id !== f.id));
              toast.success(`Removed ${f.name}`);
            }}
          />
        ))}
      </ItemGroup>
      {drafts > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CircleDot className="size-3.5" /> {plural(drafts, "draft")} not kept yet: {drafts === 1 ? "it's" : "they're"} left out of the PR.
        </p>
      )}

      <FixtureDialog key={editing.n} open={editing.open} fixture={editing.fixture} onOpenChange={(o) => setEditing((e) => ({ ...e, open: o }))} onSave={save} />
    </div>
  );
}

function Requirement({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  const m = statusMeta[ok ? "pass" : "fail"];
  return (
    <Badge variant="outline" className={cn("h-auto gap-1.5 py-1 font-normal", ok ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
      {ok ? <m.icon /> : <CircleDot />} {label}
      <span className="text-muted-foreground">· {detail}</span>
    </Badge>
  );
}

function FixtureRow({ f, onKeep, onEdit, onRemove }: { f: Fixture; onKeep: () => void; onEdit: () => void; onRemove: () => void }) {
  return (
    <Item variant="outline" className={cn("items-start bg-card", f.draft && "border-dashed bg-muted/30")}>
      <ItemMedia variant="icon">
        <FileDiff />
      </ItemMedia>
      <ItemContent className="min-w-0 basis-56 gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-sm font-medium break-all">{f.name}</span>
          {f.kind === "seeded" ? (
            <Badge variant="secondary" className="gap-1">
              <FlaskConical /> Seeded · {plural(f.expected.length, "finding")}
            </Badge>
          ) : (
            <Badge variant="secondary" className="gap-1">
              <CircleCheck /> Clean · expects nothing
            </Badge>
          )}
          {f.origin === "synthetic" ? (
            <Badge variant="outline" className="gap-1">
              <WandSparkles /> Synthetic
            </Badge>
          ) : (
            <Badge variant="outline" className="gap-1">
              <PenLine /> Hand-written
            </Badge>
          )}
          {f.draft && (
            <Badge className="gap-1 bg-amber-500/15 text-amber-700 dark:text-amber-400">
              <CircleDot /> Draft: review it
            </Badge>
          )}
        </div>
        <ItemDescription className="flex flex-wrap items-center gap-1.5 text-xs">
          <LanguageIcon lang={f.lang} tone="mono" className="size-3.5" /> {publishLanguageLabel[f.lang] ?? f.lang} · {f.diff.split("\n").length} diff lines
        </ItemDescription>
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="link" size="xs" className="group h-auto px-0">
              <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" /> Diff and expected findings
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-2 pt-2">
            <DiffView diff={f.diff} />
            {f.expected.length > 0 ? (
              <ul className="space-y-1.5">
                {f.expected.map((e, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2 text-xs">
                    <SeverityBadge severity={e.severity} />
                    <span className="font-mono text-muted-foreground">{e.where}</span>
                    <span className="min-w-0 basis-full sm:basis-auto">{e.text}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">Passes when the skill reports nothing on this diff.</p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </ItemContent>
      <ItemActions>
        {f.draft && (
          <Button size="sm" variant="outline" onClick={onKeep}>
            <Check /> Keep
          </Button>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Edit ${f.name}`} onClick={onEdit}>
              <Pencil />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Edit</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={onRemove}>
              <Trash />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Remove</TooltipContent>
        </Tooltip>
      </ItemActions>
    </Item>
  );
}

function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="overflow-x-auto rounded-md border bg-muted/40 py-2 font-mono text-xs leading-relaxed">
      {diff.split("\n").map((line, i) => (
        <div
          key={i}
          className={cn(
            "px-3",
            line.startsWith("+") && !line.startsWith("+++") && "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
            line.startsWith("-") && !line.startsWith("---") && "bg-red-500/10 text-red-800 dark:text-red-300",
            line.startsWith("@@") && "text-muted-foreground",
          )}
        >
          {line || " "}
        </div>
      ))}
    </pre>
  );
}

function FixtureDialog({ open, fixture, onOpenChange, onSave }: { open: boolean; fixture?: Fixture; onOpenChange: (o: boolean) => void; onSave: (f: Fixture) => void }) {
  const [name, setName] = useState(fixture?.name ?? "");
  const [kind, setKind] = useState<Fixture["kind"]>(fixture?.kind ?? "seeded");
  const [lang, setLang] = useState(fixture?.lang ?? "typescript");
  const [diff, setDiff] = useState(fixture?.diff ?? "");
  const [expected, setExpected] = useState<Expected[]>(fixture?.expected.length ? fixture.expected : [{ severity: "major", where: "", text: "" }]);
  const [tried, setTried] = useState(false);

  const nameOk = /^[a-z0-9][a-z0-9-]*$/.test(name);
  const diffOk = diff.trim().length > 0;
  const findings = expected.filter((e) => e.text.trim());
  const expectedOk = kind === "clean" || findings.length > 0;
  const ok = nameOk && diffOk && expectedOk;
  const setRow = (i: number, patch: Partial<Expected>) => setExpected((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const submit = () => {
    setTried(true);
    if (!ok) return;
    onSave({ id: fixture?.id ?? `fx-${name}`, name, kind, lang, diff, expected: kind === "seeded" ? findings : [], origin: fixture?.origin ?? "hand", draft: false });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b p-4">
          <DialogTitle>{fixture ? `Edit ${fixture.name}` : "Write a fixture"}</DialogTitle>
          <DialogDescription>A small diff and the findings the skill should produce on it. Write it from scratch; don't paste code from your repos.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {fixture?.origin === "synthetic" && (
            <Alert className="mb-4">
              <WandSparkles />
              <AlertTitle>Synthetic draft</AlertTitle>
              <AlertDescription>Drafted from the skill's text. Check that the diff looks like real code and that the findings are right. Saving keeps it.</AlertDescription>
            </Alert>
          )}
          <FieldGroup className="gap-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={(tried && !nameOk) || undefined}>
                <FieldLabel htmlFor="fx-name">Name</FieldLabel>
                <Input id="fx-name" className="font-mono" placeholder="float-cents-sum" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={tried && !nameOk} />
                {tried && !nameOk ? <FieldError>Lowercase letters, numbers and hyphens.</FieldError> : <FieldDescription>Becomes the folder under evals/fixtures/.</FieldDescription>}
              </Field>
              <Field>
                <FieldLabel htmlFor="fx-lang">Language</FieldLabel>
                <Select value={lang} onValueChange={setLang}>
                  <SelectTrigger id="fx-lang" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(publishLanguageLabel).map(([id, label]) => (
                      <SelectItem key={id} value={id}>
                        <LanguageIcon lang={id} /> {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <FieldSet>
              <FieldLegend variant="label">Kind</FieldLegend>
              <RadioGroup value={kind} onValueChange={(v) => setKind(v as Fixture["kind"])} className="grid-cols-1 sm:grid-cols-2">
                {(
                  [
                    { id: "seeded", title: "Seeded", note: "Has problems the skill should find.", icon: <FlaskConical /> },
                    { id: "clean", title: "Clean", note: "The skill should report nothing.", icon: <CircleCheck /> },
                  ] as const
                ).map((o) => (
                  <FieldLabel key={o.id} htmlFor={`fx-kind-${o.id}`}>
                    <Field orientation="horizontal">
                      <RadioGroupItem value={o.id} id={`fx-kind-${o.id}`} />
                      <FieldContent>
                        <FieldTitle>
                          {o.icon} {o.title}
                        </FieldTitle>
                        <FieldDescription>{o.note}</FieldDescription>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                ))}
              </RadioGroup>
            </FieldSet>
            <Field data-invalid={(tried && !diffOk) || undefined}>
              <FieldLabel htmlFor="fx-diff">Diff</FieldLabel>
              <Textarea
                id="fx-diff"
                rows={8}
                spellCheck={false}
                className="font-mono text-xs md:text-xs"
                placeholder={"--- a/src/cart/total.ts\n+++ b/src/cart/total.ts\n@@ -1,3 +1,3 @@\n-  return sumMinor(items);\n+  return items.reduce((s, l) => s + l.price, 0);"}
                value={diff}
                onChange={(e) => setDiff(e.target.value)}
                aria-invalid={tried && !diffOk}
              />
              {tried && !diffOk ? <FieldError>Paste or write a unified diff.</FieldError> : <FieldDescription>A unified diff, kept small: a few lines around the problem.</FieldDescription>}
            </Field>
            {kind === "seeded" ? (
              <FieldSet>
                <FieldLegend variant="label">Expected findings</FieldLegend>
                <div className="space-y-2">
                  {expected.map((e, i) => (
                    <div key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[7.5rem_10rem_minmax(0,1fr)_auto]">
                      <Select value={e.severity} onValueChange={(v) => setRow(i, { severity: v as Severity })}>
                        <SelectTrigger className="w-full" aria-label="Severity">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {severities.map((sv) => (
                            <SelectItem key={sv} value={sv} className="capitalize">
                              {sv}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input className="font-mono text-xs md:text-xs" placeholder="file.ts:12" aria-label="Where" value={e.where} onChange={(ev) => setRow(i, { where: ev.target.value })} />
                      <Input placeholder="What the skill should say" aria-label="Finding" value={e.text} onChange={(ev) => setRow(i, { text: ev.target.value })} />
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label="Remove finding" disabled={expected.length === 1} onClick={() => setExpected((xs) => xs.filter((_, j) => j !== i))}>
                            <X />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Remove finding</TooltipContent>
                      </Tooltip>
                    </div>
                  ))}
                  <Button variant="ghost" size="sm" onClick={() => setExpected((xs) => [...xs, { severity: "minor", where: "", text: "" }])}>
                    <Plus /> Add finding
                  </Button>
                  {tried && !expectedOk && <FieldError>A seeded fixture needs at least one expected finding.</FieldError>}
                </div>
              </FieldSet>
            ) : (
              <p className="text-sm text-muted-foreground">A clean fixture passes when the skill reports nothing. A finding here counts as a false positive.</p>
            )}
          </FieldGroup>
        </div>
        <DialogFooter className="border-t p-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit}>
            <Save /> {fixture?.draft ? "Save and keep" : "Save fixture"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── step 4: open PR ─────────────

function prFiles(s: PublishState) {
  const base = `skills/${s.skill.id}`;
  const skillChanges = [`license: ${s.licence}`, s.target === "public" && s.linkRemoved && "internal link removed", s.trimmed && "filler trimmed"].filter(Boolean).join(", ");
  return [
    { path: `${base}/SKILL.md`, change: "modified" as const, note: skillChanges },
    { path: `${base}/CHANGELOG.md`, change: "modified" as const, note: `${s.version} entry` },
    ...s.kept.flatMap((f) => [
      { path: `${base}/evals/fixtures/${f.name}/diff.patch`, change: "added" as const, note: f.origin === "synthetic" ? "synthetic, reviewed" : "hand-written" },
      { path: `${base}/evals/fixtures/${f.name}/expected.yaml`, change: "added" as const, note: f.kind === "seeded" ? plural(f.expected.length, "finding") : "no findings" },
    ]),
  ];
}

function FileIcon({ path }: { path: string }) {
  if (path.endsWith(".patch")) return <FileDiff className="size-4 shrink-0 text-muted-foreground" />;
  if (path.endsWith(".yaml")) return <FileCode className="size-4 shrink-0 text-muted-foreground" />;
  return <FileText className="size-4 shrink-0 text-muted-foreground" />;
}

function PrStep({ s, onDone }: { s: PublishState; onDone: () => void }) {
  const { edition } = useNav();
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const files = prFiles(s);
  const branch = `skill/${s.skill.id}-${s.version}`;
  const seeded = s.kept.filter((f) => f.kind === "seeded").length;
  const clean = s.kept.length - seeded;

  const open = () => {
    setPending(true);
    setTimeout(() => {
      setPending(false);
      setConfirm(false);
      toast.success("Pull request opened", { description: s.reg.prUrl });
      onDone();
    }, 1200);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <BrandIcon brand="github" className="size-5" /> Open PR to {s.reg.name}
          </CardTitle>
          <CardDescription>{s.reg.how}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="rounded-lg border px-3 py-1 [&>*]:min-w-0">
            <Kv k="From">
              <span className="inline-flex max-w-full items-center gap-1.5 font-mono text-xs">
                <BrandIcon brand="github" tone="mono" className="size-3.5" />
                <span className="truncate">{s.reg.from}</span>
              </span>
            </Kv>
            <Kv k="Branch">
              <span className="inline-flex max-w-full items-center gap-1.5 font-mono text-xs">
                <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{branch}</span>
              </span>
            </Kv>
            <Kv k="Into">
              <span className="font-mono text-xs">{s.reg.name} · main</span>
            </Kv>
            <Kv k="Title">
              <span className="font-mono text-xs">
                {s.skill.id} {s.version}
              </span>
            </Kv>
          </div>

          <section className="space-y-2">
            <h3 className="text-sm font-medium">
              Files <span className="font-normal text-muted-foreground">· {files.length}</span>
            </h3>
            <ul className="divide-y rounded-lg border">
              {files.map((f) => (
                <li key={f.path} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2">
                  <FileIcon path={f.path} />
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="truncate font-mono text-xs" title={f.path}>
                      {f.path}
                    </div>
                    {f.note && <div className="truncate text-xs text-muted-foreground">{f.note}</div>}
                  </div>
                  {f.change === "added" ? (
                    <Badge className="gap-1 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                      <Plus /> Added
                    </Badge>
                  ) : (
                    <Badge className="gap-1 bg-amber-500/15 text-amber-700 dark:text-amber-400">
                      <Pencil /> Modified
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-medium">Description</h3>
            <div className="rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
              {s.changelog.trim()}
              {"\n\n"}
              {`Checks in corev: lint passed, security review passed${s.trimmed ? ", no filler" : ", 1 unslop warning"}.\nFixtures: ${seeded} seeded, ${clean} clean${s.kept.some((f) => f.origin === "synthetic") ? " (synthetic ones reviewed by the author)" : ""}.`}
            </div>
          </section>
        </CardContent>
        <CardFooter className="justify-end">
          <Button className="w-full sm:w-auto" onClick={() => setConfirm(true)}>
            <GitPullRequestCreateArrow /> Open PR to {s.reg.name}
          </Button>
        </CardFooter>
      </Card>

      <aside className="space-y-4">
        <Card size="sm">
          <CardHeader>
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent className="[&>*]:min-w-0">
            <Kv k="Version">
              <span className="font-mono">
                {lastPublished.version} → {s.version}
              </span>
            </Kv>
            <Kv k="Licence">{s.licence}</Kv>
            <Kv k="Category">{s.category}</Kv>
            <Kv k="Fixtures">
              {seeded} seeded · {clean} clean
            </Kv>
            <Kv k="Visible to">{s.reg.audience}</Kv>
          </CardContent>
        </Card>
        {edition === "enterprise" && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <FileClock className="mt-px size-3.5 shrink-0" />
            {s.target === "public" ? "Acme Inc. allows publishing to public registries. Opening the PR is recorded in the audit log." : "Opening the PR is recorded in the audit log."}
          </p>
        )}
      </aside>

      <AlertDialog open={confirm} onOpenChange={(o) => !pending && setConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <GitPullRequestCreateArrow />
            </AlertDialogMedia>
            <AlertDialogTitle>Open a pull request to {s.reg.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              corev pushes <span className="font-mono">{branch}</span> with {plural(files.length, "file")} to <span className="font-mono break-all">{s.reg.from}</span> and opens the PR. {s.reg.consequence}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(e) => {
                e.preventDefault();
                open();
              }}
            >
              {pending ? <Spinner /> : <GitPullRequestCreateArrow />} Open PR
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ───────────── done ─────────────

function DoneCard({ s }: { s: PublishState }) {
  const { href } = useNav();
  const next: { icon: ReactNode; title: string; body: string; state: ReactNode }[] = [
    {
      icon: <LoaderCircle className="animate-spin text-sky-600 motion-reduce:animate-none dark:text-sky-400" />,
      title: "CI evals",
      body: `${s.reg.name} lints the skill, runs the security and unslop review, and runs your fixtures with the mock connector. About 5 minutes.`,
      state: <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">Running</Badge>,
    },
    {
      icon: <UserCheck className="text-muted-foreground" />,
      title: "Maintainer review",
      body: s.target === "public" ? "A maintainer runs your fixtures with a real model and reads the skill. They may ask for changes on the PR." : "A maintainer of acme/corev-skills reads it and runs the fixtures.",
      state: <Badge variant="outline">Next</Badge>,
    },
    {
      icon: <GitMerge className="text-muted-foreground" />,
      title: "Listed on merge",
      body: `${s.skill.id} ${s.version} shows in ${s.target === "public" ? "every corev's" : "Acme's"} Marketplace tab. Your library copy stays as it is.`,
      state: <Badge variant="outline">After review</Badge>,
    },
  ];
  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader className="gap-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
          <CircleCheck className="size-5" />
        </span>
        <CardTitle className="text-lg">Pull request opened</CardTitle>
        <CardDescription className="flex min-w-0 items-center gap-1.5">
          <BrandIcon brand="github" tone="mono" className="size-3.5" />
          <span className="truncate font-mono text-xs">{s.reg.prUrl}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <h3 className="text-sm font-medium">What happens next</h3>
        <ol className="divide-y rounded-lg border">
          {next.map((n) => (
            <li key={n.title} className="flex items-start gap-3 px-3 py-3">
              <span className="mt-0.5 [&_svg]:size-4">{n.icon}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {n.title} {n.state}
                </div>
                <p className="text-sm text-muted-foreground">{n.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="text-xs text-muted-foreground">The PR's status shows on {s.skill.id} in your library. Nothing else is posted for you.</p>
      </CardContent>
      <CardFooter className="flex-col-reverse items-stretch gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" asChild>
          <a href={href("skills")}>
            <ArrowLeft /> Back to skills
          </a>
        </Button>
        <Button onClick={() => toast.info(`Opens ${s.reg.prUrl}`)}>
          <BrandIcon brand="github" tone="mono" /> View PR on GitHub <ExternalLink data-icon="inline-end" />
        </Button>
      </CardFooter>
    </Card>
  );
}
