// Who has to approve a pull request before it merges: rules per org, team or repo, kept by corev.
import { ArrowRight, Building2, CircleCheck, CirclePause, FolderGit2, GitBranch, LoaderCircle, type LucideIcon, MoreHorizontal, Pencil, Play, Plus, Search, SearchX, ShieldCheck, Trash2, UserCheck, UsersRound } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useSelection } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type ApprovalRule, type Layer, personOf, rules as allRules, teamOf, whoText } from "../../act/data";
import { members, repos, teams } from "../../data";
import { PageHeader, PersonAvatar } from "../../kit";
import { useNav } from "../../lib/nav";
import { Hint, IconTip, LoadFailed, NoAccess, StateBar, useMockParam } from "../../lib/states";

const states = [
  { value: "normal", label: "Normal" },
  { value: "edit", label: "Editing" },
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "error", label: "Error" },
  { value: "viewonly", label: "View only" },
  { value: "noaccess", label: "No permission" },
] as const;

const layerMeta: Record<Layer, { label: string; icon: LucideIcon }> = {
  org: { label: "Organization", icon: Building2 },
  team: { label: "Team", icon: UsersRound },
  repo: { label: "Repository", icon: FolderGit2 },
};
const ORG = "Acme Inc.";
const scopesOf: Record<Layer, string[]> = { org: [ORG], team: teams.map((t) => t.name), repo: repos.filter((r) => r.host !== "local").map((r) => r.name) };
const fresh: ApprovalRule = { id: "", name: "", layer: "org", scope: ORG, need: 1, who: { kind: "anyone" }, branches: "main", paths: [], fresh: true, author: false, on: true, repos: 9, openPrs: 14, by: "Maya Chen" };

export default function ApprovalRulesScreen() {
  const { go } = useNav();
  const state = useMockParam(states);
  const readOnly = state === "viewonly";
  return (
    <>
      <StateBar options={states} className="mb-6" />
      {state === "noaccess" ? (
        <NoAccess title="You can't see approval rules" need="policy.manage" />
      ) : (
        <>
          <PageHeader
            title="Approval rules"
            description="Who has to approve before a pull request merges. corev's own reviews never count."
            actions={
              <Button variant="outline" onClick={() => go("approval-enforce")}>
                <ShieldCheck /> Enforce on GitHub <ArrowRight data-icon="inline-end" />
              </Button>
            }
          />
          {state === "loading" ? (
            <div className="space-y-4" role="status" aria-label="Loading approval rules">
              <Skeleton className="h-8 w-full sm:w-64" />
              <Card className="gap-0 py-0">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-center gap-3 border-b p-4 last:border-b-0">
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="ml-auto h-5 w-9 rounded-full" />
                  </div>
                ))}
              </Card>
            </div>
          ) : state === "error" ? (
            <LoadFailed title="Couldn't load approval rules">The saved rules still apply.</LoadFailed>
          ) : (
            <Rules key={state} initial={state === "empty" ? [] : allRules} startWith={state === "edit" ? allRules[2] : undefined} readOnly={readOnly} />
          )}
        </>
      )}
    </>
  );
}

