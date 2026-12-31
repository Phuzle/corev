// `repo-setup`: stack recognition for acme/web (plan §5c). What corev found on the base branch,
// without a model, and the setup it builds from it: every item editable, locks win, edits are marked.
//   Personal (repos.auto_setup = apply): already applied, banner + per-item Undo.
//   Enterprise (suggest): waits for agents.manage; Apply setup / Apply selected / Dismiss.
//     ?role=member: read-only with "Ask an admin".
//   ?from=added (default) | pr: first time corev sees the repo, with a short explanation.
//   ?from=repo: opened later from the repo page; shows edits a person made since.
// `repo-setup-update`: later changes (Prisma in packages/api, Next.js 15 → 16) as suggestion cards.
import { ArrowDown, Check, CircleCheck, CircleDot, CircleSlash, Clock, Eye, GitCommitHorizontal, GitPullRequest, Hand, Inbox, ListChecks, type LucideIcon, RotateCcw, ScanSearch, Settings2, SlidersHorizontal, X } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { toast } from "sonner";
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
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Edition } from "../data";
import { HostTile, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { DetectedStack } from "../repo/detected";
import { RedetectButton, RedetectStatus } from "../repo/parts";
import { useRedetect } from "../repo/redetect";
import { PrDescriptionCard } from "../repo/pr-description";
import { ProposedSetup, type SetupMode } from "../repo/setup";
import { autoSetup, detection, firstPr, folders, languages, type PartId, parts, plural, ruleFiles, seededEdits, setupAdmins, setupMember, stackGroups, updateSuggestions } from "../repo/stack";
import { UpdateCard } from "../repo/updates";

type From = "added" | "pr" | "repo";

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function SectionHead({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description?: ReactNode }) {
  return (
    <div className="space-y-0.5">
      <h2 className="flex items-center gap-2 text-sm font-medium">
        <Icon className="size-4 text-muted-foreground" /> {title}
      </h2>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
  );
}

const appliedAlert = "border-emerald-500/30 bg-emerald-500/5";
const appliedIcon = "text-emerald-600 dark:text-emerald-400";

// ───────────────────────── first time ─────────────────────────

function FirstTime({ from, edition, onClose }: { from: From; edition: Edition; onClose: () => void }) {
  const { href } = useNav();
  const enterprise = edition === "enterprise";
  const pr = from === "pr";
  const tools = stackGroups.reduce((n, g) => n + g.ids.length, 0);
  const steps: { icon: LucideIcon; title: string; text: string }[] = [
    { icon: ScanSearch, title: "Detected the stack", text: `${plural(languages.length, "language")}, ${plural(tools, "tool")}, ${plural(folders.length, "folder")} and ${plural(ruleFiles.length, "rule file")}.` },
    { icon: ListChecks, title: "Proposed a setup", text: "Group, agents, skills, folder routing, never-send paths and effort." },
    enterprise
      ? { icon: Inbox, title: "Waiting to be applied", text: pr ? `Someone with agents.manage applies it. Until then #${firstPr.number} gets the org defaults.` : "Someone with agents.manage applies it. Until then reviews use the org defaults." }
      : { icon: CircleCheck, title: "Applied it", text: pr ? `#${firstPr.number} uses this setup when you start its review.` : "Live for the next review. Undo anything below." },
  ];

  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>{pr ? "First pull request from acme/web" : "First look at acme/web"}</CardTitle>
        <CardDescription>
          {pr ? (
            <>
              acme/web#{firstPr.number} “{firstPr.title}” is the first pull request corev has seen from this repo. Before reviewing it, corev read the base branch,{" "}
            </>
          ) : (
            <>You added acme/web from GitHub. Before any review, corev read its base branch, </>
          )}
          <span className="font-mono">
            {detection.branch} @ {detection.sha}
          </span>
          : manifests, lockfiles, CI and rule files. No model ran, and nothing was sent to one.
        </CardDescription>
        <CardAction>
          <Tip label="Hide this explanation">
            <Button variant="ghost" size="icon-sm" aria-label="Hide this explanation" onClick={onClose}>
              <X />
            </Button>
          </Tip>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <ol className="grid gap-2 sm:grid-cols-3">
          {steps.map((s, i) => (
            <li key={s.title} className="flex items-start gap-3 rounded-lg border p-3">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                <s.icon className="size-4" />
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium">
                  {i + 1}. {s.title}
                </p>
                <p className="text-xs text-muted-foreground">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="mr-auto text-xs text-muted-foreground">Come back any time from Repositories › acme/web › Setup. Later changes on {detection.branch} arrive as suggestions.</p>
          {pr && (
            <Button asChild size="sm" variant="outline">
              <a href={href("queue")}>
                <GitPullRequest data-icon="inline-start" /> #{firstPr.number} in the queue
              </a>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ───────────────────────── page ─────────────────────────

export default function Screen() {
  const { screen, params, edition } = useNav();
  // Fresh state per screen, edition and preview params.
  return <Page key={`${screen}|${edition}|${params.role ?? ""}|${params.from ?? ""}`} />;
}

function Page() {
  const { screen, params, edition, href } = useNav();
  const update = screen === "repo-setup-update";
  const enterprise = edition === "enterprise";
  const member = enterprise && params.role === "member";
  const from: From = params.from === "pr" || params.from === "repo" ? params.from : "added";
  const firstTime = !update && from !== "repo";
  const seeded = update || from === "repo";
  const policy = autoSetup[edition];
  const edit = seededEdits[edition];

  // Enterprise: a first look waits as a suggestion; later visits find it applied by Maya Chen.
  const [entState, setEntState] = useState<"waiting" | "applied" | "dismissed">(seeded ? "applied" : "waiting");
  const [appliedNow, setAppliedNow] = useState(false);
  const [appliedParts, setAppliedParts] = useState<Set<PartId> | null>(null);
  const [selected, setSelected] = useState<Set<PartId>>(() => new Set(parts.map((p) => p.id)));
  const [asked, setAsked] = useState(false);
  const [intro, setIntro] = useState(firstTime);
  const [dismissOpen, setDismissOpen] = useState(false);
  const redetect = useRedetect(update ? [0] : [0, 2]);

  const mode: SetupMode = !enterprise ? "applied" : member ? "readonly" : entState === "waiting" ? "suggest" : "applied";
  const at = firstTime ? "just now" : update ? detection.update.at : detection.at;
  const sha = update ? detection.update.sha : detection.sha;

  const scrollToSetup = () => document.getElementById("setup")?.scrollIntoView({ behavior: "smooth", block: "start" });

  const applyAll = () => {
    setEntState("applied");
    setAppliedNow(true);
    setAppliedParts(null);
    toast.success("Applied to acme/web", { description: `All ${parts.length} parts. Reviews use them from the next run; marketplace skills still wait for their install review.` });
  };
  const applySelected = () => {
    setEntState("applied");
    setAppliedNow(true);
    setAppliedParts(new Set(selected));
    toast.success(`Applied ${selected.size} of ${parts.length} parts`, { description: "The rest stay here, marked Not applied." });
  };
  const applyPart = (id: PartId) =>
    setAppliedParts((s) => {
      const next = new Set(s ?? []);
      next.add(id);
      return next.size === parts.length ? null : next;
    });
  const ask = () => {
    setAsked(true);
    toast.success(`Asked ${setupAdmins.join(" and ")}`, { description: "They get a notification with a link to this page." });
  };

  // Setup section heading.
  let setupTitle = "What corev set up";
  let setupDescription: ReactNode = "Live for acme/web. Changes save as you make them.";
  if (update) {
    setupTitle = "Current setup";
    setupDescription = enterprise ? `Applied by Maya Chen on ${detection.date}. ${edit.by} edited 2 items since.` : `Set up by corev on ${detection.date}. You edited 2 items since.`;
  } else if (enterprise && entState === "waiting") {
    setupTitle = "Proposed setup";
    setupDescription = member ? "Read-only for you." : "Edit anything before applying. Untick a part to leave it out.";
  } else if (enterprise && appliedNow) {
    setupTitle = "Current setup";
    setupDescription = "Applied by you just now. Changes save as you make them.";
  } else if (enterprise) {
    setupTitle = "Current setup";
    setupDescription = member ? `Applied by Maya Chen on ${detection.date}. Read-only for you.` : `Applied by Maya Chen on ${detection.date}. ${edit.by} edited 2 items since; corev leaves those alone.`;
  } else if (from === "repo") {
    setupDescription = `Live since ${detection.date}. You edited 2 items since; corev leaves those alone.`;
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title={
          <span className="flex min-w-0 items-center gap-2.5">
            <HostTile host={detection.host} />
            <span className="truncate">acme/web</span>
          </span>
        }
        description={
          update
            ? "What changed on the base branch since corev last looked, and what it suggests for it."
            : "The stack corev found on the base branch, and the review setup it builds from it. Detection reads files only; no model runs."
        }
        actions={
          <>
            <RedetectButton state={redetect.state} onRun={redetect.run} />
            <Button asChild variant="outline">
              <a href={href("repos", { repo: "acme/web" })}>
                <Settings2 data-icon="inline-start" /> Repo settings
              </a>
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="gap-1 font-normal">
              <GitCommitHorizontal /> {detection.branch} @ <span className="font-mono">{sha}</span>
            </Badge>
            <Badge variant="outline" className="gap-1 font-normal">
              <Clock /> Detected {at}
            </Badge>
            <Tip label={`Policy repos.auto_setup · ${policy.layer} · set by ${policy.by}`}>
              <Badge asChild variant="secondary" className="gap-1 font-normal">
                <a href={href("policies")}>
                  <SlidersHorizontal /> Auto setup: {policy.value}
                </a>
              </Badge>
            </Tip>
            {member && (
              <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
                <Eye /> Viewing as {setupMember.name} · {setupMember.role}
              </Badge>
            )}
          </div>
          <RedetectStatus state={redetect.state} branch={detection.branch} reviewHref={update ? undefined : href("repo-setup-update")} />
        </div>
      </PageHeader>

      {intro && <FirstTime from={from} edition={edition} onClose={() => setIntro(false)} />}

      {/* State banner */}
      {update ? (
        <Alert className="mb-6 border-amber-500/30 bg-amber-500/5">
          <CircleDot className="text-amber-600 dark:text-amber-400" />
          <AlertTitle>
            {updateSuggestions.length} changes since {detection.date}
          </AlertTitle>
          <AlertDescription>
            corev re-detected acme/web {detection.update.at} on {detection.branch} @ <span className="font-mono">{detection.update.sha}</span>.{" "}
            {enterprise
              ? `Auto setup is suggest, so they wait for someone with agents.manage${member ? `: ${setupAdmins.join(" or ")}` : ""}.`
              : "Later changes always arrive as suggestions, even with Auto setup: apply."}{" "}
            corev never changes what a person edited.
          </AlertDescription>
        </Alert>
      ) : !enterprise ? (
        <Alert className={`mb-6 ${appliedAlert}`}>
          <CircleCheck className={appliedIcon} />
          <AlertTitle>corev set up acme/web from its stack{from === "repo" ? ` on ${detection.date}` : ""}</AlertTitle>
          <AlertDescription>
            <p>Auto setup is apply in your workspace, so this is live for the next review. Undo any item. Anything you change is marked as yours, and corev never changes it without asking.</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={scrollToSetup}>
              <ArrowDown data-icon="inline-start" /> Review what corev set up
            </Button>
          </AlertDescription>
        </Alert>
      ) : entState === "waiting" ? (
        member ? (
          <Alert className="mb-6">
            <Eye />
            <AlertTitle>Waiting for someone with agents.manage</AlertTitle>
            <AlertDescription>
              You can see what corev proposes for acme/web but not change it. {setupAdmins.join(" or ")} can apply it; until then reviews use the org defaults.
            </AlertDescription>
          </Alert>
        ) : (
          <Alert className="mb-6">
            <Inbox />
            <AlertTitle>Setup suggestion for acme/web</AlertTitle>
            <AlertDescription>
              Auto setup is suggest, set by {policy.by} for {policy.layer}. Nothing changes until someone with agents.manage applies it; until then acme/web uses the org defaults.
            </AlertDescription>
          </Alert>
        )
      ) : entState === "applied" ? (
        <Alert className={`mb-6 ${appliedAlert}`}>
          <CircleCheck className={appliedIcon} />
          <AlertTitle>{appliedNow ? "Applied to acme/web" : `Setup applied by Maya Chen on ${detection.date}`}</AlertTitle>
          <AlertDescription>
            {appliedNow
              ? `${appliedParts ? `${appliedParts.size} of ${parts.length} parts, by you just now.` : "By you, just now."} Reviews use it from the next run. Undo any item below.`
              : member
                ? "Read-only for you: changing it needs agents.manage."
                : `corev built it from the stack and ${edit.by} edited 2 items since; corev leaves those alone. Undo any item below.`}
          </AlertDescription>
        </Alert>
      ) : null}

      {update && (
        <section className="mb-8 space-y-3">
          <SectionHead icon={CircleDot} title="New since last time" description={enterprise && !member ? "Apply or dismiss each one. Untick a change to leave it out." : member ? "Read-only for you." : "Apply or dismiss each one. Untick a change to leave it out."} />
          {updateSuggestions.map((s) => (
            <UpdateCard key={s.id} s={s} edition={edition} readonly={member} />
          ))}
        </section>
      )}

      <section className="mb-8">
        <DetectedStack update={update} at={at} />
      </section>

      <section id="setup" className="scroll-mt-20 space-y-3">
        <SectionHead icon={ListChecks} title={setupTitle} description={setupDescription} />
        {enterprise && entState === "dismissed" ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CircleSlash />
                </EmptyMedia>
                <EmptyTitle>Setup dismissed</EmptyTitle>
                <EmptyDescription>acme/web keeps the org defaults. corev suggests a setup again only when the stack changes, or after Re-detect.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => setEntState("waiting")}>
                  <RotateCcw data-icon="inline-start" /> Restore suggestion
                </Button>
              </EmptyContent>
            </Empty>
          </Card>
        ) : (
          <ProposedSetup
            mode={mode}
            edition={edition}
            seeded={seeded}
            update={update}
            selected={selected}
            onSelect={(id, v) =>
              setSelected((s) => {
                const next = new Set(s);
                if (v) next.add(id);
                else next.delete(id);
                return next;
              })
            }
            appliedParts={appliedParts}
            onApplyPart={applyPart}
          />
        )}
      </section>

      {!update && (
        <section className="mt-8">
          <PrDescriptionCard readOnly={member} autoLocked={enterprise} />
        </section>
      )}

      {/* Sticky bars sit above the mock bar. */}
      {mode === "suggest" && (
        <div className="sticky bottom-20 z-10 mt-6 flex flex-wrap items-center justify-end gap-2 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
          <span className="mr-auto text-xs text-muted-foreground">
            {selected.size} of {parts.length} parts selected
          </span>
          <Button variant="ghost" onClick={() => setDismissOpen(true)}>
            <X data-icon="inline-start" /> Dismiss
          </Button>
          <Button variant="outline" disabled={selected.size === 0 || selected.size === parts.length} onClick={applySelected}>
            <ListChecks data-icon="inline-start" /> Apply selected
          </Button>
          <Button onClick={applyAll}>
            <Check data-icon="inline-start" /> Apply setup
          </Button>
        </div>
      )}
      {member && (entState === "waiting" || update) && (
        <div className="sticky bottom-20 z-10 mt-6 flex flex-wrap items-center justify-end gap-2 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
          <span className="mr-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Eye className="size-3.5" /> Read-only: applying needs agents.manage.
          </span>
          <Button onClick={ask} disabled={asked}>
            {asked ? <Check data-icon="inline-start" /> : <Hand data-icon="inline-start" />}
            {asked ? "Asked" : "Ask an admin"}
          </Button>
        </div>
      )}

      <AlertDialog open={dismissOpen} onOpenChange={setDismissOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <CircleSlash />
            </AlertDialogMedia>
            <AlertDialogTitle>Dismiss this setup?</AlertDialogTitle>
            <AlertDialogDescription>acme/web keeps the org defaults: the Standard group at high effort. corev suggests a setup again only when the stack changes, or after Re-detect.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setEntState("dismissed");
                toast.info("Setup dismissed", { description: "Nothing changed on acme/web." });
              }}
            >
              <X /> Dismiss setup
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
