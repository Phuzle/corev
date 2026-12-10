// RepoProfileCard: the detected stack for the repo page, with Re-detect and a link to the setup.
// "Detected: TypeScript, React 19, Vite, Bun, Hono, SQLite, GitHub Actions" with brand marks.
import { CircleCheck, CircleDot, GitCommitHorizontal, ScanSearch, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { useNav } from "../lib/nav";
import { RedetectButton, RedetectStatus, TechChip } from "./parts";
import { useRedetect } from "./redetect";
import { autoSetup, detection, shortProfiles } from "./stack";

export function RepoProfileCard({ repo, className }: { repo: string; className?: string }) {
  const { href, edition } = useNav();
  const p = shortProfiles[repo];
  // First press: no changes; second: 2 changes (links to the update suggestions).
  const redetect = useRedetect([0, 2]);

  if (!p)
    return (
      <Card size="sm" className={className}>
        <Empty className="p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ScanSearch />
            </EmptyMedia>
            <EmptyTitle>Stack not detected yet</EmptyTitle>
            <EmptyDescription>corev reads the base branch's manifests, lockfiles and CI files. No model runs.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" variant="outline" onClick={() => toast.info("Detecting the stack", { description: `Reading the base branch of ${repo}. This takes a few seconds.` })}>
              <ScanSearch data-icon="inline-start" /> Detect stack
            </Button>
          </EmptyContent>
        </Empty>
      </Card>
    );

  const isWeb = repo === detection.repo;
  const policy = autoSetup[edition];

  return (
    <Card size="sm" className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ScanSearch className="size-4 text-muted-foreground" /> Stack
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-x-1.5 text-xs">
          <GitCommitHorizontal className="size-3.5" />
          <span>
            {p.branch} @ <span className="font-mono">{p.sha}</span> · detected {p.at}
          </span>
        </CardDescription>
        <CardAction>
          <RedetectButton state={redetect.state} onRun={redetect.run} size="sm" />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Detected:</span>
          {p.items.map((i) => (
            <TechChip key={i.name} name={i.name} version={i.version} mark={i.mark} icon={i.icon} from={i.from} tone="color" />
          ))}
          {p.more > 0 && <Badge variant="secondary">+{p.more} more</Badge>}
        </div>
        <RedetectStatus
          state={redetect.state}
          branch={p.branch}
          reviewHref={href("repo-setup-update")}
          idle={
            p.folders ? (
              <span>
                {p.folders} folders, each with its own stack. Only the base branch is read; no model runs.
              </span>
            ) : (
              <span>Only the base branch is read; no model runs.</span>
            )
          }
        />
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <span className="mr-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
          {edition === "enterprise" ? `Setup applied by Maya Chen · ${detection.date}` : `Set up by corev · Auto setup: ${policy.value}`}
        </span>
        {isWeb && p.suggestions ? (
          <Button asChild size="sm" variant="ghost">
            <a href={href("repo-setup-update")}>
              <CircleDot data-icon="inline-start" className="text-amber-600 dark:text-amber-400" /> {p.suggestions} {p.suggestions === 1 ? "suggestion" : "suggestions"}
            </a>
          </Button>
        ) : null}
        <Button asChild size="sm" variant="outline">
          <a href={href("repo-setup", { from: "repo" })}>
            <Settings2 data-icon="inline-start" /> Setup
          </a>
        </Button>
      </CardFooter>
    </Card>
  );
}
