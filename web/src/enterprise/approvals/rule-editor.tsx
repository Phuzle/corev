// The sheet that writes one approval rule.
import type { ApprovalRulesResponse, ApprovalRuleWrite, RuleLayer } from "@shared/approvals";
import { Building2, FolderGit2, LoaderCircle, type LucideIcon, TriangleAlert, UserCheck, UsersRound } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countOf } from "@/components/data/use-collection";
import { Hint } from "@/components/tips";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, useWsMutation, wsPath } from "@/lib/client";
import { personInitials } from "../org/lib";

export const layerMeta: Record<RuleLayer, { label: string; icon: LucideIcon }> = {
  org: { label: "Organization", icon: Building2 },
  team: { label: "Team", icon: UsersRound },
  repo: { label: "Repository", icon: FolderGit2 },
};
export const LAYERS = Object.keys(layerMeta) as RuleLayer[];

export const newRule: ApprovalRuleWrite = { name: "", on: true, layer: "org", scope: "", need: 1, who: { kind: "anyone" }, branches: ["main"], paths: [], fresh: true, author: false };

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

export function RuleEditor({ ws, id, rule, options, onClose }: { ws: string; /** null: a new rule. */ id: string | null; rule: ApprovalRuleWrite; options: ApprovalRulesResponse; onClose: () => void }) {
  const at = useId();
  const [r, setR] = useState(rule);
  const [branches, setBranches] = useState(rule.branches.join(", "));
  const [paths, setPaths] = useState(rule.paths.join(", "));
  const [asked, setAsked] = useState(false);
  const change = (c: Partial<ApprovalRuleWrite>) => setR((x) => ({ ...x, ...c }));
  const save = useWsMutation(ws, (body: ApprovalRuleWrite) => api(wsPath(ws, `/approvals/rules${id ? `/${encodeURIComponent(id)}` : ""}`), { method: id ? "PUT" : "POST", body }), {
    invalidate: [["approvals"], ["prs", "panel"]],
    success: "Rule saved",
    silentError: true,
    onSuccess: onClose,
  });

  const scopes: { value: string; label: string }[] =
    r.layer === "org" ? [{ value: "", label: options.org }] : r.layer === "team" ? options.teams.filter((t) => t.repos).map((t) => ({ value: t.id, label: t.name })) : options.repos.map((x) => ({ value: x.key, label: x.name }));
  const active = new Set(options.people.map((p) => p.id));
  // Someone who left or a team that was deleted can't be unpicked by hand, so they don't stay picked.
  const set = r.who.kind === "set" ? { ...r.who, teams: r.who.teams.filter((t) => options.teams.some((x) => x.id === t)), people: r.who.people.filter((p) => active.has(p)) } : null;
  const people = set && new Set([...set.people, ...set.teams.flatMap((t) => options.teams.find((x) => x.id === t)?.members ?? [])].filter((p) => active.has(p)));

  const nameError = !r.name.trim() ? "Give the rule a name." : null;
  const scopeError = r.layer !== "org" && !scopes.some((s) => s.value === r.scope) ? (scopes.length ? `Pick a ${layerMeta[r.layer].label.toLowerCase()}.` : r.layer === "team" ? "No team has repositories of its own." : "corev reads no repositories yet.") : null;
  const whoError = !people ? null : !people.size ? "Pick at least one person or team." : people.size < r.need ? `Only ${people.size} can approve, so ${r.need} can never be reached.` : null;
  const branchError = !list(branches).length ? "Name at least one branch." : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAsked(true);
    if (nameError || scopeError || whoError || branchError || save.isPending) return;
    save.mutate({ ...r, name: r.name.trim(), who: set ?? r.who, branches: list(branches), paths: list(paths) });
  };
  const error = (what: string, why: string | null) => asked && why && <FieldError id={`${at}-${what}-error`}>{why}</FieldError>;
  const invalid = (what: string, why: string | null) => (asked && why ? { "aria-invalid": true, "aria-describedby": `${at}-${what}-error` } : {});

  const teamOpts: FilterOption[] = options.teams.map((t) => ({ value: t.id, label: t.name, icon: <UsersRound />, count: t.members.filter((m) => active.has(m)).length }));
  const peopleOpts: FilterOption[] = options.people.map((p) => ({ value: p.id, label: p.name, avatar: { initials: personInitials(p.name, "") } }));

  return (
    <Sheet open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <form onSubmit={submit} className="flex min-h-full flex-col">
          <SheetHeader className="border-b">
            <SheetTitle>{id ? "Edit rule" : "New rule"}</SheetTitle>
            <SheetDescription>Who has to approve, and where.</SheetDescription>
          </SheetHeader>
          <FieldGroup className="flex-1 p-4">
            <Field data-invalid={(asked && !!nameError) || undefined}>
              <FieldLabel htmlFor={`${at}-name`}>Name</FieldLabel>
              <Input id={`${at}-name`} maxLength={80} value={r.name} onChange={(e) => change({ name: e.target.value })} {...invalid("name", nameError)} />
              {error("name", nameError)}
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={`${at}-layer`}>Applies to</FieldLabel>
                <Select value={r.layer} onValueChange={(v) => change({ layer: v as RuleLayer, scope: "" })}>
                  <SelectTrigger id={`${at}-layer`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LAYERS.map((l) => {
                      const M = layerMeta[l];
                      return (
                        <SelectItem key={l} value={l}>
                          <M.icon /> {M.label}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </Field>
              {r.layer === "org" ? (
                <Field>
                  <FieldLabel htmlFor={`${at}-scope`}>Organization</FieldLabel>
                  <Input id={`${at}-scope`} value={options.org} readOnly disabled />
                </Field>
              ) : (
                <Field data-invalid={(asked && !!scopeError) || undefined}>
                  <FieldLabel htmlFor={`${at}-scope`}>{layerMeta[r.layer].label}</FieldLabel>
                  <Select value={r.scope} onValueChange={(scope) => change({ scope })} disabled={!scopes.length}>
                    <SelectTrigger id={`${at}-scope`} className="w-full" {...invalid("scope", scopeError)}>
                      <SelectValue placeholder="Pick one" />
                    </SelectTrigger>
                    <SelectContent>
                      {scopes.map((s) => (
                        <SelectItem key={s.value} value={s.value}>
                          {s.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {scopes.length ? error("scope", scopeError) : <FieldDescription>{scopeError}</FieldDescription>}
                </Field>
              )}
            </div>

            <Field data-invalid={(asked && !!whoError) || undefined}>
              <FieldLabel htmlFor={`${at}-need`}>Approvals needed</FieldLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Select value={String(r.need)} onValueChange={(v) => change({ need: Number(v) })}>
                  <SelectTrigger id={`${at}-need`} className="w-20" {...invalid("who", whoError)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-sm text-muted-foreground">from</span>
                <ToggleGroup type="single" variant="outline" size="sm" className="flex-wrap" value={r.who.kind} onValueChange={(v) => v && change({ who: v === "anyone" ? { kind: "anyone" } : { kind: "set", teams: [], people: [] } })} aria-label="Who can approve">
                  <ToggleGroupItem value="anyone">Anyone who can write</ToggleGroupItem>
                  <ToggleGroupItem value="set">Chosen people</ToggleGroupItem>
                </ToggleGroup>
              </div>
              {set && (
                <div className="flex flex-wrap items-center gap-2">
                  <MultiSelectFilter label="Teams" icon={UsersRound} options={teamOpts} value={set.teams} onChange={(t) => change({ who: { ...set, teams: t } })} />
                  <MultiSelectFilter label="People" icon={UserCheck} options={peopleOpts} value={set.people} onChange={(p) => change({ who: { ...set, people: p } })} />
                  {people && people.size > 0 && <Badge variant="secondary">{countOf(people.size, "person", "people")}</Badge>}
                  <Hint about="how corev knows them">corev matches people by the GitHub account they signed in with or connected. An approval from an account it can't match doesn't count.</Hint>
                </div>
              )}
              {error("who", whoError)}
            </Field>

            <Field data-invalid={(asked && !!branchError) || undefined}>
              <FieldLabel htmlFor={`${at}-branches`}>Into these branches</FieldLabel>
              <Input id={`${at}-branches`} className="font-mono" placeholder="main, release/*" value={branches} onChange={(e) => setBranches(e.target.value)} {...invalid("branches", branchError)} />
              {error("branches", branchError)}
            </Field>
            <Field>
              <FieldLabel htmlFor={`${at}-paths`}>Only when these files change (optional)</FieldLabel>
              <Input id={`${at}-paths`} className="font-mono" placeholder="**/migrations/**, **/*.sql" value={paths} onChange={(e) => setPaths(e.target.value)} />
            </Field>

            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={`${at}-fresh`}>Ask again after new commits</FieldLabel>
                <FieldDescription>Only approvals of the latest commit count.</FieldDescription>
              </FieldContent>
              <Switch id={`${at}-fresh`} checked={r.fresh} onCheckedChange={(v) => change({ fresh: v })} />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <span className="flex items-center gap-1">
                  <FieldLabel htmlFor={`${at}-author`}>Count the author's own approval</FieldLabel>
                  <Hint about="the author's own approval">GitHub never lets authors approve there. They approve in corev, and it counts for this rule only.</Hint>
                </span>
              </FieldContent>
              <Switch id={`${at}-author`} checked={r.author} onCheckedChange={(v) => change({ author: v })} />
            </Field>

            {save.isError && (
              <Alert variant="destructive">
                <TriangleAlert />
                <AlertTitle>The rule wasn't saved</AlertTitle>
                <AlertDescription className="break-words">{save.error.message}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
          <SheetFooter className="border-t sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <LoaderCircle className="animate-spin" />} Save rule
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
