// Who has to approve a pull request before it merges: rules per org, team or repo, kept by corev.
import type { ApprovalRulesBulk, ApprovalRulesResponse, ApprovalRuleView, ApprovalRuleWrite } from "@shared/approvals";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Building2, CircleCheck, CirclePause, GitBranch, MoreHorizontal, Pencil, Play, Plus, Search, SearchX, ShieldCheck, Trash2, TriangleAlert, UserCheck } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import { IconTip } from "@/components/tips";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { sentence } from "@/lib/utils";
import { useCan, useWs } from "../org/lib";
import { LAYERS, layerMeta, newRule, RuleEditor } from "./rule-editor";
import { LoadFailed, RowsLoading } from "./states";

type Editing = { id: string | null; rule: ApprovalRuleWrite };
const whoText = (r: ApprovalRuleView) => `${r.need} from ${r.from}`;

export default function ApprovalRulesPage() {
  const ws = useWs();
  const q = useWsQuery<ApprovalRulesResponse>(ws, "/approvals/rules", { key: ["approvals", "rules"] });
  const manage = !!useCan(ws, "approvals.manage");
  return (
    <>
      <PageHeader
        title="Approval rules"
        description="Who has to approve before a pull request merges. corev's own reviews never count."
        actions={
          manage && (
            <Button variant="outline" asChild>
              <Link to={"/w/$ws/approvals/enforce" as string} params={{ ws }}>
                <ShieldCheck /> Enforce on GitHub <ArrowRight data-icon="inline-end" />
              </Link>
            </Button>
          )
        }
      />
      {q.data ? (
        <Rules ws={ws} data={q.data} manage={manage} />
      ) : q.isPending ? (
        <RowsLoading label="Loading approval rules" />
      ) : (
        <LoadFailed title="Couldn't load approval rules" busy={q.isFetching} onRetry={() => void q.refetch()}>
          {sentence(q.error?.message ?? "It didn't answer")} The saved rules still apply.
        </LoadFailed>
      )}
    </>
  );
}

