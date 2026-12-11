import { Link } from "@tanstack/react-router";
import { Clock, FolderGit2 } from "lucide-react";
import { type HostId, HostTile, hostMeta } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tip } from "./parts";

// ───────────────────────── coming later ─────────────────────────

const LATER: { host: HostId; body: string }[] = [
  { host: "gitea", body: "Gitea and Forgejo, with a token or an OAuth app." },
  { host: "bitbucket", body: "Bitbucket Cloud and Data Center." },
  { host: "azure", body: "Azure DevOps Services and Server." },
];

function ComingCard({ ws, host, body }: { ws: string; host: HostId; body: string }) {
  return (
    <Card size="sm" className="bg-muted/30">
      <CardHeader>
        <div className="flex min-w-0 items-center gap-3">
          <HostTile host={host} />
          <CardTitle className="min-w-0 truncate">{hostMeta[host].name}</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="text-sm text-muted-foreground">{body}</p>
        <div className="mt-auto flex items-center justify-between gap-2">
          <Badge variant="outline" className="gap-1 text-muted-foreground">
            <Clock /> Coming in M5
          </Badge>
          <Tip label="Until then, review a local clone of the repo">
            <Button variant="ghost" size="xs" asChild>
              <Link to="/w/$ws/repos" params={{ ws }}>
                <FolderGit2 data-icon="inline-start" /> Use a local clone
              </Link>
            </Button>
          </Tip>
        </div>
      </CardContent>
    </Card>
  );
}


// ───────────────────────── section ─────────────────────────

/** Hosts beyond GitHub and GitLab, plus local git. */
export function MoreHosts({ ws }: { ws: string }) {
  return (
    <section className="space-y-3" aria-labelledby="later-hosts">
      <h2 id="later-hosts" className="text-sm font-medium text-muted-foreground">
        More hosts
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {LATER.map((h) => (
          <ComingCard key={h.host} ws={ws} {...h} />
        ))}
        <Card size="sm">
          <CardHeader>
            <div className="flex min-w-0 items-center gap-3">
              <HostTile host="local" />
              <CardTitle className="min-w-0 truncate">Local git</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3">
            <p className="text-sm text-muted-foreground">Uncommitted work or a branch in any repo on this machine, from any host. Copy the review as Markdown.</p>
            <Button variant="outline" size="sm" className="mt-auto w-fit" asChild>
              <Link to="/w/$ws/repos" params={{ ws }}>
                <FolderGit2 data-icon="inline-start" /> Manage folders
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
