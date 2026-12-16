import type { AlertChannelItem, AlertChannelType, AlertTestResult, EmailSettings } from "@shared/governance";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowRight, CircleCheck, CircleDashed, CircleDot, Clock, FilterX, Layers, Mail, MessageSquare, Plus, Search, SearchX, Send, Settings2, SquareTerminal, TriangleAlert, Webhook } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { guessBrand } from "@/components/brand-icon";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useCan } from "@/lib/can";
import { api, useWsQuery, wsPath } from "@/lib/client";
import { ChannelDialog } from "../governance/channels";
import { useChatItems } from "./chat-section";
import { useCiItem } from "./ci-card";
import { type CardStatus, type CatalogueItem, type Category, IntegrationCard, Section, Status, Tile } from "./integration-parts";
import { useIssueItems } from "./issues-section";
import { useMcpItem } from "./mcp-card";

// Integrations: email and outgoing webhooks here; chat bots, issue trackers, CI and
// corev's MCP server each build their items in their own file beside this one. Chat apps can
// also receive alerts through their incoming webhooks, set up as alert channels.
// The catalogue is cards (grouped by category) or a table. No checkboxes: the items are
// different kinds of integration with nothing one action could do to all of them.

const CATEGORIES: { id: Category; label: string; icon: typeof Mail }[] = [
  { id: "email", label: "Email and webhooks", icon: Mail },
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "issues", label: "Issue trackers", icon: CircleDot },
  { id: "ci", label: "CI and MCP", icon: SquareTerminal },
];
const categoryLabel = (c: Category) => CATEGORIES.find((x) => x.id === c)!.label;

