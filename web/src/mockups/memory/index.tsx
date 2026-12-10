// Memory pieces that other screens drop in:
// - MemoryUsedChip: "Used memory: Conventions › Error handling" on a finding, linking to the entry, with a hover card.
// - RunMemorySection: in the run dialog, which memory entries a run includes and what they cost in tokens.
import { cn } from "cn";
import { ArrowRight, Brain, ChevronRight, TriangleAlert, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Switch } from "@/components/ui/switch";
import { Meter } from "../kit";
import { useNav } from "../lib/nav";
import { memEntries } from "./data";
import { Inline, LangIcon, MemoryMarkdown, ScopeIcon, TabIcon } from "./parts";
import { findRepoScope, fmtTokens, levelLabel, planRunMemory, plural, scopeById, tabById, who } from "./lib";

/**
 * A chip on a finding that names the memory entry that shaped it.
 * `entry` is a memory entry id from `memory/data.ts`, e.g. "pay-errors" (Conventions › Error handling)
 * or "pay-webhooks" (Architecture › Webhook delivery pipeline). Unknown ids render nothing.
 */
export function MemoryUsedChip({ entry, className }: { entry: string; className?: string }) {
  const { href, edition } = useNav();
  const e = memEntries.find((x) => x.id === entry);
  const tab = e && tabById(e.tab);
  const scope = e && scopeById(e.scope);
  if (!e || !tab || !scope) return null;

  return (
    <HoverCard openDelay={150} closeDelay={100}>
      <HoverCardTrigger asChild>
        <a
          href={href("memory", { entry: e.id })}
          className={cn(badgeVariants({ variant: "outline" }), "max-w-full justify-start font-normal hover:bg-muted", className)}
          aria-label={`Used memory: ${tab.name}, ${e.title.replace(/`/g, "")}. Open in memory`}
        >
          <Brain />
          <span className="text-muted-foreground">Used memory:</span>
          <span className="min-w-0 truncate">
            {tab.name} › {e.title.replace(/`/g, "")}
          </span>
        </a>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="w-80 max-w-[calc(100vw-2rem)] space-y-2.5 p-3">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <ScopeIcon scope={scope} className="size-3.5" />
          <span className="min-w-0 truncate">
            {scope.name} › {tab.name}
          </span>
        </div>
        <div className="flex items-center gap-2 text-sm font-medium">
          <TabIcon icon={tab.icon} className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            <Inline text={e.title} />
          </span>
        </div>
        <div className="max-h-48 overflow-y-auto rounded-md bg-muted/40 px-2.5 py-2">
          <MemoryMarkdown body={e.body} className="text-xs [&_td]:px-2 [&_th]:px-2" />
        </div>
        <p className="text-xs text-muted-foreground">
          Used {plural(e.uses, "time")} · last {e.lastUsed} · by {who(e.author, edition)}
        </p>
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          Wrong or out of date? Open it to fix it <ArrowRight className="size-3" aria-hidden />
        </p>
      </HoverCardContent>
    </HoverCard>
  );
}

/**
 * For the run dialog: the memory entries a run of `repo` includes (scope › tab › entry), matched by
 * the repo's paths and languages, with the token cost per scope against that scope's run budget.
 * `repo` is a repo name ("acme/payments") or id ("r1").
 */
export function RunMemorySection({ repo, className }: { repo: string; className?: string }) {
  const { edition, href } = useNav();
  const [on, setOn] = useState(true);
  const repoScope = findRepoScope(repo);
  const plan = useMemo(() => (repoScope ? planRunMemory(repoScope, edition) : []), [repoScope, edition]);
  if (!repoScope) return null;

  const total = plan.reduce((n, l) => n + l.used, 0);
  const count = plan.reduce((n, l) => n + l.picks.filter((p) => p.fits).length, 0);
  const skipped = plan.reduce((n, l) => n + l.picks.filter((p) => !p.fits).length, 0);

  return (
    <section className={cn("space-y-3", className)} aria-labelledby="run-memory-title">
      <div className="flex items-start gap-3">
        <Brain className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 id="run-memory-title" className="text-sm font-medium">
            Memory
          </h3>
          <p className="text-xs text-muted-foreground">
            {on ? (
              <>
                {plural(count, "entry", "entries")} · {fmtTokens(total)} tokens, matched by the changed paths and languages
              </>
            ) : (
              "Off for this run"
            )}
          </p>
        </div>
        <Switch checked={on} onCheckedChange={setOn} aria-label="Use memory for this run" />
      </div>

      {on ? (
        <>
          <ul className="divide-y overflow-hidden rounded-lg border">
            {plan.map(({ scope, picks, used }) => {
              const included = picks.filter((p) => p.fits);
              const left = picks.filter((p) => !p.fits);
              return (
                <li key={scope.id}>
                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <button type="button" className="group flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
                        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" aria-hidden />
                        <ScopeIcon scope={scope} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">
                            <span className="text-muted-foreground">{levelLabel[scope.level]}</span> {scope.name}
                          </span>
                          <Meter value={used} max={scope.runBudget} className="mt-1 h-1" />
                        </span>
                        <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                          <span className="block">{plural(included.length, "entry", "entries")}</span>
                          <span className="block">
                            {fmtTokens(used)} of {fmtTokens(scope.runBudget)}
                          </span>
                        </span>
                      </button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      {picks.length === 0 ? (
                        <p className="px-3 pb-2.5 pl-9 text-xs text-muted-foreground">Nothing here matches this repo's languages.</p>
                      ) : (
                        <ul className="space-y-1.5 px-3 pb-2.5 pl-9">
                          {[...included, ...left].map(({ entry, tabName, fits }) => (
                            <li key={entry.id} className={cn("flex items-center gap-2 text-xs", !fits && "text-muted-foreground")}>
                              <span className="min-w-0 flex-1 truncate">
                                {tabName} › <Inline text={entry.title} />
                              </span>
                              <span className="flex shrink-0 items-center gap-1">
                                {entry.languages.length === 0 && entry.paths.length === 0 ? (
                                  <span className="text-muted-foreground">all changes</span>
                                ) : entry.paths.length > 0 ? (
                                  <span className="hidden max-w-32 truncate font-mono text-muted-foreground sm:inline">{entry.paths[0]}</span>
                                ) : null}
                                {entry.languages.slice(0, 2).map((l) => (
                                  <LangIcon key={l} name={l} className="size-3.5" />
                                ))}
                              </span>
                              {fits ? (
                                <span className="w-10 shrink-0 text-right tabular-nums">{fmtTokens(entry.tokens)}</span>
                              ) : (
                                <span className="inline-flex shrink-0 items-center gap-1 text-amber-700 dark:text-amber-400">
                                  <TriangleAlert className="size-3" aria-hidden />
                                  Didn't fit
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </CollapsibleContent>
                  </Collapsible>
                </li>
              );
            })}
          </ul>
          {skipped > 0 && (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {plural(skipped, "matching entry", "matching entries")} didn't fit a scope's run budget. The most used ones go first.
            </p>
          )}
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Zap className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Memory goes first in every agent's prompt, so after the first agent it's read from the prompt cache. It never overrides locked policies or guardrails.
          </p>
        </>
      ) : (
        <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">Agents start without memory. Findings you rejected before may come back.</p>
      )}

      <Button variant="link" size="sm" className="h-auto px-0" asChild>
        <a href={href("memory", { scope: repoScope.id })}>
          <Brain /> Manage memory for {repoScope.name}
        </a>
      </Button>
    </section>
  );
}
