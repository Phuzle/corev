// The Marketplace tab: Browse (skills from every allowed source) and Sources. Built from the mockup's skill-market.tsx.
import { useNavigate } from "@tanstack/react-router";
import { LayoutGrid, Server } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useCan } from "@/lib/can";
import { useMarket } from "./market/data";
import { skillsRoute } from "./routes";
import { Browse } from "./sources/browse";
import { SourcesView } from "./sources/sources-view";

type View = "browse" | "sources";

export function Marketplace({ ws, onUpdates }: { ws: string; onUpdates: () => void }) {
  // In the address, so an approval alert can open Sources.
  const { view = "browse" } = skillsRoute.useSearch();
  const navigate = useNavigate({ from: skillsRoute.fullPath });
  const setView = (v: View) => void navigate({ search: { tab: "market", view: v === "sources" ? v : undefined }, replace: true });
  const can = useCan(ws);
  const market = useMarket(ws);
  const { pol } = market;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup type="single" variant="outline" spacing={0} value={view} onValueChange={(v) => v && setView(v as View)} aria-label="Marketplace view">
          <ToggleGroupItem value="browse" className="px-3">
            <LayoutGrid /> Browse
          </ToggleGroupItem>
          <ToggleGroupItem value="sources" className="px-3">
            <Server /> Sources
            {!market.sourcesLoading && <span className="text-xs text-muted-foreground tabular-nums">{market.rows.length}</span>}
          </ToggleGroupItem>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">{pol.enterprise ? `Installs apply to everyone in ${pol.orgName}.` : "Installs apply to this workspace."}</p>
      </div>

      {view === "browse" ? (
        <Browse ws={ws} market={market} canManage={can("skills.manage")} onSources={() => setView("sources")} />
      ) : (
        <SourcesView ws={ws} rows={market.rows} loading={market.sourcesLoading} error={market.sourcesError} canManage={can("skills.manage")} onUpdates={onUpdates} />
      )}
    </div>
  );
}
