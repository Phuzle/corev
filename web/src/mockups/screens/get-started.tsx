// First run: the setup checklist on the queue page until a review has run, and the queue's empty state.
import { cn } from "cn";
import { Check, Cpu, FolderGit2, GitBranch, Inbox, Play, Rocket } from "lucide-react";
import { type ReactNode, useState } from "react";
import { BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { hostOptions } from "../data";
import { HostIcon, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { AddGitHostDialog } from "./connectors";

interface Step {
  title: string;
  detail: string;
  icon: ReactNode;
  state: "done" | "next" | "later";
  body?: ReactNode;
  action?: ReactNode;
}

export default function Screen() {
  const { edition, go } = useNav();
  const personal = edition === "personal";
  const [pick, setPick] = useState<string | undefined>();
  const [open, setOpen] = useState(false);
  const options = hostOptions.filter((h) => h.editions.includes(edition));
  const openHost = (id?: string) => {
    setPick(id);
    setOpen(true);
  };

  const steps: Step[] = [
    {
      title: "Connect a model",
      detail: "Anthropic · claude-sonnet-5-5 is the default for every agent.",
      icon: <Cpu />,
      state: "done",
      action: (
        <Button variant="ghost" size="sm" onClick={() => go("connectors")}>
          <Cpu data-icon="inline-start" /> Models
        </Button>
      ),
    },
    {
      title: "Connect a git host",
      detail: personal ? "Where your pull requests live. Local git works too: corev reads branches in folders you allow." : "Where your pull requests live. A GitHub App or GitLab group token covers every repo in it.",
      icon: <GitBranch />,
      state: "next",
      body: (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {options.map((h) => (
            <Button key={h.id} variant="outline" className="h-auto justify-start py-2" onClick={() => openHost(h.id)}>
              <HostIcon host={h.host} tone="color" />
              <span className="truncate">{h.name}</span>
            </Button>
          ))}
        </div>
      ),
    },
    {
      title: "Pick repositories",
      detail: "Choose which repos corev lists, and their triggers. Everything but manual runs starts off.",
      icon: <FolderGit2 />,
      state: "later",
    },
    {
      title: "Run your first review",
      detail: "Paste a pull request link, or pick a branch. Nothing is posted until you say so.",
      icon: <Play />,
      state: "later",
    },
  ];
  const done = steps.filter((s) => s.state === "done").length;

  return (
    <>
      <PageHeader title="Get started" description={personal ? "Four steps to your first review. This list stays on the queue page until one has run." : "Four steps to the first review for Acme. This list stays on the queue page until one has run."} />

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
            {steps.map((s, i) => (
              <li key={s.title} className={cn("flex gap-3 py-4 first:pt-0 last:pb-0", s.state === "later" && "opacity-60")}>
                <span
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular-nums [&_svg]:size-3.5",
                    s.state === "done" && "border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
                    s.state === "next" && "border-primary text-primary",
                  )}
                >
                  {s.state === "done" ? <Check aria-label="Done" /> : i + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <span className="text-muted-foreground [&_svg]:size-4">{s.icon}</span> {s.title}
                        {s.state === "next" && <Badge variant="secondary">Next</Badge>}
                      </p>
                      <p className="text-sm text-muted-foreground">{s.detail}</p>
                    </div>
                    {s.action && <div className="-ml-2.5 shrink-0 sm:ml-0">{s.action}</div>}
                  </div>
                  {s.body}
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <Inbox className="size-4" /> Queue
      </h2>
      <Empty className="border border-dashed">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Inbox />
          </EmptyMedia>
          <EmptyTitle>No reviews yet</EmptyTitle>
          <EmptyDescription>Pull requests show up here once a git host is connected and a repo has a trigger on.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row flex-wrap justify-center">
          <Button onClick={() => openHost()}>
            <GitBranch data-icon="inline-start" /> Connect a git host
          </Button>
          {personal && (
            <Button variant="outline" onClick={() => openHost("local")}>
              <BrandIcon brand="git" /> Use a local repo
            </Button>
          )}
        </EmptyContent>
      </Empty>

      <AddGitHostDialog key={pick ?? "any"} open={open} onOpenChange={setOpen} initialHost={pick} />
    </>
  );
}
