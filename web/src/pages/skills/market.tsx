// The Marketplace tab: Browse (skills from every allowed source) and Sources. Built from the mockup's skill-market.tsx.
import { useNavigate } from "@tanstack/react-router";
import { LayoutGrid, Server } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useCan } from "@/lib/can";
import { skillsRoute } from "./routes";
import { useOffers, useInstalls, useSourcePolicy, useSources, useUpdates } from "./sources/api";
import { Browse } from "./sources/browse";
import { type SourceRow, SourcesView } from "./sources/sources-view";

type View = "browse" | "sources";

export function Marketplace({ ws, onUpdates }: { ws: string; onUpdates: () => void }) {
  // In the address, so an approval alert can open Sources.
  const { view = "browse" } = skillsRoute.useSearch();
  const navigate = useNavigate({ from: skillsRoute.fullPath });
  const setView = (v: View) => void navigate({ search: (s) => ({ ...s, view: v === "sources" ? v : undefined }), replace: true });
  const can = useCan(ws);
  const pol = useSourcePolicy(ws);
  const sources = useSources(ws);
  const offers = useOffers(ws);
  const installs = useInstalls(ws);
  const updates = useUpdates(ws);

  const count = new Map((offers.data?.sources ?? []).map((o) => [o.source_id, o.offers.length]));
  const sourceOf = new Map((installs.data?.installs ?? []).map((i) => [i.ref, i.source_id]));
  const rows: SourceRow[] = (sources.data?.sources ?? []).map((s) => ({
    ...s,
    skills: count.get(s.id) ?? 0,
    moved: (updates.data?.updates ?? []).find((u) => u.moved && sourceOf.get(u.ref) === s.id)?.moved ?? null,
    private: s.has_secret || s.auth !== "none",
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup type="single" variant="outline" spacing={0} value={view} onValueChange={(v) => v && setView(v as View)} aria-label="Marketplace view">
          <ToggleGroupItem value="browse" className="px-3">
            <LayoutGrid /> Browse
          </ToggleGroupItem>
          <ToggleGroupItem value="sources" className="px-3">
            <Server /> Sources
            {sources.data && <span className="text-xs text-muted-foreground tabular-nums">{rows.length}</span>}
          </ToggleGroupItem>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">{pol.enterprise ? `Installs apply to everyone in ${pol.orgName}.` : "Installs apply to this workspace."}</p>
      </div>

      {view === "browse" ? (
        <Browse
          ws={ws}
          offers={offers.data?.sources ?? []}
          sources={rows}
          updates={updates.data?.updates ?? []}
          loading={offers.isLoading || sources.isLoading}
          error={offers.error ?? sources.error}
          canManage={can("skills.manage")}
          onSources={() => setView("sources")}
        />
      ) : (
        <SourcesView ws={ws} rows={rows} loading={sources.isLoading} error={sources.error} canManage={can("skills.manage")} onUpdates={onUpdates} />
      )}
    </div>
  );
}