const STATUS: { id: CardStatus; label: string; icon: typeof Mail; tone: string }[] = [
  { id: "on", label: "Set up", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" },
  { id: "warn", label: "Failing", icon: TriangleAlert, tone: "text-amber-600 dark:text-amber-400" },
  { id: "off", label: "Not set up", icon: CircleDashed, tone: "text-muted-foreground" },
  { id: "later", label: "Coming later", icon: Clock, tone: "text-muted-foreground" },
];

export default function Page() {
  const ws = useParams({ from: "/w/$ws" }).ws;
  const navigate = useNavigate();
  const email = useWsQuery<EmailSettings>(ws, "/email", { key: ["email"] });
  const channels = useWsQuery<AlertChannelItem[]>(ws, "/alerts/channels", { key: ["alerts", "channels"] });
  const [hooksOpen, setHooksOpen] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; type: AlertChannelType; editing: AlertChannelItem | null }>({ open: false, type: "webhook", editing: null });
  const [query, setQuery] = useState("");
  const [cats, setCats] = useUrlList("category");
  const [statuses, setStatuses] = useUrlList("status");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("integrations", "cards");
  const [sort, setSort] = useState<SortState | null>(null);

  const hooks = (channels.data ?? []).filter((c) => c.type === "webhook");
  const failing = (list: AlertChannelItem[]) => list.some((c) => c.last && c.last.status !== "sent");
  const addHook = () => setDialog({ open: true, type: "webhook", editing: null });

  const e = email.data;
  const emailDetail = e?.configured ? `${e.host}:${e.port} · ${e.security === "tls" ? "TLS" : e.security === "starttls" ? "STARTTLS" : "no TLS"}` : "Resend, Postmark, SES, Gmail and more";
  const hooksDetail = hooks.length ? `${hooks.length} ${hooks.length === 1 ? "endpoint" : "endpoints"} · signed JSON` : "Signed JSON to your endpoint";
  const own: CatalogueItem[] = [
    {
      id: "email",
      title: "Email (SMTP)",
      category: "email",
      icon: Mail,
      brand: e?.configured ? guessBrand(e.preset === "custom" ? null : e.preset) : undefined,
      detail: email.isLoading ? <Skeleton className="h-3 w-32" /> : emailDetail,
      detailText: emailDetail,
      status: email.isLoading ? "off" : e?.configured ? "on" : "off",
      blurb: email.error ? <span className="text-destructive">Couldn't load: {email.error.message}</span> : e?.configured ? `Alert emails go out from ${e.from}.` : "Send alert emails through any SMTP provider. Pick a preset and paste its key.",
      open: () => void navigate({ to: "/w/$ws/integrations/email", params: { ws } }),
      actions: (
        <Button variant="outline" size="sm" asChild>
          <Link to="/w/$ws/integrations/email" params={{ ws }}>
            {e?.configured ? <Settings2 data-icon="inline-start" /> : <Plus data-icon="inline-start" />} {e?.configured ? "Configure" : "Set up"}
          </Link>
        </Button>
      ),
    },
    {
      id: "webhooks",
      title: "Outgoing webhooks",
      category: "email",
      icon: Webhook,
      detail: channels.isLoading ? <Skeleton className="h-3 w-24" /> : hooksDetail,
      detailText: hooksDetail,
      status: hooks.length ? (failing(hooks) ? "warn" : "on") : "off",
      blurb: "HMAC-signed, retried with backoff. Choose which events each endpoint gets in Alerts.",
      open: () => (hooks.length ? setHooksOpen(true) : addHook()),
      actions: hooks.length ? (
        <Button variant="outline" size="sm" onClick={() => setHooksOpen(true)}>
          <Settings2 data-icon="inline-start" /> Manage
        </Button>
      ) : (
        <Button variant="outline" size="sm" onClick={addHook}>
          <Plus data-icon="inline-start" /> Add endpoint
        </Button>
      ),
    },
  ];
  const chat = useChatItems(ws, channels.data ?? [], (type) => setDialog({ open: true, type, editing: null }));
  const issues = useIssueItems(ws);
  const ci = useCiItem(ws);
  const mcp = useMcpItem(ws);
  const all = [...own, ...chat, ...issues, ci, mcp];

  const text = query.trim().toLowerCase();
  const shown = all.filter((i) => (!cats.length || cats.includes(i.category)) && (!statuses.length || statuses.includes(i.status)) && [i.title, i.detailText].some((s) => s.toLowerCase().includes(text)));
  const filtered = !!(text || cats.length || statuses.length);
  const resetFilters = () => {
    setQuery("");
    clearUrl(["category", "status"]);
  };
  const catCount = countBy(all, (i) => i.category);
  const catOpts: FilterOption[] = CATEGORIES.map((c) => ({ value: c.id, label: c.label, icon: <c.icon />, count: catCount.get(c.id) ?? 0 }));
  const statusCount = countBy(all, (i) => i.status);
  const statusOpts: FilterOption[] = STATUS.filter((s) => s.id !== "later" || statusCount.get("later")).map((s) => ({ value: s.id, label: s.label, icon: <s.icon className={s.tone} />, count: statusCount.get(s.id) ?? 0 }));

  const columns: Column<CatalogueItem>[] = [
    {
      id: "name",
      header: "Integration",
      sortValue: (i) => i.title,
      cell: (i) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="[&>span]:size-8">
            <Tile brand={i.brand} icon={i.icon} />
          </span>
          <span className="truncate font-medium">{i.title}</span>
        </div>
      ),
    },
    { id: "category", header: "Category", hideBelow: "@4xl", sortValue: (i) => categoryLabel(i.category), className: "text-muted-foreground", cell: (i) => categoryLabel(i.category) },
    { id: "detail", header: "Detail", hideBelow: "@2xl", sortValue: (i) => i.detailText, className: "w-full max-w-0 truncate text-xs text-muted-foreground", cell: (i) => i.detail },
    { id: "status", header: "Status", hideBelow: "@xl", sortValue: (i) => STATUS.findIndex((s) => s.id === i.status), cell: (i) => <Status kind={i.status} /> },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (i) => (
        <div className="flex items-center justify-end gap-1.5" onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>
          {i.actions}
        </div>
      ),
    },
  ];
  const sorted = sortRows(shown, columns, sort);

  return (
    <>
      <PageHeader title="Integrations" description="Email, outgoing webhooks, chat, issue trackers, CI and MCP. Secrets are stored encrypted for this workspace and never shown again." />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search integrations" value={query} onChange={(ev) => setQuery(ev.target.value)} aria-label="Search integrations" />
        </InputGroup>
        <MultiSelectFilter label="Category" icon={Layers} options={catOpts} value={cats} onChange={setCats} />
        <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={statuses} onChange={setStatuses} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {shown.length} of {all.length}
          </span>
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {shown.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX />
              </EmptyMedia>
              <EmptyTitle>No integrations match</EmptyTitle>
              <EmptyDescription>Try another name, category or status.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" size="sm" onClick={resetFilters}>
                <FilterX data-icon="inline-start" /> Clear filters
              </Button>
            </EmptyContent>
          </Empty>
        </Card>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Integrations" rows={shown} columns={columns} rowId={(i) => i.id} rowLabel={(i) => i.title} sort={sort} onSortChange={setSort} groupBy={(i) => categoryLabel(i.category)} onRowClick={(i) => i.open()} />
        </Card>
      ) : (
        <div className="space-y-8">
          {CATEGORIES.map((c) => {
            const items = sorted.filter((i) => i.category === c.id);
            return items.length ? (
              <Section key={c.id} title={c.label} icon={<c.icon />}>
                {items.map((i) => (
                  <IntegrationCard key={i.id} title={i.title} icon={i.icon} brand={i.brand} detail={i.detail} status={i.status} footer={i.actions}>
                    {i.blurb}
                  </IntegrationCard>
                ))}
              </Section>
            ) : null;
          })}
        </div>
      )}

      <Sheet open={hooksOpen} onOpenChange={setHooksOpen}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          <SheetHeader className="border-b">
            <div className="flex min-w-0 items-center gap-3 pr-8">
              <Tile icon={Webhook} />
              <div className="min-w-0">
                <SheetTitle>Outgoing webhooks</SheetTitle>
                <SheetDescription>Signed with HMAC-SHA256 in X-Corev-Signature.</SheetDescription>
              </div>
            </div>
          </SheetHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {hooks.length === 0 ? (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Webhook />
                  </EmptyMedia>
                  <EmptyTitle>No endpoints</EmptyTitle>
                  <EmptyDescription>Add one to send signed JSON for the events you pick.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={addHook}>
                    <Plus data-icon="inline-start" /> Add endpoint
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <WebhooksTable ws={ws} hooks={hooks} onEdit={(h) => setDialog({ open: true, type: "webhook", editing: h })} onTested={() => void channels.refetch()} />
            )}
          </div>
          <SheetFooter className="flex-row flex-wrap justify-between border-t">
            <Button variant="link" className="h-auto px-0" asChild>
              <Link to="/w/$ws/alerts" params={{ ws }}>
                Events and delivery log in Alerts <ArrowRight data-icon="inline-end" />
              </Link>
            </Button>
            <Button onClick={addHook}>
              <Plus data-icon="inline-start" /> Add endpoint
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ChannelDialog ws={ws} open={dialog.open} type={dialog.type} editing={dialog.editing} email={email.data} onOpenChange={(o) => setDialog((d) => ({ ...d, open: o }))} />
    </>
  );
}

