import { useNavigate, useSearch } from "@tanstack/react-router";
import { Check, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useIdentity, useSettings, useWs } from "./hooks";
import { CardsSkeleton, LoadError } from "./parts";
import { GitHubCard } from "./github-card";
import { GitLabCard } from "./gitlab-card";
import { MoreHosts } from "./more-hosts";

// ───────────────────────── page ─────────────────────────

export default function GitHostsPage() {
  const ws = useWs();
  const settings = useSettings(ws);
  const identity = useIdentity(ws);
  const search = useSearch({ strict: false }) as { app?: string };
  const navigate = useNavigate();
  const [testing, setTesting] = useState(false);

  // Back from GitHub's app setup (see the manifest's setup_url).
  useEffect(() => {
    if (!search.app) return;
    if (search.app === "installed") toast.success("GitHub App installed", { id: "gh-app", description: "Pick “GitHub App” below to post reviews as the app." });
    else if (search.app === "created") toast.success("GitHub App created", { id: "gh-app", description: "Install it on the repos corev should review." });
    void settings.refetch();
    void identity.refetch();
    void navigate({ to: "/w/$ws/git-hosts", params: { ws }, search: {}, replace: true });
    // Only when the query arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.app]);

  const retest = async () => {
    setTesting(true);
    const r = await identity.refetch();
    setTesting(false);
    if (r.error) toast.error(r.error.message);
  };

  return (
    <>
      <PageHeader title="Git hosts" description="Where your pull requests live. corev reads diffs there and posts its comments. Each workspace signs in on its own." />

      {settings.isPending ? (
        <CardsSkeleton count={2} className="h-96" />
      ) : settings.isError ? (
        <LoadError what="this workspace's git hosts" error={settings.error} retry={() => void settings.refetch()} />
      ) : (
        <div className="space-y-6">
          {identity.isError && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>Couldn't check who's signed in</AlertTitle>
              <AlertDescription>{identity.error.message}</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-4 xl:grid-cols-2">
            <GitHubCard key={`gh-${settings.dataUpdatedAt}`} ws={ws} w={settings.data} who={identity.data?.github} idLoading={identity.isPending} retest={retest} testing={testing} />
            <GitLabCard key={`gl-${settings.dataUpdatedAt}`} ws={ws} w={settings.data} who={identity.data?.gitlab} idLoading={identity.isPending} retest={retest} testing={testing} />
          </div>

          <MoreHosts ws={ws} />

          <Card size="sm" className="bg-muted/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-muted-foreground" /> What corev posts, on every host
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0" /> Only comments. It never approves, requests changes or votes.
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0" /> The first line says AI agents wrote it, and lists the agents that ran.
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0" /> No double posts: a review is posted to a pull request once.
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0" /> Findings it can't anchor to a changed line go into the summary.
                </li>
              </ul>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
