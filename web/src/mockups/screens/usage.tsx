import { ArrowRight, Bot, Briefcase, Building2, ChartArea, CircleDollarSign, Coins, Cpu, Download, FolderGit2, GitPullRequest, HardDrive, type LucideIcon, Receipt, ShieldCheck, Table2, TrendingDown, TrendingUp, TriangleAlert, User, Users, UsersRound, Wallet } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { cn } from "cn";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { sortRows } from "@/components/data/use-collection";
import { useViewMode, type ViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { budgets, history, type HostId, members, orgs, personalScale, r2, repos, usageByAgent, usageByModel, usageByRepo, workspaces } from "../data";
import { HostIcon, Meter, PageHeader, PersonAvatar } from "../kit";
import { useNav } from "../lib/nav";

type Range = "7d" | "30d" | "90d";
const rangeDays: Record<Range, number> = { "7d": 7, "30d": 30, "90d": 90 };
const rangeLabel: Record<Range, string> = { "7d": "last 7 days", "30d": "last 30 days", "90d": "last 90 days" };

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const usdShort = (n: number) => (n >= 1000 ? `$${(n / 1000).toFixed(1)}k` : n >= 100 ? `$${Math.round(n)}` : usd(n));
const tok = (millions: number) => (millions >= 1 ? `${millions.toFixed(1)}M` : `${Math.round(millions * 1000)}k`);
const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round(((a - b) / b) * 100));

// Categorical slots 1–3 (blue, orange, aqua), stepped per mode. Validated with the dataviz
// palette script against the card surface in both modes.
const connectorConfig = {
  anthropic: { label: "Anthropic", theme: { light: "#257de0", dark: "#338ced" } },
  bedrock: { label: "Bedrock", theme: { light: "#f47230", dark: "#e76624" } },
  openrouter: { label: "OpenRouter", theme: { light: "#00b894", dark: "#00a888" } },
} satisfies ChartConfig;
type ConnectorKey = keyof typeof connectorConfig;
const connectorKeys = Object.keys(connectorConfig) as ConnectorKey[];
const connectorBrand: Record<ConnectorKey, BrandId> = { anthropic: "anthropic", bedrock: "bedrock", openrouter: "openrouter" };

/** Legend with the colour key and each provider's mark. */
function ConnectorLegend() {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-3 text-xs">
      {connectorKeys.map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span className="size-2 shrink-0 rounded-[2px]" style={{ background: `var(--color-${k})` }} />
          <BrandIcon brand={connectorBrand[k]} tone="mono" className="size-3.5" />
          {connectorConfig[k].label}
        </span>
      ))}
    </div>
  );
}

