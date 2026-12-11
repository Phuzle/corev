import type { UsageHistory } from "@shared/governance";
import { Link } from "@tanstack/react-router";
import { Activity, ArrowRight, Bot, ChartArea, ChartColumn, CircleDollarSign, Coins, Cpu, Download, FolderGit2, GitPullRequest, type LucideIcon, Receipt, ShieldCheck, Table2, TrendingDown, TrendingUp, TriangleAlert, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Meter, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { fmtTokens, fmtUsd, type UsageNow, useWsQuery } from "@/lib/client";
import { useWs } from "./hooks";
import { LoadError } from "./lib";

type Range = 7 | 30 | 90;
type Metric = "cost_usd" | "tokens";

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const usdShort = (n: number) => (n >= 1000 ? `$${(n / 1000).toFixed(1)}k` : n >= 100 ? `$${Math.round(n)}` : usd(n));
const pct = (a: number, b: number) => (b === 0 ? (a === 0 ? 0 : undefined) : Math.round(((a - b) / b) * 100));
/** "2026-12-05" as "Dec 5", read as a local date. */
const dayLabel = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};
const SLOTS = 5;
const color = (i: number) => `var(--chart-${(i % SLOTS) + 1})`;

function CardIconTitle({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <CardTitle className="flex items-center gap-2">
      <Icon className="size-4 text-muted-foreground" aria-hidden /> {children}
    </CardTitle>
  );
}

function StatTile({ icon: Icon, label, value, delta, compare, note }: { icon: LucideIcon; label: string; value: string; delta?: number; compare?: string; note?: string }) {
  return (
    <Card size="sm" className="min-w-0">
      <CardHeader>
        <CardDescription className="flex min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{label}</span>
        </CardDescription>
        <CardTitle className="truncate text-xl font-semibold tabular-nums sm:text-2xl">{value}</CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
        {compare && (
          <span className="flex min-w-0 items-center gap-1">
            {delta === undefined ? (
              <span className="shrink-0 font-medium text-foreground/80">New</span>
            ) : (
              <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-foreground/80">
                {delta >= 0 ? <TrendingUp className="size-3.5" aria-hidden /> : <TrendingDown className="size-3.5" aria-hidden />}
                {delta > 0 ? "+" : ""}
                {delta}%
              </span>
            )}
            <span className="truncate">{compare}</span>
          </span>
        )}
        {note && <span className="truncate">{note}</span>}
      </CardContent>
    </Card>
  );
}

function toCsv(h: UsageHistory) {
  const cols = ["date", "tokens", "cost_usd", "runs", "reviews", ...h.connectors.flatMap((c) => [`${c}_tokens`, `${c}_cost_usd`])];
  const rows = h.daily.map((d) => [d.date, d.tokens, d.cost_usd, d.runs, d.reviews, ...h.connectors.flatMap((c) => [d.by_connector[c]?.tokens ?? 0, d.by_connector[c]?.cost_usd ?? 0])]);
  const cell = (v: string | number) => (typeof v === "string" && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v));
  return [cols, ...rows].map((r) => r.map(cell).join(",")).join("\n");
}

