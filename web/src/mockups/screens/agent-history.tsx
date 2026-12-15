import { cn } from "cn";
import {
  ArrowRight,
  Binary,
  Bot,
  CalendarRange,
  ChevronDown,
  CircleCheck,
  CircleX,
  Code,
  Coins,
  Database,
  Download,
  FilePen,
  FileText,
  FolderGit2,
  FunnelX,
  Gauge,
  GitPullRequest,
  Hash,
  History,
  Languages,
  ListTree,
  type LucideIcon,
  Minus,
  Play,
  ScanSearch,
  ShieldCheck,
  Split,
  ThumbsUp,
  Timer,
  TimerOff,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Users,
  Workflow,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { BrandIcon, type BrandId, guessBrand } from "@/components/brand-icon";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type ChartConfig, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agents, type Edition, efforts, type HostId, repos, type TaskType } from "../data";
import { PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { agentSubject, type Change, DAY, dayOf, editionRuns, groupSubject, type HistoryRun, NOW, type RunStatus, type StageCost, type Subject, TODAY } from "../history-data";

// One screen file, two screens: `agent-history` (the Security agent) and
// `group-history` (an agent group, Payments strict unless `?group=` names another).
// `?empty=1` shows the state before the first run.

type Period = "7" | "30" | "90";
const periods: Period[] = ["7", "30", "90"];

// Local state, as on the real page (the agent route keeps only ?tab in the address).
interface Filters {
  repo: string[];
  lang: string[];
  model: string[];
  effort: string[];
  team: string[];
  status: string[];
}
const noFilters: Filters = { repo: [], lang: [], model: [], effort: [], team: [], status: [] };

export default function AgentHistoryScreen() {
  const { screen, params } = useNav();
  const subject = screen === "group-history" ? groupSubject(params.group) : agentSubject();
  return <HistoryView key={subject.key} subject={subject} empty={params.empty === "1"} />;
}

function HistoryView({ subject, empty }: { subject: Subject; empty: boolean }) {
  const { edition, href } = useNav();
  const enterprise = edition === "enterprise";
  const isGroup = subject.kind === "group";
  const [period, setPeriod] = useState<Period>("30");
  const [f, setF] = useState<Filters>(noFilters);
  const [shown, setShown] = useState(10);
  const [exporting, setExporting] = useState(false);

  const days = Number(period);
  const all = useMemo(() => editionRuns(subject, edition), [subject, edition]);
  const opts = useMemo(() => filterOptions(all), [all]);
  // Teams exist only in Enterprise; a team picked there doesn't follow you into Personal.
  const applied = useMemo(() => (enterprise ? f : { ...f, team: [] }), [enterprise, f]);
  const m = useMemo(() => measure(all, subject.changes, applied, days), [all, subject.changes, applied, days]);
  const active = Object.values(applied).some((v) => v.length > 0);
  const set = (k: keyof Filters) => (v: string[]) => {
    setF((x) => ({ ...x, [k]: v }));
    setShown(10);
  };

  const per = days > 30 ? "by week" : "by day";
  const compare = `vs previous ${days} days`;
  const s = m.s;
  const p = m.p;

  const exportCsv = () => {
    setExporting(true);
    setTimeout(() => {
      setExporting(false);
      toast.success(`Exported ${subject.slug}-runs-${days}d.csv`, { description: `${plural(m.cur.length, "run")}${active ? " matching the filters" : ""}` });
    }, 700);
  };

  const header = (
    <PageHeader
      title={
        <span className="flex min-w-0 items-center gap-2">
          <History className="size-5 shrink-0 text-muted-foreground" />
          <span className="truncate">{subject.name} history</span>
        </span>
      }
      description={
        isGroup
          ? `Every run of the ${subject.name} group, end to end, with a breakdown by stage and by agent. Dashed and dotted lines mark model and prompt changes.`
          : "Every run of the Security agent: tokens, time, cost, the findings people kept, and failures. Dashed and dotted lines mark model and prompt changes."
      }
      actions={
        <>
          <Button variant="outline" asChild>
            <a href={isGroup ? href("groups", { group: subject.group!.id }) : href("agent-editor")}>
              {isGroup ? <Workflow /> : <Bot />} Open {isGroup ? "group" : "agent"}
            </a>
          </Button>
          {!empty && (
            <Button variant="outline" onClick={exportCsv} disabled={exporting}>
              {exporting ? <Spinner /> : <Download />} Export CSV
            </Button>
          )}
        </>
      }
    >
      <SubjectMeta subject={subject} />
    </PageHeader>
  );

  if (empty) {
    return (
      <>
        {header}
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <History />
            </EmptyMedia>
            <EmptyTitle>No runs yet</EmptyTitle>
            <EmptyDescription>
              {isGroup
                ? "This group hasn't run yet. Charts and the run list show up after its first review. Start one from the queue, or make it the default group for a repo."
                : "This agent hasn't run yet. Charts and the run list show up after its first review. Try it on a PR from the agent page, or start a review with a group that includes it."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            <Button asChild>
              <a href={href(isGroup ? "new-review" : "agent-editor")}>
                <Play /> {isGroup ? "Start a review" : "Try on a PR"}
              </a>
            </Button>
            <Button variant="outline" asChild>
              <a href={href("queue")}>
                <GitPullRequest /> Open the queue
              </a>
            </Button>
          </EmptyContent>
        </Empty>
      </>
    );
  }

  return (
    <>
      {header}

      {/* Filters */}
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex items-center gap-2">
          <CalendarRange className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={period} onValueChange={(v) => v && setPeriod(v as Period)} aria-label="Period">
            {periods.map((d) => (
              <ToggleGroupItem key={d} value={d} aria-label={`Last ${d} days`} className="px-3">
                {d}d
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MultiSelectFilter label="Repository" icon={FolderGit2} value={f.repo} onChange={set("repo")} options={opts.repos.map((r) => ({ value: r.name, label: r.name, icon: <BrandIcon brand={hostBrand[r.host]} fallback={FolderGit2} tone="mono" />, count: r.n }))} />
          <MultiSelectFilter label="Language" icon={Languages} value={f.lang} onChange={set("lang")} options={opts.langs.map(([l, n]) => ({ value: l, label: l, icon: <LangIcon lang={l} tone="mono" />, count: n }))} />
          <MultiSelectFilter label="Model" icon={Bot} value={f.model} onChange={set("model")} options={opts.models.map(([v, n]) => ({ value: v, label: modelName(v), hint: modelWhere(v), icon: <BrandIcon brand={guessBrand(v)} tone="mono" />, count: n }))} />
          <MultiSelectFilter label="Effort" icon={Gauge} value={f.effort} onChange={set("effort")} options={opts.efforts.map(([e, n]) => ({ value: e, label: e[0].toUpperCase() + e.slice(1), icon: <Gauge />, count: n }))} />
          <MultiSelectFilter
            label="Status"
            icon={CircleCheck}
            value={f.status}
            onChange={set("status")}
            options={(Object.keys(statusMeta) as RunStatus[]).map((k) => {
              const M = statusMeta[k];
              return { value: k, label: M.label, icon: <M.icon className={M.className} />, count: opts.statuses.get(k) ?? 0 };
            })}
          />
          {enterprise && <MultiSelectFilter label="Team" icon={Users} value={f.team} onChange={set("team")} options={opts.teams.map(([t, n]) => ({ value: t, label: t, icon: <Users />, count: n }))} />}
        </div>
        {active && (
          <Button variant="ghost" size="sm" className="w-fit" onClick={() => setF(noFilters)}>
            <FunnelX /> Clear filters
          </Button>
        )}
      </div>

      {m.cur.length === 0 ? (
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
              <Button variant="outline" onClick={() => setF(noFilters)}>
                <FunnelX /> Clear filters
              </Button>
            )}
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {/* Stat tiles */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <StatTile icon={Hash} label="Runs" value={s.runs.toLocaleString()} delta={relDelta(s.runs, p.runs)} compare={compare} />
            <StatTile icon={Binary} label="Median tokens" value={fmtTokens(s.tokens)} delta={relDelta(s.tokens, p.tokens)} compare={compare} />
            <StatTile icon={Timer} label="p90 duration" value={fmtDur(s.p90)} delta={relDelta(s.p90, p.p90)} compare={compare} note={`Median ${fmtDur(s.seconds)}`} />
            <StatTile icon={Coins} label="Cost per run" value={usd(s.cost)} delta={relDelta(s.cost, p.cost)} compare={compare} note={`${usd(s.totalCost)} in all`} />
            <StatTile icon={ThumbsUp} label="Kept by people" value={pctText(s.keep)} delta={ptsDelta(s.keep, p.keep)} compare={compare} note={`${s.kept} of ${s.kept + s.dismissed} decided`} />
            <StatTile
              icon={TriangleAlert}
              label="Failure rate"
              value={pctText(s.fail, 1)}
              delta={ptsDelta(s.fail, p.fail, 1)}
              compare={compare}
              note={`${plural(s.timeouts, "timeout")} · ${plural(s.errors, "error")}`}
            />
          </div>

          <ChangesCard subject={subject} placed={m.placed} match={m.match} days={days} edition={edition} />

          {/* Charts */}
          <div className="grid gap-4 lg:grid-cols-2">
            <TrendCard
              title="Tokens per run"
              description={`Median of finished runs, ${per}`}
              data={m.buckets}
              kind="area"
              series={[{ key: "tokens", label: "Median tokens", color: "var(--chart-1)" }]}
              fmt={(v) => `${fmtTokens(v)} tokens`}
              axis={(v) => fmtTokens(v)}
              markers={m.placed}
            />
            <TrendCard
              title="Duration"
              description={`Median time from start to finish, ${per}`}
              data={m.buckets}
              kind="line"
              series={[{ key: "seconds", label: "Median", color: "var(--chart-2)" }]}
              fmt={(v) => fmtDur(v)}
              axis={isGroup ? (v) => `${Math.round((v / 60) * 10) / 10}m` : (v) => `${Math.round(v)}s`}
              extra={(b) => <ExtraRow k="p90" v={fmtDur(b.p90)} />}
              markers={m.placed}
            />
            <TrendCard
              title="Cost per run"
              description={`Average in US dollars, failed runs included, ${per}`}
              data={m.buckets}
              kind="line"
              series={[{ key: "cost", label: "Per run", color: "var(--chart-3)" }]}
              fmt={(v) => usd(v)}
              axis={(v) => `$${v.toFixed(2)}`}
              extra={(b) => <ExtraRow k="Total" v={usd(b.cost === null ? null : b.cost * b.runs)} />}
              markers={m.placed}
            />
            <TrendCard
              title="Findings per run"
              description={`Average after Verify, finished runs, ${per}`}
              data={m.buckets}
              kind="bar"
              series={[{ key: "findings", label: "Findings", color: "var(--chart-4)" }]}
              fmt={(v) => `${v.toFixed(1)} per run`}
              axis={(v) => `${Math.round(v * 10) / 10}`}
              markers={m.placed}
            />
            <TrendCard
              title="Findings kept by people"
              description={`Share kept of those people kept or dismissed, ${per}`}
              data={m.buckets}
              kind="line"
              series={[{ key: "keep", label: "Kept", color: "var(--chart-1)" }]}
              fmt={(v) => `${Math.round(v)}%`}
              axis={(v) => `${v}%`}
              domain={[0, 100]}
              extra={(b) => <ExtraRow k="Kept · dismissed" v={`${b.kept} · ${b.dismissed}`} />}
              markers={m.placed}
            />
            <TrendCard
              title="Failures"
              description={`Runs that timed out or stopped on an error, ${per}`}
              data={m.buckets}
              kind="bar"
              integer
              series={[
                { key: "timeouts", label: "Timed out", color: "var(--chart-3)" },
                { key: "errors", label: "Errors", color: "var(--chart-5)" },
              ]}
              fmt={(v) => `${v}`}
              axis={(v) => `${v}`}
              extra={(b) => <ExtraRow k="Failure rate" v={b.runs ? `${(((b.timeouts + b.errors) / b.runs) * 100).toFixed(1)}%` : "—"} />}
              markers={m.placed}
            />
          </div>

          {isGroup && (
            <div className="grid gap-4 xl:grid-cols-2">
              <StageCard runs={m.cur} subject={subject} />
              <AgentYieldCard runs={m.cur} />
            </div>
          )}

          {enterprise && <TeamCard runs={m.cur} />}

          <RecentRuns runs={m.cur} shown={shown} onMore={() => setShown((n) => n + 10)} days={days} filtered={active} limit={subject.limit} />
        </div>
      )}
    </>
  );
}

// ───────────────────────── header bits ─────────────────────────

function SubjectMeta({ subject }: { subject: Subject }) {
  if (subject.kind === "group") {
    const g = subject.group!;
    const nodes = g.stages.reduce((n, s) => n + s.nodes.length, 0);
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant={g.builtin ? "secondary" : "outline"}>
          <Workflow /> {g.builtin ? "Built-in" : "Custom"}
        </Badge>
        <Badge variant="outline">
          <ListTree /> {plural(g.stages.length, "stage")} · {plural(nodes, "node")}
        </Badge>
        <Badge variant="outline" className="capitalize">
          <Gauge /> {g.effort} effort
        </Badge>
        <Badge variant="outline">
          <FolderGit2 /> Used by {plural(g.usedBy, "repo")}
        </Badge>
      </div>
    );
  }
  const a = agents.find((x) => x.id === "security")!;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant="outline">
        <BrandIcon brand={guessBrand(a.model)} tone="mono" /> {modelName(a.model)}
      </Badge>
      <Badge variant="outline" className="capitalize">
        <Gauge /> {a.effort} effort
      </Badge>
      <Badge variant="secondary">
        <Bot /> Built-in v{a.version}
      </Badge>
      <span className="text-xs text-muted-foreground">Runs in Standard, Deep and Payments strict</span>
    </div>
  );
}

function LangIcon({ lang, tone }: { lang: string; tone?: "mono" }) {
  return <BrandIcon brand={guessBrand(lang)} fallback={lang === "SQL" ? Database : Code} tone={tone} />;
}

type Delta = { text: string; dir: number } | null;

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
          <span className="truncate">No runs in the period before</span>
        )}
        {note && <span className="truncate">{note}</span>}
      </CardContent>
    </Card>
  );
}

