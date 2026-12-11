import { useNavigate } from "@tanstack/react-router";
import { Check, GitPullRequest, Moon, Plus, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useState } from "react";
import { HostIcon, Monogram } from "@/components/kit";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from "@/components/ui/command";
import { type ReviewSummary, shortRef, useWsQuery } from "@/lib/client";
import { initials, type Meta } from "./meta";
import { ALL_NAV } from "./nav";
import { useNewReview } from "./new-review-context";
import { hostOf } from "@/lib/refs";

/** PR/MR links and local refs found in pasted text. */
export function findRefs(text: string): string[] {
  const urls = text.match(/https?:\/\/[^\s<>"')]+\/(?:pull|pulls|merge_requests|pull-requests|pullrequest)\/\d+/gi) ?? [];
  // Short forms, with the host when given; not inside a URL (the lookbehind skips path segments).
  const short = text.match(/(?<![\w/.:-])[\w.-]+(?::\d+)?(?:\/[\w.-]+)+[#!]\d+\b/g) ?? [];
  return [...new Set([...urls, ...short])].slice(0, 6);
}

/** ⌘K: jump anywhere, open a recent review, or paste PR links to start a review. */
export function CommandPalette({ ws, meta, open, onOpenChange }: { ws: string; meta: Meta; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const startReview = useNewReview();
  const { resolvedTheme, setTheme } = useTheme();
  const reviews = useWsQuery<ReviewSummary[]>(ws, "/reviews", { enabled: open });
  const refs = findRefs(q);

  const run = (fn: () => void) => {
    onOpenChange(false);
    setQ("");
    fn();
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search corev" description="Jump to a page or review, or paste PR links.">
      <Command>
      <CommandInput placeholder="Search or paste a PR link…" value={q} onValueChange={setQ} />
      <CommandList>
        <CommandEmpty>Nothing matches. Paste a PR or MR link to review it.</CommandEmpty>
        {refs.length > 0 && (
          <CommandGroup heading="Review">
            <CommandItem value={`review ${q}`} onSelect={() => run(() => startReview({ refs }))}>
              <GitPullRequest />
              <span className="flex-1 truncate">{refs.length > 1 ? `Review ${refs.length} changes together` : `Review ${shortRef(refs[0]!)}`}</span>
              <CommandShortcut>↵</CommandShortcut>
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading="Actions">
          <CommandItem onSelect={() => run(() => startReview())}>
            <Plus /> New review
            <CommandShortcut>N</CommandShortcut>
          </CommandItem>
          <CommandItem keywords={["dark", "light", "theme"]} onSelect={() => run(() => setTheme(resolvedTheme === "dark" ? "light" : "dark"))}>
            {resolvedTheme === "dark" ? <Sun /> : <Moon />} Switch to {resolvedTheme === "dark" ? "light" : "dark"} theme
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Go to">
          {ALL_NAV.map((n) => (
            <CommandItem key={n.id} value={n.label} keywords={n.keywords?.split(" ")} onSelect={() => run(() => void navigate({ to: n.to, params: { ws } }))}>
              <n.icon /> {n.label}
            </CommandItem>
          ))}
        </CommandGroup>
        {!!reviews.data?.length && (
          <CommandGroup heading="Recent reviews">
            {reviews.data.slice(0, 8).map((r) => (
              <CommandItem key={r.id} value={`${r.title} ${r.refs.join(" ")} ${r.id}`} onSelect={() => run(() => void navigate({ to: "/w/$ws/reviews/$id", params: { ws, id: r.id } }))}>
                <HostIcon host={r.providers?.[0] ?? hostOf(r.refs[0] ?? "")} />
                <span className="flex-1 truncate">{r.title}</span>
                <span className="text-xs text-muted-foreground">{r.findings} findings</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {meta.workspaces.length > 1 && (
          <CommandGroup heading="Workspaces">
            {meta.workspaces.map((w, i) => (
              <CommandItem key={w.id} value={`workspace ${w.name}`} onSelect={() => run(() => void navigate({ to: "/w/$ws", params: { ws: w.id } }))}>
                <Monogram text={initials(w.name)} size="sm" />
                <span className="flex-1">{w.name}</span>
                {w.id === ws && <Check />}
                {i < 9 && <CommandShortcut>⌘{i + 1}</CommandShortcut>}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
      </Command>
    </CommandDialog>
  );
}
