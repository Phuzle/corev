// Publish a skill of this workspace to corev-skills: checks, details, eval fixtures, then a pull
// request from the person's own GitHub account. Built from mockups/screens/skill-publish.tsx.
// Nothing is written to GitHub before "Open pull request" is confirmed.
import { fixtureProblems, missingFixtures, type PublishAccount, type PublishChecks, type PublishedPr, type PublishState } from "@shared/skill-publish";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  CircleX,
  Clock,
  ExternalLink,
  FileClock,
  FlaskConical,
  GitMerge,
  GitPullRequestCreateArrow,
  Info,
  ListChecks,
  LoaderCircle,
  Lock,
  MessageSquare,
  Pencil,
  RotateCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  UserCheck,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useCrumb } from "@/app/crumbs";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { LockBadge, PageHeader } from "@/components/kit";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/lib/can";
import { ago, api, qk, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { skillPath, useWs } from "../lib";
import { skillPublishRoute } from "../routes";
import { Findings } from "../sources/review";
import { ConnectDialog, DetailsStep } from "./details";
import { FixturesStep } from "./fixtures";
import { detailsOf, keepWork, kept, keptWork, startWork, StatusBadge, statusMeta, versionProblem, type Work } from "./lib";
import { PrStep } from "./pr";

const steps = [
  { id: "checks", label: "Checks", icon: ListChecks },
  { id: "details", label: "Details", icon: Tag },
  { id: "fixtures", label: "Eval fixtures", icon: FlaskConical },
  { id: "pr", label: "Open PR", icon: GitPullRequestCreateArrow },
] as const;

const layerName: Record<string, string> = { instance: "the instance", tenant: "your organization" };

export default function PublishPage() {
  const ws = useWs();
  const { name } = skillPublishRoute.useParams();
  const can = useCan(ws);
  const q = useWsQuery<PublishState>(ws, `${skillPath(name)}/publish`, { key: ["skill-publish", name], refetchOnWindowFocus: false, retry: false });
  useCrumb(`Publish ${name}`);
  const s = q.data;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-2">
            Publish <span className="font-mono break-all">{name}</span>
          </span>
        }
        description={
          s && !s.ineligible && s.policy.allowed
            ? `Checks the skill, then opens a pull request to ${s.repo.name} from your own GitHub account. Nothing is sent until you confirm it.`
            : "Share a skill you wrote with everyone who uses corev."
        }
        actions={
          <Button variant="outline" asChild>
            <Link to="/w/$ws/skills/$name" params={{ ws, name }} search={{}}>
              <ArrowLeft /> Back to skill
            </Link>
          </Button>
        }
      />
      {q.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-8 w-96 max-w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : q.error || !s ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Couldn't open publishing</AlertTitle>
          <AlertDescription>{q.error?.message}</AlertDescription>
        </Alert>
      ) : s.ineligible ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleSlash />
            </EmptyMedia>
            <EmptyTitle>This skill can't be published from here</EmptyTitle>
            <EmptyDescription>{s.ineligible}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" asChild>
              <Link to="/w/$ws/skills" params={{ ws }} search={{}}>
                <ArrowLeft /> Back to skills
              </Link>
            </Button>
          </EmptyContent>
        </Empty>
      ) : !s.policy.allowed ? (
        <Blocked ws={ws} s={s} admin={can("policy.manage")} />
      ) : (
        <Flow key={name} ws={ws} name={name} s={s} />
      )}
    </>
  );
}

// ── The policy is off ──