// ───────────────────────── change markers ─────────────────────────

function MarkerNum({ n, className }: { n: number; className?: string }) {
  return (
    <span className={cn("inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-foreground/40 bg-background text-xs font-medium tabular-nums", className)}>{n}</span>
  );
}

function LineSample({ kind }: { kind: Change["kind"] }) {
  return (
    <svg width="22" height="8" aria-hidden className="shrink-0 text-foreground/60">
      <line x1="0" y1="4" x2="22" y2="4" stroke="currentColor" strokeWidth="1.5" strokeDasharray={dash[kind]} />
    </svg>
  );
}

const dash: Record<Change["kind"], string> = { model: "6 4", prompt: "2 3" };

function ChangesCard({ subject, placed, match, days, edition }: { subject: Subject; placed: PlacedChange[]; match: HistoryRun[]; days: number; edition: Edition }) {
  const earlier = subject.changes.filter((c) => !placed.some((p) => p.n === c.n)).at(-1);
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Model and prompt changes</CardTitle>
        <CardDescription>Numbered markers on every chart. Before and after compare up to 14 days on each side, with the filters above.</CardDescription>
        <CardAction className="flex flex-col items-end gap-1 text-xs text-muted-foreground sm:flex-row sm:items-center sm:gap-3">
          <span className="flex items-center gap-1.5">
            <LineSample kind="model" /> Model
          </span>
          <span className="flex items-center gap-1.5">
            <LineSample kind="prompt" /> Prompt
          </span>
        </CardAction>
      </CardHeader>
      <CardContent>
        {placed.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No model or prompt changes in the last {days} days.
            {earlier && (
              <>
                {" "}
                Last one: {earlier.title}, {fmtDay(earlier.at)}.
              </>
            )}
          </p>
        ) : (
          <ul className="divide-y">
            {placed.map((c) => (
              <ChangeRow key={c.n} change={c} match={match} edition={edition} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ChangeRow({ change: c, match, edition }: { change: Change; match: HistoryRun[]; edition: Edition }) {
  const before = summarize(match.filter((r) => r.at >= c.at - 14 * DAY && r.at < c.at));
  const after = summarize(match.filter((r) => r.at >= c.at && r.at < c.at + 14 * DAY));
  const enough = before.runs >= 5 && after.runs >= 5;
  const keepKnown = before.kept + before.dismissed >= 15 && after.kept + after.dismissed >= 15;
  return (
    <li className="flex gap-3 py-3 first:pt-0 last:pb-0">
      <MarkerNum n={c.n} className="mt-0.5" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {c.kind === "model" ? <BrandIcon brand={guessBrand(c.model)} tone="mono" /> : <FilePen className="size-4 text-muted-foreground" />}
          <span className="font-medium">{c.title}</span>
          <span className="text-xs text-muted-foreground">
            {fmtDay(c.at)} · by {c.by[edition]}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">{c.detail}</p>
        {enough ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 text-xs">
            <BeforeAfter label="Cost per run" a={usd(before.cost)} b={usd(after.cost)} />
            {keepKnown ? <BeforeAfter label="Kept" a={pctText(before.keep)} b={pctText(after.keep)} /> : <span className="text-muted-foreground">Kept: too few decided yet</span>}
            <BeforeAfter label={c.kind === "model" ? "Median time" : "Findings per run"} a={c.kind === "model" ? fmtDur(before.seconds) : fix1(before.findings)} b={c.kind === "model" ? fmtDur(after.seconds) : fix1(after.findings)} />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Too few matching runs around this change to compare.</p>
        )}
      </div>
    </li>
  );
}

function BeforeAfter({ label, a, b }: { label: string; a: string; b: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{a}</span>
      <ArrowRight className="size-3 text-muted-foreground" aria-label="to" />
      <span className="font-medium tabular-nums">{b}</span>
    </span>
  );
}

// ───────────────────────── charts ─────────────────────────

interface Series {
  key: keyof Bucket & string;
  label: string;
  color: string;
}

function ExtraRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center gap-2 pl-4.5">
      <span className="flex-1 text-muted-foreground">{k}</span>
      <span className="font-mono text-foreground tabular-nums">{v}</span>
    </div>
  );
}

function MarkerTag({ x, y, n }: { x: number; y: number; n: number }) {
  return (
    <g>
      <circle cx={x} cy={y - 10} r={8} className="fill-background stroke-foreground/50" strokeWidth={1} />
      <text x={x} y={y - 10} textAnchor="middle" dominantBaseline="central" fontSize={10} fontWeight={500} className="fill-foreground">
        {n}
      </text>
    </g>
  );
}

function TrendCard({
  title,
  description,
  data,
  series,
  kind,
  fmt,
  axis,
  domain,
  extra,
  markers,
  integer,
}: {
  title: string;
  description: string;
  data: Bucket[];
  series: Series[];
  kind: "area" | "line" | "bar";
  fmt: (v: number) => string;
  axis: (v: number) => string;
  domain?: [number, number];
  extra?: (b: Bucket) => ReactNode;
  markers: PlacedChange[];
  integer?: boolean;
}) {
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
                {name === last && b.runs > 0 && extra?.(b)}
                {name === last &&
                  b.changes.map((c) => (
                    <div key={c.n} className="flex items-center gap-1.5 pt-0.5 text-muted-foreground">
                      <MarkerNum n={c.n} className="size-4" />
                      <span className="truncate">{c.title}</span>
                    </div>
                  ))}
              </div>
            );
          }}
        />
      }
    />,
    ...markers.map((mk) => (
      <ReferenceLine
        key={`marker-${mk.n}`}
        x={mk.x}
        stroke="var(--foreground)"
        strokeOpacity={0.45}
        strokeWidth={1.5}
        strokeDasharray={dash[mk.kind]}
        label={(p: { viewBox?: { x?: number; y?: number } }) => <MarkerTag x={p.viewBox?.x ?? 0} y={p.viewBox?.y ?? 0} n={mk.n} />}
      />
    )),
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
            <AreaChart data={data} margin={margin}>
              {parts}
              {series.map((s) => (
                <Area key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} fill={`var(--color-${s.key})`} fillOpacity={0.12} connectNulls />
              ))}
            </AreaChart>
          ) : kind === "line" ? (
            <LineChart data={data} margin={margin}>
              {parts}
              {series.map((s) => (
                <Line key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} dot={false} activeDot={{ r: 4 }} connectNulls />
              ))}
            </LineChart>
          ) : (
            <BarChart data={data} margin={margin} barCategoryGap="20%">
              {parts}
              {series.map((s, i) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  stackId={stacked ? "stack" : undefined}
                  fill={`var(--color-${s.key})`}
                  radius={!stacked || i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                  maxBarSize={22}
                />
              ))}
              {stacked && <ChartLegend content={<ChartLegendContent />} />}
            </BarChart>
          )}
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

