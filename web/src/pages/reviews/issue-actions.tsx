import type { IssueFileResult, IssueLink, IssuePreview } from "@shared/issues";
import { Link } from "@tanstack/react-router";
import { CircleDot, ExternalLink, FilePlus2, ListChecks, Rows3, Settings2, TriangleAlert } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, type Finding, qk, type Review, useWsMutation, wsPath } from "@/lib/client";
import { useCan } from "@/lib/can";
import { trackerBrand, useTrackers } from "./issue-lib";
import { plural } from "./lib";

// Findings → issues: the links a review's findings already have, and the dialog that
// files one or several findings in a tracker (Jira, Linear, GitHub or GitLab Issues).

/** The issue keys a finding was filed as, each a link to the tracker. */
export function IssueBadges({ links }: { links: IssueLink[] }) {
  if (!links.length) return null;
  return (
    <>
      {links.map((l) => (
        <Tooltip key={`${l.integration}:${l.key}`}>
          <TooltipTrigger asChild>
            <Badge variant="outline" asChild className="gap-1 font-mono">
              <a href={l.url} target="_blank" rel="noreferrer" aria-label={`Issue ${l.key} (opens the tracker)`}>
                <BrandIcon brand={trackerBrand(l.kind)} fallback={CircleDot} /> {l.key}
                <ExternalLink className="text-muted-foreground" />
              </a>
            </Badge>
          </TooltipTrigger>
          <TooltipContent>
            {l.rule ? `Filed by the rule “${l.rule}”` : `Filed${l.created_by ? ` by ${l.created_by}` : ""}`}
            {l.grouped ? " with other findings" : ""}
          </TooltipContent>
        </Tooltip>
      ))}
    </>
  );
}

const mdComponents = {
  p: (p: React.ComponentProps<"p">) => <p className="my-2 leading-relaxed first:mt-0 last:mb-0" {...p} />,
  ul: (p: React.ComponentProps<"ul">) => <ul className="my-2 list-disc space-y-1 pl-5" {...p} />,
  code: (p: React.ComponentProps<"code">) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]" {...p} />,
  pre: (p: React.ComponentProps<"pre">) => <pre className="my-2 overflow-x-auto rounded-lg border bg-muted/40 p-2 text-xs [&_code]:bg-transparent [&_code]:p-0" {...p} />,
  a: (p: React.ComponentProps<"a">) => <a className="underline underline-offset-2" target="_blank" rel="noreferrer" {...p} />,
  h2: (p: React.ComponentProps<"h2">) => <h3 className="mt-4 mb-2 font-semibold" {...p} />,
  h3: (p: React.ComponentProps<"h3">) => <h4 className="mt-3 mb-1.5 font-medium" {...p} />,
  hr: () => <hr className="my-3" />,
  input: (p: React.ComponentProps<"input">) => <input {...p} className="mr-1.5 align-middle" />,
};

/**
 * Files findings as issues: pick the tracker (when there are several), one issue each or
 * one checklist, see exactly what will be sent, then file. Findings that already have an
 * issue in that tracker keep it.
 */