function Rules({ initial, startWith, readOnly }: { initial: ApprovalRule[]; startWith?: ApprovalRule; readOnly: boolean }) {
  const { go, screen, params } = useNav();
  const [rules, setRules] = useState(initial);
  const [q, setQ] = useState("");
  const [view, setView] = useViewMode("approval-rules", "table");
  const [sort, setSort] = useState<SortState | null>(null);
  const [editing, setEditing] = useState<ApprovalRule | null>(startWith ?? null);
  const [removing, setRemoving] = useState<string[] | null>(null);
  const set = (k: string, v: string[]) => go(screen, { ...params, [k]: joinParam(v) });
  const layerF = listParam(params, "layer");
  const onF = listParam(params, "on");
  const text = q.trim().toLowerCase();
  const shown = rules.filter((r) => (!layerF.length || layerF.includes(r.layer)) && (!onF.length || onF.includes(r.on ? "on" : "off")) && (!text || `${r.name} ${r.scope} ${whoText(r)}`.toLowerCase().includes(text)));
  const sel = useSelection(shown.map((r) => r.id));
  const picked = shown.filter((r) => sel.selected.has(r.id));

  const turn = (ids: string[], on: boolean) => {
    setRules((all) => all.map((r) => (ids.includes(r.id) ? { ...r, on } : r)));
    toast.success(`${countOf(ids.length, "rule")} turned ${on ? "on" : "off"}`);
  };
  const save = (r: ApprovalRule) => {
    setRules((all) => (r.id ? all.map((x) => (x.id === r.id ? r : x)) : [...all, { ...r, id: `r${Date.now()}` }]));
    setEditing(null);
    toast.success("Rule saved", { description: "Open pull requests are checked again now." });
  };

  if (!rules.length)
    return (
      <>
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UserCheck />
            </EmptyMedia>
            <EmptyTitle>No approval rules yet</EmptyTitle>
            <EmptyDescription>Only the rules on your git host apply.</EmptyDescription>
          </EmptyHeader>
          {!readOnly && (
            <EmptyContent>
              <Button onClick={() => setEditing(fresh)}>
                <Plus /> Add a rule
              </Button>
            </EmptyContent>
          )}
        </Empty>
        {editing && <Editor rule={editing} onClose={() => setEditing(null)} onSave={save} />}
      </>
    );

  const layerN = countBy(rules, (r) => r.layer);
  const layerOpts: FilterOption[] = (Object.keys(layerMeta) as Layer[]).map((l) => {
    const M = layerMeta[l];
    return { value: l, label: M.label, icon: <M.icon />, count: layerN.get(l) ?? 0 };
  });
  const onN = countBy(rules, (r) => (r.on ? "on" : "off"));
  const onOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <CircleCheck />, count: onN.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <CirclePause />, count: onN.get("off") ?? 0 },
  ];

  const where = (r: ApprovalRule) => {
    const M = layerMeta[r.layer];
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <IconTip label={M.label} className="text-muted-foreground">
          <M.icon className="size-4" />
        </IconTip>
        <span className="truncate">{r.scope}</span>
      </span>
    );
  };
  const name = (r: ApprovalRule) => (
    <div className="min-w-0">
      <p className={cn("truncate font-medium", !r.on && "text-muted-foreground")}>{r.name}</p>
      <p className="truncate font-mono text-xs text-muted-foreground">{r.paths.length ? r.paths.join("  ") : "Every file"}</p>
      {view === "table" && <div className="pt-1 text-xs whitespace-normal text-muted-foreground @2xl:hidden">{who(r)}</div>}
    </div>
  );
  const who = (r: ApprovalRule) => (
    <span className="inline-flex items-center gap-2">
      {whoText(r)}
      {r.who.kind === "set" && r.who.people.length > 0 && (
        <span className="flex -space-x-1.5" role="img" aria-label={r.who.people.map((p) => personOf(p).name).join(", ")}>
          {r.who.people.map((p) => (
            <PersonAvatar key={p} initials={personOf(p).initials} className="size-5 ring-2 ring-background [&_[data-slot=avatar-fallback]]:text-[8px]" />
          ))}
        </span>
      )}
    </span>
  );
  const toggle = (r: ApprovalRule) => <Switch checked={r.on} disabled={readOnly} onCheckedChange={(on) => turn([r.id], on)} aria-label={`${r.name} is on`} />;
  const menu = (r: ApprovalRule) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${r.name}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setEditing(r)}>
          <Pencil /> Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => setRemoving([r.id])}>
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const columns: Column<ApprovalRule>[] = [
    { id: "name", header: "Rule", sortValue: (r) => r.name, className: "w-full max-w-0", cell: name },
    { id: "who", header: "Approvals", hideBelow: "@2xl", sortValue: (r) => r.need, cell: who },
    { id: "where", header: "Applies to", hideBelow: "@3xl", sortValue: (r) => r.scope, cell: where },
    { id: "branches", header: "Branches", hideBelow: "@5xl", sortValue: (r) => r.branches, className: "font-mono text-xs text-muted-foreground", cell: (r) => r.branches },
    { id: "on", header: "On", sortValue: (r) => (r.on ? 0 : 1), cell: toggle },
    ...(readOnly ? [] : [{ id: "menu", header: <span className="sr-only">Actions</span>, align: "right" as const, cell: menu }]),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput type="search" placeholder="Search rules" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search rules" />
        </InputGroup>
        <MultiSelectFilter label="Applies to" icon={Building2} options={layerOpts} value={layerF} onChange={(v) => set("layer", v)} />
        <MultiSelectFilter label="On or off" icon={CircleCheck} options={onOpts} value={onF} onChange={(v) => set("on", v)} />
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
          {!readOnly && (
            <Button size="sm" onClick={() => setEditing(fresh)}>
              <Plus /> Add a rule
            </Button>
          )}
        </div>
      </div>

      {!shown.length ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX />
            </EmptyMedia>
            <EmptyTitle>No rules match</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : view === "table" ? (
        <DataTable label="Approval rules" rows={shown} columns={columns} rowId={(r) => r.id} rowLabel={(r) => r.name} sort={sort} onSortChange={setSort} {...(readOnly ? {} : { selected: sel.selected, onSelectedChange: sel.setSelected })} />
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((r) => (
            <Card key={r.id}>
              <CardHeader>
                <div className="flex min-w-0 items-start gap-3">
                  {!readOnly && <CardCheck checked={sel.selected.has(r.id)} onChange={(on) => sel.toggle(r.id, on)} label={r.name} className="mt-0.5" />}
                  <div className="min-w-0 flex-1">{name(r)}</div>
                  {toggle(r)}
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="flex items-start gap-1.5">
                  <UserCheck className="mt-0.5 ml-1 size-4 shrink-0 text-muted-foreground" /> {who(r)}
                </p>
                <p>{where(r)}</p>
                <p className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                  <GitBranch className="ml-1 size-4 shrink-0" /> {r.branches}
                </p>
              </CardContent>
              {!readOnly && <CardFooter className="justify-end">{menu(r)}</CardFooter>}
            </Card>
          ))}
        </CardGrid>
      )}

      {picked.length > 0 && (
        <BulkBar count={picked.length} onClear={sel.clear}>
          <Button size="sm" variant="outline" onClick={() => turn(picked.map((r) => r.id), true)}>
            <Play /> Turn on
          </Button>
          <Button size="sm" variant="outline" onClick={() => turn(picked.map((r) => r.id), false)}>
            <CirclePause /> Turn off
          </Button>
          <Button size="sm" variant="destructive" onClick={() => setRemoving(picked.map((r) => r.id))}>
            <Trash2 /> Delete
          </Button>
        </BulkBar>
      )}

      <ConfirmBulk
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing?.length === 1 ? `Delete ${rules.find((r) => r.id === removing[0])?.name}?` : `Delete ${removing?.length ?? 0} rules?`}
        confirm="Delete"
        onConfirm={() => {
          setRules((all) => all.filter((r) => !removing?.includes(r.id)));
          setRemoving(null);
          toast.success("Deleted");
        }}
      >
        Pull requests stop waiting for it right away.
      </ConfirmBulk>
      {editing && <Editor rule={editing} onClose={() => setEditing(null)} onSave={save} />}
    </div>
  );
}