function Rules({ ws, data, manage }: { ws: string; data: ApprovalRulesResponse; manage: boolean }) {
  const { rules } = data;
  const [q, setQ] = useState("");
  const [view, setView] = useViewMode("approval-rules", "table");
  const [sort, setSort] = useState<SortState | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<ApprovalRuleView[] | null>(null);
  const [layerF, setLayerF] = useUrlList("layer");
  const [onF, setOnF] = useUrlList("on");
  const clearUrl = useClearUrl();
  const text = q.trim().toLowerCase();
  const shown = rules.filter((r) => (!layerF.length || layerF.includes(r.layer)) && (!onF.length || onF.includes(r.on ? "on" : "off")) && (!text || [r.name, r.scope_name, whoText(r), ...r.branches, ...r.paths].join(" ").toLowerCase().includes(text)));
  const sel = useSelection(shown.map((r) => r.id));
  const picked = shown.filter((r) => sel.selected.has(r.id));

  const bulk = useWsMutation(ws, (b: ApprovalRulesBulk) => api<{ done: number }>(wsPath(ws, "/approvals/rules/bulk"), { body: b }), {
    invalidate: [["approvals"], ["prs", "panel"]],
    success: ({ done }, b) => `${countOf(done, "rule")} ${b.action === "delete" ? "deleted" : `turned ${b.action}`}`,
    onSuccess: () => {
      setRemoving(null);
      sel.clear();
    },
  });
  const turn = (ids: string[], on: boolean) => bulk.mutate({ ids, action: on ? "on" : "off" });
  const edit = ({ id, name, on, layer, scope, need, who, branches, paths, fresh, author }: ApprovalRuleView) => setEditing({ id, rule: { name, on, layer, scope, need, who, branches, paths, fresh, author } });
  const editor = editing && <RuleEditor ws={ws} id={editing.id} rule={editing.rule} options={data} onClose={() => setEditing(null)} />;
  const add = (
    <Button size="sm" onClick={() => setEditing({ id: null, rule: newRule })}>
      <Plus /> Add a rule
    </Button>
  );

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
          {manage && <EmptyContent>{add}</EmptyContent>}
        </Empty>
        {editor}
      </>
    );

  const layerN = countBy(rules, (r) => r.layer);
  const layerOpts: FilterOption[] = LAYERS.map((l) => {
    const M = layerMeta[l];
    return { value: l, label: M.label, icon: <M.icon />, count: layerN.get(l) ?? 0 };
  });
  const onN = countBy(rules, (r) => (r.on ? "on" : "off"));
  const onOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <CircleCheck />, count: onN.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <CirclePause />, count: onN.get("off") ?? 0 },
  ];

  const where = (r: ApprovalRuleView) => {
    const M = layerMeta[r.layer];
    return (
      <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
        <IconTip label={M.label} className="text-muted-foreground">
          <M.icon className="size-4" />
        </IconTip>
        <span className="truncate">{r.scope_name}</span>
      </span>
    );
  };
  const name = (r: ApprovalRuleView) => (
    <div className="min-w-0">
      <p className={cn("truncate font-medium", !r.on && "text-muted-foreground")}>{r.name}</p>
      <p className="truncate font-mono text-xs text-muted-foreground">{r.paths.length ? r.paths.join("  ") : "Every file"}</p>
      {r.problem && (
        <p className="flex items-start gap-1.5 pt-1 text-xs whitespace-normal">
          <TriangleAlert className="mt-px size-3.5 shrink-0 text-amber-600 dark:text-amber-400" /> {r.problem}
        </p>
      )}
      {view === "table" && <p className="pt-1 text-xs whitespace-normal text-muted-foreground @2xl:hidden">{whoText(r)}</p>}
    </div>
  );
  const toggle = (r: ApprovalRuleView) => <Switch checked={r.on} disabled={!manage || bulk.isPending} onCheckedChange={(on) => turn([r.id], on)} aria-label={`${r.name} is on`} />;
  const menu = (r: ApprovalRuleView) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${r.name}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => edit(r)}>
          <Pencil /> Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => setRemoving([r])}>
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const columns: Column<ApprovalRuleView>[] = [
    { id: "name", header: "Rule", sortValue: (r) => r.name, className: "w-full max-w-0", cell: name },
    { id: "who", header: "Approvals", hideBelow: "@2xl", sortValue: (r) => r.need, cell: whoText },
    { id: "where", header: "Applies to", hideBelow: "@3xl", sortValue: (r) => r.scope_name, className: "max-w-56", cell: where },
    { id: "branches", header: "Branches", hideBelow: "@5xl", sortValue: (r) => r.branches.join(", "), className: "max-w-56 truncate font-mono text-xs text-muted-foreground", cell: (r) => r.branches.join(", ") },
    { id: "on", header: "On", sortValue: (r) => (r.on ? 0 : 1), cell: toggle },
    ...(manage ? [{ id: "menu", header: <span className="sr-only">Actions</span>, align: "right" as const, cell: menu }] : []),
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
        <MultiSelectFilter label="Applies to" icon={Building2} options={layerOpts} value={layerF} onChange={setLayerF} />
        <MultiSelectFilter label="On or off" icon={CircleCheck} options={onOpts} value={onF} onChange={setOnF} />
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
          {manage && add}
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
          <EmptyContent>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setQ("");
                clearUrl(["layer", "on"]);
              }}
            >
              Clear filters
            </Button>
          </EmptyContent>
        </Empty>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Approval rules" rows={shown} columns={columns} rowId={(r) => r.id} rowLabel={(r) => r.name} sort={sort} onSortChange={setSort} {...(manage ? { selected: sel.selected, onSelectedChange: sel.setSelected } : {})} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((r) => (
            <Card key={r.id}>
              <CardHeader>
                <div className="flex min-w-0 items-start gap-3">
                  {manage && <CardCheck checked={sel.selected.has(r.id)} onChange={(on) => sel.toggle(r.id, on)} label={r.name} className="mt-0.5" />}
                  <div className="min-w-0 flex-1">{name(r)}</div>
                  {toggle(r)}
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="flex items-start gap-1.5">
                  <UserCheck className="mt-0.5 ml-1 size-4 shrink-0 text-muted-foreground" /> {whoText(r)}
                </p>
                <p>{where(r)}</p>
                <p className="flex items-start gap-1.5 font-mono text-xs text-muted-foreground">
                  <GitBranch className="ml-1 size-4 shrink-0" /> <span className="min-w-0 break-words">{r.branches.join(", ")}</span>
                </p>
              </CardContent>
              {manage && <CardFooter className="mt-auto justify-end">{menu(r)}</CardFooter>}
            </Card>
          ))}
        </CardGrid>
      )}

      {picked.length > 0 && (
        <BulkBar count={picked.length} onClear={sel.clear}>
          <Button size="sm" variant="outline" disabled={bulk.isPending} onClick={() => turn(picked.map((r) => r.id), true)}>
            <Play /> Turn on
          </Button>
          <Button size="sm" variant="outline" disabled={bulk.isPending} onClick={() => turn(picked.map((r) => r.id), false)}>
            <CirclePause /> Turn off
          </Button>
          <Button size="sm" variant="destructive" disabled={bulk.isPending} onClick={() => setRemoving(picked)}>
            <Trash2 /> Delete
          </Button>
        </BulkBar>
      )}

      <ConfirmBulk
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing?.length === 1 ? `Delete ${removing[0]!.name}?` : `Delete ${removing?.length ?? 0} rules?`}
        confirm="Delete"
        onConfirm={() => removing && bulk.mutate({ ids: removing.map((r) => r.id), action: "delete" })}
      >
        Pull requests stop waiting for it.
      </ConfirmBulk>
      {editor}
    </div>
  );
}