function Blocked({ ws, s, admin }: { ws: string; s: PublishState; admin: boolean }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  const { name } = s.skill;
  const ask = useWsMutation(ws, () => api(wsPath(ws, `${skillPath(name)}/publish/ask`), { body: { reason: why } }), {
    invalidate: [["skill-publish", name]],
    success: "Your request was sent",
    onSuccess: () => setOpen(false),
  });
  const asked = s.asked_at !== null && Date.now() - s.asked_at < 86_400_000;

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
                Skills here can't be published to <span className="font-medium text-foreground">{s.repo.name}</span>. {admin ? "You can turn it on in Policies." : "An admin can turn it on."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
            <SlidersHorizontal className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">Publish skills to public registries</span>
            <Badge variant="outline">Off</Badge>
            {s.policy.locked && <LockBadge layer={layerName[s.policy.locked.layer] ?? s.policy.locked.layer} by={s.policy.locked.by ?? undefined} />}
          </div>
          <div className="flex items-start gap-3 rounded-lg border px-3 py-2.5">
            <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <div className="font-mono text-sm font-medium break-all">{name}</div>
              <div className="text-xs text-muted-foreground">{s.skill.description}</div>
            </div>
          </div>
          {asked && (
            <Alert>
              <Clock />
              <AlertTitle>You asked {ago(s.asked_at!)}</AlertTitle>
              <AlertDescription>Publishing stays off until an admin changes the policy. If your organization has no alert for these requests, tell an admin yourself.</AlertDescription>
            </Alert>
          )}
        </CardContent>
        <CardFooter className="justify-end">
          {admin ? (
            <Button asChild>
              <Link to="/w/$ws/policies" params={{ ws }}>
                <SlidersHorizontal /> Open Policies
              </Link>
            </Button>
          ) : (
            <Button variant="outline" onClick={() => setOpen(true)} disabled={asked}>
              {asked ? <Clock /> : <MessageSquare />} {asked ? "Asked" : "Ask an admin"}
            </Button>
          )}
        </CardFooter>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ask an admin</DialogTitle>
            <DialogDescription>
              corev alerts whoever gets this organization's requests, and records yours in the audit log. Nothing is published until an admin changes the policy and you publish {name}.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="ask-why">Why should it be public?</FieldLabel>
            <Textarea id="ask-why" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="It has nothing specific to us, and other teams asked for it." />
            <FieldDescription>Optional. Shown with the request.</FieldDescription>
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => ask.mutate()} disabled={ask.isPending}>
              {ask.isPending ? <Spinner /> : <Send />} Send request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── The flow ──

