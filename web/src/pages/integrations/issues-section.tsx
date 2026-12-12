import { Link } from "@tanstack/react-router";
import { CircleDot, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { guessBrand } from "@/components/brand-icon";
import { IntegrationCard, Section } from "./integration-parts";

// Integrations → Issue trackers. Owned by M7's issues part (issues-page.tsx).

const TRACKERS: { name: string; detail: string; m7: string }[] = [
  { name: "Jira", detail: "Cloud and Data Center", m7: "Turn findings into tickets, by hand or with rules, linked back to the review." },
  { name: "Linear", detail: "OAuth app", m7: "Turn findings into issues in the right team." },
  { name: "GitHub Issues", detail: "Uses the GitHub git host", m7: "File issues in the reviewed repository." },
  { name: "GitLab Issues", detail: "Uses the GitLab git host", m7: "File issues in the reviewed project." },
];

export function IssuesSection({ ws }: { ws: string }) {
  return (
    <Section title="Issue trackers" icon={<CircleDot />}>
      {TRACKERS.map((t) => (
        <IntegrationCard key={t.name} title={t.name} brand={guessBrand(t.name)} icon={CircleDot} detail={t.detail} status="later"
          footer={
            <Button variant="outline" size="sm" asChild>
              <Link to="/w/$ws/integrations/issues" params={{ ws }}>
                <Settings2 data-icon="inline-start" /> Open
              </Link>
            </Button>
          }
        >
          {t.m7}
        </IntegrationCard>
      ))}
    </Section>
  );
}
