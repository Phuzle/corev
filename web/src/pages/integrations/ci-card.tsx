import { Settings2, SquareTerminal } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { guessBrand } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { IntegrationCard } from "./integration-parts";

// Integrations → CI card. There's nothing to store for CI (pipelines call corev with an API
// token), so the card opens the setup page.
export function CiCard({ ws }: { ws: string }) {
  return (
    <IntegrationCard title="CI" icon={SquareTerminal} brand={guessBrand("github actions")} detail="GitHub Action · GitLab template · CLI" status="off"
      footer={
        <Button variant="outline" size="sm" asChild>
          <Link to="/w/$ws/integrations/ci" params={{ ws }}>
            <Settings2 data-icon="inline-start" /> Set up
          </Link>
        </Button>
      }
    >
      Review pull requests from your pipelines with an API token, and fail the build on critical findings.
    </IntegrationCard>
  );
}