// ───────────────────────── group extras ─────────────────────────

const taskIcon: Record<TaskType, LucideIcon> = { plan: ListTree, review: ScanSearch, router: Split, verify: ShieldCheck, summarize: FileText };

function StageCard({ runs, subject }: { runs: HistoryRun[]; subject: Subject }) {
  const rows = subject.stages.map((st, i) => {
    const ran = runs.map((r) => r.stages?.[i]).filter((x): x is StageCost => !!x && x.seconds > 0);
    return {
      ...st,
      seconds: median(ran.map((x) => x.seconds)),
      tokens: mean(ran.map((x) => x.tokens)),
      cost: mean(ran.map((x) => x.cost)),
      failed: runs.filter((r) => r.stages?.[i]?.failed).length,
    };
  });
  const total = rows.reduce((a, r) => a + (r.cost ?? 0), 0);
  return (
    <Card className="min-w-0 gap-0 pb-0">
      <CardHeader className="border-b">
        <CardTitle>By stage</CardTitle>
        <CardDescription>Medians and averages per run. Review runs its agents in parallel, so its time is the slowest agent's.</CardDescription>
      </CardHeader>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Stage</TableHead>
            <TableHead className="text-right">Time</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Tokens</TableHead>
            <TableHead className="text-right">Cost</TableHead>
            <TableHead className="hidden w-32 md:table-cell">Share of cost</TableHead>
            <TableHead className="pr-4 text-right">Failed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const Icon = taskIcon[r.task];
            const share = total ? Math.round(((r.cost ?? 0) / total) * 100) : 0;
            return (
              <TableRow key={r.name}>
                <TableCell className="w-full max-w-0 pl-4">
                  <div className="flex min-w-0 items-center gap-2">
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="truncate font-medium">{r.name}</div>
                      <div className="truncate text-xs text-muted-foreground">{r.who}</div>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{fmtDur(r.seconds)}</TableCell>
                <TableCell className="hidden text-right font-mono tabular-nums sm:table-cell">{fmtTokens(r.tokens)}</TableCell>
                <TableCell className="text-right font-mono tabular-nums">{usd(r.cost)}</TableCell>
                <TableCell className="hidden md:table-cell">
                  <div className="flex items-center gap-2">
                    <Progress value={share} className="h-1.5" aria-label={`${r.name} share of cost`} />
                    <span className="w-8 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{share}%</span>
                  </div>
                </TableCell>
                <TableCell className={cn("pr-4 text-right tabular-nums", r.failed === 0 && "text-muted-foreground")}>{r.failed}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

function AgentYieldCard({ runs }: { runs: HistoryRun[] }) {
  const by = new Map<string, { found: number; kept: number; dismissed: number }>();
  for (const r of runs)
    for (const a of r.agents ?? []) {
      const x = by.get(a.name) ?? { found: 0, kept: 0, dismissed: 0 };
      x.found += a.found;
      x.kept += a.kept;
      x.dismissed += a.dismissed;
      by.set(a.name, x);
    }
  const rows = [...by.entries()].map(([name, x]) => ({ name, ...x })).sort((a, b) => b.kept - a.kept);
  const totalKept = rows.reduce((a, r) => a + r.kept, 0);
  return (
    <Card className="min-w-0 gap-0 pb-0">
      <CardHeader className="border-b">
        <CardTitle>Kept findings by agent</CardTitle>
        <CardDescription>Which agents find what people keep. Rate is kept out of kept or dismissed.</CardDescription>
      </CardHeader>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Agent</TableHead>
            <TableHead className="text-right">Kept</TableHead>
            <TableHead className="text-right">Rate</TableHead>
            <TableHead className="hidden w-32 pr-4 md:table-cell">Share of kept</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const decided = r.kept + r.dismissed;
            const share = totalKept ? Math.round((r.kept / totalKept) * 100) : 0;
            return (
              <TableRow key={r.name}>
                <TableCell className="w-full max-w-0 pl-4">
                  <div className="flex min-w-0 items-center gap-2">
                    {r.name === "Language agents" ? <Languages className="size-4 shrink-0 text-muted-foreground" /> : <Bot className="size-4 shrink-0 text-muted-foreground" />}
                    <span className="truncate font-medium">{r.name}</span>
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.kept} <span className="text-xs text-muted-foreground">of {r.found}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{decided ? `${Math.round((r.kept / decided) * 100)}%` : "—"}</TableCell>
                <TableCell className="hidden pr-4 md:table-cell">
                  <div className="flex items-center gap-2">
                    <Progress value={share} className="h-1.5" aria-label={`${r.name} share of kept findings`} />
                    <span className="w-8 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{share}%</span>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

function TeamCard({ runs }: { runs: HistoryRun[] }) {
  const by = new Map<string, HistoryRun[]>();
  for (const r of runs) by.set(r.team ?? "No team", [...(by.get(r.team ?? "No team") ?? []), r]);
  const rows = [...by.entries()].map(([team, rs]) => ({ team, ...summarize(rs) })).sort((a, b) => b.runs - a.runs);
  return (
    <Card className="min-w-0 gap-0 pb-0">
      <CardHeader className="border-b">
        <CardTitle>By team</CardTitle>
        <CardDescription>Runs on each team's repos in this period, with the filters above.</CardDescription>
      </CardHeader>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Team</TableHead>
            <TableHead className="text-right">Runs</TableHead>
            <TableHead className="text-right">Per run</TableHead>
            <TableHead className="text-right">Kept</TableHead>
            <TableHead className="pr-4 text-right">Failed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.team}>
              <TableCell className="pl-4">
                <span className="flex items-center gap-2 font-medium">
                  <Users className="size-4 shrink-0 text-muted-foreground" /> {r.team}
                </span>
              </TableCell>
              <TableCell className="text-right tabular-nums">{r.runs}</TableCell>
              <TableCell className="text-right font-mono tabular-nums">{usd(r.cost)}</TableCell>
              <TableCell className="text-right tabular-nums">{pctText(r.keep)}</TableCell>
              <TableCell className="pr-4 text-right tabular-nums">{pctText(r.fail, 1)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

// ───────────────────────── recent runs ─────────────────────────

const statusMeta: Record<RunStatus, { label: string; icon: LucideIcon; className: string }> = {
  done: { label: "Done", icon: CircleCheck, className: "text-emerald-600 dark:text-emerald-400" },
  timeout: { label: "Timed out", icon: TimerOff, className: "text-amber-600 dark:text-amber-400" },
  error: { label: "Error", icon: CircleX, className: "text-destructive" },
};

const runLabel = (r: HistoryRun) => `${r.repo}${r.host === "local" ? " " : ""}${r.ref}`;
const keptValue = (r: HistoryRun) => (r.status !== "done" || r.found - r.kept - r.dismissed === r.found ? null : r.kept);

function RunStatusIcon({ r }: { r: HistoryRun }) {
  const st = statusMeta[r.status];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("inline-flex items-center gap-1.5 text-xs font-medium", st.className)}>
          <st.icon className="size-4" />
          <span>{st.label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{r.reason ?? `Finished ${fmtWhen(r.at)}`}</TooltipContent>
    </Tooltip>
  );
}

function KeptCell({ r }: { r: HistoryRun }) {
  const pending = r.found - r.kept - r.dismissed;
  if (r.status !== "done") return <span className="text-muted-foreground">—</span>;
  if (pending === r.found && r.found > 0)
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="text-muted-foreground">
            — / {r.found}
          </span>
        </TooltipTrigger>
        <TooltipContent>Nobody has kept or dismissed these yet</TooltipContent>
      </Tooltip>
    );
  return (
    <>
      {r.kept} <span className="text-muted-foreground">/ {r.found}</span>
    </>
  );
}

// Runs have no bulk action (nothing to delete or rerun per run), so the views have no checkboxes.
function RecentRuns({ runs, shown, onMore, days, filtered, limit }: { runs: HistoryRun[]; shown: number; onMore: () => void; days: number; filtered: boolean; limit: number }) {
  const { href, go } = useNav();
  const [view, setView] = useViewMode("agent-runs", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "when", dir: "desc" });
  const columns: Column<HistoryRun>[] = [
    { id: "status", header: "Status", sortValue: (r) => r.status, cell: (r) => <RunStatusIcon r={r} /> },
    {
      id: "pr",
      header: "Pull request",
      sortValue: runLabel,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2">
          <BrandIcon brand={hostBrand[r.host]} fallback={FolderGit2} tone="mono" />
          <div className="min-w-0">
            <div className="truncate font-medium">{runLabel(r)}</div>
            <div className="truncate text-xs text-muted-foreground">{r.title}</div>
          </div>
        </div>
      ),
    },
    { id: "when", header: "When", hideBelow: "@2xl", sortValue: (r) => r.at, className: "whitespace-nowrap text-xs text-muted-foreground", cell: (r) => fmtWhen(r.at) },
    {
      id: "model",
      header: "Model",
      hideBelow: "@4xl",
      sortValue: (r) => modelName(r.model),
      cell: (r) => (
        <span className="flex items-center gap-1.5">
          <BrandIcon brand={guessBrand(r.model)} tone="mono" />
          <span className="max-w-44 truncate font-mono text-xs">{modelName(r.model)}</span>
        </span>
      ),
    },
    { id: "effort", header: "Effort", hideBelow: "@5xl", sortValue: (r) => efforts.indexOf(r.effort), className: "capitalize text-muted-foreground", cell: (r) => r.effort },
    { id: "tokens", header: "Tokens", align: "right", hideBelow: "@xl", sortValue: (r) => r.tokens, className: "font-mono tabular-nums", cell: (r) => fmtTokens(r.tokens) },
    { id: "time", header: "Time", align: "right", hideBelow: "@xl", sortValue: (r) => r.seconds, className: "tabular-nums", cell: (r) => fmtDur(r.seconds) },
    { id: "cost", header: "Cost", align: "right", sortValue: (r) => r.cost, className: "font-mono tabular-nums", cell: (r) => usd(r.cost) },
    { id: "kept", header: "Kept / found", align: "right", hideBelow: "@xl", sortValue: keptValue, className: "tabular-nums", cell: (r) => <KeptCell r={r} /> },
  ];
  const rows = sortRows(runs, columns, sort).slice(0, shown);
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="recent-runs-h">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 id="recent-runs-h" className="flex items-center gap-1.5 text-sm font-medium">
            <History className="size-4 text-muted-foreground" /> Recent runs
          </h2>
          <p className="text-sm text-muted-foreground">
            {plural(runs.length, "run")} in the last {days} days{filtered ? " matching the filters" : ""}. Open one to see its findings. Runs stop at the {limit / 60} min limit.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>
      {view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Recent runs" rows={rows} columns={columns} rowId={(r) => r.id} rowLabel={runLabel} sort={sort} onSortChange={setSort} onRowClick={() => go("review")} />
        </Card>
      ) : (
        <CardGrid>
          {rows.map((r) => (
            <Card key={r.id} size="sm" className="relative transition-colors hover:border-primary/40">
              <CardHeader>
                <CardTitle className="flex min-w-0 items-center gap-2">
                  <BrandIcon brand={hostBrand[r.host]} fallback={FolderGit2} tone="mono" />
                  <a href={href("review")} className="min-w-0 truncate after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                    {runLabel(r)}
                  </a>
                </CardTitle>
                <CardDescription className="truncate text-xs">
                  {fmtWhen(r.at)} · {r.title}
                </CardDescription>
                <CardAction className="relative z-10">
                  <RunStatusIcon r={r} />
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="flex min-w-0 items-center gap-1.5">
                  <BrandIcon brand={guessBrand(r.model)} tone="mono" />
                  <span className="max-w-40 truncate font-mono">{modelName(r.model)}</span>
                </span>
                <span className="font-mono">{fmtTokens(r.tokens)} tokens</span>
                <span>{fmtDur(r.seconds)}</span>
                <span className="font-mono">{usd(r.cost)}</span>
                <span className="relative z-10 ml-auto tabular-nums">
                  Kept <KeptCell r={r} />
                </span>
              </CardContent>
            </Card>
          ))}
        </CardGrid>
      )}
      {runs.length > shown && (
        <div className="text-center">
          <Button variant="ghost" size="sm" onClick={onMore}>
            <ChevronDown /> Show {Math.min(10, runs.length - shown)} more
          </Button>
        </div>
      )}
    </section>
  );
}

// ───────────────────────── maths ─────────────────────────

interface Summary {
  runs: number;
  tokens: number | null;
  seconds: number | null;
  p90: number | null;
  cost: number | null;
  totalCost: number;
  findings: number | null;
  keep: number | null;
  fail: number | null;
  kept: number;
  dismissed: number;
  timeouts: number;
  errors: number;
}

interface Bucket {
  label: string;
  title: string;
  from: number;
  to: number;
  runs: number;
  tokens: number | null;
  seconds: number | null;
  p90: number | null;
  cost: number | null;
  findings: number | null;
  keep: number | null;
  kept: number;
  dismissed: number;
  timeouts: number;
  errors: number;
  changes: Change[];
}

type PlacedChange = Change & { x: string };

function quantile(xs: number[], q: number) {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}
const median = (xs: number[]) => quantile(xs, 0.5);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);

