// Later changes on the base branch arrive as suggestion cards, each with Apply / Dismiss.
// corev never changes what a person edited, and locked policies win over the suggestion.
import { cn } from "cn";
import { BookOpen, Bot, Check, CircleCheck, FileSearch, type LucideIcon, RotateCcw, Route, ScanEye, ShieldCheck, Store, Undo2, UserPen, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { Edition } from "../data";
import { InstallReviewDialog } from "../screens/skill-install-review";
import { LockNote, TechMark } from "./parts";
import { seededEdits, setupLocks, type UpdateChange, type UpdateSuggestion } from "./stack";

const kindIcon: Record<UpdateChange["kind"], LucideIcon> = { agent: Bot, skill: BookOpen, market: Store, route: Route, neversend: ShieldCheck };

export function UpdateCard({ s, edition, readonly }: { s: UpdateSuggestion; edition: Edition; readonly: boolean }) {
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [picked, setPicked] = useState(() => new Set(s.changes.map((c) => c.id)));
  const [state, setState] = useState<"open" | "applied" | "dismissed">("open");
  const edit = seededEdits[edition];
  const lock = setupLocks[edition].effort;

  if (state === "dismissed")
    return (
      <Card size="sm" className="flex-row flex-wrap items-center gap-3 px-4">
        <TechMark mark={s.mark} icon={s.icon} tone="mono" />
        <span className="min-w-0 flex-1 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{s.title}</span> · dismissed. corev won't suggest it again unless the stack changes.
        </span>
        <Button variant="ghost" size="sm" onClick={() => setState("open")}>
          <RotateCcw data-icon="inline-start" /> Restore
        </Button>
      </Card>
    );

  return (
    <Card className={cn("gap-0 py-0", state === "open" && "ring-primary/30")}>
      <div className="flex items-start gap-3 border-b px-4 py-3">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border bg-background">
          <TechMark mark={s.mark} icon={s.icon} className="size-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">{s.title}</h3>
            {state === "applied" ? (
              <Badge className="gap-1 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                <CircleCheck /> Applied
              </Badge>
            ) : (
              <Badge variant="outline" className="border-primary/40 text-primary">
                Suggestion
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Found {s.found}</p>
        </div>
      </div>

      <CardContent className="space-y-4 py-3">
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <FileSearch className="size-3.5" /> Detected from
          </p>
          <ul className="space-y-1">
            {s.from.map((f) => (
              <li key={f.file} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                <span className="font-mono break-all">{f.file}</span>
                <span className="font-mono break-all text-muted-foreground">{f.change}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">{state === "applied" ? "What changed" : "corev suggests"}</p>
          <ul className="divide-y rounded-lg border">
            {s.changes.map((c) => {
              const Icon = kindIcon[c.kind];
              const id = `${s.id}-${c.id}`;
              const on = picked.has(c.id);
              return (
                <li key={c.id} className={cn("flex items-start gap-3 p-3", !on && "bg-muted/30")}>
                  {!readonly && state === "open" && (
                    <Checkbox
                      id={id}
                      checked={on}
                      className="mt-0.5"
                      onCheckedChange={(v) => {
                        const next = new Set(picked);
                        if (v) next.add(c.id);
                        else next.delete(c.id);
                        setPicked(next);
                      }}
                    />
                  )}
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <Label htmlFor={id} className={cn("text-sm font-medium", !on && "text-muted-foreground line-through")}>
                      {c.title}
                    </Label>
                    <p className="text-xs text-muted-foreground">{c.detail}</p>
                    {c.skill && on && (
                      <Button variant="outline" size="xs" onClick={() => setReviewing(c.skill ?? null)}>
                        <ScanEye data-icon="inline-start" /> Install review
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {s.skipped && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <UserPen className="mt-0.5 size-3.5 shrink-0" />
            <span>
              <span className="font-medium text-foreground">{s.skipped.title}.</span> {edit.by === "you" ? "You" : edit.by} {s.skipped.detail}
            </span>
          </p>
        )}
        {s.locked && (
          <LockNote lock={lock}>
            <span className="font-medium text-foreground">{s.locked.title}.</span> {s.locked.detail}
          </LockNote>
        )}
      </CardContent>

      {!readonly && (
        <CardFooter className="flex-wrap justify-end gap-2">
          {state === "open" ? (
            <>
              <span className="mr-auto text-xs text-muted-foreground">
                {picked.size} of {s.changes.length} {s.changes.length === 1 ? "change" : "changes"} selected
              </span>
              <Button
                variant="ghost"
                onClick={() => {
                  setState("dismissed");
                  toast.success(`Dismissed: ${s.title}`, { description: "Nothing changed. Restore it any time from this page." });
                }}
              >
                <X data-icon="inline-start" /> Dismiss
              </Button>
              <Button
                disabled={picked.size === 0}
                onClick={() => {
                  setState("applied");
                  toast.success(`Applied ${picked.size} ${picked.size === 1 ? "change" : "changes"}`, {
                    description: s.changes.some((c) => c.kind === "market" && picked.has(c.id)) ? "Marketplace skills still wait for their install review." : "Reviews of acme/web use them from the next run.",
                  });
                }}
              >
                <Check data-icon="inline-start" /> Apply {picked.size < s.changes.length ? picked.size : ""}
              </Button>
            </>
          ) : (
            <>
              <span className="mr-auto text-xs text-muted-foreground">Applied by you just now.</span>
              <Button
                variant="ghost"
                onClick={() => {
                  setState("open");
                  toast.success("Undone", { description: `${s.title}: back to a suggestion.` });
                }}
              >
                <Undo2 data-icon="inline-start" /> Undo
              </Button>
            </>
          )}
        </CardFooter>
      )}
      {/* prisma-migrations isn't in the registry data yet, so the clean review opens in a dialog. */}
      <InstallReviewDialog open={!!reviewing} onOpenChange={(o) => !o && setReviewing(null)} variant="clean" skillName={reviewing ?? undefined} />
    </Card>
  );
}
