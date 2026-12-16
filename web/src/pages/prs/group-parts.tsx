// A PR group's ⋯ menu and the flows it shares with the group pages: copy as a checklist,
// a bundle review of the open PRs (asks first), archive with Undo, delete (asks first, then Undo).
import type { PrGroupDetail, PrGroupSummary } from "@shared/prs";
import { useNavigate } from "@tanstack/react-router";
import { Archive, ArchiveRestore, ClipboardCopy, MoreHorizontal, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, wsPath } from "@/lib/client";
import { Confirm } from "./dialogs";
import { checklist, copyText, plural, shortPrRef, useGroupActions } from "./lib";
import { useWriteWhy } from "./parts";

type G = Pick<PrGroupSummary, "id" | "name" | "archived" | "hidden" | "left">;

/** Why a group can't be deleted by this member, or null. */
export const deleteWhy = (g: Pick<PrGroupSummary, "hidden">) =>
  g.hidden ? `It has ${plural(g.hidden, "PR")} in repositories your teams can't read: archive it instead, or ask someone who can see them` : null;

/** Copies groups as Markdown checklists, reading each group's PRs. */
export async function copyChecklists(ws: string, groups: Pick<PrGroupSummary, "id">[]) {
  try {
    const all = await Promise.all(groups.map((g) => api<PrGroupDetail>(wsPath(ws, `/pr-groups/${encodeURIComponent(g.id)}`))));
    await copyText(all.map((d) => checklist(d.prs, d.name)).join("\n\n"), all.length === 1 ? "as a Markdown checklist" : `${all.length} checklists`);
  } catch (e) {
    toast.error((e as Error).message);
  }
}

/** Starting a bundle review: what it reads, then the review page. */
export function useBundleReview(ws: string) {
  const actions = useGroupActions(ws);
  const navigate = useNavigate();
  const [asking, setAsking] = useState<G | null>(null);
  const start = async (g: G) => {
    try {
      const r = await actions.review(g.id);
      toast.success(`Reviewing ${plural(r.refs.length, "PR")} of ${g.name} together`);
      void navigate({ to: "/w/$ws/reviews/$id", params: { ws, id: r.id } });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const dialog = (
    <Confirm
      open={!!asking}
      onOpenChange={(o) => !o && setAsking(null)}
      title={`Review ${asking?.name ?? ""} together?`}
      action={
        <>
          <Play /> Start the review
        </>
      }
      onConfirm={() => asking && void start(asking)}
    >
      <p>corev reads the group's {asking ? plural(asking.left.length, "open PR") : "open PRs"} as one change, so a finding can point across repositories. It posts nothing by itself.</p>
      {asking && asking.left.length > 0 && (
        <ul className="font-mono text-xs">
          {asking.left.slice(0, 8).map((l) => (
            <li key={l.ref}>{shortPrRef(l.ref)}</li>
          ))}
          {asking.left.length > 8 && <li>and {asking.left.length - 8} more</li>}
        </ul>
      )}
    </Confirm>
  );
  return { ask: setAsking, dialog };
}

/** Deleting groups: a confirm step, then the delete with Undo. */
export function useDeleteGroups(ws: string, after?: () => void) {
  const actions = useGroupActions(ws);
  const [asking, setAsking] = useState<Pick<PrGroupSummary, "id" | "name">[] | null>(null);
  const dialog = (
    <Confirm
      open={!!asking}
      onOpenChange={(o) => !o && setAsking(null)}
      destructive
      title={asking?.length === 1 ? `Delete ${asking[0].name}?` : `Delete ${plural(asking?.length ?? 0, "group")}?`}
      action={
        <>
          <Trash2 /> Delete
        </>
      }
      onConfirm={() => {
        if (!asking) return;
        void actions.delete(asking).then(() => after?.());
      }}
    >
      <p>
        The PRs stay on their hosts; only the {asking?.length === 1 ? "group goes" : "groups go"}. You can undo it right after; archiving keeps {asking?.length === 1 ? "it" : "them"} out of the way
        instead.
      </p>
    </Confirm>
  );
  return { ask: setAsking, dialog };
}

export function GroupMenu({ ws, g, onDeleted }: { ws: string; g: G; onDeleted?: () => void }) {
  const actions = useGroupActions(ws);
  const writeWhy = useWriteWhy(ws);
  const review = useBundleReview(ws);
  const del = useDeleteGroups(ws, onDeleted);
  const noDelete = deleteWhy(g);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" className="size-8" aria-label={`More for ${g.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={() => void copyChecklists(ws, [g])}>
            <ClipboardCopy /> Copy as checklist
          </DropdownMenuItem>
          {!writeWhy && (
            <>
              <DropdownMenuItem disabled={!g.left.length} onSelect={() => review.ask(g)}>
                <Play /> Review the open PRs together
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {g.archived ? (
                <DropdownMenuItem onSelect={() => void actions.unarchive([g])}>
                  <ArchiveRestore /> Bring back
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => void actions.archive([g])}>
                  <Archive /> Archive
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" disabled={!!noDelete} title={noDelete ?? undefined} onSelect={() => del.ask([g])}>
                <Trash2 /> Delete…
              </DropdownMenuItem>
              {noDelete && <p className="px-2 pb-1.5 text-xs text-muted-foreground">{noDelete}.</p>}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {review.dialog}
      {del.dialog}
    </>
  );
}
