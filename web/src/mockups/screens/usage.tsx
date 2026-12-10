import { ArrowRight, Bot, Briefcase, Building2, ChartArea, CircleDollarSign, Coins, Cpu, Download, FolderGit2, GitPullRequest, HardDrive, type LucideIcon, Receipt, ShieldCheck, Table2, TrendingDown, TrendingUp, TriangleAlert, User, Users, UsersRound, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { budgets, history, members, orgs, personalScale, r2, repos, usageByAgent, usageByModel, usageByRepo, workspaces } from "../data";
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
                <div className="max-h-64 overflow-y-auto rounded-lg border">
                  <Table>
                    <TableHeader className="sticky top-0 bg-card">
                      <TableRow>
                        <TableHead className="pl-3">Day</TableHead>
                        {connectorKeys.map((k) => (
                          <TableHead key={k} className="text-right">
                            <span className="inline-flex items-center gap-1.5">
                              <BrandIcon brand={connectorBrand[k]} tone="mono" className="size-3.5" />
                              {connectorConfig[k].label}
                            </span>
                          </TableHead>
                        ))}
                        <TableHead className="pr-3 text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[...m.cur].reverse().map((d) => (
                        <TableRow key={d.date}>
                          <TableCell className="pl-3 text-muted-foreground">{d.date}</TableCell>
                          {connectorKeys.map((k) => (
                            <TableCell key={k} className="text-right font-mono tabular-nums">{usd(d[k])}</TableCell>
                          ))}
                          <TableCell className="pr-3 text-right font-mono font-medium tabular-nums">{usd(d.anthropic + d.bedrock + d.openrouter)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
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

        <div className="grid gap-4 xl:grid-cols-2">
          <Card className="min-w-0 gap-0 pb-0">
            <CardHeader className="border-b">
              <CardIconTitle icon={Cpu}>By model</CardIconTitle>
              <CardDescription>Local models run on your hardware and cost $0.</CardDescription>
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
                {m.models.map((x) => {
                  const local = x.cost === 0;
                  return (
                    <TableRow key={x.model}>
                      <TableCell className="max-w-56 pl-4">
                        <div className="flex min-w-0 items-center gap-2">
                          <BrandIcon brand={guessBrand(x.model)} tone="mono" fallback={Cpu} />
                          <span className="truncate font-mono text-xs">{x.model.replace(" (local)", "")}</span>
                          {local && (
                            <Badge variant="secondary" className="shrink-0">
                              <HardDrive /> local
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{tok(x.tokens)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{local ? "$0.00" : usd(x.cost)}</TableCell>
                      <TableCell className="hidden pr-4 md:table-cell">
                        <div className="flex items-center gap-2">
                          <Progress value={local ? 0 : (x.cost / m.curCost) * 100} className="h-1.5" aria-label={`${x.model} share of cost`} />
                          <span className="w-9 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{local ? "0%" : `${Math.round((x.cost / m.curCost) * 100)}%`}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="pl-4">Total</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{tok(m.curTokens)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{usd(m.curCost)}</TableCell>
                  <TableCell className="hidden pr-4 md:table-cell" />
                </TableRow>
              </TableFooter>
            </Table>
          </Card>

          <Card className="min-w-0 gap-0 pb-0">
            <CardHeader className="border-b">
              <CardIconTitle icon={FolderGit2}>By repository</CardIconTitle>
              <CardDescription>Reviews and cost per repo · {rangeLabel[range]}</CardDescription>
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
                {[...m.repoRows].sort((a, b) => b.cost - a.cost).map((x) => (
                  <TableRow key={x.repo}>
                    <TableCell className="max-w-52 pl-4">
                      <div className="flex min-w-0 items-center gap-2">
                        <HostIcon host={x.host} className="text-muted-foreground" />
                        <span className="truncate">{x.repo}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{x.reviews}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{usd(x.cost)}</TableCell>
                    <TableCell className="hidden pr-4 text-right font-mono text-muted-foreground tabular-nums md:table-cell">{usd(x.avg)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </div>

        {!personal && (
          <Card className="min-w-0 gap-0 pb-0">
            <CardHeader className="border-b">
              <CardIconTitle icon={Users}>By member</CardIconTitle>
              <CardDescription>Reviews each person started. Automatic runs from triggers aren't counted against anyone.</CardDescription>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Member</TableHead>
                  <TableHead className="hidden md:table-cell">Teams</TableHead>
                  <TableHead className="text-right">Reviews</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                  <TableHead className="hidden w-44 pr-4 md:table-cell">Share of reviews</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {m.memberRows.map((x) => (
                  <TableRow key={x.id}>
                    <TableCell className="max-w-56 pl-4">
                      <div className="flex min-w-0 items-center gap-2">
                        <PersonAvatar initials={x.initials} />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{x.name}</div>
                          <div className="truncate text-xs text-muted-foreground">{x.role}</div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">{x.teams.join(", ")}</TableCell>
                    <TableCell className="text-right tabular-nums">{x.reviews}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{usd(x.cost)}</TableCell>
                    <TableCell className="hidden pr-4 md:table-cell">
                      <div className="flex items-center gap-2">
                        <Progress value={(x.reviews / Math.max(1, m.memberReviews)) * 100} className="h-1.5" aria-label={`${x.name} share of reviews`} />
                        <span className="w-9 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{Math.round((x.reviews / Math.max(1, m.memberReviews)) * 100)}%</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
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
