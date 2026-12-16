import type { OrgAuditRow } from "@shared/orgs";
import { cn } from "cn";
import { Bot, Copy, Download, FilterX, KeyRound, Layers, LogIn, type LucideIcon, Play, Plug, Search, SearchX, Send, Server, ShieldCheck, SlidersHorizontal, User, UserCog, Users, UserX } from "lucide-react";
import { useMemo, useState } from "react";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Kv, PageHeader } from "@/components/kit";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from "@/components/ui/pagination";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { copy, personInitials, useCan, useMembers, useWs } from "./lib";

// The org's audit log (plan §6): sign-ins, members, teams, invites, tokens and settings from
// the main process, plus connectors, agents, runs, posts and guardrails from the org's own
// log. Append-only; filter by actor, kind and time; export as CSV. Rows can be picked
// only to copy them as JSON, like one entry's sheet does.

type Kind = "auth" | "people" | "token" | "connector" | "agent" | "run" | "post" | "policy" | "guardrail" | "other";
const KINDS: Kind[] = ["auth", "people", "token", "connector", "agent", "run", "post", "policy", "guardrail", "other"];

/** What an action is about, from its prefix. */
function kindOf(action: string): Kind {
  const a = action.toLowerCase();
  if (/^(auth|signin|session|vault)\./.test(a)) return "auth";
  if (/^(member|team|invite|org)\./.test(a) && a !== "org.settings") return "people";
  if (a.startsWith("token.")) return "token";
  if (/^(connector|connectors|host|hosts|github|github_app|prices)\./.test(a)) return "connector";
  if (/^(agent|agents|group|groups|skill|skills|memory)\./.test(a)) return "agent";
  if (/^(review|reviews|run|trigger|triggers)\./.test(a)) return "run";
  if (/^(post|description)\./.test(a) || a.endsWith(".posted")) return "post";
  if (/^(policy|org\.settings|capacity|tenant)/.test(a)) return "policy";
  if (/^(guardrail|guardrails|redact)/.test(a)) return "guardrail";
  return "other";
}

const kindIcon: Record<Kind, LucideIcon> = { auth: LogIn, people: UserCog, token: KeyRound, connector: Plug, agent: Bot, run: Play, post: Send, policy: SlidersHorizontal, guardrail: ShieldCheck, other: Layers };
const kindClass: Partial<Record<Kind, string>> = {
  auth: "border-transparent bg-sky-500/15 text-sky-700 dark:text-sky-400",
  guardrail: "border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-400",
  people: "border-transparent bg-violet-500/15 text-violet-700 dark:text-violet-400",
  token: "border-transparent bg-violet-500/15 text-violet-700 dark:text-violet-400",
};

function KindIcon({ kind }: { kind: Kind }) {
  const Icon = kindIcon[kind];
  return <Icon />;
}

function KindBadge({ kind }: { kind: Kind }) {
  return (
    <Badge variant="outline" className={cn("capitalize", kindClass[kind])}>
      <KindIcon kind={kind} /> {kind}
    </Badge>
  );
}

/** corev itself, a token, someone acting through a product (Slack, GitHub), or a member. */
function ActorIcon({ actor, className }: { actor: string; className?: string }) {
  if (actor.startsWith("token ")) return <KeyRound className={cn("size-4", className)} />;
  const brand = guessBrand(actor);
  if (brand) return <BrandIcon brand={brand} tone="mono" className={className} />;
  const Icon = actor === "system" || actor === "corev" || actor === "webhook" ? Server : actor === "unknown" ? UserX : User;
  return <Icon className={cn("size-4", className)} />;
}

type Range = "24h" | "7d" | "30d" | "all";
const rangeMs: Record<Range, number> = { "24h": 864e5, "7d": 7 * 864e5, "30d": 30 * 864e5, all: 0 };
const PAGE = 50;

const iso = (t: number) => new Date(t).toISOString().replace("T", " ").slice(0, 19);