function summarize(runs: HistoryRun[]): Summary {
  const done = runs.filter((r) => r.status === "done");
  const kept = done.reduce((a, r) => a + r.kept, 0);
  const dismissed = done.reduce((a, r) => a + r.dismissed, 0);
  const timeouts = runs.filter((r) => r.status === "timeout").length;
  const errors = runs.filter((r) => r.status === "error").length;
  const totalCost = runs.reduce((a, r) => a + r.cost, 0);
  return {
    runs: runs.length,
    tokens: median(done.map((r) => r.tokens)),
    seconds: median(done.map((r) => r.seconds)),
    p90: quantile(done.map((r) => r.seconds), 0.9),
    cost: runs.length ? totalCost / runs.length : null,
    totalCost,
    findings: mean(done.map((r) => r.found)),
    keep: kept + dismissed ? kept / (kept + dismissed) : null,
    fail: runs.length ? (timeouts + errors) / runs.length : null,
    kept,
    dismissed,
    timeouts,
    errors,
  };
}

function matches(r: HistoryRun, f: Filters) {
  return (
    (!f.repo.length || f.repo.includes(r.repo)) &&
    (!f.lang.length || r.langs.some((l) => f.lang.includes(l))) &&
    (!f.model.length || f.model.includes(r.model)) &&
    (!f.effort.length || f.effort.includes(r.effort)) &&
    (!f.team.length || (!!r.team && f.team.includes(r.team))) &&
    (!f.status.length || f.status.includes(r.status))
  );
}

