import type { IntegrationRecord } from "@shared/integrations";
import type { IssueTracker } from "@shared/issues";
import { Link } from "@tanstack/react-router";
import { CircleDot, Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWsQuery } from "@/lib/client";
import { useCan } from "@/lib/can";
import { trackerBrand, TRACKER_NAME } from "../reviews/issue-lib";
import { type CardStatus, IntegrationCard, Section } from "./integration-parts";

// Integrations → Issue trackers: one card per tracker kind, with the state of the ones
// set up. Setup lives in issues-page.tsx.

const KINDS: { kind: string; detail: string; blurb: string }[] = [
  { kind: "jira", detail: "Cloud and Data Center", blurb: "Turn findings into tickets, by hand or with rules, linked back to the review." },
  { kind: "linear", detail: "API key", blurb: "Turn findings into issues in the right team, with priority from severity." },
  { kind: "github_issues", detail: "Uses the GitHub git host", blurb: "File issues in the reviewed repository, or one you choose." },
  { kind: "gitlab_issues", detail: "Uses the GitLab git host", blurb: "File issues in the reviewed project, self-managed included." },
];

type Row = { id: string; kind: string; name: string; enabled: boolean; state: string; detail?: string };

export function IssuesSection({ ws }: { ws: string }) {
  const can = useCan(ws);
  const manage = can("integrations.manage");
  // Admins see every record (off ones too); everyone else sees the trackers they can file in.
  const items = useWsQuery<IntegrationRecord[]>(ws, "/integrations/items", { key: ["integrations", "items"], enabled: manage });
  const trackers = useWsQuery<IssueTracker[]>(ws, "/issues/trackers", { key: ["issues", "trackers"], enabled: !manage });
  const q = manage ? items : trackers;
  const rows: Row[] = manage
    ? (items.data ?? []).map((r) => ({ id: r.id, kind: r.kind, name: r.name, enabled: r.enabled, state: r.status.state, detail: r.status.detail }))
    : (trackers.data ?? []).map((t) => ({ id: t.id, kind: t.kind, name: t.name, enabled: true, state: t.status }));

  return (
    <Section title="Issue trackers" icon={<CircleDot />}>
      {KINDS.map((k) => {
        const mine = rows.filter((r) => r.kind === k.kind);
        const on = mine.filter((r) => r.enabled);
        const status: CardStatus = !on.length ? "off" : on.some((r) => r.state === "error") ? "warn" : "on";
        const failing = on.find((r) => r.state === "error");
        return (
          <IntegrationCard
            key={k.kind}
            title={TRACKER_NAME[k.kind]!}
            brand={trackerBrand(k.kind)}
            icon={CircleDot}
            detail={q.isLoading ? <Skeleton className="h-3 w-28" /> : mine.length ? mine.map((r) => r.name).join(", ") : k.detail}
            status={status}
            footer={
              <Button variant="outline" size="sm" asChild>
                <Link to="/w/$ws/integrations/issues" params={{ ws }}>
                  {mine.length ? <Settings2 data-icon="inline-start" /> : <Plus data-icon="inline-start" />} {mine.length ? "Configure" : manage ? "Set up" : "Open"}
                </Link>
              </Button>
            }
          >
            {q.error ? <span className="text-destructive">Couldn't load: {q.error.message}</span> : failing ? <span className="text-amber-700 dark:text-amber-400">{failing.name}: {failing.detail ?? "the last test or filing failed"}</span> : k.blurb}
          </IntegrationCard>
        );
      })}
    </Section>
  );
}
