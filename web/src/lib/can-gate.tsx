import type { ReactElement } from "react";
import { cloneElement } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { missingReason, useAccess } from "./can";

/**
 * Wraps one action (a Button). When the caller lacks `perm` (on `repo`) the action is
 * disabled and a tooltip names the missing permission; with `hide` it isn't shown at all.
 * Personal: always the action as it is.
 */
export function Need({ ws, perm, repo, hide, children }: { ws: string; perm: string; repo?: string; hide?: boolean; children: ReactElement<{ disabled?: boolean }> }) {
  const { enterprise, access, loading } = useAccess(ws);
  if (!enterprise) return children;
  const why = loading ? "Checking your access…" : missingReason(access, perm, repo);
  if (!why) return children;
  if (hide) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A disabled button gets no pointer events: the span carries the tooltip. */}
        <span tabIndex={0} className="inline-flex cursor-not-allowed" aria-label={why}>
          {cloneElement(children, { disabled: true })}
        </span>
      </TooltipTrigger>
      <TooltipContent>{why}</TooltipContent>
    </Tooltip>
  );
}
