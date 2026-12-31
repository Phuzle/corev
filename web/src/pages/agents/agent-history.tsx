import type { ModelPrice } from "@shared/engine";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { Binary, Bot, CalendarRange, ChevronDown, ChevronUp, CircleCheck, CircleX, Coins, FolderGit2, FunnelX, Gauge, Hash, History, type LucideIcon, Minus, Play, SkipForward, ThumbsUp, Timer, TrendingDown, TrendingUp, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { useNewReview } from "@/app/new-review-context";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type AgentDef, fmtMs, fmtTokens, fmtUsd, type HistoryRow, useWsQuery } from "@/lib/client";
import { plural, useAgentStats, useWs } from "./lib";
import { LoadError } from "./parts";

type Period = "7" | "30" | "90";
const PERIODS: Period[] = ["7", "30", "90"];
// Local state, not the address: the agent route's search only keeps ?tab.
type Filters = { repo: string[]; model: string[]; effort: string[]; state: string[] };
const NONE: Filters = { repo: [], model: [], effort: [], state: [] };

const DAY = 86_400_000;
const tokensOf = (r: HistoryRow) => r.input_tokens + r.output_tokens + r.cache_read_tokens + r.cache_write_tokens;
const failed = (r: HistoryRow) => r.state === "failed";

function costOf(r: HistoryRow, prices: Record<string, ModelPrice | null>): number | null {
  if (!r.model) return 0;
  // Fixed when it ended: today's price doesn't change it.
  if (r.cost_usd != null) return r.cost_usd;
  const p = prices[r.model];
  if (!p) return null;
  return (r.input_tokens * p.input + r.output_tokens * p.output + r.cache_read_tokens * p.cache_read + r.cache_write_tokens * p.cache_write) / 1_000_000;
}

function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function quantile(xs: number[], q: number) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * q))];
}

interface Summary {
  runs: number;
  tokens: number | null;
  ms: number | null;
  p90: number | null;
  cost: number | null;
  totalCost: number | null;
  findings: number;
  kept: number;
  keep: number | null;
  fail: number | null;
  failures: number;
}

function summarize(rows: HistoryRow[], prices: Record<string, ModelPrice | null>): Summary {
  const done = rows.filter((r) => r.state === "done");
  const costs = rows.map((r) => costOf(r, prices));
  const total = costs.some((c) => c === null) ? null : costs.reduce<number>((n, c) => n + (c ?? 0), 0);
  const findings = done.reduce((n, r) => n + r.findings, 0);
  const kept = done.reduce((n, r) => n + r.kept, 0);
  const failures = rows.filter(failed).length;
  return {
    runs: rows.length,
    tokens: median(done.map(tokensOf)),
    ms: median(done.filter((r) => r.ms > 0).map((r) => r.ms)),
    p90: quantile(done.filter((r) => r.ms > 0).map((r) => r.ms), 0.9),
    cost: total === null || !rows.length ? null : total / rows.length,
    totalCost: total,
    findings,
    kept,
    keep: findings ? (kept / findings) * 100 : null,
    fail: rows.length ? (failures / rows.length) * 100 : null,
    failures,
  };
}

interface Bucket {
  label: string;
  title: string;
  runs: number;
  tokens: number | null;
  seconds: number | null;
  cost: number | null;
  findings: number | null;
  keep: number | null;
  failed: number;
  skipped: number;
  markers: Marker[];
}

interface Marker {
  n: number;
  at: number;
  kind: "model" | "version";
  text: string;
}

/**
 * Where the model or the agent's prompt version changed, day by day: the model
 * most runs used that day against the day before, so runs that mix models
 * (one repo on another model, say) don't mark every run.
 */
const MAX_LINES = 8;
const MAX_LISTED = 6;

