// Proposals: entries corev suggests from what people do in reviews, waiting for you to approve,
// edit and approve, or dismiss. Nothing goes into memory until you approve it. Cards or a table,
// with approve and dismiss for a selection.
import { cn } from "cn";
import { Check, FileText, Inbox, Link2, Loader2, Pencil, Search, ShieldCheck, UserRound, X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useSelection } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCan } from "@/lib/can";
import { ago, api, type MemoryProposal, wsPath } from "@/lib/client";
import { entryLabel, plural, sourceOf, useMemoryMutation } from "./lib";
import { Facets, MemoryMarkdown } from "./parts";

const approvePath = (ws: string, p: MemoryProposal) => wsPath(ws, `/memory/proposals/${encodeURIComponent(p.id)}/approve`);
const dismissPath = (ws: string, p: MemoryProposal) => wsPath(ws, `/memory/proposals/${encodeURIComponent(p.id)}/dismiss`);

export function ProposalsSection({ ws, proposals, onEditApprove }: { ws: string; proposals: MemoryProposal[]; onEditApprove: (p: MemoryProposal) => void }) {
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const [dismissing, setDismissing] = useState<MemoryProposal | null>(null);
  const [query, setQuery] = useState("");
  const [sources, setSources] = useState<string[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [view, setView] = useViewMode("memory-proposals", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "proposed", dir: "asc" });
  const [confirmDismiss, setConfirmDismiss] = useState(false);

  const q = query.trim().toLowerCase();
  const shown = proposals.filter(
    (p) =>
      (!sources.length || sources.includes(p.source)) &&
      (!targets.length || targets.includes(p.tab_name)) &&
      (!q || [p.body, p.tab_name, ...p.tags, ...p.paths, ...p.languages].some((s) => s.toLowerCase().includes(q))),
  );
  const filtered = !!(q || sources.length || targets.length);
  const resetFilters = () => {
    setQuery("");
    setSources([]);
    setTargets([]);
  };
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((p) => p.id));
  const picked = shown.filter((p) => selected.has(p.id));

  const sourceOpts: FilterOption[] = [...countBy(proposals, (p) => p.source)].map(([v, n]) => {
    const m = sourceOf(v);
    return { value: v, label: m.label, icon: <m.icon />, count: n };
  });
  const targetOpts: FilterOption[] = [...countBy(proposals, (p) => p.tab_name)].sort(([a], [b]) => a.localeCompare(b)).map(([t, n]) => ({ value: t, label: t, icon: <FileText />, count: n }));

  const approveAll = () =>
    void bulk
      .run(picked, (p) => api(approvePath(ws, p), { body: {} }), { done: (n) => `Approved ${countOf(n, "proposal")}`, invalidate: [["memory"]], name: (p) => entryLabel(p.body, 30) })
      .then(clear);
  const dismissAll = () => {
    setConfirmDismiss(false);
    void bulk
      .run(picked, (p) => api(dismissPath(ws, p), { body: {} }), { done: (n) => `Dismissed ${countOf(n, "proposal")}`, invalidate: [["memory"]], name: (p) => entryLabel(p.body, 30) })
      .then(clear);
  };

  const columns: Column<MemoryProposal>[] = [
    {
      id: "proposal",
      header: "Proposal",
      sortValue: (p) => entryLabel(p.body, 200),
      className: "w-full max-w-0",
      cell: (p) => <div className="truncate font-medium">{entryLabel(p.body, 120)}</div>,
    },
    {
      id: "source",
      header: "From",
      hideBelow: "@2xl",
      sortValue: (p) => sourceOf(p.source).label,
      cell: (p) => {
        const src = sourceOf(p.source);
        return (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <src.icon className="size-3.5 shrink-0" aria-hidden /> {src.label}
          </span>
        );
      },
    },
    { id: "tab", header: "Goes to", hideBelow: "@xl", sortValue: (p) => p.tab_name, className: "text-muted-foreground", cell: (p) => p.tab_name },
    { id: "proposed", header: "Proposed", hideBelow: "@3xl", sortValue: (p) => -p.created, className: "text-muted-foreground", cell: (p) => ago(p.created) },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (p) => (
        <div onClick={(e) => e.stopPropagation()}>
          <RowActions ws={ws} p={p} onDismiss={() => setDismissing(p)} />
        </div>
      ),
    },
  ];

  return (
    <section aria-labelledby="mem-proposals" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Inbox className="size-4 text-muted-foreground" aria-hidden />
        <h2 id="mem-proposals" className="text-sm font-medium">
          Proposals
        </h2>
        <Badge variant="secondary" className="tabular-nums">
          {proposals.length}
        </Badge>
      </div>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        corev proposes entries from findings you accept or reject, repo profiles and Cori. Pull request text can't create one. Nothing goes into memory until you approve it.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-56">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search proposals" aria-label="Search proposals" />
        </InputGroup>
        <MultiSelectFilter label="From" icon={UserRound} options={sourceOpts} value={sources} onChange={setSources} />
        <MultiSelectFilter label="Goes to" icon={FileText} options={targetOpts} value={targets} onChange={setTargets} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {shown.length} of {proposals.length}
          </span>
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
          No proposals match.
          <Button variant="link" size="sm" className="h-auto px-0" onClick={resetFilters}>
            Show all
          </Button>
        </p>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable
            label="Proposals"
            rows={shown}
            columns={columns}
            rowId={(p) => p.id}
            rowLabel={(p) => entryLabel(p.body, 40)}
            selected={selected}
            onSelectedChange={setSelected}
            sort={sort}
            onSortChange={setSort}
            onRowClick={onEditApprove}
          />
        </Card>
      ) : (
        <CardGrid className="2xl:grid-cols-2">
          {sortRows(shown, columns, sort).map((p) => (
            <ProposalCard key={p.id} ws={ws} p={p} selected={selected.has(p.id)} onSelect={(v) => toggle(p.id, v)} onEdit={() => onEditApprove(p)} onDismiss={() => setDismissing(p)} />
          ))}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={clear} noun={picked.length === 1 ? "proposal selected" : "proposals selected"}>
        {can("memory.approve") && (
          <>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={bulk.pending} onClick={approveAll}>
              {bulk.pending ? <Spinner /> : <Check />} Approve
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={bulk.pending} onClick={() => setConfirmDismiss(true)}>
              <X /> Dismiss
            </Button>
          </>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmDismiss} onOpenChange={setConfirmDismiss} title={`Dismiss ${countOf(picked.length, "proposal")}?`} confirm="Dismiss" destructive={false} onConfirm={dismissAll}>
        {`${picked.length === 1 ? "It stays" : "They stay"} out of memory, and corev won't propose the same thing again. To give a reason for the audit log, dismiss them one at a time.`}
      </ConfirmBulk>
      <DismissDialog ws={ws} proposal={dismissing} onClose={() => setDismissing(null)} />
    </section>
  );
}

