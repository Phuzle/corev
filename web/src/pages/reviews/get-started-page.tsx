// First run: the setup checklist (also shown on the queue until a review has run).
import { Need } from "@/lib/can-gate";
import { Link, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { Check, Cpu, FolderGit2, GitBranch, Inbox, Play, Rocket } from "lucide-react";
import type { ReactNode } from "react";
import { useNewReview } from "@/app/new-review-context";
import { HostIcon, PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useSetup } from "./lib";

interface Step {
  title: string;
  detail: string;
  icon: ReactNode;
  done: boolean;
  action?: ReactNode;
}

export function SetupChecklist({ ws }: { ws: string }) {
  const s = useSetup(ws);
  const open = useNewReview();
  if (s.loading) return <Skeleton className="mb-6 h-72 w-full" />;
  const host = s.signedIn.length > 0 || s.localRepos > 0;
  const steps: Step[] = [
    {
      title: "Connect a model",
      detail: s.model ? "A model connector is set up. Every agent uses the workspace default unless it names its own." : import.meta.env.DEV ? "Dev build: the mock model answers without a key until you add a real one." : "Add a hosted model with your key, or a local one (Ollama, LM Studio).",
      icon: <Cpu />,
      done: s.model,
      action: (
        <Button variant={s.model ? "ghost" : "outline"} size="sm" asChild>
          <Link to="/w/$ws/connectors" params={{ ws }}>
            <Cpu data-icon="inline-start" /> Models
          </Link>
        </Button>
      ),
    },
    {
      title: "Connect a git host",
      detail: host
        ? [s.signedIn.length ? `Signed in to ${s.signedIn.join(" and ")}.` : "", s.localRepos ? `${s.localRepos} local repo${s.localRepos === 1 ? "" : "s"} allowed.` : ""].filter(Boolean).join(" ")
        : "Where your pull requests live. Local git works too: corev reads branches in folders you allow.",
      icon: <GitBranch />,
      done: host,
      action: (
        <Button variant={host ? "ghost" : "outline"} size="sm" asChild>
          <Link to="/w/$ws/git-hosts" params={{ ws }}>
            <GitBranch data-icon="inline-start" /> Git hosts
          </Link>
        </Button>
      ),
    },
    {
      title: "Run your first review",
      detail: "Paste a pull request link, or pick a local repo. Nothing is posted until you say so.",
      icon: <Play />,
      done: s.ran,
      action: !s.ran && (
        <Need ws={ws} perm="review.run">
          <Button size="sm" onClick={() => open()}>
            <Play data-icon="inline-start" /> New review
          </Button>
        </Need>
      ),
    },
  ];
  const done = steps.filter((x) => x.done).length;
  const next = steps.findIndex((x) => !x.done);

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Rocket className="size-4 text-muted-foreground" /> Set up corev
        </CardTitle>
        <CardDescription className="flex items-center gap-3">
          <Progress value={(done / steps.length) * 100} className="h-1.5 w-32" aria-label="Setup progress" />
          <span className="tabular-nums">
            {done} of {steps.length} done
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="divide-y">
          {steps.map((step, i) => (
            <li key={step.title} className={cn("flex gap-3 py-4 first:pt-0 last:pb-0", !step.done && i !== next && "opacity-60")}>
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular-nums [&_svg]:size-3.5",
                  step.done && "border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
                  i === next && "border-primary text-primary",
                )}
              >
                {step.done ? <Check aria-label="Done" /> : i + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <span className="text-muted-foreground [&_svg]:size-4">{step.icon}</span> {step.title}
                    {i === next && <Badge variant="secondary">Next</Badge>}
                  </p>
                  <p className="text-sm text-muted-foreground">{step.detail}</p>
                </div>
                {step.action && <div className="-ml-2.5 shrink-0 sm:ml-0">{step.action}</div>}
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

export function QueueEmpty({ ws }: { ws: string }) {
  const open = useNewReview();
  return (
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Inbox />
        </EmptyMedia>
        <EmptyTitle>No reviews yet</EmptyTitle>
        <EmptyDescription>Pull requests show up here once a git host is connected. Paste a link or pick a local repo to start one now.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row flex-wrap justify-center">
        <Need ws={ws} perm="review.run">
          <Button onClick={() => open()}>
            <Play data-icon="inline-start" /> New review
          </Button>
        </Need>
        <Button variant="outline" asChild>
          <Link to="/w/$ws/git-hosts" params={{ ws }}>
            <HostIcon host="github" /> Connect a git host
          </Link>
        </Button>
        <Button variant="outline" asChild>
          <Link to="/w/$ws/repos" params={{ ws }}>
            <FolderGit2 data-icon="inline-start" /> Use a local repo
          </Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

export default function GetStartedPage() {
  const { ws } = useParams({ from: "/w/$ws" });
  return (
    <>
      <PageHeader title="Get started" description="Three steps to your first review. This list stays on the queue page until one has run." />
      <SetupChecklist ws={ws} />
      <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <Inbox className="size-4" /> Queue
      </h2>
      <QueueEmpty ws={ws} />
    </>
  );
}