function measure(all: HistoryRun[], changes: Change[], f: Filters, days: number) {
  const match = all.filter((r) => matches(r, f));
  const start = TODAY - (days - 1) * DAY;
  const prevStart = start - days * DAY;
  const cur = match.filter((r) => r.at >= start);
  const prev = match.filter((r) => r.at >= prevStart && r.at < start);

  // By day up to 30 days, by week beyond. Buckets count back from today.
  const size = days > 30 ? 7 : 1;
  const n = Math.ceil(days / size);
  const groups: HistoryRun[][] = Array.from({ length: n }, () => []);
  for (const r of cur) {
    const back = Math.round((TODAY - dayOf(r.at)) / DAY);
    const idx = n - 1 - Math.floor(back / size);
    if (idx >= 0) groups[idx].push(r);
  }
  const buckets: Bucket[] = groups.map((runs, i) => {
    const lastDay = TODAY - (n - 1 - i) * size * DAY;
    const firstDay = Math.max(start, lastDay - (size - 1) * DAY);
    const s = summarize(runs);
    return {
      label: fmtDay(firstDay),
      title: size === 1 ? fmtDay(firstDay) : `${fmtDay(firstDay)} – ${fmtDay(lastDay)}`,
      from: firstDay,
      to: lastDay + DAY,
      runs: runs.length,
      tokens: s.tokens,
      seconds: s.seconds,
      p90: s.p90,
      cost: s.cost,
      findings: s.findings,
      keep: s.keep === null ? null : Math.round(s.keep * 1000) / 10,
      kept: s.kept,
      dismissed: s.dismissed,
      timeouts: s.timeouts,
      errors: s.errors,
      changes: [],
    };
  });
  const placed: PlacedChange[] = [];
  for (const c of changes) {
    const b = buckets.find((x) => c.at >= x.from && c.at < x.to);
    if (!b) continue;
    b.changes.push(c);
    placed.push({ ...c, x: b.label });
  }
  return { match, cur, prev, s: summarize(cur), p: summarize(prev), buckets, placed };
}

