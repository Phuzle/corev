import { cn } from "cn";
import { Bot, Copy, Download, Globe, KeyRound, Layers, LogIn, type LucideIcon, Play, Plug, Search, SearchX, Send, Server, ShieldCheck, SlidersHorizontal, SquareTerminal, User, UserCog, Users, UserX } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from "@/components/ui/pagination";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type AuditEntry, auditLog, PAGE_SIZE, TOTAL_ENTRIES, userAgents } from "../../data";
import { Kv, PageHeader } from "../../kit";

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

export default function Screen() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | Kind>("all");
  const [actor, setActor] = useState("all");
  const [range, setRange] = useState<Range>("7d");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  const actors = useMemo(() => [...new Set(auditLog.map((e) => e.actor))], []);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return auditLog
      .map((e, i) => ({ e, i }))
      .filter(
        ({ e }) =>
          (kind === "all" || e.kind === kind) &&
          (actor === "all" || e.actor === actor) &&
          NOW - toMs(e.at) <= rangeMs[range] &&
          (!s || [e.actor, e.action, e.target, e.ip].some((x) => x.toLowerCase().includes(s))),
      );
  }, [q, kind, actor, range]);

  const filtered = q || kind !== "all" || actor !== "all";
  const total = filtered ? rows.length : range === "24h" ? rows.length : range === "7d" ? 412 : TOTAL_ENTRIES;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const entry = open === null ? null : auditLog[open];

  const exportLog = () => {
    setExporting(true);
    setTimeout(() => {
      setExporting(false);
      toast.success(`Exported audit-acme-${range}.jsonl`, { description: `${total.toLocaleString()} entries · one JSON object per line` });
    }, 800);
  };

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

        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <InputGroup className="lg:max-w-72">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search actor, action, target, IP" value={q} onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }} aria-label="Search the audit log" />
          </InputGroup>
          <div className="flex flex-wrap gap-2">
            <Select value={kind} onValueChange={(v) => {
                setKind(v as "all" | Kind);
                setPage(1);
              }}>
              <SelectTrigger className="min-w-0 flex-1 sm:w-36 sm:flex-none" aria-label="Filter by kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">
                  <Layers /> All kinds
                </SelectItem>
                {kinds.map((k) => (
                  <SelectItem key={k} value={k} className="capitalize">
                    <KindIcon kind={k} /> {k}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={actor} onValueChange={(v) => {
                setActor(v);
                setPage(1);
              }}>
              <SelectTrigger className="min-w-0 flex-1 sm:w-44 sm:flex-none" aria-label="Filter by actor">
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
            <ToggleGroup type="single" variant="outline" spacing={0} value={range} onValueChange={(v) => {
                if (!v) return;
                setRange(v as Range);
                setPage(1);
              }} aria-label="Time range">
              <ToggleGroupItem value="24h">24h</ToggleGroupItem>
              <ToggleGroupItem value="7d">7d</ToggleGroupItem>
              <ToggleGroupItem value="30d">30d</ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>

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
              {rows.map(({ e, i }) => (
                <TableRow
                  key={i}
                  tabIndex={0}
                  className="cursor-pointer focus-visible:bg-muted focus-visible:outline-none"
                  onClick={() => setOpen(i)}
                  onKeyDown={(ev) => {
                    if (ev.key !== "Enter" && ev.key !== " ") return;
                    ev.preventDefault();
                    setOpen(i);
                  }}
                  aria-label={`${e.actor} ${e.action} ${e.target}`}
                >
                  <TableCell className="pl-4 font-mono text-xs text-muted-foreground">
                    <span className="hidden sm:inline">{e.at.slice(0, 10)} </span>
                    {e.at.slice(11)}
                  </TableCell>
                  <TableCell className="max-w-32 sm:max-w-44">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ActorIcon actor={e.actor} className="shrink-0 text-muted-foreground" />
                      <span className="truncate">{e.actor}</span>
                    </span>
                  </TableCell>
                  <TableCell className="max-w-44 sm:max-w-72">
                    <div className="truncate font-medium">{e.action}</div>
                    <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground lg:hidden">
                      <TargetMark target={e.target} className="size-3.5" />
                      <span className="truncate">{e.target}</span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden max-w-80 lg:table-cell">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <TargetMark target={e.target} />
                      <span className="truncate text-muted-foreground">{e.target}</span>
                    </span>
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">{e.ip}</TableCell>
                  <TableCell className="pr-4">
                    <KindBadge kind={e.kind} />
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6}>
                    <Empty className="py-10">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <SearchX />
                        </EmptyMedia>
                        <EmptyTitle>No entries match</EmptyTitle>
                        <EmptyDescription>Widen the range or clear a filter.</EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Card>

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