function Flow({ ws, name, s }: { ws: string; name: string; s: PublishState }) {
  const qc = useQueryClient();
  const enterprise = useMeta()?.edition === "enterprise";
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  // What the person changed. Until they do, the page shows what the server has, so a later answer counts too.
  const [edited, setEdited] = useState<Work | null>(() => keptWork(ws, name));
  const start = useMemo(() => startWork(s), [s]);
  const work = edited ?? start;
  const change = (f: (w: Work) => Work) => setEdited((w) => f(w ?? start));
  // An open pull request shows first; "Update it" goes through the steps again. One that was merged
  // or closed since goes back to them by itself.
  const [updating, setUpdating] = useState(false);
  const showPr = !updating && s.pr !== null && s.pr.state !== "merged" && s.pr.state !== "closed";
  const [connecting, setConnecting] = useState(false);
  const set = (patch: Partial<Work>) => change((w) => ({ ...w, ...patch }));
  useEffect(() => keepWork(ws, name, edited), [ws, name, edited]);

  // The publisher comes from the account: once one is connected, start with its login.
  const publisher = s.publishers.includes(work.publisher) ? work.publisher : (s.publishers[0] ?? "");
  const w = { ...work, publisher };

  const key = qk(ws, "skill-publish", name, "checks");
  const check = (fresh: boolean) => api<PublishChecks>(wsPath(ws, `${skillPath(name)}/publish/checks`), { body: { fresh } });
  const checks = useQuery({ queryKey: key, queryFn: () => check(false), refetchOnWindowFocus: false, retry: false, enabled: !showPr });
  const again = useWsMutation(ws, () => check(true), { onSuccess: (r) => qc.setQueryData(key, r) });

  if (showPr && s.pr) return <DoneCard ws={ws} s={s} pr={s.pr} onUpdate={() => setUpdating(true)} />;

  const last = s.last[publisher];
  const list = kept(w);
  const missing = missingFixtures(list);
  const broken = list.filter((f, i) => fixtureProblems(f).length || list.findIndex((x) => x.name === f.name) !== i);
  const detailProblem = !s.account
    ? "Connect your GitHub account to continue."
    : s.account.problem || !publisher
      ? "Connect an account that can open pull requests to continue."
      : versionProblem(w, last)
        ? "Fix the version to continue."
        : !w.category
          ? "Pick a category to continue."
          : !w.changelog.trim()
            ? "Write a changelog entry to continue."
            : null;
  const gate: (string | null)[] = [
    checks.isPending ? "Checking the skill…" : checks.error ? "The checks have to run first." : checks.data?.blocked ? "Fix what failed, in the skill itself, to continue." : null,
    detailProblem,
    missing.length ? `Keep ${missing.join(" and ")} to continue.` : broken.length ? `Fix ${broken[0]!.name} to continue.` : null,
    null,
  ];
  // A step stays reachable only while everything before it is in order.
  const firstGap = gate.findIndex((g) => g !== null);
  const limit = Math.min(reached, firstGap < 0 ? 3 : firstGap);
  const at = Math.min(step, Math.max(limit, 0));
  const goTo = (i: number) => {
    setStep(i);
    setReached((r) => Math.max(r, i));
    scrollTo({ top: 0 });
  };

  const opened = (pr: PublishedPr) => {
    qc.setQueryData<PublishState>(qk(ws, "skill-publish", name), (old) => old && { ...old, pr, details: detailsOf(w), fixtures: list });
    setEdited(null);
    setUpdating(false);
    scrollTo({ top: 0 });
  };

  return (
    <>
      <Stepper step={at} reached={limit} onGo={goTo} />
      {s.pr && (s.pr.state === "merged" || s.pr.state === "closed") && at === 0 && (
        <Alert className="mb-6">
          {s.pr.state === "merged" ? <GitMerge /> : <CircleX />}
          <AlertTitle>
            Version {s.pr.version} {s.pr.state === "merged" ? "was merged" : "was closed without merging"}
          </AlertTitle>
          <AlertDescription>{s.pr.state === "merged" ? "What you send now is the next version." : "Read what the maintainers wrote before you send it again."}</AlertDescription>
          <AlertAction>
            <PrLink pr={s.pr} size="xs" />
          </AlertAction>
        </Alert>
      )}
      {s.repo_error && (
        <Alert className="mb-6">
          <Info />
          <AlertTitle>corev couldn't read {s.repo.name}</AlertTitle>
          <AlertDescription>{s.repo_error}. The last published version isn't known until it can.</AlertDescription>
        </Alert>
      )}

      {at === 0 && <ChecksStep ws={ws} name={name} repo={s.repo.name} checks={checks.data} loading={checks.isPending} error={checks.error} running={again.isPending || checks.isFetching} onAgain={() => again.mutate()} />}
      {at === 1 && <DetailsStep s={s} w={w} set={set} last={last} account={<AccountRow s={s} enterprise={enterprise} ws={ws} onConnect={() => setConnecting(true)} />} />}
      {at === 2 && <FixturesStep ws={ws} name={name} list={work.fixtures} setList={(f) => change((x) => ({ ...x, fixtures: f(x.fixtures) }))} />}
      {at === 3 && <PrStep ws={ws} name={name} s={s} details={detailsOf(w)} fixtures={list} enterprise={enterprise} onOpened={opened} />}

      <div className="mt-6 flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
        {at > 0 ? (
          <Button variant="outline" className="self-start" onClick={() => goTo(at - 1)}>
            <ArrowLeft /> Back
          </Button>
        ) : (
          <span />
        )}
        {at < 3 && (
          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
            {gate[at] && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Info className="size-3.5 shrink-0" /> {gate[at]}
              </p>
            )}
            <Button onClick={() => goTo(at + 1)} disabled={gate[at] !== null}>
              Next: {steps[at + 1]!.label} <ArrowRight data-icon="inline-end" />
            </Button>
          </div>
        )}
      </div>
      <ConnectDialog ws={ws} name={name} repo={s.repo} open={connecting} onOpenChange={setConnecting} />
    </>
  );
}