/** A person (not corev, a token or a product acting for someone). */
const isPerson = (actor: string) => !actor.startsWith("token ") && !guessBrand(actor) && !["system", "corev", "webhook", "unknown"].includes(actor);

export default function AuditPage() {
  const ws = useWs();
  const allowed = useCan(ws, "audit.view");
  const people = useMembers(ws).data ?? [];
  const [q, setQ] = useState("");
  const [kindF, setKindF] = useUrlList("kind");
  const [actorF, setActorF] = useUrlList("actor");
  const clearUrl = useClearUrl();
  const [range, setRange] = useState<Range>("7d");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<OrgAuditRow | null>(null);
  const [view, setView] = useViewMode("org-audit", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "at", dir: "asc" });
  // Ranges count back from when the page opened, so the query stays put while it's open.
  const [opened] = useState(Date.now);
  const since = range === "all" ? 0 : Math.floor((opened - rangeMs[range]) / 60_000) * 60_000;
  const params = new URLSearchParams({ since: String(since), limit: "5000" });
  const log = useWsQuery<OrgAuditRow[]>(ws, `/org/audit?${params}`, { key: ["org", "audit", range], enabled: allowed !== false });

  const rows = useMemo(() => log.data ?? [], [log.data]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!kindF.length || kindF.includes(kindOf(r.action))) &&
        (!actorF.length || actorF.includes(r.actor)) &&
        (!t || [r.actor, r.action, r.target ?? "", r.ip ?? "", r.detail ? JSON.stringify(r.detail) : ""].some((x) => x.toLowerCase().includes(t))),
    );
  }, [rows, q, kindF, actorF]);

  const columns: Column<OrgAuditRow>[] = [
    {
      id: "at",
      header: "Time (UTC)",
      sortValue: (e) => -e.at,
      className: "font-mono text-xs text-muted-foreground",
      cell: (e) => (
        <>
          <span className="hidden sm:inline">{iso(e.at).slice(0, 10)} </span>
          {iso(e.at).slice(11)}
        </>
      ),
    },
    {
      id: "actor",
      header: "Actor",
      sortValue: (e) => e.actor,
      className: "max-w-32 sm:max-w-44",
      cell: (e) => (
        <span className="flex min-w-0 items-center gap-1.5">
          <ActorIcon actor={e.actor} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{e.actor}</span>
        </span>
      ),
    },
    {
      id: "action",
      header: "Action",
      sortValue: (e) => e.action,
      className: "w-full max-w-0",
      cell: (e) => (
        <>
          <div className="truncate font-mono text-xs font-medium">{e.action}</div>
          {e.target && <div className="truncate text-xs text-muted-foreground @4xl:hidden">{e.target}</div>}
        </>
      ),
    },
    { id: "target", header: "Target", hideBelow: "@4xl", sortValue: (e) => e.target, className: "max-w-56", cell: (e) => <span className="block truncate text-muted-foreground">{e.target ?? "—"}</span> },
    { id: "ip", header: "IP", hideBelow: "@3xl", sortValue: (e) => e.ip, className: "font-mono text-xs text-muted-foreground", cell: (e) => e.ip ?? "—" },
    { id: "kind", header: "Kind", hideBelow: "@xl", sortValue: (e) => kindOf(e.action), cell: (e) => <KindBadge kind={kindOf(e.action)} /> },
  ];

  const sorted = sortRows(shown, columns, sort);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  const at = Math.min(page, pages);
  const slice = sorted.slice((at - 1) * PAGE, at * PAGE);
  const { selected, setSelected, toggle, clear } = useSelection(slice.map((e) => e.id));
  const picked = slice.filter((e) => selected.has(e.id));
  // The CSV export filters by one actor at most; with several picked it exports every actor.
  const exportHref = `${wsPath(ws, "/org/audit")}?${new URLSearchParams({ since: String(since), limit: "5000", format: "csv", ...(actorF.length === 1 ? { actor: actorF[0]! } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`;
  const filtered = !!(q.trim() || kindF.length || actorF.length);
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  const resetFilters = () =>
    reset(() => {
      setQ("");
      clearUrl(["kind", "actor"]);
    });
  const asJson = (e: OrgAuditRow) => ({ ...e, at: new Date(e.at).toISOString() });

  const kindCount = countBy(rows, (r) => kindOf(r.action));
  const kindOpts: FilterOption[] = KINDS.filter((k) => kindCount.has(k)).map((k) => ({ value: k, label: k[0]!.toUpperCase() + k.slice(1), icon: <KindIcon kind={k} />, count: kindCount.get(k) }));
  const actorCount = countBy(rows, (r) => r.actor);
  const actorOpts: FilterOption[] = [...actorCount.keys()].sort().map((a) => {
    if (!isPerson(a)) return { value: a, label: a, icon: <ActorIcon actor={a} />, count: actorCount.get(a) };
    const m = people.find((p) => p.email === a || p.name === a);
    return { value: a, label: a, hint: m && m.email !== a ? m.email : undefined, avatar: { src: m?.avatar ?? undefined, initials: personInitials(m?.name ?? a, m?.email ?? a) }, count: actorCount.get(a) };
  });

  if (allowed === false) {
    return (
      <>
        <PageHeader title="Audit log" />
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldCheck />
            </EmptyMedia>
            <EmptyTitle>You need the audit.view permission</EmptyTitle>
            <EmptyDescription>Admins and Owners can read this organization's audit log.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Sign-ins, members, teams, tokens, connectors, agents, runs, posts, policies and guardrails, each with actor, IP and time."
        actions={
          <Button variant="outline" asChild>
            <a href={exportHref} download>
              <Download /> Export CSV
            </a>
          </Button>
        }
      />

      <div className="flex flex-col gap-4">
        <Alert>
          <ShieldCheck />
          <AlertDescription>Append-only: nobody can edit or delete an entry, Owners included. Each organization keeps its own log.</AlertDescription>
        </Alert>

        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search actor, action, target, IP" value={q} onChange={(e) => reset(() => setQ(e.target.value))} aria-label="Search the audit log" />
          </InputGroup>
          <MultiSelectFilter label="Kind" icon={Layers} options={kindOpts} value={kindF} onChange={(v) => reset(() => setKindF(v))} />
          <MultiSelectFilter label="Actor" icon={Users} options={actorOpts} value={actorF} onChange={(v) => reset(() => setActorF(v))} />
          <ToggleGroup type="single" size="sm" variant="outline" spacing={0} value={range} onValueChange={(v) => v && reset(() => setRange(v as Range))} aria-label="Time range">
            <ToggleGroupItem value="24h">24h</ToggleGroupItem>
            <ToggleGroupItem value="7d">7d</ToggleGroupItem>
            <ToggleGroupItem value="30d">30d</ToggleGroupItem>
            <ToggleGroupItem value="all">All</ToggleGroupItem>
          </ToggleGroup>
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
              Reset
            </Button>
          )}
          <div className="flex items-center gap-2 sm:ml-auto">
            <span className="text-xs text-muted-foreground tabular-nums">{countOf(shown.length, "entry", "entries")}</span>
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>

        {log.error ? (
          <LoadError what="the audit log" error={log.error} onRetry={() => void log.refetch()} />
        ) : log.isPending ? (
          <RowsSkeleton rows={6} />
        ) : slice.length === 0 ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchX />
                </EmptyMedia>
                <EmptyTitle>No entries</EmptyTitle>
                <EmptyDescription>Try a longer time range or clear the filters.</EmptyDescription>
              </EmptyHeader>
              {filtered && (
                <EmptyContent>
                  <Button variant="outline" size="sm" onClick={resetFilters}>
                    <FilterX /> Clear filters
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          </Card>
        ) : view === "table" ? (
          <Card className="gap-0 py-0">
            <DataTable
              label="Audit log"
              rows={slice}
              columns={columns}
              rowId={(e) => e.id}
              rowLabel={(e) => `${e.actor} ${e.action} ${e.target ?? ""}`.trim()}
              selected={selected}
              onSelectedChange={setSelected}
              sort={sort}
              onSortChange={setSort}
              onRowClick={setOpen}
            />
          </Card>
        ) : (
          <CardGrid>
            {slice.map((e) => (
              <Card key={e.id} size="sm" className={cn("relative min-w-0 transition-colors hover:border-primary/40", selected.has(e.id) && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2">
                    <CardCheck checked={selected.has(e.id)} onChange={(v) => toggle(e.id, v)} label={`${e.actor} ${e.action}`} className="z-10" />
                    <button
                      type="button"
                      onClick={() => setOpen(e)}
                      className="min-w-0 truncate text-left font-mono text-sm after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                    >
                      {e.action}
                    </button>
                  </CardTitle>
                  <CardDescription className="font-mono text-xs">{iso(e.at)} UTC</CardDescription>
                  <CardAction>
                    <KindBadge kind={kindOf(e.action)} />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-1 text-sm">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <ActorIcon actor={e.actor} className="shrink-0 text-muted-foreground" />
                    <span className="truncate">{e.actor}</span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {e.target ?? "No target"}
                    {e.ip ? ` · ${e.ip}` : ""}
                  </span>
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        )}

        {pages > 1 && (
          <Pagination>
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  href="#"
                  aria-disabled={at === 1}
                  className={cn(at === 1 && "pointer-events-none opacity-50")}
                  onClick={(e) => {
                    e.preventDefault();
                    setPage(Math.max(1, at - 1));
                  }}
                />
              </PaginationItem>
              <PaginationItem>
                <span className="px-3 text-sm text-muted-foreground tabular-nums">
                  {at} of {pages}
                </span>
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  href="#"
                  aria-disabled={at === pages}
                  className={cn(at === pages && "pointer-events-none opacity-50")}
                  onClick={(e) => {
                    e.preventDefault();
                    setPage(Math.min(pages, at + 1));
                  }}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        )}
      </div>

      <BulkBar count={picked.length} onClear={clear}>
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-full"
          onClick={() => {
            copy(JSON.stringify(picked.map(asJson), null, 2), picked.length === 1 ? "Entry" : `${picked.length} entries`);
            clear();
          }}
        >
          <Copy /> Copy as JSON
        </Button>
      </BulkBar>

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
          {open && (
            <>
              <SheetHeader className="border-b">
                <SheetTitle className="font-mono text-base">{open.action}</SheetTitle>
                <SheetDescription>{iso(open.at)} UTC</SheetDescription>
              </SheetHeader>
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
                <div className="flex flex-col gap-2">
                  <Kv k="Actor">
                    <span className="inline-flex items-center gap-1.5">
                      <ActorIcon actor={open.actor} className="text-muted-foreground" /> {open.actor}
                    </span>
                  </Kv>
                  <Kv k="Target">{open.target ?? "—"}</Kv>
                  <Kv k="IP">{open.ip ?? "—"}</Kv>
                  <Kv k="Kind">
                    <KindBadge kind={kindOf(open.action)} />
                  </Kv>
                  <Kv k="Logged by">{open.source === "org" ? "the server (sign-in, people, settings)" : "the organization's engine"}</Kv>
                </div>
                <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed">{JSON.stringify({ ...open, at: new Date(open.at).toISOString() }, null, 2)}</pre>
              </div>
              <SheetFooter className="border-t">
                <Button variant="outline" onClick={() => copy(JSON.stringify({ ...open, at: new Date(open.at).toISOString() }, null, 2), "Entry")}>
                  <Copy /> Copy as JSON
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