export function CreateIssueDialog({ ws, review, findings, open, onOpenChange }: { ws: string; review: Review; findings: Finding[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const trackers = useTrackers(ws, open);
  const can = useCan(ws);
  const list = trackers.data ?? [];
  const [tracker, setTracker] = useState("");
  const [mode, setMode] = useState<"each" | "one">("each");
  const ids = findings.map((f) => f.id);
  const key = ids.join(",");
  const pick = tracker && list.some((t) => t.id === tracker) ? tracker : (list[0]?.id ?? "");
  const t = list.find((x) => x.id === pick);
  const selectId = useId();
  const preview = useQuery<IssuePreview>({
    queryKey: qk(ws, "reviews", review.id, "issues", "preview", pick, mode, key),
    queryFn: () => api<IssuePreview>(wsPath(ws, `/reviews/${review.id}/issues/preview`), { body: { integration: pick, findings: ids, mode } }),
    enabled: open && !!pick && ids.length > 0,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const file = useWsMutation(ws, () => api<IssueFileResult>(wsPath(ws, `/reviews/${review.id}/issues`), { body: { integration: pick, findings: ids, mode } }), {
    invalidate: [["reviews", review.id, "issues"], ["issues"]],
    onSuccess: (r) => {
      const made = r.filed.map((x) => x.key);
      if (made.length) toast.success(made.length === 1 ? `Filed ${made[0]}` : `Filed ${made.length} issues`, { description: made.length > 1 ? made.join(", ") : t?.name, action: r.filed.length === 1 ? { label: "Open", onClick: () => window.open(r.filed[0]!.url, "_blank", "noopener") } : undefined });
      else if (r.existing.length && !r.failed.length) toast.info("Already filed", { description: [...new Set(r.existing.map((l) => l.key))].join(", ") });
      if (r.failed.length) toast.error(`Couldn't file ${plural(r.failed.reduce((n, x) => n + x.findings.length, 0), "finding")}`, { description: r.failed[0]!.error });
      if (!r.failed.length) onOpenChange(false);
    },
  });

  const issues = preview.data?.issues ?? [];
  const existing = preview.data?.existing ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FilePlus2 className="size-4 text-muted-foreground" /> {findings.length === 1 ? "Create an issue" : `Create issues for ${plural(findings.length, "finding")}`}
          </DialogTitle>
          <DialogDescription className="line-clamp-2">{findings.length === 1 ? findings[0]!.title : "Each finding gets its own issue, or they go into one checklist issue."}</DialogDescription>
        </DialogHeader>

        {trackers.isLoading ? (
          <Skeleton className="h-9 w-full" />
        ) : trackers.error ? (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>Couldn't load the issue trackers</AlertTitle>
            <AlertDescription>{trackers.error.message}</AlertDescription>
          </Alert>
        ) : !list.length ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CircleDot />
              </EmptyMedia>
              <EmptyTitle>No issue tracker yet</EmptyTitle>
              <EmptyDescription>Connect Jira, Linear, GitHub Issues or GitLab Issues to file findings as tickets.</EmptyDescription>
            </EmptyHeader>
            {can("integrations.manage") && (
              <EmptyContent>
                <Button asChild>
                  <Link to="/w/$ws/integrations/issues" params={{ ws }}>
                    <Settings2 /> Set up a tracker
                  </Link>
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <div className="flex min-h-0 flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field className="min-w-56 flex-1">
                <FieldLabel htmlFor={selectId}>Tracker</FieldLabel>
                <Select value={pick} onValueChange={setTracker}>
                  <SelectTrigger id={selectId} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {list.map((x) => (
                      <SelectItem key={x.id} value={x.id}>
                        <BrandIcon brand={trackerBrand(x.kind)} fallback={CircleDot} /> {x.name}
                        <span className="text-muted-foreground">· {x.target}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {findings.length > 1 && (
                <ToggleGroup type="single" variant="outline" value={mode} onValueChange={(v) => v && setMode(v as "each" | "one")} aria-label="How many issues">
                  <ToggleGroupItem value="each">
                    <Rows3 /> One per finding
                  </ToggleGroupItem>
                  <ToggleGroupItem value="one">
                    <ListChecks /> One checklist
                  </ToggleGroupItem>
                </ToggleGroup>
              )}
            </div>
            {t?.status === "error" && (
              <Alert>
                <TriangleAlert />
                <AlertTitle>{t.name} failed its last test or filing</AlertTitle>
                <AlertDescription>Filing may fail again; check it in Integrations → Issue trackers.</AlertDescription>
              </Alert>
            )}

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-lg border p-3" aria-live="polite" aria-busy={preview.isFetching}>
              {preview.isFetching || (!preview.data && !preview.error) ? (
                <div className="space-y-2">
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ) : preview.error ? (
                <p className="text-sm text-destructive">Couldn't preview: {preview.error.message}</p>
              ) : (
                <>
                  {existing.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      Already filed: <IssueBadges links={existing.filter((l, i, a) => a.findIndex((x) => x.key === l.key) === i)} />
                    </div>
                  )}
                  {!issues.length && <p className="text-sm text-muted-foreground">Every finding here already has an issue in {t?.name}. Filing again changes nothing.</p>}
                  {issues.map((i) => (
                    <article key={i.findings.join(",")} className="space-y-2 border-b pb-3 last:border-b-0 last:pb-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <BrandIcon brand={trackerBrand(t?.kind)} fallback={CircleDot} className="size-4" />
                        <span className="font-medium">{i.title}</span>
                        <Badge variant="secondary" className="font-mono">
                          {i.target}
                        </Badge>
                      </div>
                      <div className="text-sm text-foreground/90">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
                          {i.body}
                        </ReactMarkdown>
                      </div>
                    </article>
                  ))}
                </>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => file.mutate()} disabled={!pick || file.isPending || !preview.data || !issues.length}>
            {file.isPending ? <Spinner /> : <FilePlus2 />} {issues.length > 1 ? `File ${issues.length} issues` : "File issue"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
