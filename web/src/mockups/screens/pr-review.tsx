// The review panel of one pull request, per host and state. The same panel is in the detail
// sheet that every pull request in the list opens.
import { GitBranch } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { hostMeta } from "../data";
import { HostIcon } from "../kit";
import { NoAccess, StateBar, useMockParam } from "../lib/states";
import { prRef } from "../prs-data";
import { NextBadge } from "../prs/parts";
import { samplePr } from "../prs/review-data";
import { ReviewPanel, ReviewPanelSkeleton } from "../prs/review-panel";

const states = [
  { value: "normal", label: "Normal" },
  { value: "approved", label: "Approved" },
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "error", label: "Error" },
  { value: "noaccess", label: "No permission" },
] as const;
const hosts = (["github", "gitlab", "azure", "gitea", "bitbucket"] as const).map((h) => ({ value: h, label: hostMeta[h].name, icon: <HostIcon host={h} /> }));

export default function PrReviewScreen() {
  const state = useMockParam(states);
  const host = useMockParam(hosts, "host");
  const { pr, review } = samplePr(host, state === "approved" || state === "empty" ? state : "normal");
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <StateBar options={states} />
        <StateBar options={hosts} param="host" label="Git host" />
      </div>
      {state === "noaccess" ? (
        <NoAccess title="You can't see this pull request">
          Its repository isn't shared with your teams.
        </NoAccess>
      ) : (
        <Card className="max-w-2xl">
          <CardHeader className="border-b">
            <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <HostIcon host={host} /> <span className="truncate font-mono">{prRef(pr)}</span>
            </p>
            <h1 className="font-heading text-lg leading-snug font-medium">{pr.title}</h1>
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
              <span>@{pr.author}</span>
              <span className="inline-flex min-w-0 items-center gap-1 font-mono">
                <GitBranch className="size-3 shrink-0" />
                <span className="min-w-0 break-all">{pr.branch}</span>
              </span>
              {state !== "loading" && state !== "error" && <NextBadge step={pr.next} />}
            </div>
          </CardHeader>
          <CardContent className="pt-2">{state === "loading" ? <ReviewPanelSkeleton /> : <ReviewPanel key={`${state}|${host}`} review={review} failed={state === "error"} />}</CardContent>
        </Card>
      )}
    </div>
  );
}