function useApprove(ws: string, p: MemoryProposal) {
  const m = useMemoryMutation(ws, "approve the proposal", () => api(approvePath(ws, p), { body: {} }));
  return { pending: m.isPending, run: () => m.mutate(undefined, { onSuccess: () => toast.success(`Approved and added to ${p.tab_name}`, { description: "Reviews use it from the next run." }) }) };
}

/** A table row's approve and dismiss; the row itself opens Edit and approve. */
function RowActions({ ws, p, onDismiss }: { ws: string; p: MemoryProposal; onDismiss: () => void }) {
  const approve = useApprove(ws, p);
  const label = entryLabel(p.body, 40);
  return (
    <div className="flex items-center justify-end gap-0.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" disabled={approve.pending} aria-label={`Approve “${label}”`} onClick={approve.run}>
            {approve.pending ? <Loader2 className="animate-spin" /> : <Check />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>Approve</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Dismiss “${label}”`} onClick={onDismiss}>
            <X />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Dismiss</TooltipContent>
      </Tooltip>
    </div>
  );
}

function ProposalCard({
  ws,
  p,
  selected,
  onSelect,
  onEdit,
  onDismiss,
}: {
  ws: string;
  p: MemoryProposal;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onEdit: () => void;
  onDismiss: () => void;
}) {
  const src = sourceOf(p.source);
  const From = src.icon;
  const label = entryLabel(p.body, 40);
  const approve = useApprove(ws, p);

  return (
    <Card size="sm" className={cn(selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader>
        <CardDescription className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <CardCheck checked={selected} onChange={onSelect} label={label} className="mr-1" />
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <From className="size-3.5 shrink-0" aria-hidden /> {src.label}
          </span>
          <span aria-hidden>·</span>
          <span>{ago(p.created)}</span>
          <span aria-hidden>·</span>
          <span className="inline-flex min-w-0 items-center gap-1">
            <FileText className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Goes to {p.tab_name}</span>
          </span>
        </CardDescription>
        <CardAction>
          <Badge variant="outline" className="font-normal text-muted-foreground">
            Waiting
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
          <MemoryMarkdown body={p.body} />
        </div>
        <Facets paths={p.paths} languages={p.languages} tags={p.tags} />
        {(p.evidence.text || p.evidence.links.length > 0) && (
          <div className="space-y-1 text-xs">
            <p className="text-muted-foreground">Based on</p>
            {p.evidence.text && <p className="break-words whitespace-pre-line">{p.evidence.text}</p>}
            {p.evidence.links.length > 0 && (
              <ul className="flex flex-wrap gap-x-3 gap-y-1">
                {p.evidence.links.slice(0, 20).map((l) => (
                  <li key={l} className="inline-flex min-w-0 items-center gap-1">
                    <Link2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    {/^https?:\/\//.test(l) ? (
                      <a href={l} target="_blank" rel="noreferrer noopener" className="truncate font-mono underline-offset-4 hover:underline">
                        {l}
                      </a>
                    ) : (
                      <span className="truncate font-mono">{l}</span>
                    )}
                  </li>
                ))}
                {p.evidence.links.length > 20 && <li className="text-muted-foreground">and {plural(p.evidence.links.length - 20, "more")}</li>}
              </ul>
            )}
          </div>
        )}
      </CardContent>
      <CardFooter className="mt-auto flex-wrap gap-2">
        <Button size="sm" disabled={approve.pending} aria-label={`Approve “${label}”`} onClick={approve.run}>
          {approve.pending ? <Loader2 className="animate-spin" /> : <Check />} Approve
        </Button>
        <Button size="sm" variant="outline" onClick={onEdit} aria-label={`Edit and approve “${label}”`}>
          <Pencil /> Edit and approve
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss} aria-label={`Dismiss “${label}”`}>
          <X /> Dismiss
        </Button>
      </CardFooter>
    </Card>
  );
}

function DismissDialog({ ws, proposal, onClose }: { ws: string; proposal: MemoryProposal | null; onClose: () => void }) {
  return (
    <Dialog open={!!proposal} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">{proposal && <DismissForm key={proposal.id} ws={ws} p={proposal} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function DismissForm({ ws, p, onClose }: { ws: string; p: MemoryProposal; onClose: () => void }) {
  const id = useId();
  const [reason, setReason] = useState("");
  const dismiss = useMemoryMutation(ws, "dismiss the proposal", () => api(dismissPath(ws, p), { body: reason.trim() ? { reason: reason.trim() } : {} }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    dismiss.mutate(undefined, {
      onSuccess: () => {
        toast.success("Dismissed the proposal", { description: "corev won't propose the same thing again." });
        onClose();
      },
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Dismiss this proposal?</DialogTitle>
        <DialogDescription>“{entryLabel(p.body)}” stays out of memory, and corev won't propose it again.</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor={`${id}-reason`}>Reason (optional)</FieldLabel>
        <Textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Not true for this repo" className="min-h-20" />
        <FieldDescription>Kept in the audit log.</FieldDescription>
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={dismiss.isPending}>
          {dismiss.isPending ? <Loader2 className="animate-spin" /> : <X />} Dismiss proposal
        </Button>
      </DialogFooter>
    </form>
  );
}
