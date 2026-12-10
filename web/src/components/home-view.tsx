import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, CircleDot, FolderGit2, GitMerge, GitPullRequest, KeyRound, Layers, Loader2, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ago, api, type JobSummary, type ListItem, ws } from "@/lib/api";
import { href, useApp } from "@/lib/state";
import { ChangeRow } from "./list-view";

export function HomeView() {
  const { wsId, workspace, identity } = useApp();
  const requested = useQuery({
    queryKey: ["list", wsId, "github", workspace?.github.actor === "app" ? "open" : "requested"],
    queryFn: () => api<ListItem[]>(`${ws(wsId)}/list/github/${workspace?.github.actor === "app" ? "open" : "requested"}`),
    enabled: !!identity?.github,
    staleTime: 30_000,
  });
  const jobs = useQuery({ queryKey: ["jobs", wsId], queryFn: () => api<JobSummary[]>(`${ws(wsId)}/reviews`) });
  const llm = workspace?.llm;
  const noKey = llm && (llm.provider === "anthropic" ? !llm.anthropic_credential : !llm.openai_credential);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
        <p className="text-sm text-muted-foreground">
          Pick a change to review. Nothing runs until you click <b>Review</b>, and nothing is posted until you click <b>Post</b>.
        </p>
      </div>

      {noKey && (
        <Alert>
          <KeyRound />
          <AlertTitle>Add a model key to start reviewing</AlertTitle>
          <AlertDescription>
            <p>
              Paste an Anthropic or OpenAI-compatible API key in Settings, or run <code className="font-mono">ant auth login</code> on this machine.
            </p>
            <Button asChild size="sm" className="mt-2">
              <a href={href({ name: "settings", tab: "model" })}>
                Open model settings <ArrowRight />
              </a>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <SourceCard icon={GitPullRequest} title="GitHub" who={identity?.github ? `${identity.github.login} · ${identity.github.via}` : null} setup="github" />
        <SourceCard icon={GitMerge} title="GitLab" who={identity?.gitlab ? `${identity.gitlab.login} · ${identity.gitlab.via}` : null} setup="gitlab" />
        <SourceCard icon={FolderGit2} title="Local git" who={workspace ? `${workspace.local_repos.length} repo${workspace.local_repos.length === 1 ? "" : "s"}` : null} setup="local" always />
      </div>

      {identity?.github && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium">{workspace?.github.actor === "app" ? "Open PRs in the app's repos" : "Waiting for your review"}</h2>
            <a className="text-xs text-muted-foreground hover:underline" href={href({ name: "list", provider: "github", list: workspace?.github.actor === "app" ? "open" : "involved" })}>
              See more
            </a>
          </div>
          <Card className="gap-0 divide-y overflow-hidden p-0">
            {requested.isLoading && <Skeleton className="m-4 h-10" />}
            {requested.data?.slice(0, 6).map((i) => <ChangeRow key={i.ref} item={i} />)}
            {requested.data?.length === 0 && <p className="p-4 text-sm text-muted-foreground">No PRs are waiting on you.</p>}
            {requested.error && <p className="p-4 text-sm text-destructive">{requested.error.message}</p>}
          </Card>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Recent reviews</h2>
        <Card className="gap-0 divide-y overflow-hidden p-0">
          {(jobs.data ?? []).slice(0, 8).map((j) => (
            <a key={j.id} href={href({ name: "review", id: j.id })} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
              {j.state === "error" ? <TriangleAlert className="size-4 text-destructive" /> : j.state !== "done" ? <Loader2 className="size-4 animate-spin" /> : j.posted ? <Check className="size-4 text-emerald-600" /> : <CircleDot className="size-4 text-muted-foreground" />}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{j.title}</div>
                <div className="text-xs text-muted-foreground">
                  {j.refs.length > 1 && (
                    <span className="mr-1 inline-flex items-center gap-1">
                      <Layers className="size-3" /> bundle of {j.refs.length} ·
                    </span>
                  )}
                  {j.state === "done" ? `${j.findings} finding${j.findings === 1 ? "" : "s"}` : j.state} · {ago(j.created)}
                </div>
              </div>
              {j.posted > 0 && <Badge variant="secondary">posted</Badge>}
            </a>
          ))}
          {jobs.data?.length === 0 && <p className="p-4 text-sm text-muted-foreground">No reviews yet. Paste a link above or pick a PR.</p>}
        </Card>
      </section>
    </div>
  );
}

function SourceCard({ icon: Icon, title, who, setup, always }: { icon: typeof GitPullRequest; title: string; who: string | null; setup: string; always?: boolean }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Icon className="size-4" /> {title}
        </CardTitle>
        <CardDescription className="truncate">{who ?? "not connected"}</CardDescription>
      </CardHeader>
      {!who && !always && (
        <CardContent>
          <Button asChild size="xs" variant="outline">
            <a href={href({ name: "settings", tab: setup })}>Set up</a>
          </Button>
        </CardContent>
      )}
    </Card>
  );
}
