import { cn } from "cn";
import { Bot, Copy, Download, FilterX, Globe, KeyRound, Layers, LogIn, type LucideIcon, Play, Plug, Search, SearchX, Send, Server, ShieldCheck, SlidersHorizontal, SquareTerminal, User, UserCog, Users, UserX } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from "@/components/ui/pagination";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type AuditEntry, auditLog, members, PAGE_SIZE, TOTAL_ENTRIES, userAgents } from "../../data";
import { Kv, PageHeader } from "../../kit";
import { useNav } from "../../lib/nav";

type Kind = AuditEntry["kind"];
const kinds: Kind[] = ["auth", "role", "connector", "agent", "run", "post", "policy", "token", "guardrail"];
const kindClass: Partial<Record<Kind, string>> = {
  auth: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  guardrail: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  role: "bg-violet-500/15 text-violet-700 dark:text-violet-400",
  token: "bg-violet-500/15 text-violet-700 dark:text-violet-400",
};

const kindIcon: Record<Kind, LucideIcon> = {
  auth: LogIn,
  role: UserCog,
  connector: Plug,
  agent: Bot,
  run: Play,
  post: Send,
  policy: SlidersHorizontal,
  token: KeyRound,
  guardrail: ShieldCheck,
};

function KindIcon({ kind }: { kind: Kind }) {
  const Icon = kindIcon[kind];
  return <Icon />;
}

function KindBadge({ kind }: { kind: Kind }) {
  return (
    <Badge variant="outline" className={cn("capitalize", kindClass[kind] && "border-transparent", kindClass[kind])}>
      <KindIcon kind={kind} /> {kind}
    </Badge>
  );
}

/** corev itself, an anonymous caller, someone acting through Slack, or a member. */
function ActorIcon({ actor, className }: { actor: string; className?: string }) {
  const brand = guessBrand(actor);
  if (brand) return <BrandIcon brand={brand} tone="mono" className={className} />;
  const Icon = actor === "corev" ? Server : actor === "unknown" ? UserX : User;
  return <Icon className={cn("size-4", className)} />;
}

/** The product a target names (OpenAI, GitHub, Ollama…), if any. Mono, since it sits in table rows. */
function TargetMark({ target, className }: { target: string; className?: string }) {
  const brand = guessBrand(target);
  return brand ? <BrandIcon brand={brand} tone="mono" className={cn("shrink-0 text-muted-foreground", className)} /> : null;
}

/** Browsers have no mark of their own here, so the OS mark stands in; curl and the worker get lucide icons. */
function ClientIcon({ ua }: { ua: string }) {
  const Fallback = /curl/i.test(ua) ? SquareTerminal : /worker/i.test(ua) ? Server : Globe;
  return <BrandIcon brand={guessBrand(ua)} tone="mono" fallback={Fallback} className="text-muted-foreground" />;
}

type Range = "24h" | "7d" | "30d";
const NOW = Date.parse("2026-12-10T14:05:00Z");
const rangeMs: Record<Range, number> = { "24h": 864e5, "7d": 7 * 864e5, "30d": 30 * 864e5 };
const toMs = (at: string) => Date.parse(at.replace(" ", "T") + "Z");

function toJson(e: AuditEntry, i: number) {
  return JSON.stringify(
    {
      id: `evt_${(0x7f3a10 + i * 977).toString(16)}`,
      org: "acme",
      at: e.at.replace(" ", "T") + "Z",
      kind: e.kind,
      actor: e.actor === "corev" ? { type: "system", name: "corev" } : e.actor === "unknown" ? { type: "anonymous" } : { type: "member", name: e.actor },
      action: e.action,
      target: e.target,
      ip: e.ip === "—" ? null : e.ip,
      userAgent: userAgents[e.ip] ?? null,
    },
    null,
    2,
  );
}

type Row = { e: AuditEntry; i: number };

