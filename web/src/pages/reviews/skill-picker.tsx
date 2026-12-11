import type { SkillItem, SkillsResponse } from "@shared/engine";
import { Link } from "@tanstack/react-router";
import { BookOpen, Building2, ChevronsUpDown, Languages, Package, RotateCw, TriangleAlert, X } from "lucide-react";
import { useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useWsQuery } from "@/lib/client";
import { plural } from "./lib";

const ORIGIN: Record<string, string> = { editor: "written here", skill: "SKILL.md", cursor: "Cursor rules", agents: "AGENTS.md", claude: "CLAUDE.md", rules: "rules file" };

function SourceBadge({ s }: { s: SkillItem }) {
  if (s.source === "builtin")
    return (
      <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
        <Package /> Built-in
      </Badge>
    );
  return (
    <Badge variant="outline" className="gap-1 font-normal text-muted-foreground" title={s.origin ? `From ${ORIGIN[s.origin] ?? s.origin}` : undefined}>
      <Building2 /> {s.forks_builtin ? "Customised" : "Workspace"}
      {s.origin && s.origin !== "editor" ? ` · ${ORIGIN[s.origin] ?? s.origin}` : ""}
    </Badge>
  );
}

/** Picks extra skills for one run from the workspace's enabled skills. Skills that are on by default are listed but attach anyway. */
export function SkillPicker({ ws, value, onChange }: { ws: string; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const labelId = useId();
  const q = useWsQuery<SkillsResponse>(ws, "/skills", { staleTime: 30_000 });
  const all = q.data?.skills ?? [];
  const enabled = all.filter((s) => s.enabled);
  const off = all.length - enabled.length;
  const byName = new Map(all.map((s) => [s.name, s]));
  const toggle = (name: string) => onChange(value.includes(name) ? value.filter((x) => x !== name) : [...value, name]);
  const groups = [
    { heading: "Review skills", icon: BookOpen, items: enabled.filter((s) => s.kind === "review") },
    { heading: "Language skills", icon: Languages, items: enabled.filter((s) => s.kind === "language") },
  ].filter((g) => g.items.length);

  return (
    <div className="w-full space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span id={labelId} className="text-sm font-medium">
          Extra skills
        </span>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm" aria-label={`Extra skills: ${value.length ? `${plural(value.length, "skill")} picked` : "none picked"}`} aria-describedby={`${labelId}-n`} disabled={q.isPending || !!q.error}>
              <BookOpen /> {value.length ? `${plural(value.length, "skill")} picked` : "Pick skills"} <ChevronsUpDown className="opacity-60" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" collisionPadding={8} className="flex max-h-(--radix-popover-content-available-height) w-[min(26rem,calc(100vw-2rem))] flex-col p-0">
            <Command
              className="min-h-0"
              filter={(v, search, keywords) => {
                const hay = [v, ...(keywords ?? [])].join(" ").toLowerCase();
                return search
                  .toLowerCase()
                  .split(/\s+/)
                  .filter(Boolean)
                  .every((w) => hay.includes(w))
                  ? 1
                  : 0;
              }}
            >
              <CommandInput placeholder="Search by name, description or language" />
              <CommandList className="max-h-80 min-h-0 flex-1">
                <CommandEmpty>No enabled skill matches.</CommandEmpty>
                {groups.map((g) => (
                  <CommandGroup key={g.heading} heading={g.heading}>
                    {g.items.map((s) => {
                      const auto = s.default === "on";
                      const picked = value.includes(s.name);
                      return (
                        <CommandItem
                          key={s.name}
                          value={s.name}
                          keywords={[s.description, ...s.languages, s.source === "builtin" ? "built-in" : "workspace"]}
                          data-checked={picked || auto}
                          disabled={auto && !picked}
                          onSelect={() => toggle(s.name)}
                          className="items-start"
                        >
                          <g.icon className="mt-0.5 text-muted-foreground" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs font-medium">{s.name}</span>
                              <SourceBadge s={s} />
                              {auto && <Badge variant="secondary">On by default</Badge>}
                            </div>
                            <p className="line-clamp-2 text-xs text-muted-foreground">{s.description}</p>
                            {s.languages.length > 0 && <p className="font-mono text-[11px] text-muted-foreground">{s.languages.join(", ")}</p>}
                          </div>
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                ))}
              </CommandList>
              <div className="flex items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
                <span>{off > 0 ? `${plural(off, "skill")} turned off in this workspace` : "Lead attaches matching skills on its own"}</span>
                <Link to="/w/$ws/skills" params={{ ws }} className="underline underline-offset-2 hover:text-foreground">
                  Manage skills
                </Link>
              </div>
            </Command>
          </PopoverContent>
        </Popover>
        {q.isPending && <Skeleton className="h-5 w-24" aria-label="Loading skills" />}
      </div>
      <p id={`${labelId}-n`} className="text-xs text-muted-foreground">
        Added on top of the skills Lead picks for each agent, for this run only.
      </p>
      {q.error && (
        <p className="flex items-center gap-1.5 text-xs text-destructive" role="alert">
          <TriangleAlert className="size-3.5" /> Couldn't load skills: {q.error.message}
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => void q.refetch()}>
            <RotateCw /> Try again
          </Button>
        </p>
      )}
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Picked skills">
          {value.map((name) => {
            const s = byName.get(name);
            const gone = q.isSuccess && (!s || !s.enabled);
            return (
              <li key={name}>
                <Badge variant={gone ? "outline" : "secondary"} className={gone ? "gap-1 border-amber-500/50 pr-0.5 text-amber-700 dark:text-amber-400" : "gap-1 pr-0.5"} title={gone ? (s ? "Turned off in this workspace: it won't attach" : "No skill by this name: it won't attach") : s?.description}>
                  {gone && <TriangleAlert />}
                  <span className="font-mono">{name}</span>
                  {gone && <span className="font-sans">{s ? "turned off" : "not found"}</span>}
                  <button type="button" className="rounded-sm p-0.5 hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={() => toggle(name)} aria-label={`Remove ${name}`}>
                    <X className="size-3" />
                  </button>
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