// ---------------------------------------------------------------- editor

function Editor({ rule, onClose, onSave }: { rule: ApprovalRule; onClose: () => void; onSave: (r: ApprovalRule) => void }) {
  const id = useId();
  const [r, setR] = useState(rule);
  const [paths, setPaths] = useState(rule.paths.join(", "));
  const [asked, setAsked] = useState(false);
  const [saving, setSaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = (c: Partial<ApprovalRule>) => setR((x) => ({ ...x, ...c }));
  const set = r.who.kind === "set" ? r.who : null;
  const people = set ? new Set([...set.people, ...set.teams.flatMap((t) => members.filter((m) => m.status === "active" && m.teams.includes(teamOf(t).name)).map((m) => m.id))]) : null;

  const nameError = !r.name.trim() ? "Give the rule a name." : null;
  const whoError = people && people.size === 0 ? "Pick at least one person or team." : people && people.size < r.need ? `Only ${people.size} can approve, so ${r.need} can never be reached.` : null;
  const branchError = !r.branches.trim() ? "Name at least one branch." : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAsked(true);
    if (nameError || whoError || branchError) return;
    setSaving(true);
    timer.current = setTimeout(() => onSave({ ...r, name: r.name.trim(), paths: paths.split(",").map((p) => p.trim()).filter(Boolean) }), 600);
  };

  const active = members.filter((m) => m.status === "active" && m.role !== "Viewer");
  const teamOpts: FilterOption[] = teams.map((t) => ({ value: t.id, label: t.name, icon: <UsersRound />, count: members.filter((m) => m.teams.includes(t.name)).length }));
  const peopleOpts: FilterOption[] = active.map((m) => ({ value: m.id, label: m.name, avatar: { initials: m.initials } }));

  return (
    <Sheet open onOpenChange={(o) => !o && !saving && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="flex min-h-full flex-col">
          <SheetHeader className="border-b">
            <SheetTitle>{rule.id ? "Edit rule" : "New rule"}</SheetTitle>
            <SheetDescription>
              {whoText({ need: r.need, who: set && !set.people.length && !set.teams.length ? { kind: "anyone" } : r.who })} · {r.scope}
            </SheetDescription>
          </SheetHeader>
          <FieldGroup className="flex-1 p-4">
            <Field data-invalid={(asked && !!nameError) || undefined}>
              <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
              <Input id={`${id}-name`} value={r.name} onChange={(e) => change({ name: e.target.value })} aria-invalid={asked && !!nameError} />
              {asked && nameError && <FieldError>{nameError}</FieldError>}
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={`${id}-layer`}>Applies to</FieldLabel>
                <Select value={r.layer} onValueChange={(v) => change({ layer: v as Layer, scope: scopesOf[v as Layer][0]! })}>
                  <SelectTrigger id={`${id}-layer`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(layerMeta) as Layer[]).map((l) => {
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
              <Field>
                <FieldLabel htmlFor={`${id}-scope`}>{layerMeta[r.layer].label}</FieldLabel>
                <Select value={r.scope} onValueChange={(scope) => change({ scope })}>
                  <SelectTrigger id={`${id}-scope`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {scopesOf[r.layer].map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <Field data-invalid={(asked && !!whoError) || undefined}>
              <FieldLabel htmlFor={`${id}-need`}>Approvals needed</FieldLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Select value={String(r.need)} onValueChange={(v) => change({ need: Number(v) })}>
                  <SelectTrigger id={`${id}-need`} className="w-20">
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
                <ToggleGroup type="single" variant="outline" size="sm" value={r.who.kind} onValueChange={(v) => v && change({ who: v === "anyone" ? { kind: "anyone" } : { kind: "set", teams: [], people: [] } })} aria-label="Who can approve">
                  <ToggleGroupItem value="anyone">Anyone who can write</ToggleGroupItem>
                  <ToggleGroupItem value="set">Chosen people</ToggleGroupItem>
                </ToggleGroup>
              </div>
              {set && (
                <div className="flex flex-wrap items-center gap-2">
                  <MultiSelectFilter label="Teams" icon={UsersRound} options={teamOpts} value={set.teams} onChange={(t) => change({ who: { ...set, teams: t } })} />
                  <MultiSelectFilter label="People" icon={UserCheck} options={peopleOpts} value={set.people} onChange={(p) => change({ who: { ...set, people: p } })} />
                  {people && people.size > 0 && <Badge variant="secondary">{countOf(people.size, "person", "people")}</Badge>}
                </div>
              )}
              {asked && whoError && <FieldError>{whoError}</FieldError>}
            </Field>

            <Field data-invalid={(asked && !!branchError) || undefined}>
              <FieldLabel htmlFor={`${id}-branches`}>Into these branches</FieldLabel>
              <Input id={`${id}-branches`} className="font-mono" value={r.branches} onChange={(e) => change({ branches: e.target.value })} aria-invalid={asked && !!branchError} />
              {asked && branchError && <FieldError>{branchError}</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-paths`}>Only when these files change (optional)</FieldLabel>
              <Input id={`${id}-paths`} className="font-mono" placeholder="**/migrations/**, **/*.sql" value={paths} onChange={(e) => setPaths(e.target.value)} />
            </Field>

            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={`${id}-fresh`}>Ask again after new commits</FieldLabel>
                <FieldDescription>Only approvals of the latest commit count.</FieldDescription>
              </FieldContent>
              <Switch id={`${id}-fresh`} checked={r.fresh} onCheckedChange={(v) => change({ fresh: v })} />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={`${id}-author`}>
                  Count the author's own approval
                  <Hint about="the author's own approval">GitHub never lets authors approve there. They approve in corev, and it counts for this rule only.</Hint>
                </FieldLabel>
              </FieldContent>
              <Switch id={`${id}-author`} checked={r.author} onCheckedChange={(v) => change({ author: v })} />
            </Field>
          </FieldGroup>
          <SheetFooter className="border-t sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <LoaderCircle className="animate-spin" />} Save rule
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