export default function Screen() {
  const { go, screen, params } = useNav();
  const [q, setQ] = useState("");
  const kindF = listParam(params, "kind");
  const actorF = listParam(params, "actor");
  const [range, setRange] = useState<Range>("7d");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useViewMode("org-audit", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "at", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const set = (k: string, v: string) => {
    setPage(1);
    go(screen, { ...params, [k]: v });
  };

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return auditLog
      .map((e, i) => ({ e, i }))
      .filter(
        ({ e }) =>
          (!kindF.length || kindF.includes(e.kind)) &&
          (!actorF.length || actorF.includes(e.actor)) &&
          NOW - toMs(e.at) <= rangeMs[range] &&
          (!s || [e.actor, e.action, e.target, e.ip].some((x) => x.toLowerCase().includes(s))),
      );
  }, [q, kindF, actorF, range]);

  const filtered = !!(q || kindF.length || actorF.length);
  const total = filtered ? rows.length : range === "24h" ? rows.length : range === "7d" ? 412 : TOTAL_ENTRIES;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const entry = open === null ? null : auditLog[open];
  const picked = rows.filter((r) => selected.has(String(r.i)));
  const clear = () => setSelected(new Set());
  const toggle = (id: string, on: boolean) => setSelected((x) => (on ? new Set(x).add(id) : new Set([...x].filter((y) => y !== id))));
  const resetFilters = () => {
    setQ("");
    setPage(1);
    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => k !== "kind" && k !== "actor")));
  };

  const kindCount = countBy(auditLog, (e) => e.kind);
  const kindOpts: FilterOption[] = kinds.map((k) => ({ value: k, label: k[0]!.toUpperCase() + k.slice(1), icon: <KindIcon kind={k} />, count: kindCount.get(k) ?? 0 }));
  const actorCount = countBy(auditLog, (e) => e.actor);
  const actorOpts: FilterOption[] = [...actorCount].map(([a, n]) => {
    const m = members.find((x) => x.name === a);
    return m ? { value: a, label: a, hint: m.email, avatar: { initials: m.initials }, count: n } : { value: a, label: a, icon: <ActorIcon actor={a} />, count: n };
  });

  const exportLog = () => {
    setExporting(true);
    setTimeout(() => {
      setExporting(false);
      toast.success(`Exported audit-acme-${range}.jsonl`, { description: `${total.toLocaleString()} entries · one JSON object per line` });
    }, 800);
  };

  const columns: Column<Row>[] = [
    {
      id: "at",
      header: "Time (UTC)",
      sortValue: ({ e }) => -toMs(e.at),
      className: "font-mono text-xs text-muted-foreground",
      cell: ({ e }) => (
        <>
          <span className="hidden sm:inline">{e.at.slice(0, 10)} </span>
          {e.at.slice(11)}
        </>
      ),
    },
    {
      id: "actor",
      header: "Actor",
      sortValue: ({ e }) => e.actor,
      className: "max-w-32 sm:max-w-44",
      cell: ({ e }) => (
        <span className="flex min-w-0 items-center gap-1.5">
          <ActorIcon actor={e.actor} className="shrink-0 text-muted-foreground" />
          <span className="truncate">{e.actor}</span>
        </span>
      ),
    },
    {
      id: "action",
      header: "Action",
      sortValue: ({ e }) => e.action,
      className: "w-full max-w-0",
      cell: ({ e }) => (
        <>
          <div className="truncate font-medium">{e.action}</div>
          <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground @4xl:hidden">
            <TargetMark target={e.target} className="size-3.5" />
            <span className="truncate">{e.target}</span>
          </div>
        </>
      ),
    },
    {
      id: "target",
      header: "Target",
      hideBelow: "@4xl",
      sortValue: ({ e }) => e.target,
      className: "max-w-80",
      cell: ({ e }) => (
        <span className="flex min-w-0 items-center gap-1.5">
          <TargetMark target={e.target} />
          <span className="truncate text-muted-foreground">{e.target}</span>
        </span>
      ),
    },
    { id: "ip", header: "IP", hideBelow: "@3xl", sortValue: ({ e }) => e.ip, className: "font-mono text-xs text-muted-foreground", cell: ({ e }) => e.ip },
    { id: "kind", header: "Kind", hideBelow: "@xl", sortValue: ({ e }) => e.kind, cell: ({ e }) => <KindBadge kind={e.kind} /> },
  ];

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Sign-ins, roles, connectors, agents, runs, posts, policies, tokens and guardrails, each with actor, IP and time."
        actions={
          <Button variant="outline" onClick={exportLog} disabled={exporting}>
            {exporting ? <Spinner /> : <Download />} Export
          </Button>
        }
      />

      <div className="flex flex-col gap-4">
        <Alert>
          <ShieldCheck />
          <AlertDescription>
            Append-only: nobody can edit or delete an entry, Owners included. Each org keeps its own log. Guardrail actions are logged here too, like "3 secrets redacted" or "post blocked by policy".
          </AlertDescription>
        </Alert>

        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              placeholder="Search actor, action, target, IP"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              aria-label="Search the audit log"
            />
          </InputGroup>
          <MultiSelectFilter label="Kind" icon={Layers} options={kindOpts} value={kindF} onChange={(v) => set("kind", joinParam(v))} />
          <MultiSelectFilter label="Actor" icon={Users} options={actorOpts} value={actorF} onChange={(v) => set("actor", joinParam(v))} />
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            spacing={0}
            value={range}
            onValueChange={(v) => {
              if (!v) return;
              setRange(v as Range);
              setPage(1);
            }}
            aria-label="Time range"
          >
            <ToggleGroupItem value="24h">24h</ToggleGroupItem>
            <ToggleGroupItem value="7d">7d</ToggleGroupItem>
            <ToggleGroupItem value="30d">30d</ToggleGroupItem>
          </ToggleGroup>
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
              Reset
            </Button>
          )}
          <div className="flex items-center gap-2 sm:ml-auto">
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>

        {rows.length === 0 ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchX />
                </EmptyMedia>
                <EmptyTitle>No entries match</EmptyTitle>
                <EmptyDescription>Widen the range or clear a filter.</EmptyDescription>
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
              rows={rows}
              columns={columns}
              rowId={(r) => String(r.i)}
              rowLabel={({ e }) => `${e.actor} ${e.action} ${e.target}`}
              selected={selected}
              onSelectedChange={setSelected}
              sort={sort}
              onSortChange={setSort}
              onRowClick={(r) => setOpen(r.i)}
            />
          </Card>
        ) : (
          <CardGrid>
            {sortRows(rows, columns, sort).map(({ e, i }) => (
              <Card key={i} size="sm" className={cn("relative min-w-0 transition-colors hover:border-primary/40", selected.has(String(i)) && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2">
                    <CardCheck checked={selected.has(String(i))} onChange={(v) => toggle(String(i), v)} label={`${e.actor} ${e.action}`} className="z-10" />
                    <button
                      type="button"
                      onClick={() => setOpen(i)}
                      className="min-w-0 truncate text-left after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                    >
                      {e.action}
                    </button>
                  </CardTitle>
                  <CardDescription className="font-mono text-xs">{e.at} UTC</CardDescription>
                  <CardAction>
                    <KindBadge kind={e.kind} />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-1 text-sm">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <ActorIcon actor={e.actor} className="shrink-0 text-muted-foreground" />
                    <span className="truncate">{e.actor}</span>
                  </span>
                  <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                    <TargetMark target={e.target} className="size-3.5" />
                    <span className="truncate">
                      {e.target} · {e.ip}
                    </span>
                  </span>
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        )}

        <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {rows.length === 0 ? "0 entries" : `${((page - 1) * PAGE_SIZE + 1).toLocaleString()}–${Math.min(page * PAGE_SIZE, total).toLocaleString()} of ${total.toLocaleString()}`}
          </p>
          {pages > 1 && (
            <Pagination className="mx-0 w-auto">
              <PaginationContent>
                <PaginationItem>
                  <PaginationPrevious href="#" onClick={(ev) => {
                      ev.preventDefault();
                      setPage((p) => Math.max(1, p - 1));
                    }} aria-disabled={page === 1} className={cn(page === 1 && "pointer-events-none opacity-50")} />
                </PaginationItem>
                {[1, 2, 3].filter((n) => n <= pages).map((n) => (
                  <PaginationItem key={n}>
                    <PaginationLink href="#" isActive={page === n} onClick={(ev) => {
                        ev.preventDefault();
                        setPage(n);
                      }}>
                      {n}
                    </PaginationLink>
                  </PaginationItem>
                ))}
                {pages > 4 && (
                  <PaginationItem className="hidden sm:block">
                    <PaginationEllipsis />
                  </PaginationItem>
                )}
                {pages > 3 && (
                  <PaginationItem>
                    <PaginationLink href="#" isActive={page === pages} onClick={(ev) => {
                        ev.preventDefault();
                        setPage(pages);
                      }}>
                      {pages}
                    </PaginationLink>
                  </PaginationItem>
                )}
                <PaginationItem>
                  <PaginationNext href="#" onClick={(ev) => {
                      ev.preventDefault();
                      setPage((p) => Math.min(pages, p + 1));
                    }} aria-disabled={page === pages} className={cn(page === pages && "pointer-events-none opacity-50")} />
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          )}
        </div>
      </div>

      <BulkBar count={picked.length} onClear={clear}>
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-full"
          onClick={() => {
            void navigator.clipboard?.writeText(`[${picked.map(({ e, i }) => toJson(e, i)).join(",\n")}]`).catch(() => undefined);
            toast.info(picked.length === 1 ? "Entry copied as JSON" : `${picked.length} entries copied as JSON`);
            clear();
          }}
        >
          <Copy /> Copy as JSON
        </Button>
      </BulkBar>

      <Sheet open={entry !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          {entry && open !== null && (
            <>
              <SheetHeader className="border-b">
                <SheetTitle className="flex items-center gap-2 pr-8">
                  <ActorIcon actor={entry.actor} className="shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    {entry.actor} · {entry.action}
                  </span>
                </SheetTitle>
                <SheetDescription className="font-mono text-xs">{entry.at} UTC</SheetDescription>
              </SheetHeader>
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
                <div className="divide-y">
                  <Kv k="Kind">
                    <KindBadge kind={entry.kind} />
                  </Kv>
                  <Kv k="Target">
                    <span className="inline-flex max-w-full items-center gap-1.5">
                      <TargetMark target={entry.target} />
                      <span className="truncate">{entry.target}</span>
                    </span>
                  </Kv>
                  <Kv k="IP">
                    <span className="font-mono text-xs">{entry.ip}</span>
                  </Kv>
                  <Kv k="Client">
                    {userAgents[entry.ip] ? (
                      <span className="inline-flex items-center gap-1.5">
                        <ClientIcon ua={userAgents[entry.ip]} /> {userAgents[entry.ip]}
                      </span>
                    ) : (
                      "—"
                    )}
                  </Kv>
                </div>
                <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed">{toJson(entry, open)}</pre>
              </div>
              <SheetFooter className="flex-row justify-end border-t">
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(toJson(entry, open)).catch(() => undefined);
                    toast.info("Entry copied as JSON");
                  }}
                >
                  <Copy /> Copy JSON
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