export default function Page() {
  const ws = useWs();
  const [range, setRange] = useState<Range>(30);
  const [metric, setMetric] = useState<Metric>("cost_usd");
  const [view, setView] = useState<"chart" | "table">("chart");
  const history = useWsQuery<UsageHistory>(ws, `/usage/history?days=${range}`, { key: ["usage", "history", range], placeholderData: (prev: UsageHistory | undefined) => prev });
  const now = useWsQuery<UsageNow>(ws, "/usage", { key: ["usage"] });
  const h = history.data;

  const m = useMemo(() => {
    if (!h) return null;
    // Five colour slots, fixed per connector; past five, the smallest share one "Other" series.
    const ranked = [...h.connectors].sort((a, b) => total(h, b) - total(h, a));
    const shown = ranked.length > SLOTS ? ranked.slice(0, SLOTS - 1) : ranked;
    const rest = ranked.filter((c) => !shown.includes(c));
    const all = [...shown, ...(rest.length ? ["other"] : [])];
    const config: ChartConfig = Object.fromEntries(all.map((k, i) => [k, { label: k === "other" ? "Other" : k === "unknown" ? "No model" : k, color: color(i) }]));
    const series = (f: Metric) =>
      h.daily.map((d) => ({
        date: dayLabel(d.date),
        iso: d.date,
        ...Object.fromEntries(shown.map((c) => [c, d.by_connector[c]?.[f] ?? 0])),
        ...(rest.length ? { other: rest.reduce((a, c) => a + (d.by_connector[c]?.[f] ?? 0), 0) } : {}),
        total: d[f],
        reviews: d.reviews,
      }));
    // A series that is zero all through the range would only draw a flat line over the others.
    const keysFor = (f: Metric) => {
      const rows = series(f) as Record<string, unknown>[];
      return all.filter((k) => rows.some((r) => Number(r[k]) > 0));
    };
    return { keysFor, config, series, agents: [...h.by_agent].sort((a, b) => b.cost_usd - a.cost_usd).slice(0, 8) };
  }, [h]);

  const compare = `vs previous ${range} days`;
  const rangeLabel = `last ${range} days`;

  const exportCsv = () => {
    if (!h) return;
    const url = URL.createObjectURL(new Blob([toCsv(h)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `corev-usage-${ws}-${range}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${a.download}`, { description: `${h.daily.length} days · tokens, cost, runs and reviews by connector` });
  };

  return (
    <>
      <PageHeader
        title="Usage"
        description="Cost, tokens and reviews for this workspace. Cost is estimated from model prices; models without a price count as $0."
        actions={
          <>
            <ToggleGroup type="single" variant="outline" spacing={0} value={String(range)} onValueChange={(v) => v && setRange(Number(v) as Range)} aria-label="Range">
              <ToggleGroupItem value="7">7d</ToggleGroupItem>
              <ToggleGroupItem value="30">30d</ToggleGroupItem>
              <ToggleGroupItem value="90">90d</ToggleGroupItem>
            </ToggleGroup>
            <Button variant="outline" onClick={exportCsv} disabled={!h}>
              <Download data-icon="inline-start" /> Export CSV
            </Button>
          </>
        }
      />

      {history.error ? (
        <LoadError what="usage" error={history.error} onRetry={() => history.refetch()} />
      ) : !h || !m ? (
        <div className="flex flex-col gap-4" aria-busy>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-80 rounded-xl" />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <StatTile icon={CircleDollarSign} label="Cost" value={usd(h.totals.cost_usd)} delta={pct(h.totals.cost_usd, h.previous.cost_usd)} compare={compare} note={now.data ? `${usd(now.data.cost_month_usd.used)} this month` : undefined} />
            <StatTile icon={Coins} label="Tokens" value={fmtTokens(h.totals.tokens)} delta={pct(h.totals.tokens, h.previous.tokens)} compare={compare} />
            <StatTile icon={GitPullRequest} label="Reviews" value={h.totals.reviews.toLocaleString()} delta={pct(h.totals.reviews, h.previous.reviews)} compare={compare} />
            <StatTile
              icon={Receipt}
              label="Avg cost per review"
              value={usd(h.totals.cost_usd / Math.max(1, h.totals.reviews))}
              delta={pct(h.totals.cost_usd / Math.max(1, h.totals.reviews), h.previous.cost_usd / Math.max(1, h.previous.reviews))}
              compare={compare}
            />
            <StatTile icon={Activity} label="Agent runs" value={h.totals.runs.toLocaleString()} delta={pct(h.totals.runs, h.previous.runs)} compare={compare} />
          </div>

          {h.unpriced.length > 0 && (
            <Alert>
              <TriangleAlert aria-hidden />
              <AlertTitle>Some models have no price</AlertTitle>
              <AlertDescription>
                <p>
                  {h.unpriced.join(", ")} {h.unpriced.length === 1 ? "is" : "are"} counted as $0. Local models are free; for hosted ones,{" "}
                  <Link to="/w/$ws/connectors" params={{ ws }}>
                    set a price on the connector
                  </Link>
                  .
                </p>
              </AlertDescription>
            </Alert>
          )}

          {h.totals.runs === 0 ? (
            <Card>
              <CardContent>
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <ChartColumn />
                    </EmptyMedia>
                    <EmptyTitle>No runs in the {rangeLabel}</EmptyTitle>
                    <EmptyDescription>Usage shows here once agents have reviewed something.</EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button asChild>
                      <Link to="/w/$ws" params={{ ws }}>
                        <GitPullRequest data-icon="inline-start" /> Go to the queue
                      </Link>
                    </Button>
                  </EmptyContent>
                </Empty>
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-3">
                <Card className="min-w-0 lg:col-span-2">
                  <CardHeader>
                    <CardIconTitle icon={metric === "cost_usd" ? CircleDollarSign : Coins}>{metric === "cost_usd" ? "Daily cost by connector" : "Daily tokens by connector"}</CardIconTitle>
                    <CardDescription>
                      Stacked{metric === "cost_usd" ? ", in US dollars" : ", input and output"} · {rangeLabel}
                    </CardDescription>
                    <CardAction className="flex flex-wrap justify-end gap-2">
                      <ToggleGroup type="single" size="sm" variant="outline" spacing={0} value={metric} onValueChange={(v) => v && setMetric(v as Metric)} aria-label="Measure">
                        <ToggleGroupItem value="cost_usd">Cost</ToggleGroupItem>
                        <ToggleGroupItem value="tokens">Tokens</ToggleGroupItem>
                      </ToggleGroup>
                      <ToggleGroup type="single" size="sm" variant="outline" spacing={0} value={view} onValueChange={(v) => v && setView(v as "chart" | "table")} aria-label="View">
                        <ToggleGroupItem value="chart" aria-label="Chart">
                          <ChartArea />
                        </ToggleGroupItem>
                        <ToggleGroupItem value="table" aria-label="Table">
                          <Table2 />
                        </ToggleGroupItem>
                      </ToggleGroup>
                    </CardAction>
                  </CardHeader>
                  <CardContent className="min-w-0">
                    {view === "chart" ? (
                      <ConnectorChart data={m.series(metric)} keys={m.keysFor(metric)} config={m.config} metric={metric} />
                    ) : (
                      <div className="max-h-64 overflow-auto rounded-lg border">
                        <Table>
                          <TableHeader className="sticky top-0 bg-card">
                            <TableRow>
                              <TableHead className="pl-3">Day</TableHead>
                              {m.keysFor(metric).map((k) => (
                                <TableHead key={k} className="text-right">
                                  <span className="inline-flex items-center gap-1.5">
                                    <BrandIcon brand={guessBrand(k)} tone="mono" className="size-3.5" fallback={Cpu} />
                                    {m.config[k].label}
                                  </span>
                                </TableHead>
                              ))}
                              <TableHead className="pr-3 text-right">Total</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {[...m.series(metric)].reverse().map((d) => (
                              <TableRow key={d.iso}>
                                <TableCell className="pl-3 text-muted-foreground">{d.date}</TableCell>
                                {m.keysFor(metric).map((k) => (
                                  <TableCell key={k} className="text-right font-mono tabular-nums">
                                    {fmtMetric(metric, Number((d as Record<string, unknown>)[k] ?? 0))}
                                  </TableCell>
                                ))}
                                <TableCell className="pr-3 text-right font-mono font-medium tabular-nums">{fmtMetric(metric, d.total)}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <BudgetsCard ws={ws} now={now.data} error={now.error} />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Card className="min-w-0">
                  <CardHeader>
                    <CardIconTitle icon={GitPullRequest}>Reviews per day</CardIconTitle>
                    <CardDescription>
                      {h.totals.reviews.toLocaleString()} reviews · {rangeLabel}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ChartContainer config={{ reviews: { label: "Reviews", color: "var(--chart-1)" } }} className="aspect-auto h-56 w-full">
                      <BarChart data={m.series("tokens")} margin={{ left: 0, right: 8, top: 8 }} barCategoryGap="18%" accessibilityLayer>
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
                    <CardDescription>Top {m.agents.length} · {rangeLabel}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ChartContainer config={{ cost_usd: { label: "Cost", color: "var(--chart-2)" } }} className="aspect-auto w-full" style={{ height: Math.max(120, m.agents.length * 34) }}>
                      <BarChart data={m.agents} layout="vertical" margin={{ left: 0, right: 56, top: 0, bottom: 0 }} barCategoryGap="22%" accessibilityLayer>
                        <XAxis type="number" hide />
                        <YAxis type="category" dataKey="agent" tickLine={false} axisLine={false} width={112} interval={0} />
                        <ChartTooltip
                          cursor={false}
                          content={
                            <ChartTooltipContent
                              hideIndicator
                              formatter={(value, _n, item) => (
                                <span className="flex w-full flex-col gap-0.5">
                                  <span className="flex justify-between gap-4">
                                    <span className="text-muted-foreground">Cost</span>
                                    <span className="font-mono font-medium text-foreground tabular-nums">{usd(Number(value))}</span>
                                  </span>
                                  <span className="flex justify-between gap-4">
                                    <span className="text-muted-foreground">Tokens</span>
                                    <span className="font-mono text-foreground tabular-nums">{fmtTokens(Number(item.payload?.tokens ?? 0))}</span>
                                  </span>
                                </span>
                              )}
                            />
                          }
                        />
                        <Bar dataKey="cost_usd" fill="var(--color-cost_usd)" radius={[0, 4, 4, 0]} maxBarSize={20}>
                          <LabelList dataKey="cost_usd" position="right" offset={8} className="fill-foreground" fontSize={11} formatter={(v) => usdShort(Number(v))} />
                        </Bar>
                      </BarChart>
                    </ChartContainer>
                  </CardContent>
                </Card>
              </div>

              <div className="grid gap-4 xl:grid-cols-2">
                <Card className="min-w-0 gap-0 pb-0">
                  <CardHeader className="border-b">
                    <CardIconTitle icon={Cpu}>By model</CardIconTitle>
                    <CardDescription>Tokens are input plus output · {rangeLabel}</CardDescription>
                  </CardHeader>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-4">Model</TableHead>
                        <TableHead className="text-right">Tokens</TableHead>
                        <TableHead className="text-right">Cost</TableHead>
                        <TableHead className="hidden w-40 pr-4 md:table-cell">Share of cost</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {h.by_model.map((x) => {
                        const share = h.totals.cost_usd ? (x.cost_usd / h.totals.cost_usd) * 100 : 0;
                        return (
                          <TableRow key={x.model}>
                            <TableCell className="max-w-56 pl-4">
                              <div className="flex min-w-0 items-center gap-2">
                                <BrandIcon brand={guessBrand(x.model)} tone="mono" fallback={Cpu} />
                                <span className="truncate font-mono text-xs">{x.model}</span>
                                {!x.priced && (
                                  <Badge variant="secondary" className="shrink-0">
                                    no price
                                  </Badge>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">{fmtTokens(x.tokens)}</TableCell>
                            <TableCell className="text-right font-mono tabular-nums">{usd(x.cost_usd)}</TableCell>
                            <TableCell className="hidden pr-4 md:table-cell">
                              <div className="flex items-center gap-2">
                                <Progress value={share} className="h-1.5" aria-label={`${x.model} share of cost`} />
                                <span className="w-9 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{Math.round(share)}%</span>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell className="pl-4">Total</TableCell>
                        <TableCell className="text-right font-mono tabular-nums">{fmtTokens(h.totals.tokens)}</TableCell>
                        <TableCell className="text-right font-mono tabular-nums">{usd(h.totals.cost_usd)}</TableCell>
                        <TableCell className="hidden pr-4 md:table-cell" />
                      </TableRow>
                    </TableFooter>
                  </Table>
                </Card>

                <Card className="min-w-0 gap-0 pb-0">
                  <CardHeader className="border-b">
                    <CardIconTitle icon={FolderGit2}>By repository</CardIconTitle>
                    <CardDescription>Reviews and cost per repo · {rangeLabel}</CardDescription>
                  </CardHeader>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-4">Repository</TableHead>
                        <TableHead className="text-right">Reviews</TableHead>
                        <TableHead className="text-right">Cost</TableHead>
                        <TableHead className="hidden pr-4 text-right md:table-cell">Per review</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {h.by_repo.map((x) => (
                        <TableRow key={x.repo}>
                          <TableCell className="max-w-52 pl-4">
                            <div className="flex min-w-0 items-center gap-2">
                              <FolderGit2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                              <span className="truncate">{x.repo || "Local diffs"}</span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{x.reviews}</TableCell>
                          <TableCell className="text-right font-mono tabular-nums">{usd(x.cost_usd)}</TableCell>
                          <TableCell className="hidden pr-4 text-right font-mono text-muted-foreground tabular-nums md:table-cell">{usd(x.cost_usd / Math.max(1, x.reviews))}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Card>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

function total(h: UsageHistory, c: string) {
  return h.daily.reduce((a, d) => a + (d.by_connector[c]?.tokens ?? 0), 0);
}

const fmtMetric = (metric: Metric, n: number) => (metric === "cost_usd" ? usd(n) : fmtTokens(n));

function ConnectorChart({ data, keys, config, metric }: { data: Record<string, unknown>[]; keys: string[]; config: ChartConfig; metric: Metric }) {
  return (
    <ChartContainer config={config} className="aspect-auto h-64 w-full">
      <AreaChart data={data} margin={{ left: 0, right: 8, top: 8 }} accessibilityLayer>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={28} />
        <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => (metric === "cost_usd" ? `$${v}` : fmtTokens(v))} />
        <ChartTooltip
          cursor
          content={
            <ChartTooltipContent
              indicator="line"
              formatter={(value, name, item) => (
                <>
                  <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: item.color }} />
                  <span className="flex flex-1 items-center gap-1.5 text-muted-foreground">
                    <BrandIcon brand={guessBrand(String(name))} tone="mono" className="size-3.5" fallback={Cpu} />
                    {config[String(name)]?.label ?? name}
                  </span>
                  <span className="font-mono font-medium text-foreground tabular-nums">{fmtMetric(metric, Number(value))}</span>
                </>
              )}
            />
          }
        />
        {keys.map((k) => (
          <Area key={k} dataKey={k} type="monotone" stackId="s" stroke={`var(--color-${k})`} strokeWidth={2} fill={`var(--color-${k})`} fillOpacity={0.14} />
        ))}
        <ChartLegend
          content={() => (
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-3 text-xs">
              {keys.map((k) => (
                <span key={k} className="inline-flex items-center gap-1.5">
                  <span className="size-2 shrink-0 rounded-[2px]" style={{ background: `var(--color-${k})` }} aria-hidden />
                  <BrandIcon brand={guessBrand(k)} tone="mono" className="size-3.5" fallback={Cpu} />
                  {config[k].label}
                </span>
              ))}
            </div>
          )}
        />
      </AreaChart>
    </ChartContainer>
  );
}

function BudgetsCard({ ws, now, error }: { ws: string; now?: UsageNow; error: Error | null }) {
  const rows = now
    ? [
        { label: "Tokens", period: "Today", used: now.tokens_today.used, limit: now.tokens_today.limit, fmt: fmtTokens },
        { label: "Reviews", period: "Today", used: now.reviews_today.used, limit: now.reviews_today.limit, fmt: (n: number) => n.toLocaleString() },
        { label: "Cost", period: "This month", used: now.cost_month_usd.used, limit: now.cost_month_usd.limit, fmt: fmtUsd },
      ]
    : [];
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardIconTitle icon={Wallet}>Budgets</CardIconTitle>
        <CardDescription>Warns at 80%, stops runs at 100%.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? (
          <p className="text-sm text-destructive">Couldn't load budgets: {error.message}</p>
        ) : !now ? (
          <Skeleton className="h-32" />
        ) : (
          rows.map((b) => {
            const share = b.limit ? Math.round((b.used / b.limit) * 100) : 0;
            return (
              <div key={b.label} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium">{b.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{b.period}</span>
                </div>
                {b.limit ? <Meter value={b.used} max={b.limit} /> : <div className="h-2 rounded-full bg-muted" aria-hidden />}
                <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                  <span className="tabular-nums">{b.limit ? `${b.fmt(b.used)} of ${b.fmt(b.limit)}` : `${b.fmt(b.used)} · no limit`}</span>
                  {b.limit ? (
                    <span className={share >= 80 ? "inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400" : undefined}>
                      {share >= 80 && <TriangleAlert className="size-3.5" aria-hidden />}
                      {share}%
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </CardContent>
      <CardFooter className="mt-auto">
        <Button variant="link" className="h-auto px-0" asChild>
          <Link to="/w/$ws/limits" params={{ ws }}>
            <ShieldCheck data-icon="inline-start" /> Limits & guardrails <ArrowRight data-icon="inline-end" />
          </Link>
        </Button>
      </CardFooter>
    </Card>
  );
}