function filterOptions(runs: HistoryRun[]) {
  const count = <T,>(xs: T[]) => {
    const c = new Map<T, number>();
    for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  };
  return {
    repos: count(runs.map((r) => r.repo)).map(([name, n]) => ({ name, n, host: repos.find((x) => x.name === name)?.host ?? ("github" as HostId) })),
    langs: count(runs.flatMap((r) => r.langs)),
    models: count(runs.map((r) => r.model)),
    efforts: efforts.map((e) => [e, runs.filter((r) => r.effort === e).length] as const).filter(([, n]) => n > 0),
    teams: count(runs.flatMap((r) => (r.team ? [r.team] : []))),
    statuses: countBy(runs, (r) => r.status),
  };
}

// ───────────────────────── formatting ─────────────────────────

const plural = (n: number, w: string) => `${n.toLocaleString()} ${n === 1 ? w : `${w}s`}`;
const fix1 = (n: number | null) => (n === null ? "—" : n.toFixed(1));

function usd(n: number | null) {
  if (n === null) return "—";
  if (n === 0) return "$0.00";
  if (n < 0.01) return "<$0.01";
  return `$${n.toFixed(2)}`;
}

function fmtTokens(n: number | null) {
  if (n === null) return "—";
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return `${Math.round(n)}`;
}