function markersOf(rows: HistoryRow[]): Marker[] {
  const days = new Map<string, { at: number; models: Map<string, number>; version: number }>();
  for (const r of [...rows].sort((a, b) => a.at - b.at)) {
    const key = new Date(r.at).toDateString();
    const d = days.get(key) ?? { at: r.at, models: new Map(), version: 0 };
    if (r.model) d.models.set(r.model, (d.models.get(r.model) ?? 0) + 1);
    d.version = Math.max(d.version, r.agent_version);
    days.set(key, d);
  }
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const out: Marker[] = [];
  let prev = null as { model: string; version: number } | null;
  for (const d of days.values()) {
    const model = top(d.models);
    if (prev && prev.model && model && model !== prev.model) out.push({ n: out.length + 1, at: d.at, kind: "model", text: `Mostly ${prev.model} → ${model}` });
    if (prev && d.version !== prev.version) out.push({ n: out.length + 1, at: d.at, kind: "version", text: `Prompt v${prev.version} → v${d.version}` });
    prev = { model: model || prev?.model || "", version: d.version };
  }
  return out;
}

function bucketsOf(rows: HistoryRow[], from: number, days: number, prices: Record<string, ModelPrice | null>, markers: Marker[]): Bucket[] {
  const size = days > 30 ? 7 * DAY : DAY;
  const n = Math.ceil((days * DAY) / size);
  const out: Bucket[] = [];
  for (let i = 0; i < n; i++) {
    const start = from + i * size;
    const end = start + size;
    const rs = rows.filter((r) => r.at >= start && r.at < end);
    const s = summarize(rs, prices);
    const done = rs.filter((r) => r.state === "done");
    const d = new Date(start);
    out.push({
      label: d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      title: size === DAY ? d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : `Week of ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`,
      runs: rs.length,
      tokens: s.tokens,
      seconds: s.ms === null ? null : s.ms / 1000,
      cost: s.cost,
      findings: done.length ? s.findings / done.length : null,
      keep: s.keep,
      failed: s.failures,
      skipped: rs.filter((r) => r.state === "skipped").length,
      markers: markers.filter((m) => m.at >= start && m.at < end),
    });
  }
  return out;
}

type Delta = { text: string; dir: number } | null;
const relDelta = (a: number | null, b: number | null): Delta => (a === null || b === null || b === 0 ? null : { text: `${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}%`, dir: Math.sign(a - b) });
const ptsDelta = (a: number | null, b: number | null): Delta => (a === null || b === null ? null : { text: `${a >= b ? "+" : ""}${(a - b).toFixed(1)} pts`, dir: Math.sign(a - b) });
const pct = (x: number | null, digits = 0) => (x === null ? "—" : `${x.toFixed(digits)}%`);
const usd = (x: number | null) => (x === null ? "No price" : fmtUsd(x));