function Stepper({ step, reached, onGo }: { step: number; reached: number; onGo: (i: number) => void }) {
  return (
    <nav aria-label="Publish steps" className="mb-6">
      <ol className="flex flex-wrap items-center gap-1">
        {steps.map((s, i) => {
          const complete = i < step;
          const current = i === step;
          return (
            <li key={s.id} className="flex items-center gap-1">
              {i > 0 && <ChevronRight aria-hidden className="size-4 text-muted-foreground" />}
              <Button
                variant={current ? "secondary" : "ghost"}
                size="sm"
                disabled={i > reached && !current}
                aria-current={current ? "step" : undefined}
                aria-label={`Step ${i + 1} of ${steps.length}: ${s.label}${complete ? ", done" : ""}`}
                onClick={() => !current && onGo(i)}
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

// ── The person's GitHub account ──

function AccountRow({ s, ws, enterprise, onConnect }: { s: PublishState; ws: string; enterprise: boolean; onConnect: () => void }) {
  const a: PublishAccount | null = s.account;
  const remove = useWsMutation(ws, () => api(wsPath(ws, "/skill-publish/account"), { method: "DELETE" }), { invalidate: [["skill-publish", s.skill.name]], success: "Disconnected: corev deleted the token" });
  if (!a)
    return (
      <Alert>
        <BrandIcon brand="github" tone="mono" />
        <AlertTitle>Connect your GitHub account</AlertTitle>
        <AlertDescription>
          {s.account_error ? `${s.account_error}. ` : ""}The pull request comes from you, so it needs your own account.{enterprise && " The organization's shared GitHub connection is never used for this."}
        </AlertDescription>
        <AlertAction>
          <Button size="sm" onClick={onConnect}>
            <BrandIcon brand="github" tone="mono" /> Connect
          </Button>
        </AlertAction>
      </Alert>
    );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2.5">
        <BrandIcon brand="github" className="size-5" />
        <div className="min-w-0 flex-1 basis-48">
          <div className="text-sm font-medium">@{a.login}</div>
          <div className="text-xs text-muted-foreground">{a.source === "own" ? "Your account, connected for publishing. Only you can use it." : "This workspace's GitHub connection."}</div>
        </div>
        <Button size="sm" variant="outline" onClick={onConnect}>
          <Pencil /> {a.source === "own" ? "Change" : "Use another account"}
        </Button>
        {a.source === "own" && (
          <Button size="sm" variant="ghost" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending ? <Spinner /> : <CircleX />} Disconnect
          </Button>
        )}
      </div>
      {(a.problem ?? a.note) && (
        <p className={cn("flex items-start gap-1.5 text-xs", a.problem ? "text-destructive" : "text-muted-foreground")}>
          {a.problem ? <CircleAlert className="mt-px size-3.5 shrink-0" /> : <Info className="mt-px size-3.5 shrink-0" />} {a.problem ?? a.note}
        </p>
      )}
    </div>
  );
}

// ── Step 1: checks ──

function ChecksStep({ ws, name, repo, checks, loading, error, running, onAgain }: { ws: string; name: string; repo: string; checks?: PublishChecks; loading: boolean; error: Error | null; running: boolean; onAgain: () => void }) {
  if (loading)
    return (
      <div className="space-y-4" role="status">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Checking the skill. A model reads it too, if the workspace has one.
        </p>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  if (error || !checks)
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>Couldn't check the skill</AlertTitle>
        <AlertDescription>{error?.message}</AlertDescription>
        <AlertAction>
          <Button size="xs" variant="outline" onClick={onAgain} disabled={running}>
            <RotateCw /> Try again
          </Button>
        </AlertAction>
      </Alert>
    );
  const count = (st: "pass" | "warn" | "fail") => checks.checks.filter((c) => c.status === st).length;
  const m = checks.review.model;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {(["fail", "warn", "pass"] as const)
          .filter((st) => count(st) > 0)
          .map((st) => (
            <StatusBadge key={st} status={st} count={count(st)} />
          ))}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={onAgain} disabled={running}>
            {running ? <Spinner /> : <RotateCw />} Run checks again
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/w/$ws/skills/$name" params={{ ws, name }} search={{}}>
              <Pencil /> Edit the skill
            </Link>
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ListChecks className="size-4 text-muted-foreground" /> Checks
          </CardTitle>
          <CardDescription>What {repo} asks of every skill, and what shouldn't become public.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y rounded-lg border">
            {checks.checks.map((c) => {
              const meta = statusMeta[c.status];
              return (
                <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5">
                  <meta.icon className={cn("mt-0.5 size-4 shrink-0", meta.text)} />
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="text-sm font-medium">{c.title}</div>
                    <div className="text-xs text-muted-foreground">{c.detail}</div>
                    {c.items && c.items.length > 0 && (
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs break-words">
                        {c.items.map((i) => (
                          <li key={i}>{i}</li>
                        ))}
                      </ul>
                    )}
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
            <ShieldCheck className="size-4 text-muted-foreground" /> Security review
          </CardTitle>
          <CardDescription>The same review corev gives a skill you install: hidden text, instructions aimed at the reviewer, requests for secrets.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {m.state === "done" ? (
              <>
                Read by <span className="font-mono text-foreground">{m.model}</span>. {m.summary}
              </>
            ) : m.state === "failed" ? (
              `The model couldn't read it: ${m.error}. Only corev's own checks ran.`
            ) : (
              `No model read it (${m.why}). Only corev's own checks ran.`
            )}
          </p>
          <Findings review={checks.review} />
          {!checks.review.findings.length && (m.state !== "done" || !m.findings.length) && (
            <p className="flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
              <CircleCheck className="size-4" /> Nothing flagged
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ── The pull request is open ──

function PrLink({ pr, size }: { pr: PublishedPr; size?: "xs" }) {
  return (
    <Button size={size} variant={size ? "outline" : "default"} asChild>
      <a href={pr.url} target="_blank" rel="noreferrer noopener">
        <BrandIcon brand="github" tone="mono" /> View on GitHub <ExternalLink data-icon="inline-end" />
      </a>
    </Button>
  );
}

const ciBadge: Record<"none" | "running" | "passed" | "failed", { label: string; className: string; icon: ReactNode; body: string }> = {
  none: { label: "Waiting", className: "", icon: <Clock className="text-muted-foreground" />, body: "GitHub hasn't started the checks. A first pull request may need a maintainer to allow them." },
  running: { label: "Running", className: "bg-sky-500/15 text-sky-700 dark:text-sky-400", icon: <LoaderCircle className="animate-spin text-sky-600 motion-reduce:animate-none dark:text-sky-400" />, body: "The registry checks the skill, its fixtures and the index." },
  passed: { label: "Passed", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400", icon: <CircleCheck className="text-emerald-600 dark:text-emerald-400" />, body: "The registry's checks passed." },
  failed: { label: "Failed", className: "bg-destructive/10 text-destructive dark:bg-destructive/20", icon: <CircleX className="text-destructive" />, body: "Read the log on GitHub. For your first skill the index check fails until a maintainer adds you as a publisher." },
};

function DoneCard({ ws, s, pr, onUpdate }: { ws: string; s: PublishState; pr: PublishedPr; onUpdate: () => void }) {
  const qc = useQueryClient();
  const [reading, setReading] = useState(false);
  const ci = pr.checks ? ciBadge[pr.checks] : null;
  const refresh = async () => {
    setReading(true);
    await qc.refetchQueries({ queryKey: qk(ws, "skill-publish", s.skill.name), exact: true });
    setReading(false);
    toast.info("Read from GitHub just now");
  };
  const next: { icon: ReactNode; title: string; body: string; state: ReactNode }[] = [
    { icon: ci?.icon ?? <Clock className="text-muted-foreground" />, title: "Registry checks", body: ci?.body ?? "corev couldn't read them from GitHub just now.", state: ci ? <Badge variant={ci.className ? undefined : "outline"} className={ci.className}>{ci.label}</Badge> : null },
    { icon: <UserCheck className="text-muted-foreground" />, title: "Maintainer review", body: "A maintainer reads the skill and may ask for changes on the pull request.", state: <Badge variant="outline">Next</Badge> },
    { icon: <GitMerge className="text-muted-foreground" />, title: "Listed after the merge", body: `${pr.publisher}/${s.skill.name} v${pr.version} joins the registry. Your copy here stays as it is.`, state: <Badge variant="outline">After review</Badge> },
  ];
  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader className="gap-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
          <GitPullRequestCreateArrow className="size-5" />
        </span>
        <CardTitle className="text-lg">Pull request open</CardTitle>
        <CardDescription className="space-y-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <BrandIcon brand="github" tone="mono" className="size-3.5" />
            <span className="truncate font-mono text-xs">{pr.url}</span>
          </span>
          <span className="flex items-center gap-1.5 text-xs">
            <FileClock className="size-3.5" /> Version {pr.version} · from @{pr.login} · sent {pr.by === "user" ? "" : `by ${pr.by} `}{ago(pr.at)}
          </span>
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
        <p className="text-xs text-muted-foreground">Come back to this page for its status. corev posts nothing else for you.</p>
      </CardContent>
      <CardFooter className="flex-col-reverse items-stretch gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={() => void refresh()} disabled={reading}>
          {reading ? <Spinner /> : <RotateCw />} Refresh
        </Button>
        <Button variant="outline" onClick={onUpdate}>
          <Pencil /> Update it
        </Button>
        <PrLink pr={pr} />
      </CardFooter>
    </Card>
  );
}