function fmtDur(s: number | null) {
  if (s === null) return "—";
  const t = Math.round(s);
  return t < 60 ? `${t}s` : `${Math.floor(t / 60)}m ${t % 60}s`;
}

function pctText(x: number | null, digits = 0) {
  return x === null ? "—" : `${(x * 100).toFixed(digits)}%`;
}

function relDelta(a: number | null, b: number | null): Delta {
  if (a === null || b === null || b === 0) return null;
  const d = Math.round(((a - b) / b) * 100);
  return { text: `${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d)}%`, dir: Math.sign(d) };
}

function ptsDelta(a: number | null, b: number | null, digits = 0): Delta {
  if (a === null || b === null) return null;
  const d = Number(((a - b) * 100).toFixed(digits));
  return { text: `${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d).toFixed(digits)} pts`, dir: Math.sign(d) };
}

const fmtDay = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function fmtWhen(t: number) {
  const min = Math.round((NOW - t) / 60_000);
  if (min < 60) return `${min} min ago`;
  if (t >= TODAY) return `${Math.round(min / 60)} h ago`;
  if (t >= TODAY - DAY) return "yesterday";
  return fmtDay(t);
}

const hostBrand: Record<HostId, BrandId | undefined> = { github: "github", gitlab: "gitlab", gitea: "gitea", bitbucket: "bitbucket", azure: "azuredevops", local: undefined };

function modelName(value: string) {
  return value.split("/").slice(1).join("/") || value;
}

function modelWhere(value: string) {
  return ({ bedrock: "Bedrock", ollama: "local", openrouter: "OpenRouter" } as Record<string, string | undefined>)[value.split("/")[0]];
}