function BudgetScopeIcon({ scope }: { scope: string }) {
  const Icon = scope.startsWith("Org") ? Building2 : scope.startsWith("Team") ? UsersRound : scope.startsWith("Member") ? User : Briefcase;
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

function CardIconTitle({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <CardTitle className="flex items-center gap-2">
      <Icon className="size-4 text-muted-foreground" /> {children}
    </CardTitle>
  );
}

const reviewsConfig = { reviews: { label: "Reviews", theme: { light: "#257de0", dark: "#338ced" } } } satisfies ChartConfig;
const agentConfig = { cost: { label: "Cost", theme: { light: "#257de0", dark: "#338ced" } } } satisfies ChartConfig;

function scaleDay(d: (typeof history)[number], personal: boolean) {
  const c = personal ? personalScale.cost : 1;
  const n = personal ? personalScale.count : 1;
  return {
    date: d.date,
    anthropic: r2(d.anthropic * c),
    bedrock: r2(d.bedrock * c),
    openrouter: r2(d.openrouter * c),
    reviews: Math.max(personal ? 0 : 1, Math.round(d.reviews * n)),
    tokens: d.tokens * n,
  };
}

function sum<T>(rows: T[], f: (r: T) => number) {
  return rows.reduce((a, r) => a + f(r), 0);
}

export default function Screen() {
  const { edition, href } = useNav();
  const personal = edition === "personal";
  const [range, setRange] = useState<Range>("30d");
  const [costView, setCostView] = useState<"chart" | "table">("chart");
  const [exporting, setExporting] = useState(false);
  const tenant = personal ? workspaces[0].name : orgs[0].name;

  const m = useMemo(() => {
    const days = rangeDays[range];
    const all = history.map((d) => scaleDay(d, personal));
    const cur = all.slice(-days);
    const prev = all.slice(-days * 2, -days);
    const cost = (rows: typeof cur) => sum(rows, (d) => d.anthropic + d.bedrock + d.openrouter);
    const curCost = cost(cur);
    const curReviews = sum(cur, (d) => d.reviews);
    const curTokens = sum(cur, (d) => d.tokens);
    const prevCost = cost(prev);
    const prevReviews = sum(prev, (d) => d.reviews);
    const prevTokens = sum(prev, (d) => d.tokens);
    const localTokens = usageByModel.filter((x) => x.cost === 0).reduce((a, x) => a + x.tokens, 0);
    const localShare = Math.round((localTokens / sum(usageByModel, (x) => x.tokens)) * 100);

    // Breakdowns are 30-day shares; spread them over the selected range so every table adds up to the tiles.
    const modelTokens = sum(usageByModel, (x) => x.tokens);
    const modelCost = sum(usageByModel, (x) => x.cost);
    const models = usageByModel.map((x) => ({ ...x, tokens: (x.tokens / modelTokens) * curTokens, cost: (x.cost / modelCost) * curCost }));
    const agentCost = sum(usageByAgent, (x) => x.cost);
    const agents = [...usageByAgent].sort((a, b) => b.cost - a.cost).map((x) => ({ agent: x.agent, cost: r2((x.cost / agentCost) * curCost) }));
    const repoCost = sum(usageByRepo, (x) => x.cost);
    const repoReviews = sum(usageByRepo, (x) => x.reviews);
    const repoRows = usageByRepo.map((x) => {
      const reviews = Math.max(1, Math.round((x.reviews / repoReviews) * curReviews * 0.9));
      const c = (x.cost / repoCost) * curCost;
      return { repo: x.repo, host: repos.find((r) => r.name === x.repo)?.host ?? "github", reviews, cost: c, avg: c / reviews };
    });
    const memberRows = members
      .filter((x) => x.reviews30d > 0)
      .map((x) => {
        const reviews = Math.round((x.reviews30d * days) / 30);
        return { ...x, reviews, cost: reviews * (curCost / Math.max(1, curReviews)) };
      })
      .sort((a, b) => b.reviews - a.reviews);

    return {
      cur,
      curCost,
      curReviews,
      curTokens,
      deltas: { cost: pct(curCost, prevCost), reviews: pct(curReviews, prevReviews), tokens: pct(curTokens, prevTokens) },
      avg: curCost / Math.max(1, curReviews),
      prevAvg: prevCost / Math.max(1, prevReviews),
      localShare,
      models,
      agents,
      repoRows,
      memberRows,
      memberReviews: sum(memberRows, (x) => x.reviews),
    };
  }, [range, personal]);

  type Day = (typeof m.cur)[number];
  const dayCols: Column<Day>[] = [
    { id: "day", header: "Day", sortValue: (d) => m.cur.indexOf(d), className: "text-muted-foreground", cell: (d) => d.date },
    ...connectorKeys.map(
      (k): Column<Day> => ({
        id: k,
        header: (
          <span className="inline-flex items-center gap-1.5">
            <BrandIcon brand={connectorBrand[k]} tone="mono" className="size-3.5" />
            {connectorConfig[k].label}
          </span>
        ),
        align: "right",
        sortValue: (d) => d[k],
        className: "font-mono tabular-nums",
        cell: (d) => usd(d[k]),
      }),
    ),
    { id: "total", header: "Total", align: "right", sortValue: (d) => d.anthropic + d.bedrock + d.openrouter, className: "font-mono font-medium tabular-nums", cell: (d) => usd(d.anthropic + d.bedrock + d.openrouter) },
  ];

  const myBudgets = budgets.filter((b) => b.editions.includes(edition));
  const monthBudget = myBudgets.find((b) => b.unit === "$" && b.period === "This month");
  const compare = `vs previous ${rangeDays[range]} days`;

  const exportCsv = () => {
    setExporting(true);
    setTimeout(() => {
      setExporting(false);
      toast.success(`Exported usage-${range}.csv`, { description: `${m.cur.length} days · by connector, model, agent and repo` });
    }, 800);
  };

  return (
    <>
      <PageHeader
        title="Usage"
        description={personal ? "Cost, tokens and reviews for this workspace. Local models cost nothing." : `Cost, tokens and reviews across ${tenant}. Local models cost nothing.`}
        actions={
          <>
            <ToggleGroup type="single" variant="outline" spacing={0} value={range} onValueChange={(v) => v && setRange(v as Range)} aria-label="Range">
              <ToggleGroupItem value="7d">7d</ToggleGroupItem>
              <ToggleGroupItem value="30d">30d</ToggleGroupItem>
              <ToggleGroupItem value="90d">90d</ToggleGroupItem>
            </ToggleGroup>
            <Button variant="outline" onClick={exportCsv} disabled={exporting}>
              {exporting ? <Spinner /> : <Download />} Export CSV
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatTile icon={CircleDollarSign} label="Cost" value={usd(m.curCost)} delta={m.deltas.cost} compare={compare} note={monthBudget ? `${usd(monthBudget.used)} this month` : undefined} />
          <StatTile icon={Coins} label="Tokens" value={tok(m.curTokens)} delta={m.deltas.tokens} compare={compare} />
          <StatTile icon={GitPullRequest} label="Reviews" value={m.curReviews.toLocaleString()} delta={m.deltas.reviews} compare={compare} />
          <StatTile icon={Receipt} label="Avg cost per review" value={usd(m.avg)} delta={pct(m.avg, m.prevAvg)} compare={compare} />
          <StatTile icon={HardDrive} label="Run on local models" value={`${m.localShare}%`} note="of tokens, at $0" />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="min-w-0 lg:col-span-2">
            <CardHeader>
              <CardIconTitle icon={CircleDollarSign}>Daily cost by connector</CardIconTitle>
              <CardDescription>Stacked, in US dollars · {rangeLabel[range]}</CardDescription>
              <CardAction>
                <ToggleGroup type="single" size="sm" variant="outline" spacing={0} value={costView} onValueChange={(v) => v && setCostView(v as "chart" | "table")} aria-label="View">
                  <ToggleGroupItem value="chart">
                    <ChartArea data-icon="inline-start" /> Chart
                  </ToggleGroupItem>
                  <ToggleGroupItem value="table">
                    <Table2 data-icon="inline-start" /> Table
                  </ToggleGroupItem>
                </ToggleGroup>
              </CardAction>
            </CardHeader>
            <CardContent className="min-w-0">
              {costView === "chart" ? (
                <ChartContainer config={connectorConfig} className="aspect-auto h-64 w-full">
                  <AreaChart data={m.cur} margin={{ left: 0, right: 8, top: 8 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={28} />
                    <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => `$${v}`} />
                    <ChartTooltip
                      cursor
                      content={
                        <ChartTooltipContent
                          indicator="line"
                          formatter={(value, name, item) => (
                            <>
                              <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: item.color }} />
                              <span className="flex flex-1 items-center gap-1.5 text-muted-foreground">
                                {typeof name === "string" && name in connectorBrand && <BrandIcon brand={connectorBrand[name as ConnectorKey]} tone="mono" className="size-3.5" />}
                                {connectorConfig[name as ConnectorKey]?.label ?? name}
                              </span>
                              <span className="font-mono font-medium text-foreground tabular-nums">{usd(Number(value))}</span>
                            </>
                          )}
                        />
                      }
                    />
                    {connectorKeys.map((k) => (
                      <Area key={k} dataKey={k} type="monotone" stackId="cost" stroke={`var(--color-${k})`} strokeWidth={2} fill={`var(--color-${k})`} fillOpacity={0.14} />
                    ))}
                    <ChartLegend content={<ConnectorLegend />} />
                  </AreaChart>
                </ChartContainer>
              ) : (
                <DataTable label="Daily cost by connector" rows={m.cur} columns={dayCols} rowId={(d) => d.date} defaultSort={{ id: "day", dir: "desc" }} className="max-h-64 overflow-auto rounded-lg border" />
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardIconTitle icon={Wallet}>Budgets</CardIconTitle>
              <CardDescription>Warns at 80%, stops runs at 100%.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {myBudgets.map((b) => {
                const share = Math.round((b.used / b.limit) * 100);
                return (
                  <div key={`${b.scope}-${b.period}`} className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="flex min-w-0 items-center gap-1.5 font-medium">
                        <BudgetScopeIcon scope={b.scope} />
                        <span className="truncate">{b.scope}</span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{b.period}</span>
                    </div>
                    <Meter value={b.used} max={b.limit} />
                    <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                      <span className="tabular-nums">
                        {b.unit === "$" ? `${usd(b.used)} of ${usd(b.limit)}` : `${b.used}M of ${b.limit}M tokens`}
                      </span>
                      <span className={share >= 80 ? "inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400" : undefined}>
                        {share >= 80 && <TriangleAlert className="size-3.5" />}
                        {share}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </CardContent>
            <CardFooter className="mt-auto">
              <Button variant="link" className="h-auto px-0" asChild>
                <a href={href("limits")}>
                  <ShieldCheck data-icon="inline-start" /> Limits & guardrails <ArrowRight data-icon="inline-end" />
                </a>
              </Button>
            </CardFooter>
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="min-w-0">
            <CardHeader>
              <CardIconTitle icon={GitPullRequest}>Reviews per day</CardIconTitle>
              <CardDescription>
                {m.curReviews.toLocaleString()} reviews · {rangeLabel[range]}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ChartContainer config={reviewsConfig} className="aspect-auto h-56 w-full">
                <BarChart data={m.cur} margin={{ left: 0, right: 8, top: 8 }} barCategoryGap="18%">
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={28} />
                  <YAxis tickLine={false} axisLine={false} width={32} allowDecimals={false} />
                  <ChartTooltip cursor content={<ChartTooltipContent indicator="line" />} />
                  <Bar dataKey="reviews" fill="var(--color-reviews)" radius={[4, 4, 0, 0]} maxBarSize={24} />
                </BarChart>
              </ChartContainer>
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardIconTitle icon={Bot}>Cost by agent</CardIconTitle>
              <CardDescription>{rangeLabel[range][0].toUpperCase() + rangeLabel[range].slice(1)} · language agents combined</CardDescription>
            </CardHeader>
            <CardContent>
              <ChartContainer config={agentConfig} className="aspect-auto h-56 w-full">
                <BarChart data={m.agents} layout="vertical" margin={{ left: 0, right: 56, top: 0, bottom: 0 }} barCategoryGap="22%">
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="agent" tickLine={false} axisLine={false} width={124} interval={0} />
                  <ChartTooltip
                    cursor={false}
                    content={
                      <ChartTooltipContent
                        hideIndicator
                        formatter={(value) => (
                          <span className="flex w-full justify-between gap-4">
                            <span className="text-muted-foreground">Cost</span>
                            <span className="font-mono font-medium text-foreground tabular-nums">{usd(Number(value))}</span>
                          </span>
                        )}
                      />
                    }
                  />
                  <Bar dataKey="cost" fill="var(--color-cost)" radius={[0, 4, 4, 0]} maxBarSize={20}>
                    <LabelList dataKey="cost" position="right" offset={8} className="fill-foreground" fontSize={11} formatter={(v) => usdShort(Number(v))} />
                  </Bar>
                </BarChart>
              </ChartContainer>
            </CardContent>
          </Card>
        </div>

        <Breakdowns m={m} personal={personal} range={range} />
      </div>
    </>
  );
}

function StatTile({ icon: Icon, label, value, delta, compare, note }: { icon: LucideIcon; label: string; value: string; delta?: number; compare?: string; note?: string }) {
  return (
    <Card size="sm" className="min-w-0">
      <CardHeader>
        <CardDescription className="flex min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
        </CardDescription>
        <CardTitle className="truncate text-xl font-semibold sm:text-2xl">{value}</CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
        {delta !== undefined && (
          <span className="flex min-w-0 items-center gap-1">
            <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-foreground/80">
              {delta >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
              {delta > 0 ? "+" : ""}
              {delta}%
            </span>
            <span className="truncate">{compare}</span>
          </span>
        )}
        {note && <span className="truncate">{note}</span>}
      </CardContent>
    </Card>
  );
}

// ───────────────────────── breakdowns ─────────────────────────

/** One breakdown as a sortable table or as cards. Read-only totals, so no checkboxes: Export CSV covers taking data out. */
function Breakdown<T>({ icon: Icon, title, description, view, rows, columns, rowId, rowLabel, defaultSort, card, className }: {
  icon: LucideIcon;
  title: string;
  description: string;
  view: ViewMode;
  rows: T[];
  columns: Column<T>[];
  rowId: (r: T) => string;
  rowLabel: (r: T) => string;
  defaultSort: SortState;
  card: (r: T) => ReactNode;
  className?: string;
}) {
  const [sort, setSort] = useState<SortState | null>(defaultSort);
  if (view === "table")
    return (
      <Card className={cn("min-w-0 gap-0 pb-0", className)}>
        <CardHeader className="border-b">
          <CardIconTitle icon={Icon}>{title}</CardIconTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <DataTable label={title} rows={rows} columns={columns} rowId={rowId} rowLabel={rowLabel} sort={sort} onSortChange={setSort} />
      </Card>
    );
  return (
    <section className="min-w-0 space-y-3" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <Icon className="size-4 text-muted-foreground" /> {title}
        </h3>
        <span className="text-xs text-muted-foreground">{description}</span>
        <SortSelect columns={columns} sort={sort} onSortChange={setSort} className="ml-auto" />
      </div>
      <CardGrid>{sortRows(rows, columns, sort).map(card)}</CardGrid>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="truncate font-mono text-sm tabular-nums">{value}</div>
    </div>
  );
}

function ShareBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <Progress value={value} className="h-1.5" aria-label={label} />
      <span className="w-9 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{Math.round(value)}%</span>
    </div>
  );
}

interface Metrics {
  curCost: number;
  curTokens: number;
  models: { model: string; tokens: number; cost: number }[];
  agents: { agent: string; cost: number }[];
  repoRows: { repo: string; host: HostId; reviews: number; cost: number; avg: number }[];
  memberRows: { id: string; name: string; initials: string; role: string; teams: string[]; reviews: number; cost: number }[];
  memberReviews: number;
}

function Breakdowns({ m, personal, range }: { m: Metrics; personal: boolean; range: Range }) {
  const [view, setView] = useViewMode("usage-breakdowns", "table");
  type Model = Metrics["models"][number];
  type Repo = Metrics["repoRows"][number];
  type Agent = Metrics["agents"][number];
  type Member = Metrics["memberRows"][number];
  const modelShare = (x: Model) => (x.cost === 0 ? 0 : (x.cost / m.curCost) * 100);
  const agentTotal = sum(m.agents, (x) => x.cost);
  const memberShare = (x: Member) => (x.reviews / Math.max(1, m.memberReviews)) * 100;
  const modelName = (x: Model) => (
    <div className="flex min-w-0 items-center gap-2">
      <BrandIcon brand={guessBrand(x.model)} tone="mono" fallback={Cpu} />
      <span className="truncate font-mono text-xs">{x.model.replace(" (local)", "")}</span>
      {x.cost === 0 && (
        <Badge variant="secondary" className="shrink-0">
          <HardDrive /> local
        </Badge>
      )}
    </div>
  );
  const repoName = (x: Repo) => (
    <div className="flex min-w-0 items-center gap-2">
      <HostIcon host={x.host} className="text-muted-foreground" />
      <span className="truncate">{x.repo}</span>
    </div>
  );
  const person = (x: Member) => (
    <div className="flex min-w-0 items-center gap-2">
      <PersonAvatar initials={x.initials} />
      <div className="min-w-0">
        <div className="truncate font-medium">{x.name}</div>
        <div className="truncate text-xs text-muted-foreground">{x.role}</div>
      </div>
    </div>
  );
  const modelCols: Column<Model>[] = [
    { id: "model", header: "Model", sortValue: (x) => x.model, className: "w-full max-w-0", cell: modelName },
    { id: "tokens", header: "Tokens", align: "right", sortValue: (x) => x.tokens, className: "font-mono tabular-nums", cell: (x) => tok(x.tokens) },
    { id: "cost", header: "Cost", align: "right", sortValue: (x) => x.cost, className: "font-mono tabular-nums", cell: (x) => usd(x.cost) },
    { id: "share", header: "Share of cost", hideBelow: "@xl", sortValue: modelShare, className: "w-40", cell: (x) => <ShareBar value={modelShare(x)} label={`${x.model} share of cost`} /> },
  ];
  const repoCols: Column<Repo>[] = [
    { id: "repo", header: "Repository", sortValue: (x) => x.repo, className: "w-full max-w-0", cell: repoName },
    { id: "reviews", header: "Reviews", align: "right", sortValue: (x) => x.reviews, className: "tabular-nums", cell: (x) => x.reviews },
    { id: "cost", header: "Cost", align: "right", sortValue: (x) => x.cost, className: "font-mono tabular-nums", cell: (x) => usd(x.cost) },
    { id: "avg", header: "Per review", align: "right", hideBelow: "@xl", sortValue: (x) => x.avg, className: "font-mono text-muted-foreground tabular-nums", cell: (x) => usd(x.avg) },
  ];
  const agentCols: Column<Agent>[] = [
    {
      id: "agent",
      header: "Agent",
      sortValue: (x) => x.agent,
      className: "w-full max-w-0",
      cell: (x) => (
        <div className="flex min-w-0 items-center gap-2">
          <Bot className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{x.agent}</span>
        </div>
      ),
    },
    { id: "cost", header: "Cost", align: "right", sortValue: (x) => x.cost, className: "font-mono tabular-nums", cell: (x) => usd(x.cost) },
    { id: "share", header: "Share of cost", hideBelow: "@xl", sortValue: (x) => x.cost, className: "w-40", cell: (x) => <ShareBar value={(x.cost / Math.max(0.01, agentTotal)) * 100} label={`${x.agent} share of cost`} /> },
  ];
  const memberCols: Column<Member>[] = [
    { id: "member", header: "Member", sortValue: (x) => x.name, className: "w-full max-w-0", cell: person },
    { id: "teams", header: "Teams", hideBelow: "@3xl", sortValue: (x) => x.teams.join(", "), className: "text-muted-foreground", cell: (x) => x.teams.join(", ") },
    { id: "reviews", header: "Reviews", align: "right", sortValue: (x) => x.reviews, className: "tabular-nums", cell: (x) => x.reviews },
    { id: "cost", header: "Cost", align: "right", sortValue: (x) => x.cost, className: "font-mono tabular-nums", cell: (x) => usd(x.cost) },
    { id: "share", header: "Share of reviews", hideBelow: "@xl", sortValue: memberShare, className: "w-44", cell: (x) => <ShareBar value={memberShare(x)} label={`${x.name} share of reviews`} /> },
  ];

  return (
    <section className="flex flex-col gap-4" aria-labelledby="breakdowns-h">
      <div className="flex items-center gap-2">
        <h2 id="breakdowns-h" className="text-sm font-medium text-muted-foreground">
          Breakdowns · {rangeLabel[range]}
        </h2>
        <ViewToggle value={view} onChange={setView} className="ml-auto" />
      </div>
      <div className={view === "table" ? "grid gap-4 xl:grid-cols-2" : "flex flex-col gap-6"}>
        <Breakdown
          icon={Cpu}
          title="By model"
          description={`Local models cost $0 · ${tok(m.curTokens)} tokens, ${usd(m.curCost)} in all`}
          view={view}
          rows={m.models}
          columns={modelCols}
          rowId={(x) => x.model}
          rowLabel={(x) => x.model}
          defaultSort={{ id: "cost", dir: "desc" }}
          card={(x) => (
            <Card key={x.model} size="sm" className="min-w-0">
              <CardHeader>
                <CardTitle className="min-w-0">{modelName(x)}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <Stat label="Tokens" value={tok(x.tokens)} />
                  <Stat label="Cost" value={usd(x.cost)} />
                </div>
                <ShareBar value={modelShare(x)} label={`${x.model} share of cost`} />
              </CardContent>
            </Card>
          )}
        />
        <Breakdown
          icon={FolderGit2}
          title="By repository"
          description="Reviews and cost per repo"
          view={view}
          rows={m.repoRows}
          columns={repoCols}
          rowId={(x) => x.repo}
          rowLabel={(x) => x.repo}
          defaultSort={{ id: "cost", dir: "desc" }}
          card={(x) => (
            <Card key={x.repo} size="sm" className="min-w-0">
              <CardHeader>
                <CardTitle className="min-w-0">{repoName(x)}</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-3 gap-3">
                <Stat label="Reviews" value={String(x.reviews)} />
                <Stat label="Cost" value={usd(x.cost)} />
                <Stat label="Per review" value={usd(x.avg)} />
              </CardContent>
            </Card>
          )}
        />
        <Breakdown
          icon={Bot}
          title="By agent"
          description="Language agents combined"
          view={view}
          rows={m.agents}
          columns={agentCols}
          rowId={(x) => x.agent}
          rowLabel={(x) => x.agent}
          defaultSort={{ id: "cost", dir: "desc" }}
          className={personal ? "xl:col-span-2" : undefined}
          card={(x) => (
            <Card key={x.agent} size="sm" className="min-w-0">
              <CardHeader>
                <CardTitle className="flex min-w-0 items-center gap-2">
                  <Bot className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{x.agent}</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Stat label="Cost" value={usd(x.cost)} />
                <ShareBar value={(x.cost / Math.max(0.01, agentTotal)) * 100} label={`${x.agent} share of cost`} />
              </CardContent>
            </Card>
          )}
        />
        {!personal && (
          <Breakdown
            icon={Users}
            title="By member"
            description="Reviews each person started. Trigger runs aren't counted against anyone."
            view={view}
            rows={m.memberRows}
            columns={memberCols}
            rowId={(x) => x.id}
            rowLabel={(x) => x.name}
            defaultSort={{ id: "reviews", dir: "desc" }}
            card={(x) => (
              <Card key={x.id} size="sm" className="min-w-0">
                <CardHeader>
                  <CardTitle className="min-w-0">{person(x)}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Stat label="Reviews" value={String(x.reviews)} />
                    <Stat label="Cost" value={usd(x.cost)} />
                  </div>
                  <ShareBar value={memberShare(x)} label={`${x.name} share of reviews`} />
                </CardContent>
              </Card>
            )}
          />
        )}
      </div>
    </section>
  );
}
