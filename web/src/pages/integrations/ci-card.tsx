import { Settings2, SquareTerminal } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { guessBrand } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { IntegrationCard } from "./integration-parts";

// Integrations → CI. Owned by M7's CI part (ci-page.tsx).
export function CiCard({ ws }: { ws: string }) {
  return (
    <IntegrationCard title="CI" icon={SquareTerminal} brand={guessBrand("github actions")} detail="GitHub Action · GitLab template · CLI" status="later"
      footer={
        <Button variant="outline" size="sm" asChild>
          <Link to="/w/$ws/integrations/ci" params={{ ws }}>
            <Settings2 data-icon="inline-start" /> Open
          </Link>
        </Button>
      }
    >
      Run corev from a pipeline with an API token, and fail the build on critical findings.
    </IntegrationCard>
  );
}
