import type { McpStatus } from "@shared/mcp";
import { Link, useNavigate } from "@tanstack/react-router";
import { Plug, Settings2 } from "lucide-react";
import { guessBrand } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { ago, useWsQuery } from "@/lib/client";
import type { CardStatus, CatalogueItem } from "./integration-parts";

// Integrations → corev's MCP server: whether agents use it, from the call log. Page: mcp-page.tsx.
export function useMcpItem(ws: string): CatalogueItem {
  const navigate = useNavigate();
  const q = useWsQuery<McpStatus>(ws, "/mcp/status", { key: ["mcp", "status"], refetchInterval: 60_000 });
  const s = q.data;
  const status: CardStatus = !s?.last ? "off" : s.last.ok || s.calls_today > s.failed_today ? "on" : "warn";
  const detail = !s ? "review_pr · get_review · list_findings" : s.last ? `${s.calls_today} call${s.calls_today === 1 ? "" : "s"} today · last ${ago(s.last.at)}${s.last.client ? ` from ${s.last.client}` : ""}` : "No calls yet";
  return {
    id: "mcp",
    title: "corev MCP server",
    category: "ci",
    brand: guessBrand("mcp"),
    icon: Plug,
    detail,
    detailText: detail,
    status,
    blurb: `Let Claude Code, Claude Desktop, Cursor and other agents start reviews and read the findings, as you.${s && (s.settings.post_review || s.settings.apply_description) ? " Posting to pull requests is on." : ""}`,
    open: () => void navigate({ to: "/w/$ws/integrations/mcp", params: { ws } }),
    actions: (
      <Button variant="outline" size="sm" asChild>
        <Link to="/w/$ws/integrations/mcp" params={{ ws }}>
          <Settings2 data-icon="inline-start" /> {s?.last ? "Manage" : "Set up"}
        </Link>
      </Button>
    ),
  };
}