export function AgentHistory({ agent }: { agent: AgentDef }) {
  const ws = useWs();
  const openReview = useNewReview();
  const [period, setPeriod] = useState<Period>("30");
  const [f, setF] = useState<Filters>(NONE);
  const [shown, setShown] = useState(15);
  const [allMarkers, setAllMarkers] = useState(false);
  const days = Number(period);
  // Two periods, so the tiles can compare with the one before. `now` is fixed per period choice.
  const [now] = useState(() => Date.now());
  const since = now - 2 * days * DAY;
  const q = useWsQuery<HistoryRow[]>(ws, `/agents/${encodeURIComponent(agent.id)}/history?since=${since}&limit=5000`, { key: ["agents", "history", agent.id, days] });
  const stats = useAgentStats(ws, days * 2);
  const prices = stats.data?.prices ?? {};

  const rows = useMemo(() => q.data ?? [], [q.data]);
  const opts = useMemo(() => {
    const counts = (key: (r: HistoryRow) => string) => [...countBy(rows, (r) => key(r) || null)].sort((a, b) => a[0].localeCompare(b[0]));
    return { repos: counts((r) => r.repo), models: counts((r) => r.model), efforts: counts((r) => r.effort), states: countBy(rows, (r) => r.state) };
  }, [rows]);
  const has = (vs: string[], v: string) => !vs.length || vs.includes(v);
  const match = rows.filter((r) => has(f.repo, r.repo) && has(f.model, r.model) && has(f.effort, r.effort) && has(f.state, r.state));
  const from = now - days * DAY;
  const cur = match.filter((r) => r.at >= from);
  const prev = match.filter((r) => r.at < from);
  const s = summarize(cur, prices);
  const p = summarize(prev, prices);
  const markers = markersOf(cur);
  // Past a handful, lines on every chart hide the data: list them, and keep them in the tooltips.
  const lines = markers.length <= MAX_LINES;
  const listed = allMarkers ? markers : markers.slice(-MAX_LISTED);
  const buckets = bucketsOf(cur, from, days, prices, markers);
  const active = Object.values(f).some((v) => v.length > 0);
  const compare = `vs previous ${days} days`;
  const per = days > 30 ? "by week" : "by day";
  const set = (k: keyof Filters) => (v: string[]) => {
    setF((x) => ({ ...x, [k]: v }));
    setShown(15);
  };

  if (q.error) return <LoadError what="the run history" error={q.error} />;
  if (q.isLoading)
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" aria-busy="true" aria-label="Loading">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
    );

  if (rows.length === 0)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <History />
          </EmptyMedia>
          <EmptyTitle>No runs in the last {days * 2} days</EmptyTitle>
          <EmptyDescription>Charts and the run list show up after this agent's first review. Try it on a PR, or start a review with a group that includes it.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row flex-wrap justify-center">
          <Button onClick={() => openReview({ options: { agents: [agent.id] } })}>
            <Play /> Try on a PR
          </Button>
          {period !== "90" && (
            <Button variant="outline" onClick={() => setPeriod("90")}>
              <CalendarRange /> Last 90 days
            </Button>
          )}
        </EmptyContent>
      </Empty>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex items-center gap-2">
          <CalendarRange className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={period} onValueChange={(v) => v && setPeriod(v as Period)} aria-label="Period">
            {PERIODS.map((d) => (
              <ToggleGroupItem key={d} value={d} aria-label={`Last ${d} days`} className="px-3">
                {d}d
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MultiSelectFilter label="Repository" icon={FolderGit2} value={f.repo} onChange={set("repo")} options={opts.repos.map(([r, n]) => ({ value: r, label: r.split(/[\\/]/).slice(-2).join("/"), hint: r, icon: <FolderGit2 />, count: n }))} />
          <MultiSelectFilter label="Model" icon={Bot} value={f.model} onChange={set("model")} options={opts.models.map(([m, n]) => ({ value: m, label: m, icon: <BrandIcon brand={guessBrand(m)} fallback={Bot} tone="mono" />, count: n }))} />
          <MultiSelectFilter label="Effort" icon={Gauge} value={f.effort} onChange={set("effort")} options={opts.efforts.map(([e, n]) => ({ value: e, label: e[0].toUpperCase() + e.slice(1), icon: <Gauge />, count: n }))} />
          <MultiSelectFilter
            label="Status"
            icon={CircleCheck}
            value={f.state}
            onChange={set("state")}
            options={Object.entries(stateMeta).map(([k, m]) => ({ value: k, label: m.label, icon: <m.icon className={m.className} />, count: opts.states.get(k) ?? 0 }))}
          />
        </div>
        {active && (
          <Button variant="ghost" size="sm" className="w-fit" onClick={() => setF(NONE)}>
            <FunnelX /> Clear filters
          </Button>
        )}
      </div>

      {cur.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FunnelX />
            </EmptyMedia>
            <EmptyTitle>No runs match</EmptyTitle>
            <EmptyDescription>
              No runs in the last {days} days{active ? " with these filters" : ""}. Try a longer period{active ? " or clear the filters" : ""}.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            {period !== "90" && (
              <Button variant="outline" onClick={() => setPeriod("90")}>
                <CalendarRange /> Last 90 days
              </Button>
            )}
            {active && (
              <Button variant="outline" onClick={() => setF(NONE)}>
                <FunnelX /> Clear filters
              </Button>
            )}
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <StatTile icon={Hash} label="Runs" value={s.runs.toLocaleString()} delta={relDelta(s.runs, p.runs || null)} compare={compare} />
            <StatTile icon={Binary} label="Median tokens" value={s.tokens === null ? "—" : fmtTokens(Math.round(s.tokens))} delta={relDelta(s.tokens, p.tokens)} compare={compare} />
            <StatTile icon={Timer} label="p90 duration" value={s.p90 === null ? "—" : fmtMs(s.p90)} delta={relDelta(s.p90, p.p90)} compare={compare} note={s.ms === null ? undefined : `Median ${fmtMs(Math.round(s.ms))}`} />
            <StatTile icon={Coins} label="Cost per run" value={usd(s.cost)} delta={relDelta(s.cost, p.cost)} compare={compare} note={s.totalCost === null ? "A model has no price" : `${fmtUsd(s.totalCost)} in all`} />
            <StatTile icon={ThumbsUp} label="Kept after verify" value={pct(s.keep)} delta={ptsDelta(s.keep, p.keep)} compare={compare} note={`${s.kept} of ${plural(s.findings, "finding")}`} />
            <StatTile icon={TriangleAlert} label="Failure rate" value={pct(s.fail, 1)} delta={ptsDelta(s.fail, p.fail)} compare={compare} note={plural(s.failures, "failed run")} />
          </div>

          {markers.length > 0 && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Model and prompt changes</CardTitle>
                <CardDescription>
                  Days where most runs used another model, or the prompt version changed.{" "}
                  {lines ? "Dashed lines on the charts mark a model change, dotted lines a new prompt version." : `${markers.length} changes are too many to draw on the charts: hover a day to see its changes.`}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                <ol className="space-y-1.5 text-sm">
                  {listed.map((m) => (
                    <li key={m.n} className="flex items-center gap-2">
                      <MarkerNum n={m.n} />
                      <span className="min-w-0 truncate">{m.text}</span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">{new Date(m.at).toLocaleDateString()}</span>
                    </li>
                  ))}
                </ol>
                {markers.length > MAX_LISTED && (
                  <Button variant="ghost" size="sm" className="w-fit" onClick={() => setAllMarkers((v) => !v)} aria-expanded={allMarkers}>
                    {allMarkers ? <ChevronUp /> : <ChevronDown />}
                    {allMarkers ? "Show the latest only" : `Show ${markers.length - MAX_LISTED} earlier`}
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <TrendCard title="Tokens per run" description={`Median of finished runs, ${per}`} data={buckets} lines={lines} kind="area" series={[{ key: "tokens", label: "Median tokens", color: "var(--chart-1)" }]} fmt={(v) => `${fmtTokens(Math.round(v))} tokens`} axis={(v) => fmtTokens(v)} />
            <TrendCard title="Duration" description={`Median time from start to finish, ${per}`} data={buckets} lines={lines} kind="line" series={[{ key: "seconds", label: "Median", color: "var(--chart-2)" }]} fmt={(v) => fmtMs(Math.round(v * 1000))} axis={(v) => `${Math.round(v)}s`} />
            <TrendCard title="Cost per run" description={`Average in US dollars, failed runs included, ${per}`} data={buckets} lines={lines} kind="line" series={[{ key: "cost", label: "Per run", color: "var(--chart-3)" }]} fmt={(v) => fmtUsd(v)} axis={(v) => `$${v.toFixed(2)}`} />
            <TrendCard title="Findings per run" description={`Average reported, finished runs, ${per}`} data={buckets} lines={lines} kind="bar" series={[{ key: "findings", label: "Findings", color: "var(--chart-4)" }]} fmt={(v) => `${v.toFixed(1)} per run`} axis={(v) => `${Math.round(v * 10) / 10}`} />
            <TrendCard title="Kept after verify" description={`Share of findings that survived verification, ${per}`} data={buckets} lines={lines} kind="line" domain={[0, 100]} series={[{ key: "keep", label: "Kept", color: "var(--chart-1)" }]} fmt={(v) => `${Math.round(v)}%`} axis={(v) => `${v}%`} />
            <TrendCard
              title="Failures"
              description={`Runs that stopped on an error or were skipped, ${per}`}
              data={buckets}
              lines={lines}
              kind="bar"
              integer
              series={[
                { key: "failed", label: "Failed", color: "var(--chart-5)" },
                { key: "skipped", label: "Skipped", color: "var(--chart-3)" },
              ]}
              fmt={(v) => `${v}`}
              axis={(v) => `${v}`}
            />
          </div>

          <RecentRuns ws={ws} runs={cur} shown={shown} onMore={() => setShown((n) => n + 15)} days={days} filtered={active} prices={prices} />
        </>
      )}
    </div>
  );
}

function StatTile({ icon: Icon, label, value, delta, compare, note }: { icon: LucideIcon; label: string; value: string; delta: Delta; compare: string; note?: string }) {
  return (
    <Card size="sm" className="min-w-0">
      <CardHeader>
        <CardDescription className="flex min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
        </CardDescription>
        <CardTitle className="truncate text-xl font-semibold tabular-nums sm:text-2xl">{value}</CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
        {delta ? (
          <span className="flex min-w-0 items-center gap-1">
            <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-foreground/80">
              {delta.dir > 0 ? <TrendingUp className="size-3.5" /> : delta.dir < 0 ? <TrendingDown className="size-3.5" /> : <Minus className="size-3.5" />}
              {delta.text}
            </span>
            <span className="truncate">{compare}</span>
          </span>
        ) : (
          <span className="truncate" title={`No runs to compare ${compare}`}>Nothing to compare</span>
        )}
        {note && <span className="truncate">{note}</span>}
      </CardContent>
    </Card>
  );
}

function MarkerNum({ n, className }: { n: number; className?: string }) {
  return <span className={cn("inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-foreground/40 bg-background text-xs font-medium tabular-nums", className)}>{n}</span>;
}

type Series = { key: keyof Bucket; label: string; color: string };

function TrendCard({ title, description, data, lines, series, kind, fmt, axis, domain, integer }: { title: string; description: string; data: Bucket[]; lines: boolean; series: Series[]; kind: "area" | "line" | "bar"; fmt: (v: number) => string; axis: (v: number) => string; domain?: [number, number]; integer?: boolean }) {
  const config: ChartConfig = Object.fromEntries(series.map((s) => [s.key, { label: s.label, color: s.color }]));
  const last = series[series.length - 1].key;
  const stacked = series.length > 1;
  const margin = { top: 22, right: 8, left: 0, bottom: 0 };
  const parts = [
    <CartesianGrid key="grid" vertical={false} />,
    <XAxis key="x" dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />,
    <YAxis key="y" tickLine={false} axisLine={false} width={44} tickFormatter={axis} domain={domain ?? [0, "auto"]} allowDecimals={!integer} />,
    <ChartTooltip
      key="tip"
      content={
        <ChartTooltipContent
          indicator="dot"
          labelFormatter={(_, payload) => {
            const b = payload?.[0]?.payload as Bucket | undefined;
            return b ? `${b.title} · ${plural(b.runs, "run")}` : null;
          }}
          formatter={(value, name, item) => {
            const b = item.payload as Bucket;
            return (
              <div className="flex w-full flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-sm" style={{ background: item.color }} />
                  <span className="flex-1 text-muted-foreground">{config[String(name)]?.label ?? name}</span>
                  <span className="font-mono font-medium text-foreground tabular-nums">{value === null || value === undefined ? "—" : fmt(Number(value))}</span>
                </div>
                {name === last &&
                  b.markers.map((m) => (
                    <div key={m.n} className="flex items-center gap-1.5 pt-0.5 text-muted-foreground">
                      <MarkerNum n={m.n} className="size-4" />
                      <span className="truncate">{m.text}</span>
                    </div>
                  ))}
              </div>
            );
          }}
        />
      }
    />,
    ...data
      .filter((b) => lines && b.markers.length)
      .map((b) => <ReferenceLine key={`m-${b.label}`} x={b.label} stroke="var(--foreground)" strokeOpacity={0.45} strokeWidth={1.5} strokeDasharray={b.markers.some((m) => m.kind === "model") ? "6 4" : "2 3"} />),
  ];

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        <ChartContainer config={config} className="aspect-auto h-48 w-full sm:h-56">
          {kind === "area" ? (
            <AreaChart data={data} margin={margin} accessibilityLayer>
              {parts}
              {series.map((s) => (
                <Area key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} fill={`var(--color-${s.key})`} fillOpacity={0.12} connectNulls />
              ))}
            </AreaChart>
          ) : kind === "line" ? (
            <LineChart data={data} margin={margin} accessibilityLayer>
              {parts}
              {series.map((s) => (
                <Line key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} dot={false} activeDot={{ r: 4 }} connectNulls />
              ))}
            </LineChart>
          ) : (
            <BarChart data={data} margin={margin} barCategoryGap="20%" accessibilityLayer>
              {parts}
              {series.map((s, i) => (
                <Bar key={s.key} dataKey={s.key} stackId={stacked ? "stack" : undefined} fill={`var(--color-${s.key})`} radius={!stacked || i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]} maxBarSize={22} />
              ))}
              {stacked && <ChartLegend content={<ChartLegendContent />} />}
            </BarChart>
          )}
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

const stateMeta: Record<string, { icon: LucideIcon; label: string; className: string }> = {
  done: { icon: CircleCheck, label: "Done", className: "text-emerald-700 dark:text-emerald-400" },
  failed: { icon: CircleX, label: "Failed", className: "text-destructive" },
  skipped: { icon: SkipForward, label: "Skipped", className: "text-muted-foreground" },
};

const when = (r: HistoryRow) => new Date(r.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const repoName = (r: HistoryRow) => r.repo.split(/[\\/]/).slice(-2).join("/") || r.review_id;
const keptOf = (r: HistoryRow) => (r.state !== "done" || r.task !== "review" ? null : r.kept);

function RunState({ r }: { r: HistoryRow }) {
  const st = stateMeta[r.state] ?? stateMeta.skipped;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("inline-flex items-center gap-1.5 text-xs font-medium", st.className)}>
          <st.icon className="size-4" />
          <span>{st.label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {st.label} {new Date(r.at).toLocaleString()} · node {r.node}
      </TooltipContent>
    </Tooltip>
  );
}

// Runs have no bulk action in the API (nothing to delete or rerun per run), so the views have no checkboxes.
function RecentRuns({ ws, runs, shown, onMore, days, filtered, prices }: { ws: string; runs: HistoryRow[]; shown: number; onMore: () => void; days: number; filtered: boolean; prices: Record<string, ModelPrice | null> }) {
  const navigate = useNavigate();
  const [view, setView] = useViewMode("agent-runs", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "when", dir: "desc" });
  const kept = (r: HistoryRow) => {
    const k = keptOf(r);
    return k === null ? (
      <span className="text-muted-foreground">—</span>
    ) : (
      <>
        {k} <span className="text-muted-foreground">/ {r.findings}</span>
      </>
    );
  };
  const columns: Column<HistoryRow>[] = [
    { id: "state", header: "Status", sortValue: (r) => r.state, cell: (r) => <RunState r={r} /> },
    {
      id: "review",
      header: "Review",
      sortValue: repoName,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="min-w-0">
          <div className="truncate font-medium">{repoName(r)}</div>
          <div className="truncate text-xs text-muted-foreground">
            {plural(r.files, "file")} · {plural(r.lines, "line")}
          </div>
        </div>
      ),
    },
    { id: "when", header: "When", hideBelow: "@2xl", sortValue: (r) => r.at, className: "whitespace-nowrap text-xs text-muted-foreground", cell: when },
    {
      id: "model",
      header: "Model",
      hideBelow: "@4xl",
      sortValue: (r) => r.model || null,
      cell: (r) => (
        <span className="flex items-center gap-1.5">
          <BrandIcon brand={guessBrand(r.model)} fallback={Bot} tone="mono" />
          <span className="max-w-44 truncate font-mono text-xs">{r.model || "—"}</span>
        </span>
      ),
    },
    { id: "effort", header: "Effort", hideBelow: "@5xl", sortValue: (r) => r.effort || null, className: "capitalize text-muted-foreground", cell: (r) => r.effort || "—" },
    { id: "tokens", header: "Tokens", align: "right", hideBelow: "@xl", sortValue: tokensOf, className: "font-mono tabular-nums", cell: (r) => fmtTokens(tokensOf(r)) },
    { id: "time", header: "Time", align: "right", hideBelow: "@xl", sortValue: (r) => r.ms || null, className: "tabular-nums", cell: (r) => (r.ms ? fmtMs(r.ms) : "—") },
    {
      id: "cost",
      header: "Cost",
      align: "right",
      sortValue: (r) => costOf(r, prices),
      className: "font-mono tabular-nums",
      cell: (r) => {
        const c = costOf(r, prices);
        return c === null ? "—" : fmtUsd(c);
      },
    },
    { id: "kept", header: "Kept / found", align: "right", hideBelow: "@xl", sortValue: keptOf, className: "tabular-nums", cell: kept },
  ];
  const rows = sortRows(runs, columns, sort).slice(0, shown);
  const open = (r: HistoryRow) => void navigate({ to: "/w/$ws/reviews/$id", params: { ws, id: r.review_id } });

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="recent-runs-h">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 id="recent-runs-h" className="flex items-center gap-1.5 text-sm font-medium">
            <History className="size-4 text-muted-foreground" /> Recent runs
          </h2>
          <p className="text-sm text-muted-foreground">
            {plural(runs.length, "run")} in the last {days} days{filtered ? " matching the filters" : ""}. Open one to see its findings.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>
      {view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Recent runs" rows={rows} columns={columns} rowId={(r) => String(r.id)} rowLabel={(r) => `${repoName(r)}, ${when(r)}`} sort={sort} onSortChange={setSort} onRowClick={open} />
        </Card>
      ) : (
        <CardGrid>
          {rows.map((r) => {
            const cost = costOf(r, prices);
            return (
              <Card key={r.id} size="sm" className="relative transition-colors hover:border-primary/40">
                <CardHeader>
                  <CardTitle className="min-w-0 truncate">
                    <Link to="/w/$ws/reviews/$id" params={{ ws, id: r.review_id }} className="after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                      {repoName(r)}
                    </Link>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {when(r)} · {plural(r.files, "file")} · {plural(r.lines, "line")}
                  </CardDescription>
                  <CardAction className="relative z-10">
                    <RunState r={r} />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <BrandIcon brand={guessBrand(r.model)} fallback={Bot} tone="mono" />
                    <span className="max-w-40 truncate font-mono">{r.model || "—"}</span>
                  </span>
                  <span className="font-mono">{fmtTokens(tokensOf(r))} tokens</span>
                  <span>{r.ms ? fmtMs(r.ms) : "—"}</span>
                  <span className="font-mono">{cost === null ? "No price" : fmtUsd(cost)}</span>
                  <span className="ml-auto tabular-nums">Kept {kept(r)}</span>
                </CardContent>
              </Card>
            );
          })}
        </CardGrid>
      )}
      {runs.length > shown && (
        <div className="text-center">
          <Button variant="ghost" size="sm" onClick={onMore}>
            <ChevronDown /> Show {Math.min(15, runs.length - shown)} more
          </Button>
        </div>
      )}
    </section>
  );
}
