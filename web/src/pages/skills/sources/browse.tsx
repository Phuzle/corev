// Marketplace → Browse: the skills every allowed source offered at its last fetch. Installing opens
// the install review. Phuzle's own marketplace isn't there yet, so only the workspace's sources show.
import type { SourceOffers, UpdateView } from "@shared/skill-sources";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { Check, CircleArrowUp, CircleDashed, Download, FileText, FilterX, Folder, type LucideIcon, Plus, RefreshCw, Scale, Search, Server, Store, User } from "lucide-react";
import { useState } from "react";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Monogram } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import type { SourceRow } from "./sources-view";
import { initials, SourceChip, SourceMark } from "./marks";
import { InstallReviewDialog, type ReviewRequest } from "./review";

type InstallState = "installed" | "update" | "not";
const installMeta: Record<InstallState, { label: string; icon: LucideIcon }> = {
  installed: { label: "Installed", icon: Check },
  update: { label: "Update available", icon: CircleArrowUp },
  not: { label: "Not installed", icon: CircleDashed },
};
const installedClass = "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";

interface Row {
  key: string;
  offer: SourceOffers["offers"][number];
  source: SourceRow;
  update: UpdateView | undefined;
}
const stateOf = (r: Row): InstallState => (r.offer.installed === "no" ? "not" : r.update ? "update" : "installed");
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} kB`);

// No checkboxes or bulk actions: installing goes through a per-skill install review.
export function Browse({
  ws,
  offers,
  sources,
  updates,
  loading,
  error,
  canManage,
  onSources,
}: {
  ws: string;
  offers: SourceOffers[];
  sources: SourceRow[];
  updates: UpdateView[];
  loading: boolean;
  error: Error | null;
  canManage: boolean;
  onSources: () => void;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [states, setStates] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [licences, setLicences] = useState<string[]>([]);
  const [view, setView] = useViewMode("skill-market", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [installing, setInstalling] = useState<ReviewRequest | null>(null);

  const byId = new Map(sources.map((s) => [s.id, s]));
  const upd = new Map(updates.map((u) => [u.ref, u]));
  const available: Row[] = offers.flatMap((o) => {
    const source = byId.get(o.source_id);
    return source ? o.offers.map((offer) => ({ key: offer.ref, offer, source, update: upd.get(offer.ref) })) : [];
  });

  const q = query.trim().toLowerCase();
  const rows = available.filter(
    (r) =>
      (!states.length || states.includes(stateOf(r))) &&
      (!picked.length || picked.includes(r.source.id)) &&
      (!licences.length || licences.includes(r.offer.licence ?? "")) &&
      (!q || r.offer.ref.toLowerCase().includes(q) || r.offer.description.toLowerCase().includes(q) || (r.offer.author ?? "").toLowerCase().includes(q) || (r.offer.publisher ?? "").includes(q)),
  );
  const filtered = !!(q || states.length || picked.length || licences.length);
  const clear = () => {
    setQuery("");
    setStates([]);
    setPicked([]);
    setLicences([]);
  };

  const sourceN = countBy(available, (r) => r.source.id);
  const sourceOpts: FilterOption[] = sources.filter((s) => sourceN.has(s.id)).map((s) => ({ value: s.id, label: s.name, icon: <SourceMark source={s} />, count: sourceN.get(s.id) ?? 0 }));
  const licenceN = countBy(available, (r) => r.offer.licence ?? "");
  const licenceOpts: FilterOption[] = [...licenceN].sort(([a], [b]) => (a || "~").localeCompare(b || "~")).map(([l, n]) => ({ value: l, label: l || "No licence stated", icon: <Scale />, count: n }));
  const stateN = countBy(available, stateOf);
  const stateOpts: FilterOption[] = (Object.keys(installMeta) as InstallState[]).map((k) => {
    const M = installMeta[k].icon;
    return { value: k, label: installMeta[k].label, icon: <M />, count: stateN.get(k) ?? 0 };
  });

  const install = (r: Row) => setInstalling({ kind: "source", sourceId: r.source.id, source: r.source, names: [r.offer.name] });
  const review = (r: Row) => void navigate({ to: "/w/$ws/skills/$name/update", params: { ws, name: r.offer.ref } });

  const statusCell = (r: Row) => {
    const st = stateOf(r);
    if (st === "not")
      return canManage ? (
        <Button size="xs" variant="outline" onClick={() => install(r)}>
          <Download /> Install
        </Button>
      ) : (
        <Badge variant="outline">Not installed</Badge>
      );
    if (st === "update")
      return (
        <Button size="xs" onClick={() => review(r)}>
          <CircleArrowUp /> Update
        </Button>
      );
    return (
      <Badge className={cn("gap-1", installedClass)}>
        <Check /> Installed
      </Badge>
    );
  };

  const columns: Column<Row>[] = [
    {
      id: "name",
      header: "Skill",
      sortValue: (r) => r.offer.ref,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <Monogram text={initials(r.offer.name)} />
          <div className="min-w-0">
            <div className="truncate font-mono text-sm font-medium">{r.offer.ref}</div>
            <div className="truncate text-xs text-muted-foreground">{r.offer.description}</div>
          </div>
        </div>
      ),
    },
    {
      id: "author",
      header: "Author",
      hideBelow: "@3xl",
      sortValue: (r) => r.offer.author,
      cell: (r) => (
        <div>
          {r.offer.author ?? <span className="text-muted-foreground">Not stated</span>}
          {r.offer.publisher && <div className="text-xs text-muted-foreground">Publisher: {r.offer.publisher}</div>}
        </div>
      ),
    },
    { id: "source", header: "Source", hideBelow: "@5xl", sortValue: (r) => r.source.name, cell: (r) => <SourceChip name={r.source.name} kind={r.source.type} url={r.source.url} className="max-w-44" /> },
    { id: "licence", header: "Licence", hideBelow: "@4xl", sortValue: (r) => r.offer.licence, className: "text-muted-foreground", cell: (r) => r.offer.licence ?? "—" },
    { id: "files", header: "Files", hideBelow: "@2xl", align: "right", sortValue: (r) => r.offer.files.length, className: "text-muted-foreground tabular-nums", cell: (r) => r.offer.files.length },
    { id: "status", header: "Status", align: "right", sortValue: (r) => ["update", "installed", "not"].indexOf(stateOf(r)), cell: (r) => <div onClick={(e) => e.stopPropagation()}>{statusCell(r)}</div> },
  ];

  const unchecked = sources.filter((s) => s.allowed && s.skills === 0 && s.status.state !== "ok");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search skills from your sources" type="search" />
        </InputGroup>
        <MultiSelectFilter label="Source" icon={Server} options={sourceOpts} value={picked} onChange={setPicked} />
        <MultiSelectFilter label="Licence" icon={Scale} options={licenceOpts} value={licences} onChange={setLicences} />
        <MultiSelectFilter label="Status" icon={Check} options={stateOpts} value={states} onChange={setStates} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={clear}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          {!loading && (
            <span className="text-xs text-muted-foreground tabular-nums" role="status">
              {rows.length} of {available.length}
            </span>
          )}
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Store className="mt-px size-3.5 shrink-0" />
        Skills from your sources, as of each one's last check. Phuzle's own marketplace isn't open yet.
      </p>

      {error && (
        <Alert variant="destructive">
          <AlertTitle>Couldn't load skills from your sources</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      )}
      {loading ? (
        <CardGrid>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-44 rounded-xl" />
          ))}
        </CardGrid>
      ) : error ? null : available.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Store />
            </EmptyMedia>
            <EmptyTitle>Nothing to browse yet</EmptyTitle>
            <EmptyDescription>
              {sources.length === 0
                ? "Add a git repo or a private server under Sources, and its skills show here."
                : unchecked.length
                  ? "Your sources haven't been checked yet, or couldn't be reached. Check them under Sources."
                  : "Your sources don't offer any skills that this workspace may use."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" variant={sources.length ? "outline" : "default"} onClick={onSources}>
              {sources.length ? <RefreshCw /> : <Plus />} {sources.length ? "Go to Sources" : "Add a source"}
            </Button>
          </EmptyContent>
        </Empty>
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No skills match</EmptyTitle>
            <EmptyDescription>Try another search, or clear the filters.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" size="sm" onClick={clear}>
              <FilterX /> Clear filters
            </Button>
          </EmptyContent>
        </Empty>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Skills from your sources" rows={rows} columns={columns} rowId={(r) => r.key} rowLabel={(r) => r.offer.ref} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(rows, columns, sort).map((r) => (
            <SkillCard key={r.key} r={r} canManage={canManage} onInstall={() => install(r)} onUpdate={() => review(r)} />
          ))}
        </CardGrid>
      )}

      <InstallReviewDialog ws={ws} request={installing} onOpenChange={(o) => !o && setInstalling(null)} />
    </div>
  );
}

function SkillCard({ r, canManage, onInstall, onUpdate }: { r: Row; canManage: boolean; onInstall: () => void; onUpdate: () => void }) {
  const st = stateOf(r);
  const o = r.offer;
  const bytes = o.files.reduce((n, f) => n + f.bytes, 0);
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <Monogram text={initials(o.name)} />
          <span className="min-w-0 truncate font-mono">{o.ref}</span>
        </CardTitle>
        {o.version != null && (
          <CardAction>
            <Badge variant="outline" className="font-mono">
              v{o.version}
            </Badge>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2.5">
        <p className="line-clamp-2 text-muted-foreground">{o.description}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1 font-medium text-foreground">
            <User className="size-3.5 text-muted-foreground" /> {o.author ?? "Author not stated"}
          </span>
          {o.publisher && (
            <span className="flex items-center gap-1" title="As the source's index names it. corev hasn't verified it.">
              <Folder className="size-3.5" /> Publisher: {o.publisher}
            </span>
          )}
          <span className={cn("flex items-center gap-1", !o.licence && "text-amber-700 dark:text-amber-400")}>
            <Scale className="size-3.5" /> {o.licence || "No licence stated"}
          </span>
          <span className="flex items-center gap-1">
            <FileText className="size-3.5" /> {o.files.length} {o.files.length === 1 ? "file" : "files"} · {kb(bytes)}
          </span>
        </div>
        <div className="mt-auto">
          <SourceChip name={r.source.name} kind={r.source.type} url={r.source.url} />
        </div>
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        {st === "not" && canManage && (
          <Button size="sm" variant="outline" onClick={onInstall}>
            <Download /> Install
          </Button>
        )}
        {st !== "not" && (
          <Badge className={cn("gap-1", installedClass)}>
            <Check /> Installed
          </Badge>
        )}
        {st === "update" && (
          <Button size="sm" onClick={onUpdate}>
            <CircleArrowUp /> Review update
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
