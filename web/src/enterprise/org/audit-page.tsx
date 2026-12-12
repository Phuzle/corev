import type { OrgAuditRow } from "@shared/orgs";
import { cn } from "cn";
import { Bot, Copy, Download, KeyRound, Layers, LogIn, type LucideIcon, Play, Plug, Search, SearchX, Send, Server, ShieldCheck, SlidersHorizontal, User, UserCog, Users, UserX } from "lucide-react";
import { useMemo, useState } from "react";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Kv, PageHeader } from "@/components/kit";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from "@/components/ui/pagination";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { copy, useCan, useWs } from "./lib";

// The org's audit log (plan §6): sign-ins, members, teams, invites, tokens and settings from
// the main process, plus connectors, agents, runs, posts and guardrails from the org's own
// log. Append-only; filter by actor, kind and time; export as CSV.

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

export default function AuditPage() {
  const ws = useWs();
  const allowed = useCan(ws, "audit.view");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | Kind>("all");
  const [actor, setActor] = useState("all");
  const [range, setRange] = useState<Range>("7d");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<OrgAuditRow | null>(null);
  // Ranges count back from when the page opened, so the query stays put while it's open.
  const [opened] = useState(Date.now);
  const since = range === "all" ? 0 : Math.floor((opened - rangeMs[range]) / 60_000) * 60_000;
  const params = new URLSearchParams({ since: String(since), limit: "5000" });
  const log = useWsQuery<OrgAuditRow[]>(ws, `/org/audit?${params}`, { key: ["org", "audit", range], enabled: allowed !== false });

  const rows = useMemo(() => log.data ?? [], [log.data]);
  const actors = useMemo(() => [...new Set(rows.map((r) => r.actor))].sort(), [rows]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (kind === "all" || kindOf(r.action) === kind) &&
        (actor === "all" || r.actor === actor) &&
        (!s || [r.actor, r.action, r.target ?? "", r.ip ?? "", r.detail ? JSON.stringify(r.detail) : ""].some((x) => x.toLowerCase().includes(s))),
    );
  }, [rows, q, kind, actor]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const at = Math.min(page, pages);
  const slice = shown.slice((at - 1) * PAGE, at * PAGE);
  const exportHref = `${wsPath(ws, "/org/audit")}?${new URLSearchParams({ since: String(since), limit: "5000", format: "csv", ...(actor !== "all" ? { actor } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`;
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };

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

        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <InputGroup className="lg:max-w-72">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search actor, action, target, IP" value={q} onChange={(e) => reset(() => setQ(e.target.value))} aria-label="Search the audit log" />
          </InputGroup>
          <div className="flex flex-wrap gap-2">
            <Select value={kind} onValueChange={(v) => reset(() => setKind(v as "all" | Kind))}>
              <SelectTrigger className="min-w-36 flex-1 sm:w-36 sm:flex-none" aria-label="Filter by kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">
                  <Layers /> All kinds
                </SelectItem>
                {KINDS.map((k) => (
                  <SelectItem key={k} value={k} className="capitalize">
                    <KindIcon kind={k} /> {k}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={actor} onValueChange={(v) => reset(() => setActor(v))}>
              <SelectTrigger className="min-w-36 flex-1 sm:w-44 sm:flex-none" aria-label="Filter by actor">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">
                  <Users /> All actors
                </SelectItem>
                {actors.map((a) => (
                  <SelectItem key={a} value={a}>
                    <ActorIcon actor={a} /> {a}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ToggleGroup type="single" variant="outline" spacing={0} value={range} onValueChange={(v) => v && reset(() => setRange(v as Range))} aria-label="Time range">
              <ToggleGroupItem value="24h">24h</ToggleGroupItem>
              <ToggleGroupItem value="7d">7d</ToggleGroupItem>
              <ToggleGroupItem value="30d">30d</ToggleGroupItem>
              <ToggleGroupItem value="all">All</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <span className="text-sm text-muted-foreground lg:ml-auto">{shown.length.toLocaleString()} entries</span>
        </div>

        {log.error ? (
          <LoadError what="the audit log" error={log.error} onRetry={() => void log.refetch()} />
        ) : log.isPending ? (
          <RowsSkeleton rows={6} />
        ) : (
          <Card className="min-w-0 py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Time (UTC)</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead className="hidden lg:table-cell">Target</TableHead>
                  <TableHead className="hidden md:table-cell">IP</TableHead>
                  <TableHead className="pr-4">Kind</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {slice.map((e) => (
                  <TableRow
                    key={e.id}
                    tabIndex={0}
                    className="cursor-pointer focus-visible:bg-muted focus-visible:outline-none"
                    onClick={() => setOpen(e)}
                    onKeyDown={(ev) => {
                      if (ev.key !== "Enter" && ev.key !== " ") return;
                      ev.preventDefault();
                      setOpen(e);
                    }}
                    aria-label={`${e.actor} ${e.action} ${e.target ?? ""}`}
                  >
                    <TableCell className="pl-4 font-mono text-xs text-muted-foreground">
                      <span className="hidden sm:inline">{iso(e.at).slice(0, 10)} </span>
                      {iso(e.at).slice(11)}
                    </TableCell>
                    <TableCell className="max-w-32 sm:max-w-44">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <ActorIcon actor={e.actor} className="shrink-0 text-muted-foreground" />
                        <span className="truncate">{e.actor}</span>
                      </span>
                    </TableCell>
                    <TableCell className="max-w-44 sm:max-w-72">
                      <div className="truncate font-mono text-xs font-medium">{e.action}</div>
                      {e.target && <div className="truncate text-xs text-muted-foreground lg:hidden">{e.target}</div>}
                    </TableCell>
                    <TableCell className="hidden max-w-56 lg:table-cell">
                      <span className="block truncate text-muted-foreground">{e.target ?? "—"}</span>
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">{e.ip ?? "—"}</TableCell>
                    <TableCell className="pr-4">
                      <KindBadge kind={kindOf(e.action)} />
                    </TableCell>
                  </TableRow>
                ))}
                {slice.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6}>
                      <Empty className="py-10">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <SearchX />
                          </EmptyMedia>
                          <EmptyTitle>No entries</EmptyTitle>
                          <EmptyDescription>Try a longer time range or clear the filters.</EmptyDescription>
                        </EmptyHeader>
                      </Empty>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Card>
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
