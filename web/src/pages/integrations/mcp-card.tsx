import { Settings2 } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { guessBrand } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { IntegrationCard } from "./integration-parts";

// Integrations → corev's MCP server. Owned by M7's MCP part (mcp-page.tsx).
export function McpCard({ ws }: { ws: string }) {
  return (
    <IntegrationCard title="corev MCP server" brand={guessBrand("mcp")} detail="review_pr · get_review · list_findings" status="later"
      footer={
        <Button variant="outline" size="sm" asChild>
          <Link to="/w/$ws/integrations/mcp" params={{ ws }}>
            <Settings2 data-icon="inline-start" /> Open
          </Link>
        </Button>
      }
    >
      Let Claude Code and other agents ask corev for reviews and read the findings.
    </IntegrationCard>
  );
}