/** The endpoints, in the sheet: a table (the sheet is too narrow for cards), with bulk Test (governance.alerts.channel.test). */
function WebhooksTable({ ws, hooks, onEdit, onTested }: { ws: string; hooks: AlertChannelItem[]; onEdit: (h: AlertChannelItem) => void; onTested: () => void }) {
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const [testing, setTesting] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const { selected, setSelected, clear } = useSelection(hooks.map((h) => h.id));
  const picked = hooks.filter((h) => selected.has(h.id));
  const testPath = (h: AlertChannelItem) => wsPath(ws, `/alerts/channels/${h.id}/test`);

  const sendTest = async (h: AlertChannelItem) => {
    setTesting(h.id);
    try {
      const r = await api<AlertTestResult>(testPath(h), { body: {} });
      if (r.ok) toast.success(`Test sent to ${h.name}`, { description: r.response });
      else toast.error(`Test to ${h.name} failed`, { description: r.error });
    } catch (err) {
      toast.error(`Couldn't send a test to ${h.name}`, { description: (err as Error).message });
    } finally {
      setTesting(null);
      onTested();
    }
  };
  const testAll = () =>
    void bulk
      .run(
        picked,
        async (h) => {
          const r = await api<AlertTestResult>(testPath(h), { body: {} });
          if (!r.ok) throw new Error(r.error ?? "the test failed");
        },
        { done: (n) => `Test sent to ${countOf(n, "endpoint")}`, invalidate: [["alerts", "channels"]], name: (h) => h.name },
      )
      .then(clear);

  const columns: Column<AlertChannelItem>[] = [
    {
      id: "name",
      header: "Endpoint",
      sortValue: (h) => h.name,
      className: "w-full max-w-0",
      cell: (h) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{h.name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">{h.target}</p>
          {h.last?.error && h.last.status !== "sent" && <p className="truncate text-xs text-amber-700 dark:text-amber-400">{h.last.error}</p>}
        </div>
      ),
    },
    { id: "subs", header: "Events", hideBelow: "@xl", align: "right", sortValue: (h) => h.subscriptions, className: "text-muted-foreground tabular-nums", cell: (h) => h.subscriptions },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (h) => (
        <div className="flex items-center justify-end gap-1">
          <Button variant="outline" size="xs" onClick={() => void sendTest(h)} disabled={testing === h.id}>
            {testing === h.id ? <Spinner data-icon="inline-start" /> : <Send data-icon="inline-start" />} Test
          </Button>
          <Button variant="ghost" size="xs" onClick={() => onEdit(h)}>
            <Settings2 data-icon="inline-start" /> Edit
          </Button>
        </div>
      ),
    },
  ];
  return (
    <>
      <div className="overflow-hidden rounded-lg border">
        <DataTable label="Outgoing webhooks" rows={hooks} columns={columns} rowId={(h) => h.id} rowLabel={(h) => h.name} selected={can("integrations.manage") ? selected : undefined} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
      </div>
      <BulkBar count={picked.length} onClear={clear}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={bulk.pending} onClick={testAll}>
          {bulk.pending ? <Spinner /> : <Send />} Test
        </Button>
      </BulkBar>
    </>
  );
}
