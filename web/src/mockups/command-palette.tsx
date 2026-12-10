import { ArrowRight, GitPullRequest, Link2, Lock, LogOut, Moon, Plus, Repeat } from "lucide-react";
import { useEffect, useState } from "react";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from "@/components/ui/command";
import { recent } from "./data";
import { HostTile } from "./kit";
import { useNav } from "./lib/nav";
import { screens } from "./screens";

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { go, edition, setEdition, toggleTheme } = useNav();
  const [search, setSearch] = useState("");

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [open, onOpenChange]);

  const run = (fn: () => void) => {
    onOpenChange(false);
    setSearch("");
    fn();
  };

  const looksLikeLink = /^(https?:\/\/|github\.com|gitlab\.|[\w.-]+\/[\w.-]+[#!]\d+)/i.test(search.trim());
  const pages = screens.filter((s) => s.chrome === "app" && (!s.edition || s.edition === edition) && s.id !== "new-review");

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Command palette" description="Paste a PR link, jump to a page or run an action">
      <Command>
        <CommandInput placeholder="Paste a PR link, or type a command…" value={search} onValueChange={setSearch} />
        <CommandList>
          <CommandEmpty>Nothing matches. Paste a GitHub, GitLab, Gitea, Bitbucket or Azure DevOps link to review it.</CommandEmpty>
          {looksLikeLink && (
            <CommandGroup heading="Link">
              <CommandItem value={search} onSelect={() => run(() => go("new-review"))}>
                <Link2 />
                <span className="truncate">Review {search.trim()}</span>
                <CommandShortcut>↵</CommandShortcut>
              </CommandItem>
            </CommandGroup>
          )}
          <CommandGroup heading="Actions">
            <CommandItem onSelect={() => run(() => go("new-review"))}>
              <Plus /> New review…
              <CommandShortcut>N</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => run(toggleTheme)}>
              <Moon /> Toggle light / dark
            </CommandItem>
            <CommandItem onSelect={() => run(() => setEdition(edition === "personal" ? "enterprise" : "personal"))}>
              <Repeat /> Mockups: switch to {edition === "personal" ? "Enterprise" : "Personal"}
            </CommandItem>
            {edition === "personal" ? (
              <CommandItem onSelect={() => run(() => go("unlock"))}>
                <Lock /> Lock now
              </CommandItem>
            ) : (
              <CommandItem onSelect={() => run(() => go("signin"))}>
                <LogOut /> Sign out
              </CommandItem>
            )}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Recent reviews">
            {recent.slice(0, 4).map((r) => (
              <CommandItem key={r.id} value={`${r.repo}${r.ref} ${r.title}`} onSelect={() => run(() => go("review"))}>
                <HostTile host={r.host} size="sm" />
                <span className="truncate">
                  {r.repo}
                  {r.ref} · {r.title}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Go to">
            {pages.map((p) => (
              <CommandItem key={p.id} value={`go ${p.title} ${p.group}`} onSelect={() => run(() => go(p.id))}>
                {p.id === "review" ? <GitPullRequest /> : <ArrowRight />}
                {p.title}
                <span className="ml-auto text-xs text-muted-foreground">{p.group}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
