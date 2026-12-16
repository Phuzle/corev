import { Link, useNavigate } from "@tanstack/react-router";
import { Settings2, SquareTerminal } from "lucide-react";
import { guessBrand } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import type { CatalogueItem } from "./integration-parts";

// Integrations → CI. There's nothing to store for CI (pipelines call corev with an API
// token), so the item opens the setup page.
export function useCiItem(ws: string): CatalogueItem {
  const navigate = useNavigate();
  return {
    id: "ci",
    title: "CI",
    category: "ci",
    brand: guessBrand("github actions"),
    icon: SquareTerminal,
    detail: "GitHub Action · GitLab template · CLI",
    detailText: "GitHub Action · GitLab template · CLI",
    status: "off",
    blurb: "Review pull requests from your pipelines with an API token, and fail the build on critical findings.",
    open: () => void navigate({ to: "/w/$ws/integrations/ci", params: { ws } }),
    actions: (
      <Button variant="outline" size="sm" asChild>
        <Link to="/w/$ws/integrations/ci" params={{ ws }}>
          <Settings2 data-icon="inline-start" /> Set up
        </Link>
      </Button>
    ),
  };
}
