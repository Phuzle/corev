import { Layers, Loader2, Play, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { shortRef } from "@/lib/api";
import { useApp } from "@/lib/state";
import { useStartReview } from "./command-bar";

/** The changes picked for a bundled review, pinned to the bottom of the page. */
export function BundleBar() {
  const { bundle, toggleBundle, clearBundle } = useApp();
  const start = useStartReview();
  if (!bundle.length) return null;
  return (
    <div className="pointer-events-none sticky bottom-4 z-20 flex justify-center px-4">
      <div className="pointer-events-auto flex max-w-3xl flex-wrap items-center gap-2 rounded-xl border bg-popover p-2 pl-3 shadow-lg">
        <Layers className="size-4 text-muted-foreground" />
        <span className="text-sm font-medium">Bundle</span>
        {bundle.map((r) => (
          <Badge key={r} variant="secondary" className="gap-1 font-mono">
            {shortRef(r)}
            <button className="cursor-pointer rounded-sm opacity-60 hover:opacity-100" onClick={() => toggleBundle(r)} aria-label={`Remove ${r}`}>
              <X className="size-3" />
            </button>
          </Badge>
        ))}
        <div className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" onClick={clearBundle}>
            Clear
          </Button>
          <Button size="sm" disabled={start.isPending} onClick={() => start.mutate(bundle)}>
            {start.isPending ? <Loader2 className="animate-spin" /> : <Play />}
            {bundle.length > 1 ? `Review ${bundle.length} together` : "Review"}
          </Button>
        </div>
      </div>
    </div>
  );
}
